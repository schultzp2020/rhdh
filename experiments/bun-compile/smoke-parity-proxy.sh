#!/usr/bin/env bash
set -euo pipefail

# Smoke the Bun.serve parity image: static health, proxied RHDH routes, and the
# dynamic plugin remotes endpoint must all work.

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
image="${PARITY_IMAGE:-rhdh-bun:parity-aot}"
config="${PARITY_CONFIG:-$repo_root/experiments/bun-compile/dist/container-parity-front}"
plugins="${PARITY_PLUGINS:-$repo_root/experiments/bun-compile/dist/test-plugins}"
name="rhdh-parity-smoke-$$"

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

docker run -d --name "$name" \
  -p 7100:7100 \
  --cpuset-cpus 0 \
  --tmpfs /tmp:rw,exec,nosuid,nodev \
  --tmpfs /run/rhdh:rw,exec,nosuid,nodev \
  -e NODE_ENV=production \
  -v "$plugins:/app/dynamic-plugins-root:ro" \
  -v "$config:/config:ro" \
  "$image" \
  --config /app/app-config.example.yaml \
  --config /config/app-config.dynamic-plugins.yaml \
  --config /config/custom.yaml >/dev/null

for _ in $(seq 1 240); do
  if curl -fsS -m 1 http://127.0.0.1:7100/healthcheck >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

remotes=""
for _ in $(seq 1 240); do
  remotes="$(curl -fsS -m 2 http://127.0.0.1:7100/.backstage/dynamic-features/remotes 2>/dev/null || true)"
  if grep -q 'tech-radar' <<<"$remotes"; then
    break
  fi
  sleep 0.25
done

health="$(curl -fsS -m 2 http://127.0.0.1:7100/healthcheck | tr -d '\r\n')"
plugin_health="$(curl -fsS -m 2 http://127.0.0.1:7100/api/tech-radar/health | tr -d '\r\n')"
index="$(curl -fsS -m 2 http://127.0.0.1:7100/)"

[[ "$health" == '{"status":"ok"}' ]]
[[ "$plugin_health" == '{"status":"ok"}' ]]
grep -q 'tech-radar' <<<"$remotes"
grep -qi '<html' <<<"$index"

echo "PROXY_OK"
