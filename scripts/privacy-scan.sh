#!/bin/bash
# Fails if any real secret (from .env or MASTER-LINK.txt) appears in a file git
# would commit. Prints only file names, never the secret. Run before every push.
cd "$(dirname "$0")/.."
fail=0
for f in .env MASTER-LINK.txt .claude/settings.local.json; do
  if ! git check-ignore -q "$f"; then echo "NOT IGNORED: $f"; fail=1; fi
done
secrets=()
if [ -f .env ]; then
  while IFS='=' read -r k v; do
    [[ "$k" =~ ^[A-Z_]+$ ]] && [ -n "$v" ] && [ "$k" != SUPABASE_PROJECT_REF ] && secrets+=("$v")
  done < .env
fi
m=$(grep -oE 'master=[A-Za-z0-9_-]+' MASTER-LINK.txt 2>/dev/null | cut -d= -f2)
[ -n "$m" ] && secrets+=("$m")
files=$(git ls-files --cached --others --exclude-standard)
for s in "${secrets[@]}"; do
  hits=$(echo "$files" | tr '\n' '\0' | xargs -0 grep -lF -- "$s" 2>/dev/null)
  if [ -n "$hits" ]; then echo "SECRET FOUND IN: $hits"; fail=1; fi
done
if echo "$files" | grep -v '^scripts/privacy-scan.sh$' | tr '\n' '\0' | xargs -0 grep -lE 'sbp_[A-Za-z0-9]{20,}|sb_secret_[A-Za-z0-9]|eyJhbGciOi' 2>/dev/null; then
  echo "TOKEN-SHAPED STRING FOUND (files above)"; fail=1
fi
[ $fail = 0 ] && echo "privacy scan: clean (${#secrets[@]} secrets checked)"
exit $fail
