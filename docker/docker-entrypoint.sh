#!/bin/sh
set -e
# Inject Cloud Run runtime env into JS so Vite bundle picks up config without rebuild.
export VITE_SUPABASE_URL="${VITE_SUPABASE_URL:-}"
export VITE_SUPABASE_PUBLISHABLE_KEY="${VITE_SUPABASE_PUBLISHABLE_KEY:-}"
export VITE_APP_URL="${VITE_APP_URL:-}"
export VITE_FIREBASE_API_KEY="${VITE_FIREBASE_API_KEY:-}"
export VITE_FIREBASE_AUTH_DOMAIN="${VITE_FIREBASE_AUTH_DOMAIN:-}"
export VITE_FIREBASE_PROJECT_ID="${VITE_FIREBASE_PROJECT_ID:-}"
export VITE_FIREBASE_STORAGE_BUCKET="${VITE_FIREBASE_STORAGE_BUCKET:-}"
export VITE_FIREBASE_MESSAGING_SENDER_ID="${VITE_FIREBASE_MESSAGING_SENDER_ID:-}"
export VITE_FIREBASE_APP_ID="${VITE_FIREBASE_APP_ID:-}"
export VITE_FIREBASE_MEASUREMENT_ID="${VITE_FIREBASE_MEASUREMENT_ID:-}"

envsubst < /etc/runtime-env.js.template > /usr/share/nginx/html/runtime-env.js

export OAUTH_APP_URL="${VITE_APP_URL:-https://task.youthnic.shop}"
export OAUTH_APP_URL="${OAUTH_APP_URL%/}"
export OAUTH_SUPABASE_URL="${VITE_SUPABASE_URL:-https://nekdjoquirhecmejuoba.supabase.co}"
export OAUTH_SUPABASE_URL="${OAUTH_SUPABASE_URL%/}"
export OAUTH_SUPABASE_HOST="$(printf '%s' "$OAUTH_SUPABASE_URL" | sed -E 's|^https?://||; s|/.*$||')"

envsubst '${OAUTH_SUPABASE_URL} ${OAUTH_SUPABASE_HOST}' \
  < /etc/nginx/default.conf.template \
  > /etc/nginx/conf.d/default.conf

mkdir -p /usr/share/nginx/html/.well-known
envsubst '${OAUTH_APP_URL} ${OAUTH_SUPABASE_URL}' \
  < /etc/oauth-authorization-server.json.template \
  > /usr/share/nginx/html/.well-known/oauth-authorization-server
envsubst '${OAUTH_APP_URL} ${OAUTH_SUPABASE_URL}' \
  < /etc/oauth-protected-resource.json.template \
  > /usr/share/nginx/html/.well-known/oauth-protected-resource.json

if [ -n "$VITE_FIREBASE_API_KEY" ]; then
  echo "[taskflow] runtime-env.js OK (MCP endpoint: ${OAUTH_APP_URL}/mcp -> ${OAUTH_SUPABASE_HOST})"
else
  echo "[taskflow] WARNING: VITE_FIREBASE_API_KEY empty — set Cloud Run env vars"
fi

exec nginx -g "daemon off;"
