#!/usr/bin/env python3
"""Check that the parity image keeps AOT startup and RSS within 10% of baseline."""

import json

baseline = json.load(
    open("experiments/bun-compile/dist/final-baseline-health-summary.json")
)
parity = json.load(
    open("experiments/bun-compile/dist/final-parity-health-summary.json")
)

for field in ("startup_ms", "peak_rss_bytes"):
    before = baseline["bun-aot-optimized"][field]["median"]
    after = parity["bun-aot-optimized"][field]["median"]
    print(f"AOT {field}: baseline={before:.1f} parity={after:.1f}")
    if after > before * 1.10:
        raise SystemExit(f"AOT {field} regressed by more than 10%")
print("RESOURCE_OK")
