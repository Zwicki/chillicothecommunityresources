import { EventCategory, RecurrenceFrequency } from '../types/event';

export interface ParsedEventData {
  title: string;
  date: string;
  endDate?: string;
  time?: string;
  location?: string;
  selectedCategories: EventCategory[];
  recurrence?: RecurrenceFrequency;
  recurrenceEnd?: string;
  description: string;
  imageUrl?: string;
  linkUrl?: string;
  linkLabel?: string;
}

const AUTH_STORAGE_KEY = 'chillicothe_community_auth_user_v1';
const AI_PARSE_ENDPOINT = '/.netlify/functions/ai-parse-event';

function getStoredIdToken(): string {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return '';
    const parsed = JSON.parse(raw) as { idToken?: unknown };
    return typeof parsed?.idToken === 'string' ? parsed.idToken.trim() : '';
  } catch {
    return '';
  }
}

/**
 * Normalizes Facebook and web URLs for cleaner scraping
 */
export function cleanEventUrl(rawUrl: string): string {
  let url = rawUrl.trim();
  try {
    const parsed = new URL(url);
    const trackingParams = ['fbclid', 'ti', 'acontext', 'ref', 'source', 'sfnsn', 'mibextid', 'rdid'];
    trackingParams.forEach(p => parsed.searchParams.delete(p));
    return parsed.toString();
  } catch {
    return url;
  }
}

/**
 * Checks if scraped text or url is just a Facebook login wall / bot-blocker
 */
function isFacebookLoginWall(text: string): boolean {
  return /Log into Facebook|Log in to Facebook|facebook\.com\/login|Final URL: https?:\/\/[^\s]*facebook\.com\/login|Email or mobile number.*Password|Explore the things you love/i.test(text);
}

/**
 * Fetches page content using a CORS-friendly proxy reader (Jina Reader)
 */
async function fetchPageContent(targetUrl: string): Promise<{ text: string; imageUrl?: string; isLoginWall: boolean }> {
  const cleanUrl = cleanEventUrl(targetUrl);
  const readerUrl = `https://r.jina.ai/${cleanUrl}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch(readerUrl, {
      signal: controller.signal,
      headers: {
        'Accept': 'text/plain, text/markdown',
        'X-No-Cache': 'true',
      }
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      throw new Error(`Proxy responded with status ${res.status}`);
    }

    const text = await res.text();

    // Check if Facebook blocked or redirected to login wall
    if (isFacebookLoginWall(text)) {
      return { text: '', imageUrl: undefined, isLoginWall: true };
    }

    // Try finding OpenGraph image in markdown/headers
    let imageUrl: string | undefined;
    const imgMatch = text.match(/!\[.*?\]\((https?:\/\/[^\s)]+(?:jpg|jpeg|png|webp)[^\s)]*)\)/i) 
      || text.match(/(https?:\/\/[^\s"']+(?:fbcdn\.net|cdninstagram|cloudfront)[^\s"']+(?:jpg|jpeg|png|webp)[^\s"']*)/i);
    if (imgMatch) {
      imageUrl = imgMatch[1];
    }

    return { text: text.slice(0, 10000), imageUrl, isLoginWall: false };
  } catch (err: any) {
    clearTimeout(timeoutId);
    console.warn('[AI Event Parser] Reader fetch notice:', err);
    throw err;
  }
}

/**
 * Fallback regex/heuristic parser if AI proxy is unreachable, unconfigured, or offline
 */
function heuristicParse(text: string, sourceUrl?: string, scrapedImage?: string): ParsedEventData {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const title = lines.find(l => l.length > 5 && !l.startsWith('http') && !l.startsWith('Title:'))?.replace(/^#+\s*/, '') || 'Community Event';

  // Heuristic date matching
  let date = new Date().toISOString().split('T')[0];
  const dateMatch = text.match(/\b(202[4-9]-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b/)
    || text.match(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(202[4-9])?\b/i);

  if (dateMatch && dateMatch[1] && dateMatch[1].includes('-')) {
    date = dateMatch[1];
  }

  // Time matching
  let time = '';
  const timeMatch = text.match(/\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)\s*(?:-\s*\d{1,2}(?::\d{2})?\s*(?:am|pm))?)\b/i);
  if (timeMatch) {
    time = timeMatch[1];
  }

  // Location matching
  let location = 'Chillicothe, OH';
  const locMatch = text.match(/(?:at|location|venue):\s*([^\n\r]+)/i)
    || text.match(/\b([A-Z0-9][a-zA-Z0-9\s,.'-]{3,40}(?:Park|Center|Church|Hall|Street|St|Ave|Road|Rd|Blvd|Auditorium|Fairgrounds))\b/i);
  if (locMatch) {
    location = locMatch[1].trim();
  }

  // Recurrence
  let recurrence: RecurrenceFrequency = 'none';
  const lower = text.toLowerCase();
  if (lower.includes('every monday') || lower.includes('mondays') || lower.includes('every week') || lower.includes('weekly')) recurrence = 'weekly';
  else if (lower.includes('every day') || lower.includes('daily')) recurrence = 'daily';
  else if (lower.includes('bi-weekly') || lower.includes('every other week')) recurrence = 'biweekly';
  else if (lower.includes('monthly') || lower.includes('every month')) recurrence = 'monthly';

  // Categories
  const selectedCategories: EventCategory[] = [];
  if (lower.includes('recover') || lower.includes('sober') || lower.includes('12-step') || lower.includes('aa') || lower.includes('na') || lower.includes('smart recovery')) selectedCategories.push('Recovery');
  if (lower.includes('mental') || lower.includes('counsel') || lower.includes('therapy') || lower.includes('wellness') || lower.includes('support group')) selectedCategories.push('Mental Health');
  if (lower.includes('food') || lower.includes('meal') || lower.includes('pantry') || lower.includes('dinner')) selectedCategories.push('Food');
  if (lower.includes('health') || lower.includes('clinic') || lower.includes('medical') || lower.includes('dental')) selectedCategories.push('Health');
  if (lower.includes('hous') || lower.includes('shelter') || lower.includes('rent')) selectedCategories.push('Housing');
  if (lower.includes('kid') || lower.includes('family') || lower.includes('children') || lower.includes('parent')) selectedCategories.push('Family');
  if (selectedCategories.length === 0) selectedCategories.push('Community');

  return {
    title,
    date,
    time,
    location,
    selectedCategories,
    recurrence,
    description: text.slice(0, 500).trim(),
    imageUrl: scrapedImage || '',
    linkUrl: sourceUrl || '',
    linkLabel: sourceUrl?.includes('facebook.com') ? 'Facebook Event' : 'Event Page'
  };
}

/**
 * Main export: Parse an event from a pasted URL, raw text, and/or flyer image using authenticated server-side Gemini AI
 */
export async function parseEventWithAI(params: {
  url?: string;
  rawText?: string;
  imageBase64?: string;
}): Promise<ParsedEventData> {
  const { url, rawText, imageBase64 } = params;

  let contentToParse = (rawText || '').trim();
  let scrapedImage: string | undefined;
  let hasLoginWall = false;

  // 1. If URL is provided, fetch via proxy reader
  if (url && url.trim()) {
    try {
      const fetched = await fetchPageContent(url.trim());
      if (fetched.isLoginWall) {
        hasLoginWall = true;
        // Facebook blocked automated scraping of post text with its login wall.
        // We do NOT add the login wall text to contentToParse!
      } else {
        if (fetched.text) {
          contentToParse = `${contentToParse}\n\nWebpage Text:\n${fetched.text}`.trim();
        }
        if (fetched.imageUrl) {
          scrapedImage = fetched.imageUrl;
        }
      }
    } catch {
      // Proxy failed or network restricted; proceed with image/raw text
    }
  }

  // If we have neither text nor an image, guide the user
  if (!contentToParse && !imageBase64) {
    if (hasLoginWall) {
      throw new Error('FACEBOOK_LOGIN_WALL');
    }
    throw new Error('Please provide an event link, flyer image, or paste event description text.');
  }

  // 2. Check authenticated session token for server-side AI proxy
  const idToken = getStoredIdToken();
  if (!idToken) {
    console.info('[AI Event Parser] No active Firebase session token found, using heuristic extraction.');
    return heuristicParse(contentToParse, url, scrapedImage || imageBase64);
  }

  const todayIso = new Date().toISOString().split('T')[0];

  try {
    const res = await fetch(AI_PARSE_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        url: url?.trim() || undefined,
        contentToParse: contentToParse.slice(0, 12000),
        imageBase64: imageBase64 || (scrapedImage?.startsWith('data:') ? scrapedImage : undefined),
      }),
    });

    if (!res.ok) {
      if (res.status === 401) {
        console.warn('[AI Event Parser] Session token expired or invalid; sign in again for AI extraction. Falling back to heuristic parser.');
      } else {
        console.warn(`[AI Event Parser] Server AI proxy returned ${res.status}; falling back to heuristic parser.`);
      }
      return heuristicParse(contentToParse, url, scrapedImage || imageBase64);
    }

    const json = (await res.json()) as { ok?: boolean; data?: any };
    if (!json?.ok || !json.data || typeof json.data !== 'object') {
      return heuristicParse(contentToParse, url, scrapedImage || imageBase64);
    }

    const parsed = json.data;

    const validCategories: EventCategory[] = ['Recovery', 'Mental Health', 'Food', 'Health', 'Housing', 'Community', 'Family'];
    const selectedCategories: EventCategory[] = Array.isArray(parsed.selectedCategories)
      ? parsed.selectedCategories.filter((c: any) => validCategories.includes(c))
      : ['Community'];

    const validRecurrences: RecurrenceFrequency[] = ['none', 'daily', 'weekly', 'biweekly', 'monthly'];
    const recurrence: RecurrenceFrequency = validRecurrences.includes(parsed.recurrence)
      ? parsed.recurrence
      : 'none';

    return {
      title: parsed.title || 'Community Event',
      date: parsed.date || todayIso,
      endDate: parsed.endDate || undefined,
      time: parsed.time || undefined,
      location: parsed.location || 'Chillicothe, OH',
      selectedCategories: selectedCategories.length > 0 ? selectedCategories : ['Community'],
      recurrence,
      description: parsed.description || contentToParse.slice(0, 400),
      imageUrl: imageBase64 || scrapedImage || parsed.imageUrl || undefined,
      linkUrl: parsed.linkUrl || url || undefined,
      linkLabel: parsed.linkLabel || (url?.includes('facebook.com') ? 'Facebook Event' : 'Event Page'),
    };
  } catch (aiErr) {
    console.warn('[AI Event Parser] AI parsing request failed, falling back to heuristic parser:', aiErr);
    return heuristicParse(contentToParse, url, scrapedImage || imageBase64);
  }
}
