#!/bin/sh
# Register the Mockatoo mock OAuth provider ("Continue with Google" without real
# Google credentials) with the local Supabase Auth stack via the admin API.
# Requires a running local stack (supabase start).
# Usage: sh supabase/create-mockatoo-provider.sh
set -eu

SUPABASE="${SUPABASE:-supabase}"
MOCKATOO_URL="${MOCKATOO_URL:-https://app.mockatoo.globalunderdog.com}"

# API_URL and SECRET_KEY come from `supabase status -o env`.
eval "$($SUPABASE status -o env)"

request=$(mktemp)
response=$(mktemp)
trap 'rm -f "$request" "$response"' EXIT

cat >"$request" <<EOF
{
  "identifier": "custom:mockatoo-google",
  "name": "Mockatoo (Google)",
  "provider_type": "oidc",
  "client_id": "mockatoo",
  "client_secret": "mockatoo-secret",
  "issuer": "$MOCKATOO_URL/google",
  "scopes": ["openid", "email", "profile"]
}
EOF

status=$(curl -sS -o "$response" -w "%{http_code}" \
  -X POST "$API_URL/auth/v1/admin/custom-providers" \
  -H "apikey: $SECRET_KEY" \
  -H "Authorization: Bearer $SECRET_KEY" \
  -H "Content-Type: application/json" \
  --data-binary "@$request")

case "$status" in
200 | 201)
  echo "Mockatoo provider created (custom:mockatoo-google)"
  ;;
400)
  if grep -q '"error_code":"conflict"' "$response"; then
    echo "Mockatoo provider already exists (custom:mockatoo-google)"
  else
    echo "Failed to create Mockatoo provider (HTTP $status):" >&2
    cat "$response" >&2
    exit 1
  fi
  ;;
404)
  echo "ERROR: /auth/v1/admin/custom-providers returned 404." >&2
  echo "The committed supabase/.temp/gotrue-version pins an Auth version without custom providers." >&2
  echo "Delete that file and restart the stack: supabase stop && supabase start" >&2
  exit 1
  ;;
*)
  echo "Failed to create Mockatoo provider (HTTP $status):" >&2
  cat "$response" >&2
  exit 1
  ;;
esac
