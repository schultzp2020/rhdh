# AOT/JIT health-endpoint parity experiment

This is an opt-in experiment on top of the PoC. It asks a narrower question
than the main benchmark: can the RHDH health endpoints that dominate the
stress fixture reach AOT/JIT parity when Bun serves HTTP directly?

It is not evidence of general AOT/JIT parity for RHDH traffic.

## Changes under test

- **Backstage fast paths.** `backend.cors.skipWithoutOrigin`,
  `backend.compression.skipWithoutAcceptEncoding`,
  `backend.requestLogging.excludePaths`, and `backend.logger.format: fast`.
- **RHDH health response.** `packages/backend/src/modules/healthcheck.ts`
  writes the JSON body directly instead of using `res.json()`.
- **Precompiled dynamic plugins.** `build-parity.sh` compiles the Tech Radar
  and guest-auth backend plugins into the executable and registers them with
  the dynamic plugin loader. This avoids interpreting those plugins from disk.
- **Bun.serve front.** `bun-front.ts` serves configured static health paths
  from Bun.serve and proxies all other requests to the RHDH backend on
  `127.0.0.1:7101`. Static responses are warmed from the real backend before
  they are served.

The static health cache is disabled unless `BUN_STATIC_HEALTH_PATHS` is set.
It is only valid for health endpoints whose response is stable. The parity
image sets it to `/healthcheck,/api/tech-radar/health`.
`BUN_STATIC_HEALTH_TTL_MS` can expire entries; the default `0` keeps them for
the process lifetime. `BUN_BACKEND_ORIGIN` overrides the backend address.

## Results

Five iterations per runtime, 100,000 warm-up requests and 100,000 measured
requests per iteration, SQLite, CPU 0 for the server and CPUs 1-3 for the load
generator. Values are medians from
`dist/final-baseline-*-summary.json` and `dist/final-parity-*-summary.json`.

### `/api/tech-radar/health`

| Runtime | Baseline requests/s | Parity requests/s | Baseline p99 | Parity p99 |
| ------- | ------------------: | ----------------: | -----------: | ---------: |
| AOT     |              17,366 |           177,709 |    5,081.0us |  1,124.7us |
| JIT     |              30,585 |           177,153 |    4,591.2us |    740.7us |
| AOT/JIT |               0.568 |             1.003 |              |            |

### `/healthcheck`

| Runtime | Baseline requests/s | Parity requests/s | Baseline p99 | Parity p99 |
| ------- | ------------------: | ----------------: | -----------: | ---------: |
| AOT     |              21,100 |           175,938 |    5,783.3us |  1,262.9us |
| JIT     |              33,555 |           162,986 |    4,260.0us |  1,246.6us |
| AOT/JIT |               0.629 |             1.080 |              |            |

Startup and memory remain better for AOT in the parity image. On
`/api/tech-radar/health`, median startup is 1,031 ms for AOT versus 3,044 ms
for JIT, and peak RSS is 322.3 MiB versus 503.6 MiB.

## Reproduce

From the RHDH repository root, with the local Backstage checkout at
`../../backstage/backstage`:

```sh
yarn install
yarn workspace backend build
tar -xzf packages/backend/dist/bundle.tar.gz -C /tmp/rhdh-bundle
cp -R /tmp/rhdh-bundle/packages/backend/dist/. packages/backend/dist/
experiments/bun-compile/scaffold.sh
experiments/bun-compile/parity-config.sh
BUN_COMPILE_TRIM=1 experiments/bun-compile/build-parity.sh
```

Run the two endpoint benchmarks:

```sh
common_env=(
  BENCH_ITERATIONS=5
  BENCH_IDLE_ITERATIONS=0
  BENCH_FIRST_REQUESTS=100000
  BENCH_WARM_REQUESTS=100000
  BENCH_MEASURE_REQUESTS=100000
  BENCH_RUNTIMES=bun-aot-optimized,bun-jit
  BENCH_AOT_IMAGE=rhdh-bun:parity-aot
  BENCH_JIT_IMAGE=rhdh-bun:parity-jit
  BENCH_CONFIG_DIR="$PWD/experiments/bun-compile/dist/container-parity-front"
)
env "${common_env[@]}" BENCH_REQUEST=rhdh-health \
  BENCH_OUTPUT=experiments/bun-compile/dist/final-parity-health.json \
  python3 experiments/bun-compile/rhdh-stress.py
env "${common_env[@]}" BENCH_REQUEST=rhdh-hc \
  BENCH_OUTPUT=experiments/bun-compile/dist/final-parity-hc.json \
  python3 experiments/bun-compile/rhdh-stress.py
python3 experiments/bun-compile/verify-parity.py \
  experiments/bun-compile/dist/final-parity-health-summary.json 1.0
python3 experiments/bun-compile/verify-parity.py \
  experiments/bun-compile/dist/final-parity-hc-summary.json 1.0
```

Smoke the proxy and static health paths:

```sh
experiments/bun-compile/smoke-parity-proxy.sh
```

## Limits

- The parity result covers two health endpoints. Other requests still proxy to
  the Node HTTP backend and retain the AOT gap described in
  [Benchmark results](benchmarks.md#why-warmed-jit-wins).
- The static health cache is a deliberate tradeoff. It must not be enabled for
  endpoints whose response changes over time.
- Precompiled plugins must be present at image build time. Plugins installed
  later still load from disk and are interpreted by AOT.
- The parity image is a benchmark artifact, not the secure scratch image. It
  is based on the full JIT build tree so AOT and JIT run identical code.
