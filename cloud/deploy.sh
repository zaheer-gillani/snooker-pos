#!/bin/bash
# Snooker & Tea Club — put the app online (or update it).
# Safe to run every time: it never deletes data. The database is only created the first time.
set -e
cd "$(dirname "$0")"

if ! npx wrangler whoami 2>&1 | grep -q "associated with the email"; then
  echo "Not signed in to Cloudflare. Run:  npx wrangler login   then run this again."
  exit 1
fi

# 1. First time only: create the online database and save its id.
if grep -q "PUT-DATABASE-ID-HERE" wrangler.toml; then
  echo "Creating the online database…"
  OUT=$(npx wrangler d1 create snooker-club 2>&1) || { echo "$OUT"; exit 1; }
  ID=$(echo "$OUT" | grep -oE '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' | head -1)
  [ -z "$ID" ] && { echo "$OUT"; echo "Could not read the database id."; exit 1; }
  sed -i '' "s/PUT-DATABASE-ID-HERE/$ID/" wrangler.toml
  echo "Database created: $ID"
fi

# 2. New version number everywhere, so every phone loads this update by itself.
python3 - <<'PY'
import json, re
web = '../web/'
v = json.load(open(web + 'version.json'))['v'] + 1
def sub(path, pattern, repl):
    s = open(web + path).read()
    s2, n = re.subn(pattern, repl, s)
    if not n: raise SystemExit(f'version not found in {path}')
    open(web + path, 'w').write(s2)
sub('app.js', r'const APP_VERSION = \d+;', f'const APP_VERSION = {v};')
sub('sw.js', r"snooker-v\d+", f'snooker-v{v}')
sub('sw.js', r'\?v=\d+', f'?v={v}')
sub('index.html', r'\?v=\d+', f'?v={v}')
json.dump({'v': v}, open(web + 'version.json', 'w'))
print(f'App version {v}')
PY

# 3. Tables — every statement is IF NOT EXISTS, so existing data is untouched.
npx wrangler d1 execute snooker-club --remote --file=schema.sql -y

# 4. Upload the app.
npx wrangler deploy
