#!/usr/bin/env python3
"""Assert AOT/JIT parity for a rhdh-stress.py summary file."""

import json
import sys

path = sys.argv[1]
min_ratio = float(sys.argv[2]) if len(sys.argv) > 2 else 0.95
max_ratio = float(sys.argv[3]) if len(sys.argv) > 3 else 1.05
summary = json.load(open(path))
aot = summary["bun-aot-optimized"]
jit = summary["bun-jit"]

def median(runtime, field):
    value = runtime[field]
    if value is None:
        raise AssertionError(f"missing {field}")
    return value["median"]

aot_rps = median(aot, "warm_requests_per_s")
jit_rps = median(jit, "warm_requests_per_s")
ratio = aot_rps / jit_rps
print(f"AOT warm: {aot_rps:.1f} req/s")
print(f"JIT warm: {jit_rps:.1f} req/s")
print(f"AOT/JIT: {ratio:.4f}")
print(f"AOT p99: {median(aot, 'warm_p99_us'):.1f} us")
print(f"JIT p99: {median(jit, 'warm_p99_us'):.1f} us")
print(f"AOT startup: {median(aot, 'startup_ms'):.1f} ms")
print(f"JIT startup: {median(jit, 'startup_ms'):.1f} ms")
print(f"AOT peak RSS: {median(aot, 'peak_rss_bytes') / 1024 / 1024:.1f} MiB")
print(f"JIT peak RSS: {median(jit, 'peak_rss_bytes') / 1024 / 1024:.1f} MiB")
if ratio < min_ratio or ratio > max_ratio:
    raise SystemExit(
        f"AOT/JIT {ratio:.4f} outside [{min_ratio}, {max_ratio}]"
    )
print(f"PARITY_OK [{min_ratio}, {max_ratio}]")
