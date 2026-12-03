#!/usr/bin/env bash
# Deploy the latest main to this server. Run from the repository folder on the VPS:
#   ./scripts/deploy.sh
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ ! -f .env ]]; then
  echo "Missing .env. Copy .env.example to .env and fill it in first." >&2
  exit 1
fi
set -a; source .env; set +a

echo "==> Pulling latest code"
git pull --ff-only

echo "==> Building image"
docker compose -f compose.prod.yml build web

echo "==> Applying database migrations"
docker compose -f compose.prod.yml run --rm migrate

echo "==> Starting web and worker"
docker compose -f compose.prod.yml up -d web worker

echo "==> Waiting for health check"
for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${WEB_PORT:-3100}/api/health" >/dev/null 2>&1; then
    echo "Deployed $(git rev-parse --short HEAD). Healthy."
    docker image prune -f >/dev/null
    exit 0
  fi
  sleep 2
done
echo "Health check failed. Recent logs:" >&2
docker compose -f compose.prod.yml logs --tail=50 web >&2
exit 1
