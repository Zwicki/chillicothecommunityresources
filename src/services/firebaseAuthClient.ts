import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { AuthUser, isSuperUserEmail } from '../types/auth';

const FIREBASE_WEB_API_KEY =
  import.meta.env.VITE_FIREBASE_API_KEY ||
  'AIzaSyB1k6AXdXMpH6O7ohmSIURm6ql1r8ud21I';

const FIREBASE_CONFIG = {
  apiKey: FIREBASE_WEB_API_KEY,
  authDomain: 'gen-lang-client-0262683249.firebaseapp.com',
  projectId: 'gen-lang-client-0262683249',
  storageBucket: 'gen-lang-client-0262683249.firebasestorage.app',
  appId: '1:63873202408:web:5caae2bc3237db1f67315d',
};

function getFirebaseAuthInstance() {
  const app = getApps().length ? getApp() : initializeApp(FIREBASE_CONFIG);
  return getAuth(app);
}

const AUTH_VERIFY_ENDPOINT = '/.netlify/functions/auth-verify';

interface FirebaseRestAuthResponse {
  idToken: string;
  email: string;
  displayName?: string;
  localId: string;
  refreshToken?: string;
}

interface AuthVerifyResponse {
  ok: boolean;
  user?: AuthUser;
  error?: string;
}

function formatFirebaseRestError(rawMessage?: string): string {
  const code = String(rawMessage || '').toUpperCase();
  if (
    code.includes('INVALID_LOGIN_CREDENTIALS') ||
    code.includes('INVALID_PASSWORD') ||
    code.includes('EMAIL_NOT_FOUND')
  ) {
    return 'Invalid email or password.';
  }
  if (code.includes('EMAIL_EXISTS')) {
    return 'An account with this email already exists. Please sign in instead.';
  }
  if (code.includes('WEAK_PASSWORD')) {
    return 'Password must be at least 6 characters.';
  }
  if (code.includes('USER_DISABLED')) {
    return 'This account has been disabled.';
  }
  if (code.includes('TOO_MANY_ATTEMPTS_TRY_LATER')) {
    return 'Too many failed attempts. Please wait a moment and try again.';
  }
  if (code.includes('PASSWORD_LOGIN_DISABLED')) {
    return 'Email/password sign-in is disabled. Please use "Continue with Google" below.';
  }
  if (code.includes('POPUP-CLOSED-BY-USER') || code.includes('CANCELLED-POPUP-REQUEST')) {
    return 'Google sign-in window was closed before completing sign-in.';
  }
  if (code.includes('POPUP-BLOCKED')) {
    return 'Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.';
  }
  return rawMessage || 'Authentication failed. Please try again.';
}

export async function verifySessionToken(
  idToken: string,
  fallbackName?: string
): Promise<AuthUser | null> {
  const cleanToken = String(idToken || '').trim();
  if (!cleanToken) return null;

  // Primary: server-side RS256 verification via Netlify Function
  try {
    const res = await fetch(AUTH_VERIFY_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanToken}`,
      },
      body: JSON.stringify({ idToken: cleanToken }),
    });

    if (res.ok) {
      const data = (await res.json()) as AuthVerifyResponse;
      if (data.ok && data.user) {
        return {
          ...data.user,
          name: data.user.name || fallbackName || data.user.email.split('@')[0],
        };
      }
      return null;
    }

    // Explicitly reject invalid/expired tokens — never fall back on 401/403
    if (res.status === 401 || res.status === 403) {
      return null;
    }
  } catch {
    // Only fall through when Netlify Function endpoint is unreachable (e.g., plain `vite dev`)
  }

  // Fallback for plain `vite dev` without Netlify Functions: Firebase Identity Toolkit lookup
  try {
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_WEB_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: cleanToken }),
      }
    );
    if (!lookupRes.ok) return null;
    const lookupData = (await lookupRes.json()) as {
      users?: Array<{
        localId: string;
        email?: string;
        emailVerified?: boolean;
        displayName?: string;
        photoUrl?: string;
      }>;
    };
    const fbUser = lookupData.users?.[0];
    if (!fbUser || !fbUser.email) return null;

    const cleanEmail = fbUser.email.trim().toLowerCase();
    const emailVerified = Boolean(fbUser.emailVerified);
    const isSuperUser = emailVerified && isSuperUserEmail(cleanEmail);

    return {
      uid: fbUser.localId,
      email: cleanEmail,
      name:
        fbUser.displayName ||
        fallbackName ||
        (isSuperUser ? 'R. Fannin (Super User)' : cleanEmail.split('@')[0]),
      picture: fbUser.photoUrl || undefined,
      emailVerified,
      isSuperUser,
      provider: 'firebase',
    };
  } catch {
    return null;
  }
}

export async function signInWithEmailPassword(
  email: string,
  password: string,
  fallbackName?: string
): Promise<{ user: AuthUser; idToken: string }> {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FIREBASE_WEB_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
        password,
        returnSecureToken: true,
      }),
    }
  );

  const data = (await res.json()) as Partial<FirebaseRestAuthResponse> & {
    error?: { message?: string };
  };
  if (!res.ok || !data.idToken) {
    throw new Error(formatFirebaseRestError(data.error?.message));
  }

  const verifiedUser = await verifySessionToken(
    data.idToken,
    data.displayName || fallbackName
  );
  if (!verifiedUser) {
    throw new Error('Could not verify your session token. Please try again.');
  }

  return { user: verifiedUser, idToken: data.idToken };
}

export async function signUpWithEmailPassword(
  email: string,
  password: string,
  displayName?: string
): Promise<{ user: AuthUser; idToken: string }> {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${FIREBASE_WEB_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
        password,
        returnSecureToken: true,
      }),
    }
  );

  const data = (await res.json()) as Partial<FirebaseRestAuthResponse> & {
    error?: { message?: string };
  };
  if (!res.ok || !data.idToken) {
    throw new Error(formatFirebaseRestError(data.error?.message));
  }

  let activeToken = data.idToken;
  if (displayName && displayName.trim()) {
    try {
      const updateRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:update?key=${FIREBASE_WEB_API_KEY}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            idToken: activeToken,
            displayName: displayName.trim(),
            returnSecureToken: true,
          }),
        }
      );
      if (updateRes.ok) {
        const updateData = (await updateRes.json()) as { idToken?: string };
        if (updateData.idToken) {
          activeToken = updateData.idToken;
        }
      }
    } catch {
      // Non-fatal if displayName update fails
    }
  }

  const verifiedUser = await verifySessionToken(activeToken, displayName?.trim());
  if (!verifiedUser) {
    throw new Error('Could not verify your new account session.');
  }

  return { user: verifiedUser, idToken: activeToken };
}

export async function signInWithGoogleIdToken(
  googleCredential: string,
  requestUri: string
): Promise<{ user: AuthUser; idToken: string }> {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${FIREBASE_WEB_API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        postBody: `id_token=${encodeURIComponent(
          googleCredential
        )}&providerId=google.com`,
        requestUri,
        returnIdpCredential: true,
        returnSecureToken: true,
      }),
    }
  );

  const data = (await res.json()) as Partial<FirebaseRestAuthResponse> & {
    error?: { message?: string };
  };
  if (!res.ok || !data.idToken) {
    throw new Error(formatFirebaseRestError(data.error?.message));
  }

  const verifiedUser = await verifySessionToken(data.idToken, data.displayName);
  if (!verifiedUser) {
    throw new Error('Google sign-in token verification failed.');
  }

  return {
    user: { ...verifiedUser, provider: 'google' },
    idToken: data.idToken,
  };
}

export async function signInWithGooglePopup(): Promise<{
  user: AuthUser;
  idToken: string;
}> {
  const auth = getFirebaseAuthInstance();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  let idToken = '';
  let displayName: string | undefined;
  try {
    const result = await signInWithPopup(auth, provider);
    idToken = await result.user.getIdToken();
    displayName = result.user.displayName || undefined;
  } catch (err: any) {
    throw new Error(formatFirebaseRestError(err?.code || err?.message));
  }

  const verifiedUser = await verifySessionToken(idToken, displayName);
  if (!verifiedUser) {
    throw new Error('Google sign-in token verification failed.');
  }

  return {
    user: { ...verifiedUser, provider: 'google' },
    idToken,
  };
}
