#!/usr/bin/env bash
# Updates the live nurse server AND the nurse app's website (https://nurse.cradlewell.com) in one go:
#   cd /srv/cradlewell-nurse && git pull && bash deploy/update.sh
# The website is built into dist.new and swapped in only when the build worked, so the site never shows half a build.
# The browser Maps key is read from nurse-server/.env.local (GOOGLE_MAPS_BROWSER_KEY=... or EXPO_PUBLIC_GOOGLE_MAPS_BROWSER_KEY=...).
set -euo pipefail
cd "$(dirname "$0")/.."

git pull --ff-only
echo "Code: $(git log --oneline -1)"

(cd nurse-server && npm ci --omit=dev)
npm ci

key=$(grep -E '^(EXPO_PUBLIC_)?GOOGLE_MAPS_BROWSER_KEY=' nurse-server/.env.local 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"' || true)
[ -n "$key" ] || echo "Note: no GOOGLE_MAPS_BROWSER_KEY in nurse-server/.env.local, so the map will not load in the browser."

entry() { ls "$1/_expo/static/js/web" 2>/dev/null | grep '^entry-' || echo none; }
old=$(entry dist)
rm -rf dist.new
if ! EXPO_PUBLIC_URL=https://nurse.cradlewell.com EXPO_PUBLIC_CRADLEWELL_URL=https://nurse.cradlewell.com \
  EXPO_PUBLIC_GOOGLE_MAPS_BROWSER_KEY="$key" npx expo export -p web --output-dir dist.new; then
  echo "Website build FAILED (see above); the old website stays. If it says 'Killed', the server ran out of memory: add swap and run again."
  echo "The build needs Node 22 or newer (node -v: $(node -v))."
  exit 1
fi
rm -rf dist.old
if [ -d dist ]; then mv dist dist.old; fi
mv dist.new dist
rm -rf dist.old

pm2 restart cradlewell-nurse
echo "Website build: $old -> $(entry dist)"
