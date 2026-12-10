#!/bin/bash
# Builds dist/reply-reminder-<version>.xpi (a plain zip with manifest.json at the root).
set -e
cd "$(dirname "$0")"
VERSION=$(python3 -c "import json;print(json.load(open('manifest.json'))['version'])")
mkdir -p dist
OUT="dist/reply-reminder-$VERSION.xpi"
rm -f "$OUT"
# icons/addon.svg is only the source of the PNG icons, so it isn't packaged.
zip -qr -X "$OUT" manifest.json _locales background compose display reminders options shared icons -x icons/addon.svg -x '*.DS_Store'
echo "Built $OUT"
