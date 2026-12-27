#!/usr/bin/env bash
set -euo pipefail
for key in GATEWAY_PORT INTAKE_PORT RUNNER_PORT; do
  export "$key=$(bun -p "process.env.$key")"
done
pids=()
cleanup() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait
}
trap cleanup EXIT
for service in gateway intake runner; do
  bun "apps/$service/dist/index.js" &
  pids+=("$!")
done
node apps/studio/node_modules/next/dist/bin/next start apps/studio -H 127.0.0.1 -p 3000 &
pids+=("$!")
for port in "$GATEWAY_PORT" "$INTAKE_PORT" "$RUNNER_PORT" 3000; do
  curl --retry 8 --retry-delay 1 --retry-connrefused -fsS "http://127.0.0.1:$port/health"
  curl --retry 4 --retry-delay 1 -fsS "http://127.0.0.1:$port/ready"
done
curl -fsS http://127.0.0.1:3000/api/v1/auth/session | grep '"configured"' >/dev/null
curl -fsS http://127.0.0.1:3000/status | grep 'All systems ready' >/dev/null
for pid in "${pids[@]}"; do kill -0 "$pid"; done
