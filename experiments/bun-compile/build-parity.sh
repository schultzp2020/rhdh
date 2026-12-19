#!/usr/bin/env bash
set -euo pipefail

# Build matched AOT and JIT images from this RHDH checkout and a local
# Backstage checkout. The Backstage packages are copied as TypeScript source
# so both runtimes see the same code and Bun can use its types.

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
backstage_root="${BACKSTAGE_ROOT:-$repo_root/../../backstage/backstage}"
context="$repo_root/experiments/bun-compile/dist/parity-context"
trim="${BUN_COMPILE_TRIM:-1}"
backend_source="${BUN_BACKEND_SOURCE:-1}"

if [[ ! -d "$backstage_root/packages/backend-defaults/src" ]]; then
  echo "Missing Backstage checkout at $backstage_root" >&2
  exit 1
fi
if [[ ! -f "$repo_root/packages/backend/dist/index.cjs.js" ]]; then
  echo "Missing RHDH backend build. Run 'yarn build' first." >&2
  exit 1
fi

rm -rf "$context"
mkdir -p "$context/backend-defaults"
cp -R "$repo_root/packages/backend/dist" "$context/backend-dist"
cp -R "$repo_root/packages/backend/src" "$context/backend-src"
cp -R "$repo_root/plugins/licensed-users-info-backend/src" \
  "$context/licensed-users-info-backend-src"

# Keep the published dynamic-plugin loader. The local loader compatibility
# work remains on the Backstage branch for separate validation.
for package in backend-defaults; do
  src="$backstage_root/packages/$package"
  dst="$context/$package"
  cp -R "$src/src" "$dst/src"
  if [[ -f "$src/config.d.ts" ]]; then
    cp "$src/config.d.ts" "$dst/config.d.ts"
  fi
  # Keep the published package's non-source exports (notably ./alpha, whose
  # dependencies are not part of RHDH) while exposing the entrypoints under
  # test as TypeScript source.
  docker run --rm --entrypoint cat rhdh-bun:jit \
    "/app/node_modules/@backstage/$package/package.json" \
    > "$dst/published-package.json"
  node - "$src/package.json" "$dst/published-package.json" "$dst/package.json" <<'NODE'
const fs = require('fs');
const [localPath, publishedPath, outputPath] = process.argv.slice(2);
const local = JSON.parse(fs.readFileSync(localPath, 'utf8'));
const published = JSON.parse(fs.readFileSync(publishedPath, 'utf8'));
published.main = local.main;
published.types = local.types;
for (const key of ['.', './rootHttpRouter', './rootLogger']) {
  if (local.exports?.[key]) {
    published.exports[key] = local.exports[key];
  }
}
fs.writeFileSync(outputPath, `${JSON.stringify(published, null, 2)}\n`);
NODE
done

mkdir -p "$context/precompiled-plugins"
for plugin in \
  backstage-community-plugin-tech-radar-backend \
  backstage-plugin-auth-backend-module-guest-provider; do
  rsync -a \
    "$repo_root/experiments/bun-compile/dist/test-plugins/$plugin/" \
    "$context/precompiled-plugins/$plugin/"
done

cp "$repo_root/experiments/bun-compile/bun-front.ts" "$context/bun-front.ts"
cat > "$context/precompiled-plugins.generated.ts" <<'EOF'
import * as techRadar from './precompiled-plugins/backstage-community-plugin-tech-radar-backend/dist/index.cjs.js';
import * as guestAuth from './precompiled-plugins/backstage-plugin-auth-backend-module-guest-provider/dist/index.cjs.js';

export const precompiled = new Map<string, unknown>([
  ['backstage-community-plugin-tech-radar-backend', techRadar],
  ['backstage-plugin-auth-backend-module-guest-provider', guestAuth],
]);
EOF

if [[ "$backend_source" == "1" ]]; then
  echo "import '/app/packages/backend/src/index.ts';" \
    > "$context/backend-entry.generated.ts"
else
  echo "import '/app/packages/backend/dist/index.cjs.js';" \
    > "$context/backend-entry.generated.ts"
fi

cat > "$context/Containerfile" <<'EOF'
FROM rhdh-bun:jit AS parity-base
ENV BUN_TMPDIR=/run/rhdh
COPY backend-dist /app/packages/backend/dist
COPY backend-src /app/packages/backend/src
COPY licensed-users-info-backend-src /app/plugins/licensed-users-info-backend/src
COPY backend-defaults/src /app/node_modules/@backstage/backend-defaults/src
COPY backend-defaults/package.json /app/node_modules/@backstage/backend-defaults/package.json
COPY backend-defaults/config.d.ts /app/node_modules/@backstage/backend-defaults/config.d.ts
COPY bun-front.ts /app/experiments/bun-compile/bun-front.ts
COPY backend-entry.generated.ts /app/experiments/bun-compile/backend-entry.generated.ts
COPY precompiled-plugins.generated.ts /app/experiments/bun-compile/precompiled-plugins.generated.ts
COPY precompiled-plugins /app/experiments/bun-compile/precompiled-plugins
ENV BUN_BACKEND_ORIGIN=http://127.0.0.1:7101 \
    BUN_STATIC_PATHS=/healthcheck,/api/tech-radar/health,/.backstage/dynamic-features/remotes

FROM parity-base AS parity-jit
ENTRYPOINT ["/usr/local/bin/bun", "experiments/bun-compile/bun-front.ts"]

FROM parity-base AS parity-aot
ARG BUN_COMPILE_TRIM=1
RUN if [ "$BUN_COMPILE_TRIM" = "1" ]; then trim_flag="--trim"; else trim_flag=""; fi \
  && bun compile experiments/bun-compile/bun-front.ts \
    --production \
    --aot-allow-code-from-disk \
    --sourcemap=external \
    $trim_flag \
    --outfile /out/rhdh-backend
ENTRYPOINT ["/out/rhdh-backend"]
EOF

docker build \
  --build-arg BUN_COMPILE_TRIM="$trim" \
  --target parity-aot \
  -t rhdh-bun:parity-aot \
  -f "$context/Containerfile" \
  "$context"
docker build \
  --target parity-jit \
  -t rhdh-bun:parity-jit \
  -f "$context/Containerfile" \
  "$context"

echo "Built rhdh-bun:parity-aot and rhdh-bun:parity-jit"
