import crypto from 'node:crypto';

const FIREBASE_PROJECT_ID = 'gen-lang-client-0262683249';
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const SUPER_USER_EMAILS = ['rfannin25@gmail.com'];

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
  name?: string;
  picture?: string;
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

export default async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: JSON_HEADERS });
  }

  if (req.method !== 'POST') {
    return new Response(
      JSON.stringify({ ok: false, error: 'Method not allowed' }),
      { status: 405, headers: JSON_HEADERS }
    );
  }

  try {
    let token = '';
    const authHeader = req.headers.get('authorization') || '';
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    if (bearerMatch) {
      token = bearerMatch[1].trim();
    }

    if (!token) {
      const body = (await req.json().catch(() => ({}))) as {
        idToken?: string;
      };
      token = String(body?.idToken || '').trim();
    }

    if (!token) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Missing Firebase ID token.' }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const claims = await verifyFirebaseIdToken(token);
    if (!claims) {
      return new Response(
        JSON.stringify({
          ok: false,
          error: 'Invalid or expired Firebase ID token.',
        }),
        { status: 401, headers: JSON_HEADERS }
      );
    }

    const email = String(claims.email || '')
      .trim()
      .toLowerCase();
    const emailVerified = claims.email_verified === true;
    const isSuperUser =
      emailVerified && Boolean(email) && SUPER_USER_EMAILS.includes(email);

    const displayName =
      claims.name ||
      (isSuperUser
        ? 'R. Fannin (Super User)'
        : email
        ? email.split('@')[0]
        : 'Community Organizer');

    return new Response(
      JSON.stringify({
        ok: true,
        user: {
          uid: claims.sub,
          email,
          name: displayName,
          picture: claims.picture || undefined,
          emailVerified,
          isSuperUser,
          provider: 'firebase',
        },
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : 'Auth verification error',
      }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
};
