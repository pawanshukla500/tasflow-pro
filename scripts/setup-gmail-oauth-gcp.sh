#!/usr/bin/env bash
# TaskFlow Pro — Safe, least-privilege GCP setup for Gmail OAuth 2.0 + Real-Time Pub/Sub Push
# Run in Google Cloud Shell for project: robust-solution-425310-t9
#
# Safety guarantees:
#   - Only enables 3 free/free-tier APIs: Gmail API, Google Calendar API, Cloud Pub/Sub API.
#   - Never modifies existing Cloud Run, Cloud Build, Artifact Registry, Billing, or project IAM roles.
#   - Grants `roles/pubsub.publisher` ONLY to `gmail-api-push@system.gserviceaccount.com` on a single topic.
#   - Generates strong 32-byte random secrets locally and prints instructions without committing anything.

set -euo pipefail

PROJECT_ID="${PROJECT_ID:-robust-solution-425310-t9}"
APP_URL="${APP_URL:-https://task.youthnic.shop}"
TOPIC_ID="${TOPIC_ID:-taskflow-gmail-push}"
SUBSCRIPTION_ID="${SUBSCRIPTION_ID:-taskflow-gmail-push-sub}"
TOPIC_FULL="projects/${PROJECT_ID}/topics/${TOPIC_ID}"

echo "==> Configuring project: ${PROJECT_ID}"
gcloud config set project "${PROJECT_ID}"

echo "==> 1. Enabling Gmail API, Google Calendar API, and Cloud Pub/Sub API (safe, idempotent)..."
gcloud services enable \
  gmail.googleapis.com \
  calendar-json.googleapis.com \
  pubsub.googleapis.com \
  --project="${PROJECT_ID}"

echo "==> 2. Creating Pub/Sub topic '${TOPIC_ID}' for real-time Gmail push notifications..."
if gcloud pubsub topics describe "${TOPIC_ID}" --project="${PROJECT_ID}" >/dev/null 2>&1; then
  echo "    Topic ${TOPIC_ID} already exists."
else
  gcloud pubsub topics create "${TOPIC_ID}" --project="${PROJECT_ID}"
fi

echo "==> 3. Granting least-privilege publisher role to Google's Gmail Push service account on ONLY this topic..."
gcloud pubsub topics add-iam-policy-binding "${TOPIC_ID}" \
  --project="${PROJECT_ID}" \
  --member="serviceAccount:gmail-api-push@system.gserviceaccount.com" \
  --role="roles/pubsub.publisher" \
  --quiet >/dev/null

echo "==> 4. Configuring authenticated Pub/Sub push subscription '${SUBSCRIPTION_ID}' (idempotent)..."
SUB_EXISTS=0
if gcloud pubsub subscriptions describe "${SUBSCRIPTION_ID}" --project="${PROJECT_ID}" >/dev/null 2>&1; then
  SUB_EXISTS=1
fi

WEBHOOK_SECRET_PRINTED=""
if [[ "${SUB_EXISTS}" -eq 1 && -z "${GOOGLE_GMAIL_WEBHOOK_SECRET:-}" && "${ROTATE_WEBHOOK_SECRET:-0}" != "1" ]]; then
  echo "    Subscription '${SUBSCRIPTION_ID}' already exists — preserving existing push endpoint & webhook secret."
  echo "    (Pass GOOGLE_GMAIL_WEBHOOK_SECRET=<existing> or ROTATE_WEBHOOK_SECRET=1 only if intentionally rotating.)"
else
  WEBHOOK_SECRET="${GOOGLE_GMAIL_WEBHOOK_SECRET:-$(openssl rand -hex 32)}"
  WEBHOOK_SECRET_PRINTED="${WEBHOOK_SECRET}"
  PUSH_ENDPOINT="${APP_URL%/}/api/google/gmail/webhook?token=${WEBHOOK_SECRET}"
  if [[ "${SUB_EXISTS}" -eq 1 ]]; then
    gcloud pubsub subscriptions modify-push-config "${SUBSCRIPTION_ID}" \
      --project="${PROJECT_ID}" \
      --push-endpoint="${PUSH_ENDPOINT}"
  else
    gcloud pubsub subscriptions create "${SUBSCRIPTION_ID}" \
      --project="${PROJECT_ID}" \
      --topic="${TOPIC_ID}" \
      --push-endpoint="${PUSH_ENDPOINT}" \
      --ack-deadline=30 \
      --min-retry-delay=15s \
      --max-retry-delay=300s \
      --message-retention-duration=1d
  fi
fi

# Never silently rotate GOOGLE_TOKEN_ENCRYPTION_KEY on re-run: changing it would prevent
# decrypting previously stored OAuth tokens. Only generate when first provisioning.
TOKEN_ENC_KEY_NOTE="<keep existing GOOGLE_TOKEN_ENCRYPTION_KEY if already set; NEVER overwrite once users connect>"
if [[ "${SUB_EXISTS}" -eq 0 && -z "${GOOGLE_TOKEN_ENCRYPTION_KEY:-}" ]]; then
  TOKEN_ENC_KEY_NOTE="$(openssl rand -hex 32)  # FIRST-TIME SETUP ONLY — do not rotate after users connect"
elif [[ -n "${GOOGLE_TOKEN_ENCRYPTION_KEY:-}" ]]; then
  TOKEN_ENC_KEY_NOTE="<using your existing GOOGLE_TOKEN_ENCRYPTION_KEY from env>"
fi

echo ""
echo "========================================================================"
echo " GCP Project '${PROJECT_ID}' Gmail + Pub/Sub Push setup complete!"
echo "========================================================================"
echo ""
echo "NEXT STEP A — Configure Google Auth Platform (Branding + Web OAuth Client):"
echo "  1. Open: https://console.cloud.google.com/auth/branding?project=${PROJECT_ID}"
echo "     - App name:          TaskFlow Pro"
echo "     - App logo:          Upload https://task.youthnic.shop/taskflow-oauth-logo.png (120x120 PNG)"
echo "     - Authorized domain: youthnic.shop"
echo "     - Home page:         https://task.youthnic.shop/about"
echo "     - Privacy policy:    https://task.youthnic.shop/privacy"
echo "     - Terms of service:  https://task.youthnic.shop/terms"
echo "  2. Open: https://console.cloud.google.com/auth/audience?project=${PROJECT_ID}"
echo "     - Choose External (and Publish App once ready for any Gmail user globally)"
echo "  3. Open: https://console.cloud.google.com/auth/scopes?project=${PROJECT_ID}"
echo "     - Add: openid, email, profile, gmail.readonly, gmail.modify, gmail.send, calendar.readonly"
echo "  4. Open: https://console.cloud.google.com/auth/clients/create?project=${PROJECT_ID}"
echo "     - Application type:           Web application"
echo "     - Name:                       TaskFlow Pro Web"
echo "     - Authorized JS origins:      https://task.youthnic.shop"
echo "                                   http://localhost:8080"
echo "     - Authorized redirect URIs:   https://task.youthnic.shop/api/google/oauth/callback"
echo "                                   https://nekdjoquirhecmejuoba.supabase.co/functions/v1/google-oauth-callback"
echo ""
echo "NEXT STEP B — Save these secrets in GitHub Repo Settings -> Secrets -> Actions"
echo "              (or Supabase Edge Function Secrets — NEVER commit them to git):"
echo "  GOOGLE_OAUTH_CLIENT_ID        = <paste from Step A.4>"
echo "  GOOGLE_OAUTH_CLIENT_SECRET    = <paste from Step A.4>"
echo "  GOOGLE_OAUTH_REDIRECT_URI     = https://task.youthnic.shop/api/google/oauth/callback"
echo "  GOOGLE_GMAIL_PUBSUB_TOPIC     = ${TOPIC_FULL}"
if [[ -n "${WEBHOOK_SECRET_PRINTED}" ]]; then
  echo "  GOOGLE_GMAIL_WEBHOOK_SECRET   = ${WEBHOOK_SECRET_PRINTED}"
else
  echo "  GOOGLE_GMAIL_WEBHOOK_SECRET   = <unchanged — existing secret kept>"
fi
echo "  GOOGLE_TOKEN_ENCRYPTION_KEY   = ${TOKEN_ENC_KEY_NOTE}"
echo "========================================================================"
