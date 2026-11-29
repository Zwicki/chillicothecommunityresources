import crypto from 'node:crypto';

const FIREBASE_PROJECT_ID = 'gen-lang-client-0262683249';
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const GEMINI_CANDIDATE_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-flash-latest',
  'gemini-3.8-flash',
  'gemini-flash-lite-latest',
];

const MAX_CONTENT_LENGTH = 12000;
const MAX_IMAGE_BASE64_LENGTH = 6_000_000;

let cachedCerts: Record<string, string> | null = null;
let cachedCertsExpiresAt = 0;

async function getFirebaseCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && now < cachedCertsExpiresAt) {
    return cachedCerts;
  }
  const res = await fetch(FIREBASE_CERTS_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch Google Firebase certs (${res.status})`);
  }
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await res.json()) as Record<string, string>;
  cachedCertsExpiresAt = now + maxAgeSec * 1000;
  return cachedCerts;
}

interface VerifiedFirebaseClaims {
  sub: string;
  email?: string;
  email_verified?: boolean;
  aud: string;
  iss: string;
  exp: number;
  iat?: number;
}

async function verifyFirebaseIdToken(
  token: string
): Promise<VerifiedFirebaseClaims | null> {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;

    const header = JSON.parse(
      Buffer.from(headerB64, 'base64url').toString('utf8')
    ) as { alg?: string; kid?: string };
    if (header.alg !== 'RS256' || !header.kid) return null;

    const certs = await getFirebaseCerts();
    let certPem = certs[header.kid];
    if (!certPem) {
      cachedCertsExpiresAt = 0;
      const refreshed = await getFirebaseCerts();
      certPem = refreshed[header.kid];
    }
    if (!certPem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signatureValid = verifier.verify(
      certPem,
      Buffer.from(sigB64, 'base64url')
    );
    if (!signatureValid) return null;

    const claims = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as VerifiedFirebaseClaims;

    const nowSec = Math.floor(Date.now() / 1000);
    if (claims.aud !== FIREBASE_PROJECT_ID) return null;
    if (claims.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
      return null;
    }
    if (typeof claims.exp !== 'number' || claims.exp <= nowSec) return null;
    if (!claims.sub || typeof claims.sub !== 'string') return null;

    return claims;
  } catch {
    return null;
  }
}

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function parseValidatedImageBase64(
  raw: unknown
): { mimeType: string; data: string } | { error: string } | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') {
    return { error: 'imageBase64 must be a string.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_IMAGE_BASE64_LENGTH) {
    return { error: 'Attached flyer image exceeds maximum allowed size.' };
  }

  if (trimmed.startsWith('data:')) {
    const match = trimmed.match(
      /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i
    );
    if (!match) {
      return {
        error:
          'Invalid imageBase64 format. Only JPEG, PNG, and WebP base64 data URLs are allowed.',
      };
    }
    const rawMime = match[1].toLowerCase();
    const mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
    const data = match[2].replace(/\s+/g, '');
    return { mimeType, data };
  }

  const compact = trimmed.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(compact)) {
    return { error: 'Invalid base64 image payload.' };
  }
  return { mimeType: 'image/jpeg', data: compact };
}

function buildEventExtractionPrompt(
  contentToParse: string,
  validatedUrl?: string
): string {
  const today = new Date();
  const todayIso = today.toISOString().split('T')[0];
  const dayOfWeek = today.toLocaleDateString('en-US', { weekday: 'long' });

  return `You are an expert AI event extractor for a community calendar in Ross County / Chillicothe, Ohio.
Extract all event and meeting details from the attached flyer image and/or text into strict, valid JSON.

Today is ${dayOfWeek}, ${todayIso}.

Schema:
{
  "title": "Clear concise event title (e.g., 'The Light House Men\\'s Meeting Group')",
  "date": "YYYY-MM-DD (must be a valid date; if it says e.g. 'Mondays', calculate the NEXT upcoming Monday date relative to today ${todayIso})",
  "endDate": "YYYY-MM-DD or empty string if single day or ongoing",
  "time": "Time string e.g. '5:00 PM - 6:00 PM' or '10:00 AM - 1:00 PM'",
  "location": "Facility name and full street address in Chillicothe / Ross County (e.g. 'The Light House, 291 S Paint St, Chillicothe, OH 45601')",
  "selectedCategories": ["Array from ONLY: Recovery, Mental Health, Food, Health, Housing, Community, Family"],
  "recurrence": "none, daily, weekly, biweekly, or monthly (if the flyer or text says e.g. 'Every Monday' or 'Mondays', set to 'weekly'; if it repeats monthly set to 'monthly', else 'none')",
  "description": "Comprehensive, clean, inviting event description detailing the organization, purpose, who is welcome, and what to expect."
}

Additional context:
- Event Link URL: ${validatedUrl || 'None'}
- Text provided:
${contentToParse || 'Please extract all details directly from the attached flyer image.'}

Respond ONLY with valid JSON. Do not include markdown code block backticks if possible.`;
}

function parseGeminiJson(aiJsonStr: string): Record<string, unknown> {
  const cleaned = aiJsonStr
    .replace(/^```json\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) {
      throw new Error('Could not parse Gemini JSON response');
    }
    parsed = JSON.parse(match[0]);
  }

  if (Array.isArray(parsed) && parsed.length > 0) {
    parsed = parsed[0];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Gemini JSON response was not an event object');
  }
  return parsed as Record<string, unknown>;
}

export default async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: JSON_HEADERS });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  }

  try {
    const authHeader = req.headers.get('authorization') || '';
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const token = bearerMatch ? bearerMatch[1].trim() : '';

    if (!token) {
      return jsonResponse(
        { ok: false, error: 'Missing Authorization Bearer token.' },
        401
      );
    }

    const claims = await verifyFirebaseIdToken(token);
    if (!claims) {
      return jsonResponse(
        { ok: false, error: 'Invalid or expired Firebase ID token.' },
        401
      );
    }

    const verifiedEmail = String(claims.email || '').trim().toLowerCase();
    if (claims.email_verified !== true || !verifiedEmail) {
      return jsonResponse(
        {
          ok: false,
          error: 'Forbidden: verified email account is required for AI event parsing.',
        },
        403
      );
    }

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return jsonResponse(
        {
          ok: false,
          fallback: true,
          error: 'Server Gemini key not configured.',
        },
        503
      );
    }

    let body: Record<string, unknown>;
    try {
      const parsedBody = await req.json();
      if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
        return jsonResponse({ ok: false, error: 'Invalid JSON request body.' }, 400);
      }
      body = parsedBody as Record<string, unknown>;
    } catch {
      return jsonResponse({ ok: false, error: 'Malformed JSON request body.' }, 400);
    }

    let validatedUrl: string | undefined;
    if (body.url !== undefined && body.url !== null && String(body.url).trim() !== '') {
      if (typeof body.url !== 'string') {
        return jsonResponse({ ok: false, error: 'url must be a string.' }, 400);
      }
      const rawUrl = body.url.trim();
      try {
        const parsedUrl = new URL(rawUrl);
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          return jsonResponse(
            { ok: false, error: 'url must use http or https protocol.' },
            400
          );
        }
        validatedUrl = parsedUrl.toString();
      } catch {
        return jsonResponse({ ok: false, error: 'Invalid url provided.' }, 400);
      }
    }

    let contentToParse = '';
    if (body.contentToParse !== undefined && body.contentToParse !== null) {
      if (typeof body.contentToParse !== 'string') {
        return jsonResponse(
          { ok: false, error: 'contentToParse must be a string.' },
          400
        );
      }
      contentToParse = body.contentToParse.trim().slice(0, MAX_CONTENT_LENGTH);
    }

    const imageResult = parseValidatedImageBase64(body.imageBase64);
    if (imageResult && 'error' in imageResult) {
      return jsonResponse({ ok: false, error: imageResult.error }, 400);
    }

    if (!contentToParse && !imageResult) {
      return jsonResponse(
        {
          ok: false,
          error: 'Either contentToParse or imageBase64 must be provided.',
        },
        400
      );
    }

    const prompt = buildEventExtractionPrompt(contentToParse, validatedUrl);
    const parts: Array<
      { text: string } | { inline_data: { mime_type: string; data: string } }
    > = [{ text: prompt }];

    if (imageResult) {
      parts.push({
        inline_data: {
          mime_type: imageResult.mimeType,
          data: imageResult.data,
        },
      });
    }

    let lastError: Error | null = null;
    for (const model of GEMINI_CANDIDATE_MODELS) {
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: {
              responseMimeType: 'application/json',
              temperature: 0.1,
            },
          }),
        });

        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as {
            error?: { message?: string };
          };
          throw new Error(
            errJson.error?.message || `Model ${model} returned ${res.status}`
          );
        }

        const data = (await res.json()) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
          }>;
        };
        const candidate = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (candidate) {
          const parsed = parseGeminiJson(candidate);
          return jsonResponse({ ok: true, data: parsed }, 200);
        }
      } catch (err) {
        lastError =
          err instanceof Error ? err : new Error(String(err || 'Model failed'));
      }
    }

    return jsonResponse(
      {
        ok: false,
        fallback: true,
        error: lastError?.message || 'All Gemini candidate models failed.',
      },
      502
    );
  } catch (err) {
    return jsonResponse(
      {
        ok: false,
        error: err instanceof Error ? err.message : 'AI event parsing error',
      },
      500
    );
  }
};
