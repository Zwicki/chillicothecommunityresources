/**
 * Facebook & Social Sharing utilities for Community Events
 */

export function getEventShareUrl(eventOrId: string | {
  id: string;
  title?: string;
  date?: string;
  time?: string;
  location?: string;
  description?: string;
  imageUrl?: string;
}): string {
  if (typeof window === 'undefined') return '';
  const event = typeof eventOrId === 'string' ? { id: eventOrId } : eventOrId;

  // When running locally, use canonical production domain so Facebook's crawler can reach it
  const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  const base = isLocal ? 'https://chillicothecommunityresources.com' : window.location.origin;
  
  const url = new URL(base);
  url.searchParams.set('event', event.id);

  // Add query fallbacks so even dynamically created user events receive dynamic OG cards
  if (event.title) url.searchParams.set('title', event.title);
  if (event.date) url.searchParams.set('date', event.date);
  if (event.time) url.searchParams.set('time', event.time);
  if (event.location) url.searchParams.set('loc', event.location);
  if (event.description) url.searchParams.set('desc', event.description.slice(0, 180));
  if (event.imageUrl) {
    let img = event.imageUrl;
    if (img.endsWith('.svg')) img = img.replace('.svg', '.png');
    url.searchParams.set('img', img);
  }

  return url.toString();
}

/**
 * Generates formatted text for copying or sharing
 */
export function formatEventShareText(event: {
  id: string;
  title: string;
  date?: string;
  time?: string;
  location?: string;
  description?: string;
  recurrence?: string;
}, shareUrl: string): string {
  const parts: string[] = [
    `📣 ${event.title}`,
  ];

  if (event.recurrence && event.recurrence !== 'none') {
    parts.push(`🔁 Repeats ${event.recurrence.charAt(0).toUpperCase() + event.recurrence.slice(1)}`);
  } else if (event.date) {
    parts.push(`📅 ${event.date}`);
  }

  if (event.time) parts.push(`⏰ ${event.time}`);
  if (event.location) parts.push(`📍 ${event.location}`);

  if (event.description) {
    parts.push('');
    parts.push(event.description.trim());
  }

  parts.push('');
  parts.push(`👉 View full event details & flyer: ${shareUrl}`);

  return parts.join('\n');
}

export function shareEventToFacebook(event: {
  id: string;
  title: string;
  location?: string;
  date?: string;
  time?: string;
  description?: string;
  imageUrl?: string;
  recurrence?: string;
}): void {
  const shareUrl = getEventShareUrl(event);
  const shareText = formatEventShareText(event, shareUrl);

  // Automatically copy formatted announcement text to clipboard as convenience for user
  try {
    navigator.clipboard.writeText(shareText);
  } catch {
    // Non-fatal if clipboard write is blocked
  }

  const quote = `Join us in Ross County for: ${event.title}${event.date ? ` on ${event.date}` : ''}!`;
  const fbUrl = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}&quote=${encodeURIComponent(quote)}`;

  // Open Facebook share dialog centered popup
  const width = 640;
  const height = 580;
  const left = window.screenLeft + (window.outerWidth - width) / 2;
  const top = window.screenTop + (window.outerHeight - height) / 2;

  window.open(
    fbUrl,
    'facebook-share-dialog',
    `width=${width},height=${height},top=${top},left=${left},toolbar=no,menubar=no,status=no,location=yes,resizable=yes,scrollbars=yes`
  );
}

export async function copyEventLinkToClipboard(eventOrId: string | {
  id: string;
  title?: string;
  date?: string;
  time?: string;
  location?: string;
  description?: string;
  imageUrl?: string;
}): Promise<boolean> {
  const event = typeof eventOrId === 'string' ? { id: eventOrId } : eventOrId;
  const shareUrl = getEventShareUrl(event);
  try {
    await navigator.clipboard.writeText(shareUrl);
    return true;
  } catch (err) {
    console.warn('Failed to copy event link to clipboard:', err);
    return false;
  }
}
