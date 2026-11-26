#!/usr/bin/env bash
# Sets up Brewbox experiment E1 (free_shipping_banner) on Flagsmith CLOUD, idempotently.
#
# Reads infra/flagsmith.cloud.env (gitignored), mirrors setup-experiments.sh (self-hosted):
#   feature free_shipping_banner (MULTIVARIATE, control="control") + keyed MV option banner
#   metric "Checkout Completed" (event checkout_completed, occurrence, direction up)
#   experiment "Free shipping banner (Cloud)" (rollout 100%, 50/50, expected increase) -> start
# and writes apps/brewbox/.env.cloud.local so `vite --mode cloud` talks to Cloud.
#
# Safety:
#   - Refuses to run against an environment named "Production" (override: EXPOSCOPE_ALLOW_PRODUCTION=1).
#   - Refuses if the environment key does not belong to FLAGSMITH_PROJECT_ID.
#   - Never deletes anything. Stops on HTTP 402/403 (plan limits / permissions).
#   - Logs every call as "method path -> status" (no secrets) to docs/evidence/cloud/calls.log.
#
# Auth: Flagsmith CLI v2 refuses legacy personal tokens ("legacy user authtoken, which is not
# supported"), so admin calls use the REST API directly with `Authorization: Token <personal token>`.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
ENV_FILE="${EXPOSCOPE_CLOUD_ENV_FILE:-${REPO_ROOT}/infra/flagsmith.cloud.env}"
BREWBOX_ENV="${REPO_ROOT}/apps/brewbox/.env.cloud.local"
CALLS_LOG="${EXPOSCOPE_CLOUD_CALLS_LOG:-${REPO_ROOT}/docs/evidence/cloud/calls.log}"

if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: Missing $ENV_FILE (copy the template, fill FLAGSMITH_ENVIRONMENT_KEY + EXPOSCOPE_USER_TOKEN)." >&2
  exit 1
fi

# shellcheck disable=SC1090
set -a; source "$ENV_FILE"; set +a

: "${FLAGSMITH_ENVIRONMENT_KEY:?FLAGSMITH_ENVIRONMENT_KEY is empty in $ENV_FILE}"
: "${EXPOSCOPE_USER_TOKEN:?EXPOSCOPE_USER_TOKEN is empty in $ENV_FILE}"
: "${FLAGSMITH_PROJECT_ID:?FLAGSMITH_PROJECT_ID is empty in $ENV_FILE}"

PY="${EXPOSCOPE_PYTHON:-}"
if [ -z "$PY" ]; then
  if [ -x "${REPO_ROOT}/.venv/Scripts/python.exe" ]; then PY="${REPO_ROOT}/.venv/Scripts/python.exe";
  elif [ -x "${REPO_ROOT}/.venv/bin/python" ]; then PY="${REPO_ROOT}/.venv/bin/python";
  elif command -v python3 >/dev/null 2>&1; then PY=python3; else PY=python; fi
fi

mkdir -p "$(dirname "$CALLS_LOG")"

"$PY" - "${FLAGSMITH_REST_URL:-https://api.flagsmith.com/api/v1/}" "$BREWBOX_ENV" "$CALLS_LOG" <<'PYEOF'
import datetime
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

rest_url, brewbox_env, calls_log = sys.argv[1:4]
base = rest_url.rstrip("/")
token = os.environ["EXPOSCOPE_USER_TOKEN"]
env_key = os.environ["FLAGSMITH_ENVIRONMENT_KEY"]
project_id = int(os.environ["FLAGSMITH_PROJECT_ID"])
sdk_api = os.environ.get("BREWBOX_CLOUD_SDK_API_URL", "https://edge.api.flagsmith.com/api/v1/")
events_api = os.environ.get("FLAGSMITH_EVENTS_URL", "https://events.api.flagsmith.com/")
SECRETS = [s for s in (token, env_key) if s]


def redact(text):
    for s in SECRETS:
        text = text.replace(s, "[REDACTED]")
    return text


def log(method, path, status, note=""):
    ts = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    line = f"{ts} setup-cloud {method} {redact('/api/v1' + path)} -> {status}"
    if note:
        line += f" {redact(note)}"
    with open(calls_log, "a", encoding="utf-8", newline="\n") as f:
        f.write(line + "\n")


class PlanLimit(RuntimeError):
    pass


def req(method, path, body=None):
    url = f"{base}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json", "Authorization": f"Token {token}"}
    r = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=30) as resp:
            raw = resp.read().decode("utf-8")
            log(method, path, resp.status)
            return resp.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        log(method, path, e.code)
        if e.code in (402, 403):
            raise PlanLimit(f"{method} {redact(path)} -> {e.code}: {redact(raw[:400])}")
        raise RuntimeError(f"{method} {redact(path)} -> {e.code}: {redact(raw[:400])}")


def results(data):
    return data.get("results", data) if isinstance(data, dict) else data


def guard_environment():
    _, env = req("GET", f"/environments/{env_key}/")
    if int(env.get("project", -1)) != project_id:
        raise SystemExit(f"Refusing: environment belongs to project {env.get('project')}, not FLAGSMITH_PROJECT_ID={project_id}.")
    if env.get("name", "").strip().lower() == "production" and os.environ.get("EXPOSCOPE_ALLOW_PRODUCTION") != "1":
        raise SystemExit("Refusing: the environment key points at an environment named 'Production'.")
    print(f"Target: project {project_id}, environment '{env.get('name')}' (id={env.get('id')})")
    return env


def ensure_feature(name, default_value, variant_value, variant_key):
    _, data = req("GET", f"/projects/{project_id}/features/?search={urllib.parse.quote(name)}")
    feat = next((f for f in results(data) if f["name"] == name), None)
    if not feat:
        # Nested multivariate_options on create drops `key` (verified on 2.295.2), so the option
        # is added separately through mv-options/ below.
        _, feat = req("POST", f"/projects/{project_id}/features/", {
            "name": name,
            "type": "MULTIVARIATE",
            "initial_value": default_value,
            # Feature creation is project-wide, so it also creates a state in every other
            # environment. Create it DISABLED so no other environment (e.g. Production) serves it;
            # the Development experiment rollout enables it for enrolled identities.
            "default_enabled": False,
            "description": "Exposcope Cloud demo (Brewbox E1). Synthetic xs-/seeded- identities only.",
        })
        print(f"Created feature {name} (id={feat['id']})")
    else:
        print(f"Reused feature {name} (id={feat['id']})")

    _, opts = req("GET", f"/projects/{project_id}/features/{feat['id']}/mv-options/")
    mv = next((o for o in results(opts) if o.get("string_value") == variant_value), None)
    if not mv:
        _, mv = req("POST", f"/projects/{project_id}/features/{feat['id']}/mv-options/", {
            "feature": feat["id"],
            "type": "unicode",
            "string_value": variant_value,
            "key": variant_key,
            "default_percentage_allocation": 0,
        })
        print(f"Added keyed MV option {variant_key}={variant_value} (id={mv['id']})")
    elif not mv.get("key"):
        _, mv = req("PATCH", f"/projects/{project_id}/features/{feat['id']}/mv-options/{mv['id']}/", {
            "feature": feat["id"],
            "type": "unicode",
            "string_value": variant_value,
            "key": variant_key,
            "default_percentage_allocation": mv.get("default_percentage_allocation", 0),
        })
        print(f"Patched MV option key={variant_key} (id={mv['id']})")
    else:
        print(f"Reused MV option {mv.get('key')}={variant_value} (id={mv['id']})")
    return feat, mv


def ensure_metric(name, event_name, direction):
    _, data = req("GET", f"/environments/{env_key}/experiment-metrics/")
    metric = next((m for m in results(data) if m["name"] == name), None)
    if not metric:
        _, metric = req("POST", f"/environments/{env_key}/experiment-metrics/", {
            "name": name,
            "aggregation": "occurrence",
            "direction": direction,
            "definition": {"version": 1, "event": event_name},
        })
        print(f"Created metric {name} -> {event_name} (id={metric['id']})")
    else:
        print(f"Reused metric {name} (id={metric['id']})")
    return metric


def ensure_experiment(name, feat, mv, hypothesis, metrics_spec, default_value):
    _, data = req("GET", f"/environments/{env_key}/experiments/")
    exp = next((e for e in results(data)
                if (e.get("feature") or {}).get("id") == feat["id"] and e["status"] != "completed"), None)
    if exp:
        print(f"Reused experiment {exp['name']} (id={exp['id']}, status={exp['status']})")
    else:
        _, exp = req("POST", f"/environments/{env_key}/experiments/", {
            "name": name,
            "feature": feat["id"],
            "hypothesis": hypothesis,
            "metrics": metrics_spec,
            "experiment_rollout": {
                "enabled": True,
                "rollout_percentage": 100,
                "feature_state_value": {"type": "string", "value": default_value},
                "multivariate_feature_state_values": [
                    {"multivariate_feature_option": mv["id"], "percentage_allocation": 50},
                ],
            },
        })
        print(f"Created experiment {name} (id={exp['id']})")
    if exp["status"] == "created":
        _, exp = req("POST", f"/environments/{env_key}/experiments/{exp['id']}/start/", {})
        print(f"Started experiment {name} (id={exp['id']}, status={exp['status']})")
    return exp


try:
    guard_environment()
    f1, mv1 = ensure_feature("free_shipping_banner", "control", "banner", "banner")
    m1 = ensure_metric("Checkout Completed", "checkout_completed", "up")
    e1 = ensure_experiment(
        "Free shipping banner (Cloud)",
        f1,
        mv1,
        "Showing a free express shipping banner increases checkout completion by >= 5% "
        "(Flagsmith Cloud replica of the self-hosted Brewbox E1; synthetic traffic only).",
        [{"metric": m1["id"], "expected_direction": "increase"}],
        "control",
    )
except PlanLimit as exc:
    print(f"STOP: Flagsmith Cloud refused the call (plan limit or permission): {exc}", file=sys.stderr)
    sys.exit(3)

with open(brewbox_env, "w", encoding="utf-8", newline="\n") as f:
    f.write("# Generated by apps/brewbox/scripts/setup-cloud.sh (gitignored). Used by `vite --mode cloud`.\n")
    f.write(f"VITE_FLAGSMITH_ENVIRONMENT_KEY={env_key}\n")
    f.write(f"VITE_FLAGSMITH_API_URL={sdk_api}\n")
    f.write(f"VITE_FLAGSMITH_EVENTS_URL={events_api}\n")

print(f"Wrote {os.path.relpath(brewbox_env)} (Vite mode 'cloud')")
print(json.dumps({
    "feature_id": f1["id"],
    "mv_option_id": mv1["id"],
    "mv_option_key": mv1.get("key"),
    "metric_id": m1["id"],
    "experiment_id": e1["id"],
    "experiment_status": e1["status"],
}))
PYEOF
