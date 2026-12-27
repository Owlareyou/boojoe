#!/bin/bash
# Runs the Supabase CLI with the keys from .env, without printing them.
#   ./scripts/sb.sh <any supabase command>
#   ./scripts/sb.sh publishable-key   -> prints ONLY the public key the site uses
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] || { echo "No .env yet: see SETUP.md step 4"; exit 1; }
set -a; source .env; set +a
if [ "${1:-}" = "publishable-key" ]; then
  npx --no-install supabase projects api-keys --project-ref "$SUPABASE_PROJECT_REF" -o json 2>/dev/null \
    | python3 -c "import json,sys; print(next(k['api_key'] for k in json.load(sys.stdin) if k['type']=='publishable'))"
  exit 0
fi
# Refuse to print the full key list again: it contains secret keys.
case " $* " in *" api-keys "*) echo "Use: ./scripts/sb.sh publishable-key"; exit 1;; esac
exec npx --no-install supabase "$@"
