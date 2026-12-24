# Keelglass preview builds

Build the web image and macOS app from the same revision. Both use the version
in `distribution/product.json`. The frontend also records the Headlamp base
version from `app/package.json`. Keep both versions in release notes.

## Build locally

Use a dedicated clean checkout. The preparation step replaces the generated
`.plugins` directory. Run targets sequentially in a shared checkout. CI uses
a separate checkout per target. Use Node 24, npm 11, the Go toolchain in
`backend/go.mod`, and Docker or Podman for web. Desktop requires macOS.

From the repository root run

```sh
npm ci
npm --prefix frontend ci
npm --prefix app ci
npm --prefix plugins/magnesium ci
bash distribution/build.sh web
bash distribution/build.sh desktop
```

For Podman use `CONTAINER_ENGINE=podman bash distribution/build.sh web`.
The web script builds for the host CPU, checks the image contents, starts
a temporary container on loopback and checks the process UID, theme defaults
and home page. To try the image locally with no cluster credentials, run
`docker run --rm -p 127.0.0.1:4466:4466 keelglass:0.1.0`.

The unsigned macOS preview is under `app/dist/mac-arm64/Keelglass.app` on
Apple Silicon or `app/dist/mac/Keelglass.app` on Intel. Use an isolated test
profile and test kubeconfig. The desktop manifest disables update checks.
Packaging uses the existing pinned desktop plugin sources and builds Magnesium
from this checkout. The web image ships Magnesium and Prometheus.

## Release gates

The preview workflow has read-only repository permissions. It builds and
checks both targets without publishing. A preview is for local validation.

1. Require review and green CI on the merged revision. Record the exact SHA
   and the Headlamp baseline. Reserve tags of the form `keelglass-v0.1.0`.
   The inherited `v0.1.0` identifies an unrelated Headlamp release.
2. Build both artifacts from the verified tag. Check the packaged version,
   protocol, plugin inventory, license, notices and destination ownership.
3. Verify macOS signing, notarization, clean installation alongside Headlamp
   and upgrade behavior. Test web installation with restricted credentials,
   TLS, authentication and rollback on an isolated cluster. Check both clients
   with the same workloads and permissions.
4. Publish the pair only after both pass. Compare published checksums and image
   digest against the inspected artifacts. Keep the previous verified pair
   available for rollback. For first installation, rehearse removing Keelglass
   without changing existing Headlamp profiles or cluster data.
