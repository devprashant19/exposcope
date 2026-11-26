#!/usr/bin/env bash
# Idempotent bootstrap for self-hosted Flagsmith + Exposcope Demo org/project/envs + Postgres warehouse.
set -euo pipefail

API_BASE="${FLAGSMITH_HOST:-http://localhost:8000}"
ENV_FILE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/flagsmith.env"

ADMIN_EMAIL="${EXPOSCOPE_ADMIN_EMAIL:-admin@exposcope.local}"
ADMIN_PASSWORD="${EXPOSCOPE_ADMIN_PASSWORD:-ExposcopeDevPassword!2026}"

echo "Waiting for Flagsmith at ${API_BASE}/health/liveness/ ..."
for i in $(seq 1 60); do
  if curl -fsS "${API_BASE}/health/liveness/" >/dev/null 2>&1; then
    break
  fi
  if [ "$i" -eq 60 ]; then
    echo "ERROR: Flagsmith did not become healthy in time." >&2
    exit 1
  fi
  sleep 2
done

python3_cmd="python3"
if ! command -v python3 >/dev/null 2>&1; then
  python3_cmd="python"
fi

"$python3_cmd" - "$API_BASE" "$ENV_FILE" "$ADMIN_EMAIL" "$ADMIN_PASSWORD" <<'PYEOF'
import json
import os
import sys
import urllib.error
import urllib.request

api_base, env_file, email, password = sys.argv[1:5]

def req(method, path, body=None, token=None):
    url = f"{api_base}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Token {token}"
    r = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(r, timeout=15) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8")
        try:
            payload = json.loads(raw)
        except Exception:
            payload = raw
        return e.code, payload

code, version = req("GET", "/version/")
if code != 200:
    print(f"ERROR checking /version/: {code} {version}", file=sys.stderr)
    sys.exit(1)

has_users = version.get("self_hosted_data", {}).get("has_users", False)
exp_enabled = version.get("experimentation_enabled", False)
print(f"Flagsmith version info: has_users={has_users}, experimentation_enabled={exp_enabled}")
if not exp_enabled:
    print("ERROR: EXPERIMENTATION_ENABLED is false!", file=sys.stderr)
    sys.exit(1)

if not has_users:
    code, auth = req("POST", "/api/v1/auth/users/", {
        "email": email,
        "password": password,
        "re_password": password,
        "first_name": "Admin",
        "last_name": "User",
        "superuser": True,
    })
    if code not in (200, 201):
        print(f"ERROR creating admin user: {code} {auth}", file=sys.stderr)
        sys.exit(1)
    token = auth["key"]
    print(f"Created admin user {email}")
else:
    code, auth = req("POST", "/api/v1/auth/login/", {"email": email, "password": password})
    if code != 200:
        print(f"ERROR logging in as {email}: {code} {auth}", file=sys.stderr)
        sys.exit(1)
    token = auth["key"]
    print(f"Authenticated as {email}")

# 1. Organisation: Exposcope Demo
code, orgs = req("GET", "/api/v1/organisations/", token=token)
org_list = orgs.get("results", orgs) if isinstance(orgs, dict) else orgs
org = next((o for o in org_list if o["name"] == "Exposcope Demo"), None)
if not org:
    code, org = req("POST", "/api/v1/organisations/", {"name": "Exposcope Demo"}, token=token)
    if code not in (200, 201):
        print(f"ERROR creating organisation: {code} {org}", file=sys.stderr)
        sys.exit(1)
org_id = org["id"]
print(f"Organisation: {org['name']} (id={org_id})")

# 2. Project: Brewbox
code, projs = req("GET", f"/api/v1/projects/?organisation={org_id}", token=token)
proj_list = projs.get("results", projs) if isinstance(projs, dict) else projs
proj = next((p for p in proj_list if p["name"] == "Brewbox"), None)
if not proj:
    code, proj = req("POST", "/api/v1/projects/", {"name": "Brewbox", "organisation": org_id}, token=token)
    if code not in (200, 201):
        print(f"ERROR creating project: {code} {proj}", file=sys.stderr)
        sys.exit(1)
proj_id = proj["id"]
print(f"Project: {proj['name']} (id={proj_id})")

# 3. Environments: Development and Production
code, envs = req("GET", f"/api/v1/environments/?project={proj_id}", token=token)
env_list = envs.get("results", envs) if isinstance(envs, dict) else envs
env_map = {e["name"]: e for e in env_list}
for env_name in ("Development", "Production"):
    if env_name not in env_map:
        code, env_obj = req("POST", "/api/v1/environments/", {"name": env_name, "project": proj_id}, token=token)
        if code not in (200, 201):
            print(f"ERROR creating env {env_name}: {code} {env_obj}", file=sys.stderr)
            sys.exit(1)
        env_map[env_name] = env_obj
        print(f"Created environment {env_name}")
    else:
        print(f"Reused environment {env_name}")

dev_key = env_map["Development"]["api_key"]
prod_key = env_map["Production"]["api_key"]

# 4. Connect flagsmith_database warehouse for Development & Production
for env_name in ("Development", "Production"):
    ekey = env_map[env_name]["api_key"]
    code, existing_wh = req("GET", f"/api/v1/environments/{ekey}/warehouse-connections/", token=token)
    wh_list = existing_wh.get("results", existing_wh) if isinstance(existing_wh, dict) else (existing_wh or [])
    if not wh_list:
        code, wh = req(
            "POST",
            f"/api/v1/environments/{ekey}/warehouse-connections/",
            {"warehouse_type": "postgres", "config": {"source": "flagsmith_database"}},
            token=token,
        )
        if code not in (200, 201):
            print(f"ERROR connecting warehouse for {env_name}: {code} {wh}", file=sys.stderr)
            sys.exit(1)
        print(f"Connected flagsmith_database warehouse for {env_name}: status={wh.get('status')}")
    else:
        print(f"Warehouse already connected for {env_name}: status={wh_list[0].get('status')}")

# 5. Master API key for CLI & automation (reuse existing from env_file if present)
existing_vars = {}
if os.path.exists(env_file):
    with open(env_file, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line.startswith("export "):
                line = line[7:]
            if "=" in line and not line.startswith("#"):
                k, v = line.split("=", 1)
                existing_vars[k.strip()] = v.strip().strip('"').strip("'")

master_key = existing_vars.get("FLAGSMITH_API_KEY", "")
if not master_key:
    code, mk = req(
        "POST",
        f"/api/v1/organisations/{org_id}/master-api-keys/",
        {"name": "Exposcope CLI", "is_admin": True},
        token=token,
    )
    if code not in (200, 201):
        print(f"ERROR creating master API key: {code} {mk}", file=sys.stderr)
        sys.exit(1)
    master_key = mk["key"]
    print("Created organisation master API key for Flagsmith CLI")
else:
    print("Reusing existing FLAGSMITH_API_KEY from infra/flagsmith.env")

with open(env_file, "w", encoding="utf-8", newline="\n") as f:
    f.write("# Generated by infra/bootstrap.sh (gitignored)\n")
    f.write(f"export FLAGSMITH_API_URL={api_base}\n")
    f.write(f"export FLAGSMITH_REST_URL={api_base}/api/v1/\n")
    f.write(f"export FLAGSMITH_API_KEY_localhost_8000={master_key}\n")
    f.write(f"export FLAGSMITH_API_KEY={master_key}\n")
    f.write(f"export FLAGSMITH_ENVIRONMENT_KEY={dev_key}\n")
    f.write(f"export FLAGSMITH_PROD_ENVIRONMENT_KEY={prod_key}\n")
    f.write(f"export FLAGSMITH_ORG_ID={org_id}\n")
    f.write(f"export FLAGSMITH_PROJECT_ID={proj_id}\n")
    f.write(f"export EXPOSCOPE_USER_TOKEN={token}\n")
    f.write("export FLAGSMITH_DATABASE_URL=postgresql://postgres:password@localhost:5432/flagsmith\n")

try:
    os.chmod(env_file, 0o600)
except Exception:
    pass

print(f"Wrote {env_file}")
print(f"Development key: {dev_key[:8]}... (saved in flagsmith.env)")
PYEOF
