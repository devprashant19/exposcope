#!/usr/bin/env bash
# Docker demo entrypoint: serve the console, run one real audit of planted bug B1 against the Brewbox and
# Flagsmith containers (streamed live to /live), then keep the console up.
set -uo pipefail
cd /app

export EXPOSCOPE_ENV_FILE="${EXPOSCOPE_ENV_FILE:-/demo-env/flagsmith.env}"
UI_PORT="${EXPOSCOPE_UI_PORT:-4791}"
BREWBOX_URL="http://${BREWBOX_HOST:-brewbox}:${BREWBOX_PORT:-5183}"
log() { printf '\033[36m[exposcope-demo]\033[0m %s\n' "$*"; }

if [ ! -f "$EXPOSCOPE_ENV_FILE" ]; then
  log "ERROR: $EXPOSCOPE_ENV_FILE is missing (the setup service writes it)."
  exit 1
fi

node packages/cli/dist/index.js ui --host 0.0.0.0 --port "$UI_PORT" &
UI_PID=$!
trap 'kill "$UI_PID" 2>/dev/null; exit 0' TERM INT
log "Console: http://localhost:${EXPOSCOPE_UI_HOST_PORT:-$UI_PORT}  (open /live now: the audit streams there)"

for _ in $(seq 1 60); do
  node -e "fetch(process.argv[1]).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" "$BREWBOX_URL/" && break
  sleep 1
done

if [ "${EXPOSCOPE_DEMO_AUDIT:-1}" = "1" ]; then
  RUN_ID="docker-b1-$(date +%Y%m%d-%H%M%S)"
  log "Auditing free_shipping_banner with planted bug B1 (run ${RUN_ID}) ..."
  t0=$(date +%s)
  node packages/cli/dist/index.js run --feature free_shipping_banner --run-id "$RUN_ID" \
    --query-extra lab=B1 --xray --watch --no-llm --no-start
  code=$?
  log "Audit finished: exit ${code} in $(( $(date +%s) - t0 ))s."
  log "Report: http://localhost:${EXPOSCOPE_UI_HOST_PORT:-$UI_PORT}/audits/${RUN_ID}"
  mkdir -p /app/.exposcope && echo "${RUN_ID} ${code}" > /app/.exposcope/demo-audit.done
fi

wait "$UI_PID"
