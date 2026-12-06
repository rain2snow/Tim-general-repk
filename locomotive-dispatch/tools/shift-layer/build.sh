#!/usr/bin/env bash
# Inject the shift layer (shift.css + shift.js) into the built single-file app.
# Usage: bash tools/shift-layer/build.sh [dist/index.html] [dist/dispatch-shift.html]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
in="${1:-$here/../../dist/index.html}"
out="${2:-$here/../../dist/dispatch-shift.html}"
mkdir -p "$(dirname "$out")"
grep -q 'window.dispatchApp=' "$in" || { echo "input does not expose window.dispatchApp" >&2; exit 1; }
if grep -q 'id="sx-layer-css"' "$in"; then echo "input already contains the shift layer" >&2; exit 1; fi
block="$(mktemp)"
{
  printf '<style id="sx-layer-css">\n'; cat "$here/shift.css"; printf '</style>\n'
  printf '<script type="module" id="sx-layer-js">\n'; cat "$here/shift.js"; printf '</script>\n'
} > "$block"
awk -v f="$block" '/<\/body>/ && !done { while ((getline l < f) > 0) print l; done=1 } { print }' "$in" > "$out"
rm -f "$block"
grep -c 'sx-layer-js' "$out" >/dev/null && echo "built $out ($(wc -c < "$out") bytes)"
