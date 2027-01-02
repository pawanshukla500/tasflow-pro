#!/usr/bin/env bash
# TaskFlow Pro — deploy Supabase backend (migrations + edge functions) from Cloud Shell
# or any CI environment without interactive `supabase login`.
#
# Required env:
#   SUPABASE_ACCESS_TOKEN  — from https://supabase.com/dashboard/account/tokens
# Optional:
#   SUPABASE_DB_PASSWORD   — needed for `db push` (Dashboard → Database → password)
#   PROJECT_REF            — defaults to nekdjoquirhecmejuoba

set -euo pipefail

PROJECT_REF="${PROJECT_REF:-nekdjoquirhecmejuoba}"
REPO_DIR="${REPO_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
SUPABASE_CLI="npx --yes supabase@2.106.0"

if [[ -z "${SUPABASE_ACCESS_TOKEN:-}" ]]; then
  echo "ERROR: SUPABASE_ACCESS_TOKEN is not set." >&2
  echo "" >&2
  echo "Cloud Shell (one-time setup):" >&2
  echo "  1. Open https://supabase.com/dashboard/account/tokens" >&2
  echo "  2. Create a token, then run:" >&2
  echo "     export SUPABASE_ACCESS_TOKEN='sbp_...'" >&2
  echo "     export SUPABASE_DB_PASSWORD='your-db-password'" >&2
  echo "     bash scripts/deploy-supabase.sh" >&2
  echo "" >&2
  echo "For GitHub Actions, add SUPABASE_ACCESS_TOKEN and SUPABASE_DB_PASSWORD as repo secrets." >&2
  exit 1
fi

export SUPABASE_ACCESS_TOKEN

# URL-encode DB password for the pooler connection string ($, @, etc.).
urlencode() {
  local s="$1" out="" c hex i
  for ((i = 0; i < ${#s}; i++)); do
    c="${s:i:1}"
    case "$c" in
      [a-zA-Z0-9.~_-]) out+="$c" ;;
      *) printf -v hex '%%%02X' "'$c"; out+="$hex" ;;
    esac
  done
  printf '%s' "$out"
}

cd "$REPO_DIR"

echo "==> Linking Supabase project $PROJECT_REF..."
$SUPABASE_CLI link --project-ref "$PROJECT_REF"

DB_PUSH_OK=1
if [[ -n "${SUPABASE_DB_PASSWORD:-}" ]]; then
  echo "==> Applying database migrations..."
  ENCODED_PW="$(urlencode "$SUPABASE_DB_PASSWORD")"
  export SUPABASE_DB_URL="postgresql://postgres.${PROJECT_REF}:${ENCODED_PW}@aws-1-ap-northeast-2.pooler.supabase.com:5432/postgres"

  # Remote-only migration versions that block `db push` (not present in this repo).
  # Mark them reverted so pending local migrations can apply.
  ORPHAN_REMOTE_MIGRATIONS=(
    20260613072959
    20260613085540
    20260613085627
    20260619103203
    20260622143347
    20260713070615
    20260713071104
    # Same SQL as the local 20260906*/20260909180000 files, applied from the dashboard
    # under these versions. They are not in the repo, so they block db push.
    20260906075308
    20260906080146
    20260906093021
    20260906093647
    20260906094422
    20260906135409
    20260909163215
    # Additional dashboard-applied remote versions that blocked `db push`
    20261020145648
    20261021073148
    20261021083922
  )
  echo "==> Repairing known orphan remote migration history (if present)..."
  $SUPABASE_CLI migration repair --status reverted "${ORPHAN_REMOTE_MIGRATIONS[@]}" --yes 2>/dev/null \
    || echo "    (repair skipped or already clean — continuing)"

  # Local versions whose SQL is already on remote (applied under orphan/dashboard history,
  # or renamed duplicate of an existing version). Mark applied so `db push` can proceed.
  PREAPPLIED_LOCAL_MIGRATIONS=(
    20260614120100
    20260615120000
    20260616120000
    20260617120000
    20260622120000
    20260623120000
    20260720140000
    20260729150000
    20260729170000
    20260906120000
    20260906130000
    20260906140000
    20260906150000
    20260906160000
    20260906180000
    20260909180000
  )
  echo "==> Marking already-applied local migrations in remote history..."
  $SUPABASE_CLI migration repair --status applied "${PREAPPLIED_LOCAL_MIGRATIONS[@]}" --yes 2>/dev/null \
    || echo "    (pre-applied repair skipped — continuing)"

  if $SUPABASE_CLI db push --include-all --yes; then
    echo "==> Migrations applied."
  else
    DB_PUSH_OK=0
    echo "WARNING: db push failed (migration history drift?). Applying idempotent mail/MCP migrations directly." >&2
    for mig in \
      "20261231120000_email_inbox_and_accounts.sql" \
      "20261231140000_huly_tracker_and_mcp_oauth.sql" \
      "20270101120000_universal_mail_providers_and_rules.sql" \
      "20270101140000_reconcile_mcp_oauth_schema.sql" \
      "20270101180000_github_pr_links_and_daily_backups.sql" \
      "20270102090000_gmail_connect_hardening_and_bg_sync.sql" \
      "20270102140000_google_oauth_pkce_and_gmail_watch.sql"; do
      if [[ -f "$REPO_DIR/supabase/migrations/$mig" ]]; then
        echo "  - Applying $mig via db query..."
        $SUPABASE_CLI db query --db-url "$SUPABASE_DB_URL" -f "$REPO_DIR/supabase/migrations/$mig" \
          || echo "    WARNING: $mig direct apply returned non-zero (continuing)" >&2
      fi
    done
  fi

  # Belt-and-suspenders: always set digest Mon–Sat 09:30 IST + Friday leadership cron (idempotent).
  echo "==> Ensuring email report crons (Mon–Sat 09:30 IST digest + Friday leadership)..."
  if $SUPABASE_CLI db query --db-url "$SUPABASE_DB_URL" -f "$REPO_DIR/scripts/fix-email-crons.sql"; then
    echo "==> Email crons ensured."
    $SUPABASE_CLI db query --db-url "$SUPABASE_DB_URL" \
      "SELECT jobname, schedule, active FROM cron.job WHERE jobname IN ('send-daily-digest','send-admin-daily-overview','send-department-daily-summary','send-weekly-pending-report','send-monthly-report','process-email-queue') ORDER BY jobname;" \
      || true
    $SUPABASE_CLI migration repair --status applied \
      20260730090000 \
      20260730110000 \
      20260731093000 \
      --yes 2>/dev/null \
      || true
  else
    echo "WARNING: could not run scripts/fix-email-crons.sql — run it in the SQL Editor." >&2
    DB_PUSH_OK=0
  fi
else
  echo "==> Skipping db push (SUPABASE_DB_PASSWORD not set)."
fi

# Branding + app URL for transactional/auth emails (safe to re-set).
echo "==> Ensuring EMAIL_LOGO_URL + APP_URL edge secrets..."
$SUPABASE_CLI secrets set \
  "EMAIL_LOGO_URL=https://task.youthnic.shop/youthnic-logo.png" \
  "APP_URL=https://task.youthnic.shop" \
  --project-ref "$PROJECT_REF" \
  || echo "    WARNING: could not set EMAIL_LOGO_URL/APP_URL (continuing)"

if [[ -n "${GOOGLE_AI_API_KEY:-}" ]]; then
  echo "==> Setting GOOGLE_AI_API_KEY for edge functions (polish-note, daily-motivation)..."
  $SUPABASE_CLI secrets set "GOOGLE_AI_API_KEY=${GOOGLE_AI_API_KEY}" --project-ref "$PROJECT_REF"
else
  echo "==> GOOGLE_AI_API_KEY not set — Polish with AI and AI daily quotes will use fallbacks/errors."
  echo "    Add GOOGLE_AI_API_KEY to GitHub Actions secrets or run:"
  echo "    npx supabase secrets set GOOGLE_AI_API_KEY=your-key --project-ref $PROJECT_REF"
fi

if [[ -n "${META_MODEL_API_KEY:-}" ]]; then
  echo "==> Setting META_MODEL_API_KEY for task writing help (Muse Spark)..."
  $SUPABASE_CLI secrets set "META_MODEL_API_KEY=${META_MODEL_API_KEY}" --project-ref "$PROJECT_REF"
else
  echo "==> META_MODEL_API_KEY not set — Improve, subtasks, and draft update stay unavailable."
  echo "    npx supabase secrets set META_MODEL_API_KEY=your-key --project-ref $PROJECT_REF"
fi

# Optional full server-side Google OAuth 2.0 + Gmail Pub/Sub Push secrets
GOOGLE_OAUTH_SECRET_ARGS=()
[[ -n "${GOOGLE_OAUTH_CLIENT_ID:-}" ]] && GOOGLE_OAUTH_SECRET_ARGS+=("GOOGLE_OAUTH_CLIENT_ID=${GOOGLE_OAUTH_CLIENT_ID}")
[[ -n "${GOOGLE_OAUTH_CLIENT_SECRET:-}" ]] && GOOGLE_OAUTH_SECRET_ARGS+=("GOOGLE_OAUTH_CLIENT_SECRET=${GOOGLE_OAUTH_CLIENT_SECRET}")
[[ -n "${GOOGLE_OAUTH_REDIRECT_URI:-}" ]] && GOOGLE_OAUTH_SECRET_ARGS+=("GOOGLE_OAUTH_REDIRECT_URI=${GOOGLE_OAUTH_REDIRECT_URI}")
[[ -n "${GOOGLE_TOKEN_ENCRYPTION_KEY:-}" ]] && GOOGLE_OAUTH_SECRET_ARGS+=("GOOGLE_TOKEN_ENCRYPTION_KEY=${GOOGLE_TOKEN_ENCRYPTION_KEY}")
[[ -n "${GOOGLE_GMAIL_PUBSUB_TOPIC:-}" ]] && GOOGLE_OAUTH_SECRET_ARGS+=("GOOGLE_GMAIL_PUBSUB_TOPIC=${GOOGLE_GMAIL_PUBSUB_TOPIC}")
[[ -n "${GOOGLE_GMAIL_WEBHOOK_SECRET:-}" ]] && GOOGLE_OAUTH_SECRET_ARGS+=("GOOGLE_GMAIL_WEBHOOK_SECRET=${GOOGLE_GMAIL_WEBHOOK_SECRET}")
if [[ "${#GOOGLE_OAUTH_SECRET_ARGS[@]}" -gt 0 ]]; then
  echo "==> Setting Google OAuth / Gmail Push secrets (${#GOOGLE_OAUTH_SECRET_ARGS[@]} keys)..."
  $SUPABASE_CLI secrets set "${GOOGLE_OAUTH_SECRET_ARGS[@]}" --project-ref "$PROJECT_REF" \
    || echo "    WARNING: could not set Google OAuth secrets (continuing)"
fi

# Bundling pulls public.ecr.aws/supabase/edge-runtime. GitHub runners sometimes
# hit the registry data limit; a short retry usually clears it.
deploy_function() {
  local fn="$1"
  shift
  local attempt delay
  for attempt in 1 2 3 4; do
    if $SUPABASE_CLI functions deploy "$fn" --project-ref "$PROJECT_REF" "$@"; then
      return 0
    fi
    delay=$((attempt * 20))
    echo "    WARNING: $fn deploy attempt ${attempt} failed; retrying in ${delay}s" >&2
    sleep "$delay"
  done
  return 1
}

echo "==> Deploying edge functions..."
MCP_FUNCTIONS=(mcp-server mcp-oauth issue-mcp-token)
GITHUB_BACKUP_FUNCTIONS=(github-connect github-sync github-webhook run-daily-backup)
GOOGLE_FUNCTIONS=(
  google-oauth-start google-oauth-callback google-disconnect google-calendar-sync
  gmail-push-webhook
  microsoft-oauth-start microsoft-oauth-callback
  email-account-connect email-sync email-send-reply
)
CORE_FUNCTIONS=(
  firebase-auth create-team-member delete-team-member register-organization
  manage-email-suppression email-system-smoke-test
  firebase-upload daily-motivation task-assist notify-task-assigned notify-workflow-stage
  kwikengage-webhook
  process-email-queue send-daily-digest send-department-daily-summary
  send-weekly-pending-report send-admin-daily-overview send-due-reminders
  send-transactional-email send-monthly-report send-password-reset
  complete-password-reset polish-note handle-email-unsubscribe auth-email-hook
)
for fn in "${MCP_FUNCTIONS[@]}"; do
  echo "  - $fn"
  if [[ "$fn" == "mcp-server" || "$fn" == "mcp-oauth" ]]; then
    deploy_function "$fn" --no-verify-jwt
  else
    deploy_function "$fn"
  fi
done

for fn in "${GITHUB_BACKUP_FUNCTIONS[@]}"; do
  echo "  - $fn"
  if [[ "$fn" == "github-webhook" || "$fn" == "github-sync" || "$fn" == "run-daily-backup" ]]; then
    deploy_function "$fn" --no-verify-jwt || \
      echo "    WARNING: $fn deploy failed (continuing)"
  else
    deploy_function "$fn" || \
      echo "    WARNING: $fn deploy failed (continuing)"
  fi
done

for fn in "${GOOGLE_FUNCTIONS[@]}"; do
  echo "  - $fn"
  if [[ "$fn" == "google-oauth-callback" || "$fn" == "gmail-push-webhook" || "$fn" == "microsoft-oauth-callback" || "$fn" == "email-sync" ]]; then
    deploy_function "$fn" --no-verify-jwt || \
      echo "    WARNING: $fn deploy failed (continuing)"
  else
    deploy_function "$fn" || \
      echo "    WARNING: $fn deploy failed (continuing)"
  fi
done

DIGEST_FN_OK=1
for fn in "${CORE_FUNCTIONS[@]}"; do
  echo "  - $fn"
  if deploy_function "$fn" --no-verify-jwt; then
    :
  else
    echo "    WARNING: $fn deploy failed (continuing)"
    if [[ "$fn" == "send-daily-digest" ]]; then
      DIGEST_FN_OK=0
    fi
  fi
done

# After the digest function (and Vault-key RPC) are live, queue today's IST
# digest once. Idempotency is daily-digest-<IST date>-<user>, so a same-day
# redeploy does not double-send. Recovers a missed 09:30 IST run on merge.
# Skip if send-daily-digest itself failed to deploy — posting would hit the
# old 401 handler and look like a successful recovery.
if [[ "${SKIP_DIGEST_ON_DEPLOY:-}" == "1" ]]; then
  echo "==> Skipping digest queue (SKIP_DIGEST_ON_DEPLOY=1)."
elif [[ "$DIGEST_FN_OK" -ne 1 ]]; then
  echo "WARNING: skipping digest queue because send-daily-digest deploy failed." >&2
elif [[ -z "${SUPABASE_DB_URL:-}" ]]; then
  echo "WARNING: skipping digest queue (no DB URL)." >&2
elif [[ ! "$PROJECT_REF" =~ ^[a-z0-9]+$ ]]; then
  echo "WARNING: skipping digest queue (invalid PROJECT_REF)." >&2
else
  echo "==> Queueing today's IST daily digest (idempotent per user)..."
  DIGEST_SQL="$(mktemp)"
  sed "s|__DIGEST_URL__|https://${PROJECT_REF}.supabase.co/functions/v1/send-daily-digest|g" \
    "$REPO_DIR/scripts/send-daily-digest-now.sql" > "$DIGEST_SQL"
  if $SUPABASE_CLI db query --db-url "$SUPABASE_DB_URL" -f "$DIGEST_SQL"; then
    echo "==> Daily digest queued via pg_net."
  else
    echo "WARNING: could not queue send-daily-digest." >&2
  fi
  rm -f "$DIGEST_SQL"
fi

echo ""
echo "============================================"
if [[ "$DB_PUSH_OK" -eq 1 ]]; then
  echo " Supabase backend deploy complete."
else
  echo " Supabase edge functions deployed (migrations had warnings)."
fi
echo " MCP URL: https://task.youthnic.shop/mcp (upstream: https://${PROJECT_REF}.supabase.co/functions/v1/mcp-server)"
echo "============================================"
