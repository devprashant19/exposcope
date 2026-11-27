#!/usr/bin/env bash
# One-shot, idempotent setup for the Docker demo: runs the same scripts as the local Quick Start against the
# Flagsmith container. Their outputs (infra/flagsmith.env, apps/brewbox/.env.local) are symlinks into the
# shared /demo-env volume (see infra/docker/Dockerfile, target `setup`), never into the repo.
set -euo pipefail

export FLAGSMITH_HOST="${FLAGSMITH_HOST:-http://flagsmith:8000}"
start=$(date +%s)

echo "[setup] bootstrapping Flagsmith at ${FLAGSMITH_HOST} (admin, org, project, environments, keys)"
bash /work/infra/bootstrap.sh

echo "[setup] creating the Brewbox features, metrics and experiments"
bash /work/apps/brewbox/scripts/setup-experiments.sh

# The exposcope container reads this file through EXPOSCOPE_ENV_FILE; point the warehouse URL at the
# postgres service instead of the host-side localhost:5432 that bootstrap writes for the local flow.
sed -i 's#^export FLAGSMITH_DATABASE_URL=.*#export FLAGSMITH_DATABASE_URL=postgresql://postgres:password@postgres:5432/flagsmith#' /demo-env/flagsmith.env
chmod 0644 /demo-env/flagsmith.env /demo-env/brewbox.env

echo "[setup] done in $(( $(date +%s) - start ))s"
