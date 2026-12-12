#!/bin/bash
# The app lives in "radii-office deployment/pally" (edit it THERE). This builds public/: the landing page at /, the app at /app.html with the
# shared files it needs next to it, and the Bun brand files.
set -e
cd "$(dirname "$0")"
SRC="../radii-office deployment"
rm -rf public && mkdir -p public/assets public/fonts
rsync -a --exclude 'index.html' --exclude '.DS_Store' "$SRC/pally/" public/
cp "$SRC/pally/index.html" public/app.html
for f in custom-fonts.js vadivam-all.js keydown-text.js Keydown.js radii-plugins.js pluginscript.js; do [ -f "$SRC/$f" ] && cp "$SRC/$f" public/; done
[ -f "$SRC/flowbin/kdcatalog.js" ] && cp "$SRC/flowbin/kdcatalog.js" public/kdcatalog.js
cp "$SRC"/fonts/Kubasta.ttf "$SRC"/fonts/Monogram.ttf "$SRC"/fonts/OpenDyslexic-Regular.otf "$SRC"/fonts/Iosevka-Term-Medium-01.ttf public/fonts/ 2>/dev/null || true
cp "$SRC"/flowbin/brand/assets/bun-*.svg "$SRC"/flowbin/brand/assets/bun-*.png public/assets/
cp landing/index.html public/index.html
cp public/favicon.svg public/favicon-96.png public/apple-touch-icon.png public/ 2>/dev/null || true
cp _headers public/_headers
echo "synced $(find public -type f | wc -l | tr -d ' ') files"
