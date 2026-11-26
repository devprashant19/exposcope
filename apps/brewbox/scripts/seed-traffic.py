"""Seeded demo traffic generator for Brewbox Experiment E1 & E2.

Uses the official Flagsmith Python SDK (`get_experiment_flag`, `track_event`,
`EventProcessorConfig`) to seed ~4,000 synthetic identities with current timestamps.
The conversion rates encode a genuine +7.4% lift among users who saw the banner
diluted by 58% non-scrolling visitors, so Flagsmith's results page displays the
noisy/inconclusive '+3.1% diluted' demo story.

All output clearly labels this traffic as SEEDED (never presented as real production lift).

Flagsmith Cloud: set EXPOSCOPE_ENV_FILE=infra/flagsmith.cloud.env (and e.g. SEED_VISITORS=300).
FLAGSMITH_REST_URL / FLAGSMITH_EVENTS_URL from that file point the SDK at api.flagsmith.com and
events.api.flagsmith.com; SEED_CALLS_LOG=<path> appends "method path -> status" lines (no secrets).
"""

import os
import random
import sys
import time
import urllib.request
import json
import datetime
from pathlib import Path
from flagsmith import Flagsmith
from flagsmith.analytics import EventProcessorConfig


def load_env_file() -> dict[str, str]:
    repo_root = Path(__file__).resolve().parents[3]
    override = os.environ.get("EXPOSCOPE_ENV_FILE", "").strip()
    env_file = (repo_root / override) if override else (repo_root / "infra" / "flagsmith.env")
    if override and not env_file.exists():
        raise SystemExit(f"EXPOSCOPE_ENV_FILE points at {env_file}, which does not exist.")
    values: dict[str, str] = {}
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            s = line.strip()
            if not s or s.startswith("#"):
                continue
            if s.startswith("export "):
                s = s[7:]
            if "=" in s:
                k, v = s.split("=", 1)
                values[k.strip()] = v.strip().strip('"').strip("'")
    for k, v in values.items():
        os.environ.setdefault(k, v)
    return values


def main() -> None:
    load_env_file()
    env_key = os.environ["FLAGSMITH_ENVIRONMENT_KEY"]
    api_host = os.environ.get("FLAGSMITH_API_URL", "http://localhost:8000").rstrip("/")
    user_token = os.environ.get("EXPOSCOPE_USER_TOKEN", "")

    rest_url = os.environ.get("FLAGSMITH_REST_URL", f"{api_host}/api/v1/").rstrip("/") + "/"
    events_url = os.environ.get("FLAGSMITH_EVENTS_URL", f"{api_host}/api/").rstrip("/") + "/"
    calls_log = os.environ.get("SEED_CALLS_LOG", "")

    def log_call(method: str, path: str, status: object) -> None:
        if not calls_log:
            return
        ts = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        safe = path.replace(env_key, "[REDACTED]")
        with open(calls_log, "a", encoding="utf-8", newline="\n") as f:
            f.write(f"{ts} seed-traffic {method} {safe} -> {status}\n")

    total_visitors = int(os.environ.get("SEED_VISITORS", "4000"))
    mode = os.environ.get("SEED_MODE", "diluted")  # "diluted" (v1) or "fixed" (v2 with seen_)
    rng = random.Random(20261126)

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

    print(f"[SEEDED] Seeding {total_visitors} synthetic visitors (mode={mode}) into Flagsmith at {api_host}...")
    t0 = time.time()

    # Fetch experiment IDs for fast deterministic exposure seeding via official SDK
    headers = {"Authorization": f"Token {user_token}", "Content-Type": "application/json"}
    req = urllib.request.Request(f"{rest_url}environments/{env_key}/experiments/", headers=headers)
    with urllib.request.urlopen(req, timeout=15) as resp:
        log_call("GET", f"/api/v1/environments/{env_key}/experiments/", resp.status)
        exps = json.loads(resp.read().decode("utf-8")).get("results", [])

    e1 = next((e for e in exps if e["feature"]["name"] == "free_shipping_banner" and e["status"] == "running"), None)
    if not e1:
        print("ERROR: No running experiment for free_shipping_banner found.", file=sys.stderr)
        sys.exit(1)

    prefix = f"seeded-{mode}-{int(t0)}"
    counts = {"control": 0, "banner": 0, "conv_control": 0, "conv_banner": 0, "seen_control": 0, "seen_banner": 0}

    for i in range(total_visitors):
        ident = f"{prefix}-{i}"
        # Deterministic 50/50 split matching Flagsmith's balanced experiment
        variant = "banner" if (i % 2 == 1) else "control"
        counts[variant] += 1

        if mode == "diluted":
            # E1 v1: 100% of assigned visitors receive $flag_exposure at page load
            fs.track_exposure_event(
                "free_shipping_banner",
                identifier=ident,
                value=variant,
                metadata={"experiment_id": e1["id"], "seeded": True},
            )
            if variant == "control":
                converted = rng.random() < 0.100
            else:
                # 58% never scrolled below the fold -> act like control (10.0%)
                # 42% saw banner -> true lift ~ +7.4% relative (~10.74% or +7.4pp -> ~17.4%) -> blended ~13.1% -> +3.1pp (~+31% rel or +3.1pp)
                saw_banner = rng.random() >= 0.58
                conv_p = 0.174 if saw_banner else 0.100
                converted = rng.random() < conv_p
            if converted:
                counts[f"conv_{variant}"] += 1
                fs.track_event("checkout_completed", identifier=ident, metadata={"seeded": True})
        else:
            # E1 v2 fixed: only visitors who scroll to the promo slot (~42% natural or ~98% on targeted flow) emit exposure + seen
            # For fixed demo, ~98% in both arms actually see the slot
            saw = rng.random() < 0.98
            if saw:
                fs.track_exposure_event(
                    "free_shipping_banner",
                    identifier=ident,
                    value=variant,
                    metadata={"experiment_id": e1["id"], "seeded": True},
                )
                fs.track_event(
                    "seen_free_shipping_banner",
                    identifier=ident,
                    metadata={"variant": variant, "exposcope": 1, "seeded": True},
                )
                counts[f"seen_{variant}"] += 1
                conv_p = 0.174 if variant == "banner" else 0.100
                if rng.random() < conv_p:
                    counts[f"conv_{variant}"] += 1
                    fs.track_event("checkout_completed", identifier=ident, metadata={"seeded": True})

        if (i + 1) % 200 == 0:
            fs.flush_events()
            log_call("POST", f"{events_url}v1/events (SDK flush, {i + 1} visitors so far)", "sent")
            if (i + 1) % 1000 == 0:
                print(f"[SEEDED] Flushed {i + 1}/{total_visitors} identities...")

    fs.flush_events()
    log_call("POST", f"{events_url}v1/events (SDK final flush)", "sent")
    fs.close()
    elapsed = time.time() - t0
    print(f"[SEEDED] Complete in {elapsed:.1f}s. Summary: {json.dumps(counts)}")

    # Trigger exposures & results refresh if token is available
    if user_token:
        for ep in ("exposures/refresh/", "results/refresh/"):
            try:
                r = urllib.request.Request(
                    f"{rest_url}environments/{env_key}/experiments/{e1['id']}/{ep}",
                    data=b"{}",
                    headers=headers,
                    method="POST",
                )
                with urllib.request.urlopen(r, timeout=15) as resp:
                    resp.read()
                    log_call("POST", f"/api/v1/environments/{env_key}/experiments/{e1['id']}/{ep}", resp.status)
                print(f"Triggered {ep} on experiment {e1['id']}")
            except Exception as exc:
                log_call("POST", f"/api/v1/environments/{env_key}/experiments/{e1['id']}/{ep}", getattr(exc, "code", type(exc).__name__))
                print(f"Refresh note ({ep}): {exc}")


if __name__ == "__main__":
    main()
