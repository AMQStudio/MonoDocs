#!/usr/bin/env bash
set -euo pipefail

IMAGE_NAME="localhost/monoharness-docs"
SERVICE_NAME="monoharness-docs.service"
HEALTH_URL="http://127.0.0.1:3030/manifest.json"
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

cd "$REPO_DIR"

echo "[deploy] Tagging existing :latest as :previous (if present)..."
HAS_PREVIOUS=0
if podman image exists "${IMAGE_NAME}:latest"; then
  podman tag "${IMAGE_NAME}:latest" "${IMAGE_NAME}:previous"
  HAS_PREVIOUS=1
fi

rollback() {
  echo "[deploy] ERROR: deployment failed; rolling back..." >&2
  if [[ "$HAS_PREVIOUS" -eq 1 ]]; then
    podman tag "${IMAGE_NAME}:previous" "${IMAGE_NAME}:latest"
    systemctl --user restart "$SERVICE_NAME" || true
    echo "[deploy] Rolled back to :previous." >&2
  else
    echo "[deploy] No :previous image available to roll back." >&2
  fi
  exit 1
}

echo "[deploy] Building ${IMAGE_NAME}:latest from deploy/Containerfile..."
if ! podman build -f deploy/Containerfile -t "${IMAGE_NAME}:latest" .; then
  rollback
fi

echo "[deploy] Restarting ${SERVICE_NAME}..."
if ! systemctl --user restart "$SERVICE_NAME"; then
  rollback
fi

echo "[deploy] Waiting up to 30s for healthcheck at ${HEALTH_URL}..."
for i in $(seq 1 30); do
  if curl -fsS --max-time 2 "$HEALTH_URL" >/dev/null 2>&1; then
    echo "[deploy] Healthcheck passed after ${i}s!"
    exit 0
  fi
  sleep 1
done

echo "[deploy] Healthcheck timed out after 30s." >&2
rollback
