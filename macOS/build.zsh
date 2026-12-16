#!/bin/zsh
set -euo pipefail

root="${0:A:h:h}"
work="${SIREN_BUILD_DIR:-$root/.build}"
output="${SIREN_OUTPUT:-$root/dist/Siren Player.app}"
seed="${SIREN_SEED:-}"
# Resolve caller-supplied paths before switching to the Swift sources.
work="${work:a}"
output="${output:a}"
if [[ -n "$seed" ]]; then seed="${seed:a}"; fi
cd "$root/macOS"

mkdir -p "$work" "${output:h}"
stage="$(mktemp -d "$work/stage.XXXXXXXX")"
app="$stage/Siren Player.app"
mac="$app/Contents/MacOS"
res="$app/Contents/Resources"
mkdir -p "$mac" "$res/web"
cp Info.plist "$app/Contents/"
cp ../public/{index.html,style.css,siren.svg,app.mjs,player.mjs,icons.mjs,catalog.mjs} "$res/web/"

# Never read the web player's local cache by default.
if [[ -n "$seed" ]]; then
  if [[ ! -f "$seed" ]] || ! plutil -extract songs raw -expect array "$seed" >/dev/null ||
     ! plutil -extract albums raw -expect array "$seed" >/dev/null ||
     ! plutil -extract updatedAt raw -expect string "$seed" >/dev/null; then
    echo "SIREN_SEED 请指定有效的曲库快照 JSON 文件。" >&2
    exit 1
  fi
  cp "$seed" "$res/library.json"
fi

xcrun swift -module-cache-path "$work/ModuleCache" makeIcon.swift "$stage/AppIcon.iconset"
iconutil -c icns "$stage/AppIcon.iconset" -o "$res/AppIcon.icns"
xcrun swiftc -swift-version 5 -target arm64-apple-macosx14.0 -module-cache-path "$work/ModuleCache" \
    -O -whole-module-optimization main.swift OfficialAPI.swift Resources.swift SelfCheck.swift -o "$mac/SirenPlayer"
plutil -lint "$app/Contents/Info.plist"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --deep --strict "$app"

if [[ -e "$output" || -L "$output" ]]; then
  if [[ -L "$output" || ! -f "$output/Contents/MacOS/SirenPlayer" ||
        "$(plutil -extract CFBundleIdentifier raw "$output/Contents/Info.plist" 2>/dev/null)" != local.sirenplayer.desktop ]]; then
    echo "目标位置已有其他文件，请更改 SIREN_OUTPUT。当前路径为 $output" >&2
    exit 1
  fi
  mv "$output" "$stage/previous.app"
fi
if ! mv "$app" "$output"; then
  if [[ -d "$stage/previous.app" && ! -e "$output" ]]; then mv "$stage/previous.app" "$output"; fi
  exit 1
fi
echo "$output"
