# Evidence: `flagsmith-verified-experiment` demo run

A real run on 27 Nov 2026 against the self-hosted Flagsmith at `http://localhost:8000` (Flagsmith 2.295.2, CLI `v2.0.0`). Target: project `Brewbox` (id 1), environment **Development**, experiment **#2 "Free shipping banner"** (`free_shipping_banner`, running, 50/50 `control` vs `banner`).

Scope: only the read-only steps and the non-production gate ran. **Nothing was created, started, paused, completed, rolled out, archived or deleted. Flagsmith Cloud was not touched.** Keys are redacted: commands show `$K` (Development client key) and `$PROD` (Production client key). The Admin API key came from `FLAGSMITH_API_KEY_localhost_8000` and was never printed.

## Setup for the run

```bash
set -a; . infra/flagsmith.env; set +a          # gitignored; holds the keys
export PATH="/g/tools/bin:$PATH" FLAGSMITH_PROJECT=1 PLAYWRIGHT_BROWSERS_PATH='G:\ms-playwright'
F=free_shipping_banner; K=$FLAGSMITH_ENVIRONMENT_KEY; PROD=$FLAGSMITH_PROD_ENVIRONMENT_KEY
E=api/v1/environments/$K/experiments; S=skills/flagsmith-verified-experiment
X=(-- . ':!*.md' ':!*.json' ':!*.ndjson' ':!*.html' ':!*.lock' ':!*test*')
```

## Transcript (exact commands and outputs)

Each command is followed by its full output. The `# exit=… ms` lines were added by the script that recorded the run and are not command output.

```text
# step 0 context
$ flagsmith --version
flagsmith version v2.0.0
# exit=0 260ms
$ flagsmith env get "$K" --jq .name
Development
# exit=0 6770ms
$ flagsmith env get "$PROD" --jq .name
Production
# exit=0 1424ms
# step 1 inventory
$ flagsmith feature get $F --jq '{id,type,v:[.variants[]|{id,key}]}'
{"id":2,"type":"multivariate","v":[{"id":2,"key":"banner"}]}
# exit=0 1901ms
$ flagsmith api $E/ --jq ".results[]|select(.feature.name==\"$F\")|{id,status,rollout_decision}"
{"id":2,"rollout_decision":null,"status":"running"}
# exit=0 992ms
$ git grep -c -I -E "[(,] *['\"]$F['\"]|\.$F\b" "${X[@]}"
apps/brewbox/scripts/setup-cloud.sh:1
apps/brewbox/scripts/setup-experiments.sh:1
apps/brewbox/src/pages/HomePage.tsx:5
apps/console/src/pages/How.tsx:2
packages/cli/src/index.ts:1
scripts/demo.mjs:1
# exit=0 152ms
# step 2 setup prerequisites (read-only; experiment exists so no writes)
$ flagsmith api api/v1/environments/$K/warehouse-connections/ --jq length
1
# exit=0 (re-run after fixing the jq; see note)
# step 3 exposure gate: shipped build, then planted bug B1
$ bash $S/scripts/gate.sh $F 80
PASS score=100/100 min=80 run=20261127050146-m4bl top=none srm_p=0.840
# exit=0 113256ms
$ bash $S/scripts/gate.sh $F 80 --query-extra lab=B1
STOP score=55/100 min=80 run=20261127050337-tstx top=XS-01 high: 75% of exposed sessions recorded $flag_exposure without the free_shipping_banner element reaching >=50% viewport visibility for >=500ms. srm_p=0.840
# exit=1 101608ms
# step 4 readout
$ bash $S/scripts/readout.sh $K 2
exposed 2026-11-26T07:43 {"banner":1793,"control":1781}
results 2026-11-26T08:35 srm_p=null metric=2
{"banner":1961,"control":1948}
banner lift=21.1% ci=[-0.8,42.9] p_win=97% verdict=wait
# exit=0 3076ms
# step 5 rollback snapshot (read-only)
$ flagsmith flag get $F -e $K --jq '{enabled,value,v:[.variants[]|{key,weight}]}'
{"enabled":true,"v":[{"key":"banner","weight":0}],"value":"control"}
# exit=0 2623ms
$ flagsmith flag get $F -e $PROD --jq '{enabled,value,v:[.variants[]|{key,weight}]}'
{"enabled":true,"v":[{"key":"banner","weight":0}],"value":"control"}
# exit=0 1976ms
```

Wall time: 3 min 55 s in total, almost all of it in the two Exposcope crawls (113 s and 102 s, 20 identities × 6 browser profiles each). The 11 direct Flagsmith CLI calls took 0.2 to 6.8 s each; the 6.8 s was the first call on a cold instance.

**Note on the warehouse step.** Its first attempt failed: `--jq '.results|length'` errored with `expected an object but got: array`, because this endpoint returns a plain array and is not paginated. The skill's `references/setup.md` was fixed to `--jq length`, and the corrected command was re-run on its own; that re-run is the line shown above. Every other line comes from the single scripted run.

## What the agent concluded, and what it would ask next

1. **Gate.** The shipped build scored **PASS 100/100**. The planted bug B1 (`--query-extra lab=B1`, exposure fired at page load) scored **STOP 55/100**, with top finding `XS-01` (high): 75% of exposed sessions sent `$flag_exposure` before the banner was ≥50% visible for ≥500 ms. On STOP the skill forbids reading or reporting the lift. An earlier ad hoc B1 run scored 56/100: the browser crawl varies by about a point.
2. **Readout** (shipped build only). `banner` shows +21.1% lift, CI [−0.8%, +42.9%], 97% chance to win. Because the CI crosses 0, the verdict is **`wait`**. Flagsmith's `srm_p` is `null` (this is a known Flagsmith gap, which Exposcope's own SRM covers: p = 0.84, no mismatch). **No rollout was proposed.** This is the rule working as designed: a 97% chance to win alone does not ship.
3. **If the verdict had been `ship`**, the agent would have stopped and asked for each of these commands separately. None of them ran:
   ```bash
   flagsmith api $E/2/complete/ -F rollout_decision=variant -F rollout_variant=2 --jq '{status,rollout_decision,rollout_variant}'
   flagsmith flag update free_shipping_banner -e $PROD --weight banner=100   # CLI refuses without --yes when non-interactive
   git switch -c chore/ship-free_shipping_banner && … && gh pr create --draft …
   flagsmith feature update free_shipping_banner --archive                  # only after `gh pr view <n> --json state --jq .state` == MERGED
   ```
   The rollback snapshot above (`enabled:true, value:control, banner weight 0` in both environments) is the state the Rollback table restores.

## Token counts

Method: characters ÷ 4, rounded down. This is the common rule of thumb for English and code under BPE tokenizers; no Claude tokenizer was available offline. As a cross-check, words × 4/3 is also given for the skill files. Counts are for the files as committed here.

| What | Chars | ≈ Tokens (chars/4) | ≈ Tokens (words×4/3) |
|---|---:|---:|---:|
| `SKILL.md` frontmatter (always loaded: name + description + compatibility) | 909 | ~227 | – |
| `SKILL.md` full (loaded when the skill activates) | 5,927 | ~1,482 | ~1,200 |
| `references/setup.md` (loaded only when no experiment exists) | 3,060 | ~765 | ~473 |
| `skills/flagsmith-verified-experiment/scripts/gate.sh` + `…/readout.sh` (run, not read) | 2,468 | ~617 | – |
| **Demo transcript: 12 commands + their outputs** | 1,654 | **~413** | – |
| – of which commands typed | 680 | ~170 | – |
| – of which output read back | 973 | ~243 | – |
| Transcript including the `# step`/`# exit` annotations | 2,104 | ~526 | – |

**Context cost of this demo run:** about 1,482 (skill) + 413 (run) ≈ **1.9k tokens**.

Baseline: the same reads without `--jq` or the scripts, measured on the same instance. These are the outputs an agent would have to read:

| Unfiltered read | Chars | ≈ Tokens |
|---|---:|---:|
| `flagsmith api $E/` (all experiments) | 8,038 | ~2,010 |
| `flagsmith api $E/2/` + `/exposures/` + `/results/` | 2,881 | ~720 |
| `feature get --json` + 2 × `flag get --json` | 931 | ~233 |
| Exposcope `--json` reports (clean 5,562 + B1 12,427) | 17,989 | ~4,497 |
| **Total** | **29,839** | **~7,460** |

The filtered output in the transcript is ~243 tokens, about **30× smaller** than the ~7,460 unfiltered.

## Reproduce

```bash
cd G:/exposcope && set -a && . infra/flagsmith.env && set +a
export PATH="/g/tools/bin:$PATH" FLAGSMITH_PROJECT=1 PLAYWRIGHT_BROWSERS_PATH='G:\ms-playwright'
F=free_shipping_banner K=$FLAGSMITH_ENVIRONMENT_KEY E=api/v1/environments/$FLAGSMITH_ENVIRONMENT_KEY/experiments S=skills/flagsmith-verified-experiment
bash $S/scripts/gate.sh $F 80; bash $S/scripts/gate.sh $F 80 --query-extra lab=B1; bash $S/scripts/readout.sh $K 2
```

Exposcope run directories: `.exposcope/runs/20261127050146-m4bl` (PASS) and `.exposcope/runs/20261127050337-tstx` (STOP). These are gitignored and have HTML reports.

## Sources checked for every CLI flag and endpoint

- `flagsmith <cmd> --help` for CLI v2.0.0: `api` (`-F`, `-X`, `--input`), `feature get|create|update --archive|variant add --key`, `flag get|update --weight|disable`, `env get`, `evaluate`, plus the global `--json`, `--jq` and `--yes`.
- `github.com/Flagsmith/flagsmith-cli`: the README (credential env vars, including the host-suffixed `FLAGSMITH_API_KEY_<host>`) and `internal/cmd/api.go`, where `--input` or `-F` implies POST.
- `internal/cmd/prompts.go`: non-interactive writes need `--yes`.
- `github.com/Flagsmith/flagsmith` `api/experimentation/views.py`, `serializers.py` and `services.py`:
  - `complete` requires `rollout_decision` ∈ {control, variant, disable}, plus `rollout_variant` for variant. It sets the environment default to the winner at 100% and deletes the rollout override.
  - `completed` is terminal.
  - `pause` only changes status (SDK experiment metadata stops), and the rollout override keeps serving.
  - `results/refresh` is throttled to once every 5 minutes.
- docs.flagsmith.com: *Set up an experiment with a coding agent* (the metric and experiment bodies, keyed variants, warehouse check) and *Flagsmith CLI*.
- agentskills.io/specification: frontmatter rules, `scripts/` and `references/`, and progressive disclosure. The frontmatter was checked locally: name regex, name matches the directory, description of 598 characters (limit 1,024), compatibility of 187 characters (limit 500).
