"""Seeded clear-winner traffic generator for Development-only throwaway skill verification.

Uses the official Flagsmith Python SDK (`track_exposure_event`, `track_event`, `EventProcessorConfig`)
to send balanced synthetic exposures + conversion events so Flagsmith's `/results/` reaches verdict=ship.
Wait loops poll Postgres ingestion and Flagsmith `/exposures/` & `/results/` without leaking keys.
"""

import argparse
import json
import os
import random
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from flagsmith import Flagsmith
from flagsmith.analytics import EventProcessorConfig


def load_env_file() -> None:
    repo_root = Path(__file__).resolve().parents[3]
    env_file = repo_root / "infra" / "flagsmith.env"
    if not env_file.exists():
        raise SystemExit(f"Missing {env_file}")
    for line in env_file.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        if s.startswith("export "):
            s = s[7:]
        if "=" in s:
            k, v = s.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def api_json(url: str, token: str, method: str = "GET", body: dict | None = None) -> dict:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Authorization": f"Token {token}", "Content-Type": "application/json"},
        method=method,
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        raw = resp.read().decode("utf-8")
        return json.loads(raw) if raw else {}


def wait_for_pg_ingestion(env_key: str, feature: str, prefix: str, target: int) -> None:
    sql = (
        "SELECT COUNT(*) FROM experimentation_sdkexperimentationevent "
        f"WHERE environment_key = '{env_key}' AND event = '$flag_exposure' "
        f"AND feature_name = '{feature}' AND identifier LIKE '{prefix}-%';"
    )
    deadline = time.time() + 45.0
    while time.time() < deadline:
        r = subprocess.run(
            ["docker", "exec", "exposcope_flagsmith_postgres", "psql", "-U", "postgres", "-d", "flagsmith", "-tAc", sql],
            capture_output=True,
            text=True,
        )
        if r.returncode == 0 and r.stdout.strip().isdigit():
            if int(r.stdout.strip()) >= target:
                return
        time.sleep(1.5)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--feature", required=True)
    parser.add_argument("--variant", required=True)
    parser.add_argument("--metric", required=True)
    parser.add_argument("--visitors", type=int, default=1200)
    parser.add_argument("--control-rate", type=float, default=0.10)
    parser.add_argument("--variant-rate", type=float, default=0.28)
    args = parser.parse_args()

    load_env_file()
    env_key = os.environ["FLAGSMITH_ENVIRONMENT_KEY"]
    api_host = os.environ.get("FLAGSMITH_API_URL", "http://localhost:8000").rstrip("/")
    user_token = os.environ["EXPOSCOPE_USER_TOKEN"]
    rest_url = os.environ.get("FLAGSMITH_REST_URL", f"{api_host}/api/v1/").rstrip("/") + "/"
    events_url = os.environ.get("FLAGSMITH_EVENTS_URL", f"{api_host}/api/").rstrip("/") + "/"

    exps = api_json(f"{rest_url}environments/{env_key}/experiments/", user_token).get("results", [])
    exp = next((e for e in exps if e["feature"]["name"] == args.feature and e["status"] == "running"), None)
    if not exp:
        raise SystemExit(f"ERROR: No running experiment for {args.feature}")

    rng = random.Random(20261128)
    fs = Flagsmith(
        environment_key=env_key,
        api_url=rest_url,
        enable_events=True,
        event_processor_config=EventProcessorConfig(
            events_api_url=events_url,
            max_buffer_items=1000,
            flush_interval_seconds=2.0,
        ),
    )

    prefix = f"seeded-e2e-{int(time.time())}"
    counts = {"control": 0, args.variant: 0, "conv_control": 0, f"conv_{args.variant}": 0}
    for i in range(args.visitors):
        ident = f"{prefix}-{i}"
        arm = args.variant if (i % 2 == 1) else "control"
        counts[arm] += 1
        fs.track_exposure_event(args.feature, identifier=ident, value=arm, metadata={"experiment_id": exp["id"], "seeded": True})
        fs.track_event(f"seen_{args.feature}", identifier=ident, metadata={"variant": arm, "exposcope": 1, "seeded": True})
        p = args.variant_rate if arm == args.variant else args.control_rate
        if rng.random() < p:
            counts[f"conv_{arm}"] += 1
            fs.track_event(args.metric, identifier=ident, metadata={"seeded": True})
        if (i + 1) % 200 == 0:
            fs.flush_events()

    fs.flush_events()
    fs.close()

    wait_for_pg_ingestion(env_key, args.feature, prefix, args.visitors)

    exp_base = f"{rest_url}environments/{env_key}/experiments/{exp['id']}"
    api_json(f"{exp_base}/exposures/refresh/", user_token, method="POST", body={})
    for _ in range(15):
        time.sleep(1.5)
        d = api_json(f"{exp_base}/exposures/", user_token)
        if d.get("exposures"):
            break

    try:
        api_json(f"{exp_base}/results/refresh/", user_token, method="POST", body={})
    except urllib.error.HTTPError as e:
        print(f"results/refresh note: HTTP {e.code}", file=sys.stderr)

    results_ready = False
    for _ in range(20):
        time.sleep(1.5)
        d = api_json(f"{exp_base}/results/", user_token)
        if d.get("results"):
            results_ready = True
            break

    print(f"[SEEDED] feature={args.feature} exp={exp['id']} visitors={args.visitors} counts={json.dumps(counts)} results_ready={results_ready}")


if __name__ == "__main__":
    main()
