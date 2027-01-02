# Google Cloud Console Setup — Any-User Gmail OAuth 2.0 & Real-Time Push (`robust-solution-425310-t9`)

This guide configures **TaskFlow Pro** in Google Cloud project **`robust-solution-425310-t9`** so **any logged-in user** (personal `@gmail.com` or Google Workspace domain) can securely connect their Gmail account with **TaskFlow Pro's name and logo**, schedule tasks from emails, and reply in-thread inside the app.

---

## Safety & Billing Guarantees for `robust-solution-425310-t9`

- **Zero impact on existing Cloud Run / Cloud Build / Artifact Registry services:** Only enables 3 APIs and creates 1 isolated Pub/Sub topic + push subscription.
- **No billing surprise:** Gmail API and Google Calendar API are **$0/month (free)**, and Cloud Pub/Sub includes **10 GB/month always-free**.
- **Zero project-wide IAM grants:** Only `gmail-api-push@system.gserviceaccount.com` receives `roles/pubsub.publisher` scoped strictly to the single `taskflow-gmail-push` topic.
- **Zero secret leaks:** Client Secret, Webhook Secret, and AES-256-GCM Encryption Key live only in GitHub Actions Secrets / Supabase Edge Secrets — never in git or client bundles.

---

## Step 1: Run the Safe Cloud Shell Script (Enables APIs + Creates Real-Time Pub/Sub Subscription)

Open **Cloud Shell** in Google Cloud Console (`project=robust-solution-425310-t9`) and run:

```bash
bash scripts/setup-gmail-oauth-gcp.sh
```

*(Or copy-paste `scripts/setup-gmail-oauth-gcp.sh` directly into Cloud Shell.)*

This automatically:
1. Enables `gmail.googleapis.com`, `calendar-json.googleapis.com`, and `pubsub.googleapis.com`.
2. Creates topic `projects/robust-solution-425310-t9/topics/taskflow-gmail-push`.
3. Grants `gmail-api-push@system.gserviceaccount.com` `roles/pubsub.publisher` on that topic only.
4. Creates authenticated push subscription `taskflow-gmail-push-sub` pointing to `https://task.youthnic.shop/api/google/gmail/webhook?token=<generated-256-bit-secret>`.
5. Generates a 256-bit `GOOGLE_TOKEN_ENCRYPTION_KEY`.

---

## Step 2: Configure Google Auth Platform Branding (TaskFlow Pro Name & Logo)

1. Open **Google Auth Platform → Branding**:
   `https://console.cloud.google.com/auth/branding?project=robust-solution-425310-t9`
2. Fill in:
   - **App name:** `TaskFlow Pro`
   - **User support email:** your support/admin email (e.g. `support@youthnic.shop` or your GCP owner email)
   - **App logo:** upload the official 120×120 PNG from `public/taskflow-oauth-logo.png` (also hosted at `https://task.youthnic.shop/taskflow-oauth-logo.png`)
   - **Application home page:** `https://task.youthnic.shop/about`
   - **Application privacy policy link:** `https://task.youthnic.shop/privacy`
   - **Application terms of service link:** `https://task.youthnic.shop/terms`
   - **Authorized domain:** `youthnic.shop`
   - **Developer contact email:** your admin email
3. Save.

---

## Step 3: Set Audience & Scopes

1. Open **Google Auth Platform → Audience**:
   `https://console.cloud.google.com/auth/audience?project=robust-solution-425310-t9`
   - Choose **External** (so any Gmail or Google Workspace user can connect).
   - While in **Testing** mode, add your team's Gmail addresses under **Test users** to test immediately.
   - When ready for any external Gmail user worldwide without listing them as test users, click **Publish App** and complete Google's verification review (using `/about`, `/privacy`, and `/terms`).
2. Open **Google Auth Platform → Data Access (Scopes)**:
   `https://console.cloud.google.com/auth/scopes?project=robust-solution-425310-t9`
   - Add:
     - `openid`
     - `email`
     - `profile`
     - `https://www.googleapis.com/auth/gmail.readonly`
     - `https://www.googleapis.com/auth/gmail.modify`
     - `https://www.googleapis.com/auth/gmail.send`
     - `https://www.googleapis.com/auth/calendar.readonly` (optional, for Calendar sync)

---

## Step 4: Create Web OAuth 2.0 Client

1. Open **Google Auth Platform → Clients → Create client**:
   `https://console.cloud.google.com/auth/clients/create?project=robust-solution-425310-t9`
2. Configure:
   - **Application type:** `Web application`
   - **Name:** `TaskFlow Pro Web`
   - **Authorized JavaScript origins:**
     - `https://task.youthnic.shop`
     - `http://localhost:8080`
   - **Authorized redirect URIs:**
     - `https://task.youthnic.shop/api/google/oauth/callback`
     - `https://nekdjoquirhecmejuoba.supabase.co/functions/v1/google-oauth-callback`
3. Copy the generated **Client ID** and **Client Secret**.

---

## Step 5: Save Secrets Safely (GitHub Actions Secrets)

In GitHub → **Repository Settings → Secrets and variables → Actions → New repository secret**, add:

| Secret Name | Value |
| --- | --- |
| `GOOGLE_OAUTH_CLIENT_ID` | Web Client ID from Step 4 |
| `GOOGLE_OAUTH_CLIENT_SECRET` | Web Client Secret from Step 4 |
| `GOOGLE_OAUTH_REDIRECT_URI` | `https://task.youthnic.shop/api/google/oauth/callback` |
| `GOOGLE_TOKEN_ENCRYPTION_KEY` | Generated 64-char hex key from Step 1 |
| `GOOGLE_GMAIL_PUBSUB_TOPIC` | `projects/robust-solution-425310-t9/topics/taskflow-gmail-push` |
| `GOOGLE_GMAIL_WEBHOOK_SECRET` | Generated 64-char hex token from Step 1 |

Then trigger **Actions → Deploy → Run workflow** (on `main`). `scripts/deploy-supabase.sh` automatically syncs all 6 secrets to Supabase Edge Functions.

---

## Security Architecture

- **OAuth 2.0 + PKCE (RFC 7636 S256):** Every authorization request generates a fresh 48-byte CSPRNG `code_verifier` + SHA-256 `code_challenge`, paired with an atomic single-use `state` token (`DELETE ... RETURNING`) with 10-minute TTL.
- **Open-Redirect Protection:** `safe-redirect.ts` restricts post-OAuth redirects strictly to `APP_URL`, localhost dev origins, or `ALLOWED_REDIRECT_ORIGINS`.
- **Encrypted At Rest + Column-Scoped RLS:** Access & refresh tokens are AES-256-GCM encrypted server-side before storage; column-scoped `GRANT SELECT` blocks browsers from querying any `*_ciphertext` column, and RLS (`auth.uid() = user_id`) isolates every user's mailbox privately.
- **Authenticated Push Webhook:** `gmail-push-webhook` fails closed (`401`) unless verified via constant-time SHA-256 `GOOGLE_GMAIL_WEBHOOK_SECRET` or a Google-signed Pub/Sub OIDC JWT verified against Google's JWKS.
