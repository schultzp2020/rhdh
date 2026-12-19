#!/usr/bin/env bash
set -euo pipefail

# Create the config used by the Bun.serve parity front: the RHDH backend moves
# to 7101 and the Bun front listens on 7100. The source config comes from
# scaffold.sh; pass a different directory as $1 to customize it.

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
src="${1:-$repo_root/experiments/bun-compile/dist/container}"
dst="$repo_root/experiments/bun-compile/dist/container-parity-front"

if [[ ! -f "$src/custom.yaml" ]]; then
  echo "Missing $src/custom.yaml. Run scaffold.sh first." >&2
  exit 1
fi

rm -rf "$dst"
cp -R "$src" "$dst"
python3 - "$dst/custom.yaml" <<'PY'
from pathlib import Path
import sys

path = Path(sys.argv[1])
text = path.read_text()
text = text.replace("    port: 7100", "    port: 7101")
if "skipWithoutOrigin" not in text:
    marker = "\nauth:\n"
    fast_paths = """
  cors:
    skipWithoutOrigin: true
  compression:
    skipWithoutAcceptEncoding: true
  requestLogging:
    excludePaths:
      - /healthcheck
      - /api/tech-radar/health
      - /.backstage/health/v1/liveness
      - /.backstage/health/v1/readiness
  logger:
    format: fast
"""
    if marker not in text:
        raise SystemExit(f"Could not find backend/auth boundary in {path}")
    text = text.replace(marker, fast_paths + marker, 1)
path.write_text(text)
PY

echo "Parity config: $dst"
