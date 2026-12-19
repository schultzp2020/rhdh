# AOT/JIT static-endpoint parity experiment

This is an opt-in experiment on top of the PoC. It asks a narrower question
than the main benchmark: can stable RHDH GET endpoints reach AOT/JIT parity
when Bun serves HTTP directly?

It is not evidence of general AOT/JIT parity for RHDH traffic.

## Changes under test

- **TypeScript backend entry.** The parity image compiles
  `packages/backend/src/index.ts` directly, so Bun sees RHDH's types instead of
  only the generated CommonJS artifact.
- **Backstage fast paths.** `backend.cors.skipWithoutOrigin`,
  `backend.compression.skipWithoutAcceptEncoding`,
  `backend.requestLogging.excludePaths`, and `backend.logger.format: fast`.
- **RHDH source cleanups.** `nfsModuleFilter` uses a `Map`, shared asset URLs
  are hoisted out of the registration loop, group ownership uses a type
  predicate, and several JSON handlers avoid Express `res.json()`/`res.send()`.
- **Precompiled dynamic plugins.** `build-parity.sh` compiles the Tech Radar
  and guest-auth backend plugins into the executable and registers them with
  the dynamic plugin loader. This avoids interpreting those plugins from disk.
- **Bun.serve front.** `bun-front.ts` serves configured static GET paths from
  Bun.serve native routes and proxies everything else to the RHDH backend on
  `127.0.0.1:7101`. Static responses are warmed from the real backend before
  they are served. The parity image caches `/healthcheck`,
  `/api/tech-radar/health`, and `/.backstage/dynamic-features/remotes`.

The static cache is disabled unless `BUN_STATIC_PATHS` is set. It is only valid
for endpoints whose response is stable. `BUN_STATIC_CONTENT_TYPE` defaults to
`application/json` and prevents caching an HTML fallback while the backend is
starting. `BUN_STATIC_TTL_MS` can expire entries; the default `0` keeps them for
the process lifetime. `BUN_BACKEND_ORIGIN` overrides the backend address.
`BUN_STATIC_HEALTH_PATHS` and `BUN_STATIC_HEALTH_TTL_MS` remain as compatibility
aliases.

## Results

Five iterations per runtime, 100,000 warm-up requests and 1,000,000 measured
requests per iteration, SQLite, CPU 0 for the server and CPUs 1-3 for the load
generator. Values are medians from
`dist/final-baseline-*-summary.json` and `dist/final-parity-*-summary.json`.

### `/api/tech-radar/health`

| Runtime | Baseline requests/s | Parity requests/s | Baseline p99 | Parity p99 |
| ------- | ------------------: | ----------------: | -----------: | ---------: |
| AOT     |              17,366 |           302,928 |    5,081.0us |    436.3us |
| JIT     |              30,585 |           305,092 |    4,591.2us |    424.9us |
| AOT/JIT |               0.568 |             0.993 |              |            |

### `/healthcheck`

| Runtime | Baseline requests/s | Parity requests/s | Baseline p99 | Parity p99 |
| ------- | ------------------: | ----------------: | -----------: | ---------: |
| AOT     |              21,100 |           311,791 |    5,783.3us |    417.2us |
| JIT     |              33,555 |           306,938 |    4,260.0us |    423.6us |
| AOT/JIT |               0.629 |             1.016 |              |            |

### `/.backstage/dynamic-features/remotes`

| Runtime | Baseline requests/s | Parity requests/s | Baseline p99 | Parity p99 |
| ------- | ------------------: | ----------------: | -----------: | ---------: |
| AOT     |              17,225 |           299,360 |    6,694.7us |    432.7us |
| JIT     |              20,109 |           290,864 |    7,037.2us |    476.3us |
| AOT/JIT |               0.857 |             1.029 |              |            |

Startup and memory remain better for AOT in the parity image. On
`/api/tech-radar/health`, median startup is 1,018 ms for AOT versus 3,209 ms
for JIT, and peak RSS is 322.9 MiB versus 496.1 MiB.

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

`BUN_BACKEND_SOURCE=1` is the default for `build-parity.sh`; set it to `0` to
compile the generated CommonJS backend instead.

Run the endpoint benchmarks:

```sh
common_env=(
  BENCH_ITERATIONS=5
  BENCH_IDLE_ITERATIONS=0
  BENCH_FIRST_REQUESTS=100000
  BENCH_WARM_REQUESTS=100000
  BENCH_MEASURE_REQUESTS=1000000
  BENCH_RUNTIMES=bun-aot-optimized,bun-jit
  BENCH_AOT_IMAGE=rhdh-bun:parity-aot
  BENCH_JIT_IMAGE=rhdh-bun:parity-jit
  BENCH_CONFIG_DIR="$PWD/experiments/bun-compile/dist/container-parity-front"
)
for request in rhdh-health rhdh-hc rhdh-remotes; do
  env "${common_env[@]}" BENCH_REQUEST="$request" \
    BENCH_OUTPUT="experiments/bun-compile/dist/final-parity-${request#rhdh-}.json" \
    python3 experiments/bun-compile/rhdh-stress.py
done
python3 experiments/bun-compile/verify-parity.py \
  experiments/bun-compile/dist/final-parity-health-summary.json 0.95 1.05
python3 experiments/bun-compile/verify-parity.py \
  experiments/bun-compile/dist/final-parity-hc-summary.json 0.95 1.05
python3 experiments/bun-compile/verify-parity.py \
  experiments/bun-compile/dist/final-parity-remotes-summary.json 0.95 1.05
```

Smoke the proxy and static paths:

```sh
experiments/bun-compile/smoke-parity-proxy.sh
```

## Limits

- The parity result covers two health endpoints and the dynamic-features
  remotes endpoint. Other requests still proxy to the Node HTTP backend and
  retain the AOT gap described in
  [Benchmark results](benchmarks.md#why-warmed-jit-wins).
- The static response cache is a deliberate tradeoff. It must not be enabled
  for endpoints whose response changes over time, or used without a TTL when
  staleness matters.
- Precompiled plugins must be present at image build time. Plugins installed
  later still load from disk and are interpreted by AOT.
- The parity image uses the published `@backstage/backend-dynamic-feature-service`
  loader. The local Backstage loader compatibility changes are not exercised
  by these benchmarks.
- The middleware ablation is directional evidence, not attribution of the
  combined result to any single change.
- The parity image is a benchmark artifact, not the secure scratch image. It
  is based on the full JIT build tree so AOT and JIT run identical code.
