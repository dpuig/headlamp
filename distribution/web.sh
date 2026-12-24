#!/usr/bin/env bash
# Run from the repository root after preparing the product and plugins.
set -euo pipefail
engine=${CONTAINER_ENGINE:-docker}
version=$(node -p "require('./distribution/product.json').version")
image="keelglass:$version"
stage=$(mktemp -d)
container=
cleanup() {
  if [[ -n "$container" ]]; then "$engine" rm -f "$container" >/dev/null; fi
  rm -rf "$stage"
}
trap cleanup EXIT

cp LICENSE NOTICE "$stage/"
cp -R frontend/build "$stage/frontend"
cp -R .plugins/{magnesium,prometheus} "$stage/"
(cd backend && CGO_ENABLED=0 GOOS=linux go build -trimpath -o "$stage/headlamp-server" ./cmd)
"$engine" build -t "$image" -f distribution/Dockerfile "$stage"
container=$("$engine" create -p 127.0.0.1::4466 "$image")
"$engine" cp "$container:/headlamp" "$stage/inspect"
node distribution/verify.mjs web "$stage/inspect"

"$engine" start "$container" >/dev/null
port=$("$engine" port "$container" 4466/tcp | head -n 1)
test "$("$engine" exec "$container" id -u)" != 0
curl --fail --silent --show-error --retry 8 --retry-connrefused --retry-delay 1 \
  "http://$port/config" > "$stage/config.json"
node -e '
  const config = require(process.argv[1]);
  if (config.defaultLightTheme !== "Magnesium Light" || config.defaultDarkTheme !== "Magnesium Dark") process.exit(1);
' "$stage/config.json"
curl -fsS "http://$port/" > "$stage/home.html"
grep -qi '<!doctype html>' "$stage/home.html"
