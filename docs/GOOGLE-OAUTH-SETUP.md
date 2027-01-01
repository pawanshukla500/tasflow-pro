# Google Sign-In & Multi-User Gmail OAuth 2.0 Setup

TaskFlow Pro supports **two built-in Google OAuth capabilities** so any user can sign in with Google and connect their own Gmail & Google Calendar accounts securely:

1. **Sign in with Google (Login Page)** — via Firebase Authentication (`GoogleAuthProvider`) bridged to Supabase Postgres RLS (`supabase/functions/firebase-auth`).
2. **Per-User Gmail & Calendar OAuth 2.0** — via `supabase/functions/google-oauth-start` + `google-oauth-callback` + `email-sync` + `email-send-reply`. Each user authorizes their own Gmail account; tokens are encrypted with **AES-256-GCM** server-side and isolated per `auth.uid()` via Postgres Row-Level Security (RLS).

---

## Part 1: Enable "Sign in with Google" on Login (Firebase Auth)

1. Open [Firebase Console](https://console.firebase.google.com/) → your project → **Authentication** → **Sign-in method**.
2. Click **Add new provider** → **Google** → toggle **Enable** → set support email → **Save**.
3. Go to **Authentication** → **Settings** → **Authorized domains** and ensure both are listed:
   - `localhost` (for local testing on `http://localhost:8080`)
   - `task.youthnic.shop` (production)
4. Existing org employees whose work email matches their Google email sign in with 1 click. Brand-new Google users are guided automatically to a 1-step **Create Workspace** screen right inside the Huly Login card.

---

## Part 2: Enable Any-User Gmail & Calendar OAuth 2.0 (Google Cloud Console)

1. Open [Google Cloud Console](https://console.cloud.google.com/) → **APIs & Services** → **Library**:
   - Enable **Gmail API**
   - Enable **Google Calendar API**
2. Go to **APIs & Services** → **OAuth consent screen**:
   - Choose **External** (so *any* Gmail or Google Workspace user can connect, not just one domain).
   - Fill in App name (`TaskFlow Pro`), User support email, and Authorized domain (`youthnic.shop`).
   - Add Scopes:
     - `openid`
     - `email`
     - `profile`
     - `https://www.googleapis.com/auth/gmail.readonly`
     - `https://www.googleapis.com/auth/gmail.modify`
     - `https://www.googleapis.com/auth/gmail.send`
     - `https://www.googleapis.com/auth/calendar.readonly`
   - While in **Testing** mode, add test Gmail emails under **Test users** (or click **Publish App** + submit Google verification for public multi-tenant rollout).
3. Go to **APIs & Services** → **Credentials** → **Create Credentials** → **OAuth client ID**:
   - Application type: **Web application**
   - Authorized JavaScript origins:
     - `https://task.youthnic.shop`
     - `http://localhost:8080`
   - Authorized redirect URIs (either works — branded recommended):
     - `https://task.youthnic.shop/api/google/oauth/callback`
     - `https://nekdjoquirhecmejuoba.supabase.co/functions/v1/google-oauth-callback`
4. Copy the generated **Client ID** and **Client Secret**.

---

## Part 3: Set Supabase Edge Function Secrets & Deploy

Run once (after approving deployment):

```powershell
# Generate a cryptographically secure 32-byte encryption key for AES-256-GCM token storage
$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$rng.Dispose()
$encKey = -join ($bytes | ForEach-Object { '{0:x2}' -f $_ })

npx supabase secrets set `
  GOOGLE_OAUTH_CLIENT_ID="YOUR_CLIENT_ID.apps.googleusercontent.com" `
  GOOGLE_OAUTH_CLIENT_SECRET="YOUR_CLIENT_SECRET" `
  GOOGLE_OAUTH_REDIRECT_URI="https://nekdjoquirhecmejuoba.supabase.co/functions/v1/google-oauth-callback" `
  GOOGLE_TOKEN_ENCRYPTION_KEY="$encKey" `
  APP_URL="https://task.youthnic.shop"

npx supabase db push
npx supabase functions deploy google-oauth-start google-oauth-callback email-sync email-send-reply email-account-connect firebase-auth
```

---

## Security Architecture (Why Any User Can Safely Connect)

- **CSRF Protection:** `google-oauth-start` writes a single-use 24-byte random `state` bound to `user_id` + `expires_at` (10 min TTL) in `public.google_oauth_states` and deletes it immediately on callback.
- **Open-Redirect Protection:** `safe-redirect.ts` restricts post-OAuth redirects strictly to `APP_URL`, `http://localhost:8080`, `http://127.0.0.1:8080`, or `ALLOWED_REDIRECT_ORIGINS`.
- **At-Rest Encryption:** Access and refresh tokens are encrypted with WebCrypto `AES-GCM` (random 12-byte IV per token) before storing in `user_email_accounts` and `user_google_connections`. Tokens are never returned to the browser.
- **Row-Level Isolation:** `user_email_accounts` and `inbox_emails` enforce `USING (auth.uid() = user_id)` so teammates and admins cannot read another user's private synced emails.
