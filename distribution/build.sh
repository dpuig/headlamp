#!/usr/bin/env bash
# Use a dedicated checkout. app:prepare replaces the generated .plugins directory.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-}" in
  web) ;;
  desktop) [[ $(uname -s) == Darwin ]] || { echo 'Expected macOS for this preview' >&2; exit 1; } ;;
  *) echo 'Usage: bash distribution/build.sh web|desktop' >&2; exit 1 ;;
esac

export HEADLAMP_BUILD_MANIFEST="$PWD/app/build/keelglass.json"
node distribution/prepare.mjs manifest
npm --prefix plugins/magnesium run build
npm run app:prepare
node distribution/prepare.mjs plugin
if [[ $1 == web ]]; then
  bash distribution/web.sh
else
  CSC_IDENTITY_AUTO_DISCOVERY=false npm --prefix app run build
  case "$(node -p process.arch)" in
    arm64) output=mac-arm64 ;;
    x64) output=mac ;;
    *) exit 1 ;;
  esac
  contents="app/dist/$output/Keelglass.app/Contents"
  node distribution/verify.mjs desktop "$contents/Resources"
  test "$(plutil -extract CFBundleIdentifier raw "$contents/Info.plist")" = io.github.dpuig.keelglass
  test "$(plutil -extract CFBundleURLTypes.0.CFBundleURLSchemes.0 raw "$contents/Info.plist")" = keelglass
fi
