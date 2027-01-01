import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut as firebaseSignOut,
  updateProfile,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  onAuthStateChanged,
  getAuth,
  initializeAuth,
  inMemoryPersistence,
  browserPopupRedirectResolver,
  type Auth,
  type User as FirebaseUser,
} from "firebase/auth";
import { getApps, initializeApp } from "firebase/app";
import { env } from "@/lib/env";
import { getFirebaseAuth } from "./client";

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

export async function firebaseSignIn(email: string, password: string): Promise<FirebaseUser> {
  const a = getFirebaseAuth();
  if (!a) throw new Error("Firebase Auth is not configured. Check VITE_FIREBASE_* in .env");
  const cred = await signInWithEmailAndPassword(a, normalizeEmail(email), password);
  return cred.user;
}

/**
 * Sign in with any Google / Gmail account via Firebase Auth GoogleAuthProvider.
 * Falls back to redirect flow automatically if the browser blocks popups.
 */
export async function firebaseSignInWithGoogle(options?: {
  loginHint?: string;
}): Promise<FirebaseUser | null> {
  const a = getFirebaseAuth();
  if (!a) throw new Error("Firebase Auth is not configured. Check VITE_FIREBASE_* in .env");
  const provider = new GoogleAuthProvider();
  provider.addScope("email");
  provider.addScope("profile");
  provider.setCustomParameters({
    prompt: "select_account",
    ...(options?.loginHint ? { login_hint: options.loginHint } : {}),
  });
  try {
    const cred = await signInWithPopup(a, provider);
    return cred.user;
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === "auth/popup-blocked") {
      await signInWithRedirect(a, provider);
      return null;
    }
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
      throw new Error("Google sign-in was cancelled before completing.");
    }
    if (code === "auth/operation-not-allowed") {
      throw new Error(
        "Google Sign-In is disabled in Firebase Console. Enable Google under Authentication > Sign-in method.",
      );
    }
    if (code === "auth/unauthorized-domain") {
      throw new Error(
        `Domain "${window.location.hostname}" is not authorized in Firebase Auth > Settings > Authorized domains.`,
      );
    }
    throw err;
  }
}

/** Complete a redirect-based Google sign-in if returning from signInWithRedirect. */
export async function consumeFirebaseGoogleRedirectResult(): Promise<FirebaseUser | null> {
  const a = getFirebaseAuth();
  if (!a) return null;
  try {
    const result = await getRedirectResult(a);
    return result?.user ?? null;
  } catch {
    return null;
  }
}

export async function firebaseSignUp(email: string, password: string, displayName: string): Promise<FirebaseUser> {
  const a = getFirebaseAuth();
  if (!a) throw new Error("Firebase Auth is not configured. Check VITE_FIREBASE_* in .env");
  const cred = await createUserWithEmailAndPassword(a, normalizeEmail(email), password);
  if (displayName) await updateProfile(cred.user, { displayName });
  return cred.user;
}

/** Create account or sign in if email already exists (fresh org registration). */
export async function firebaseSignUpOrSignIn(
  email: string,
  password: string,
  displayName: string,
): Promise<{ user: FirebaseUser; created: boolean }> {
  try {
    const user = await firebaseSignUp(email, password, displayName);
    return { user, created: true };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === "auth/email-already-in-use") {
      const user = await firebaseSignIn(email, password);
      if (displayName && user.displayName !== displayName) {
        await updateProfile(user, { displayName });
      }
      return { user, created: false };
    }
    throw err;
  }
}

/** @deprecated Do not use — sends Firebase plain-text email. Use `@/lib/passwordReset` (Resend) instead. */
export async function firebaseResetPassword(_email: string, _continueUrl?: string): Promise<void> {
  throw new Error(
    "Firebase email is disabled. Use Forgot password on Login or Team → Send reset (delivers via Resend).",
  );
}

/** Change the signed-in user's password. Reauthenticates with the current password first. */
export async function firebaseChangePassword(currentPassword: string, newPassword: string): Promise<void> {
  const a = getFirebaseAuth();
  const user = a?.currentUser;
  if (!user?.email) throw new Error("You must be signed in to change your password");
  const credential = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, credential);
  await updatePassword(user, newPassword);
}

export async function firebaseSignOutUser(): Promise<void> {
  const a = getFirebaseAuth();
  if (a) await firebaseSignOut(a);
}

export function subscribeFirebaseAuth(cb: (user: FirebaseUser | null) => void): () => void {
  const a = getFirebaseAuth();
  if (!a) {
    cb(null);
    return () => {};
  }
  return onAuthStateChanged(a, cb);
}

export async function getFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  const a = getFirebaseAuth();
  const user = a?.currentUser;
  if (!user) return null;
  return user.getIdToken(forceRefresh);
}

export function isFirebaseAuthError(err: unknown, code: string): boolean {
  return (err as { code?: string })?.code === code;
}

const GMAIL_CONNECT_APP_NAME = "taskflow-gmail-connect";

let cachedGmailSecondaryAuth: Auth | null = null;

/**
 * Synchronously obtain (or initialize) an isolated, in-memory Firebase Auth instance
 * dedicated to Gmail OAuth popups. Keeping initialization strictly synchronous guarantees
 * `signInWithPopup` executes inside the original browser click gesture without popup blocking.
 */
function getOrCreateGmailPopupAuth(): Auth {
  if (cachedGmailSecondaryAuth) return cachedGmailSecondaryAuth;
  if (!env.firebase.apiKey || !env.firebase.projectId) {
    throw new Error("Google sign-in is not configured on this workspace.");
  }

  const secondaryApp =
    getApps().find((a) => a.name === GMAIL_CONNECT_APP_NAME) ??
    initializeApp(
      {
        apiKey: env.firebase.apiKey,
        authDomain: env.firebase.authDomain,
        projectId: env.firebase.projectId,
        storageBucket: env.firebase.storageBucket,
        messagingSenderId: env.firebase.messagingSenderId,
        appId: env.firebase.appId,
      },
      GMAIL_CONNECT_APP_NAME,
    );

  try {
    cachedGmailSecondaryAuth = initializeAuth(secondaryApp, {
      persistence: inMemoryPersistence,
      ...(typeof browserPopupRedirectResolver === "function"
        ? { popupRedirectResolver: browserPopupRedirectResolver }
        : {}),
    });
  } catch {
    // Already initialized earlier in this JS runtime (e.g., HMR or repeated call).
    cachedGmailSecondaryAuth = getAuth(secondaryApp);
  }
  return cachedGmailSecondaryAuth;
}

/** Pre-initialize the isolated Gmail popup Auth instance ahead of a user click. */
export function prewarmGmailPopupAuth(): void {
  if (!env.firebase.apiKey || !env.firebase.projectId) return;
  try {
    getOrCreateGmailPopupAuth();
  } catch {
    /* non-fatal; retried on click */
  }
}

/**
 * Request a Google Gmail OAuth access token via an isolated, in-memory Firebase secondary app
 * so ANY user can connect ANY Gmail/Google Workspace mailbox in 1 click without altering
 * their signed-in TaskFlow Pro session or triggering browser popup blockers.
 */
export async function firebaseRequestGmailAccessToken(options?: {
  loginHint?: string;
  isReconnect?: boolean;
}): Promise<{ accessToken: string; email: string; displayName: string }> {
  const secondaryAuth = getOrCreateGmailPopupAuth();

  const provider = new GoogleAuthProvider();
  provider.addScope("email");
  provider.addScope("profile");
  provider.addScope("https://www.googleapis.com/auth/gmail.readonly");
  provider.addScope("https://www.googleapis.com/auth/gmail.modify");
  provider.addScope("https://www.googleapis.com/auth/gmail.send");
  provider.setCustomParameters({
    prompt: options?.isReconnect && options?.loginHint ? "consent" : "select_account consent",
    ...(options?.loginHint ? { login_hint: options.loginHint } : {}),
  });

  try {
    const result = await signInWithPopup(secondaryAuth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken;
    const email = result.user.email?.trim().toLowerCase() || "";
    const displayName = result.user.displayName?.trim() || email;
    if (!accessToken) {
      throw new Error("Google did not return a Gmail access token. Please try again and approve Gmail access.");
    }
    return { accessToken, email, displayName };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
      throw new Error("Google authorization was cancelled before completing.");
    }
    if (code === "auth/popup-blocked") {
      throw new Error(
        "Browser blocked the Google sign-in popup. Allow popups for this site and click Connect Gmail again.",
      );
    }
    if (code === "auth/operation-not-allowed") {
      throw new Error(
        "Google Sign-In is not enabled in Firebase Authentication. Enable Google in Firebase Console or use Gmail App Password.",
      );
    }
    if (code === "auth/unauthorized-domain") {
      throw new Error(
        `Domain "${window.location.hostname}" is not authorized in Firebase Auth > Settings > Authorized domains.`,
      );
    }
    throw err;
  } finally {
    await firebaseSignOut(secondaryAuth).catch(() => {});
  }
}
