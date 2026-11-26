#!/usr/bin/env bash
# Sets up Brewbox features, keyed multivariate variants, metrics, and experiments E1 & E2 in self-hosted Flagsmith.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
ENV_FILE="${REPO_ROOT}/infra/flagsmith.env"
BREWBOX_ENV="${REPO_ROOT}/apps/brewbox/.env.local"

if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: Missing $ENV_FILE. Run ./infra/bootstrap.sh first." >&2
  exit 1
fi

# shellcheck disable=SC1090
source "$ENV_FILE"

python3_cmd="python3"
if ! command -v python3 >/dev/null 2>&1; then
  python3_cmd="python"
fi

"$python3_cmd" - "$FLAGSMITH_API_URL" "$EXPOSCOPE_USER_TOKEN" "$FLAGSMITH_PROJECT_ID" "$FLAGSMITH_ENVIRONMENT_KEY" "$BREWBOX_ENV" <<'PYEOF'
import json
import sys
import urllib.error
import urllib.parse
import urllib.request

api_host, token, project_id, env_key, brewbox_env = sys.argv[1:6]
base = api_host.rstrip("/") + "/api/v1"

def req(method, path, body=None):
    url = f"{base}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json", "Authorization": f"Token {token}"}
    r = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=20) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        raise RuntimeError(f"{method} {path} -> {e.code}: {raw}")

def ensure_feature(name, default_value, variant_value, variant_key):
    _, data = req("GET", f"/projects/{project_id}/features/?search={name}")
    items = data.get("results", data)
    feat = next((f for f in items if f["name"] == name), None)
    if not feat:
        _, feat = req("POST", f"/projects/{project_id}/features/", {
            "name": name,
            "type": "MULTIVARIATE",
            "initial_value": default_value,
            "default_enabled": True,
        })
        print(f"Created feature {name} (id={feat['id']})")
    else:
        print(f"Reused feature {name} (id={feat['id']})")

    _, detail = req("GET", f"/projects/{project_id}/features/{feat['id']}/")
    mv = next((o for o in detail.get("multivariate_options", []) if o.get("string_value") == variant_value), None)
    if not mv:
        _, mv = req("POST", f"/projects/{project_id}/features/{feat['id']}/mv-options/", {
            "feature": feat["id"],
            "type": "unicode",
            "string_value": variant_value,
            "key": variant_key,
            "default_percentage_allocation": 0,
        })
        print(f"Added keyed MV option {variant_key}={variant_value} to {name}")
    elif not mv.get("key"):
        _, mv = req("PATCH", f"/projects/{project_id}/features/{feat['id']}/mv-options/{mv['id']}/", {
            "feature": feat["id"],
            "type": "unicode",
            "string_value": variant_value,
            "key": variant_key,
            "default_percentage_allocation": 0,
        })
        print(f"Patched MV option key={variant_key} on {name}")

    _, env_states = req("GET", f"/environments/{env_key}/featurestates/?feature={feat['id']}")
    st = (env_states.get("results", env_states) or [None])[0]
    if st and not st.get("enabled"):
        req("PUT", f"/environments/{env_key}/featurestates/{st['id']}/", {
            **st,
            "enabled": True,
            "feature_state_value": default_value,
        })
    return feat, mv

def ensure_metric(name, event_name, direction):
    _, data = req("GET", f"/environments/{env_key}/experiment-metrics/?q={urllib.parse.quote(name)}")
    items = data.get("results", data)
    metric = next((m for m in items if m["name"] == name), None)
    if not metric:
        _, metric = req("POST", f"/environments/{env_key}/experiment-metrics/", {
            "name": name,
            "aggregation": "occurrence",
            "direction": direction,
            "definition": {"version": 1, "event": event_name},
        })
        print(f"Created metric {name} ({event_name})")
    else:
        print(f"Reused metric {name} (id={metric['id']})")
    return metric

def ensure_experiment(name, feat, mv, hypothesis, metrics_spec, default_value):
    _, data = req("GET", f"/environments/{env_key}/experiments/?q={feat['name']}")
    items = data.get("results", data)
    active = next((e for e in items if e.get("feature", {}).get("id") == feat["id"] and e["status"] != "completed"), None)
    if active:
        print(f"Reused experiment {active['name']} (id={active['id']}, status={active['status']})")
        exp = active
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
        print(f"Started experiment {name} (id={exp['id']})")
    return exp

f1, mv1 = ensure_feature("free_shipping_banner", "control", "banner", "banner")
f2, mv2 = ensure_feature("checkout_cta_copy", "control", "urgent", "urgent")

m_completed = ensure_metric("Checkout Completed", "checkout_completed", "up")
m_error = ensure_metric("Checkout Error", "checkout_error", "down")

e1 = ensure_experiment(
    "Free shipping banner",
    f1,
    mv1,
    "Showing a free express shipping banner increases checkout completion by >= 5%.",
    [{"metric": m_completed["id"], "expected_direction": "increase"}],
    "control",
)
e2 = ensure_experiment(
    "Checkout CTA copy",
    f2,
    mv2,
    "Urgent CTA copy ('Get it tomorrow') increases checkout completion by >= 3% without raising errors.",
    [
        {"metric": m_completed["id"], "expected_direction": "increase"},
        {"metric": m_error["id"], "expected_direction": "not_increase"},
    ],
    "control",
)

with open(brewbox_env, "w", encoding="utf-8", newline="\n") as f:
    f.write(f"VITE_FLAGSMITH_ENVIRONMENT_KEY={env_key}\n")
    f.write(f"VITE_FLAGSMITH_API_URL={api_host.rstrip('/')}/api/v1/\n")
    f.write(f"VITE_FLAGSMITH_EVENTS_URL={api_host.rstrip('/')}/api/\n")

print(f"Wrote {brewbox_env}")
print(f"Experiments ready: E1={e1['id']} ({e1['status']}), E2={e2['id']} ({e2['status']})")
PYEOF
