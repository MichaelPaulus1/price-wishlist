#!/usr/bin/env bash
# Render the popup with sample data (tests/preview/stub.js) in headless Firefox,
# dark and light, so layout changes can be checked before a release.
# Usage: scripts/popup-preview.sh [output-dir]   → popup-dark.png, popup-light.png
# The first item shows the target price input, the second its expanded price history.
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
out=$(realpath -m "${1:-$repo/web-ext-artifacts/preview}")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$out"

cp -r "$repo/popup" "$repo/src" "$repo/icons" "$work/"
cp "$repo/tests/preview/stub.js" "$work/popup/stub.js"
sed -i 's|<script src="../src/shared.js"></script>|<script src="stub.js"></script>\n  <script src="../src/shared.js"></script>|; s|<body>|<body style="width:460px">|' "$work/popup/popup.html"
sed -i 's/^const expanded = new Set();/const expanded = new Set(["2"]);/; s/^let editing = null;/let editing = { mode: "target", id: "1" };/' "$work/popup/popup.js"

for scheme in dark light; do
  profile="$work/profile-$scheme"
  mkdir -p "$profile"
  {
    echo 'user_pref("security.fileuri.strict_origin_policy", false);' # real error messages instead of "Script error."
    if [ "$scheme" = dark ]; then dark=1 override=0; else dark=0 override=1; fi
    echo "user_pref(\"ui.systemUsesDarkTheme\", $dark);"
    echo "user_pref(\"layout.css.prefers-color-scheme.content-override\", $override);"
  } > "$profile/user.js"
  timeout 60 firefox --headless --no-remote --profile "$profile" --window-size=460,700 \
    --screenshot "$out/popup-$scheme.png" "file://$work/popup/popup.html" >/dev/null 2>&1
done
echo "$out/popup-dark.png"
echo "$out/popup-light.png"
