#!/bin/sh
# nginx entrypoint hook: copy the pristine Brewbox build and swap the build-time placeholder for the
# Development environment key that the `setup` service wrote to the shared /demo-env volume.
set -eu
ENV_FILE=/demo-env/brewbox.env
if [ ! -f "$ENV_FILE" ]; then
  echo "[brewbox] $ENV_FILE is missing: the setup service has not run" >&2
  exit 1
fi
KEY=$(sed -n 's/^VITE_FLAGSMITH_ENVIRONMENT_KEY=//p' "$ENV_FILE" | tr -d '\r"'"'")
case "$KEY" in
  ''|*[!A-Za-z0-9_-]*) echo "[brewbox] invalid VITE_FLAGSMITH_ENVIRONMENT_KEY in $ENV_FILE" >&2; exit 1 ;;
esac
rm -rf /srv/brewbox
cp -r /opt/brewbox-dist /srv/brewbox
grep -rl '__EXPOSCOPE_DEMO_ENV_KEY__' /srv/brewbox | xargs -r sed -i "s/__EXPOSCOPE_DEMO_ENV_KEY__/${KEY}/g"
echo "[brewbox] serving on :5183 with Flagsmith proxied at /api/"
