# Evidence: `flagsmith-verified-experiment` demo run

A real run on 27 Nov 2026 against the self-hosted Flagsmith at `http://localhost:8000` (Flagsmith 2.295.2, CLI `v2.0.0`). Target: project `Brewbox` (id 1), environment **Development**, experiment **#2 "Free shipping banner"** (`free_shipping_banner`, running, 50/50 `control` vs `banner`).

Scope: only the read-only steps and the non-production gate ran. **Nothing was created, started, paused, completed, rolled out, archived or deleted. Flagsmith Cloud was not touched.** Keys are redacted: commands show `$K` (Development client key) and `$PROD` (Production client key). The Admin API key came from `FLAGSMITH_API_KEY_localhost_8000` and was never printed.

Tested with: Antigravity (Gemini Hydrogen 4) and Claude Code (Opus 5.5).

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

**Measured with a real agent (Claude Code Opus 5.5, no MCP servers or user settings):** **6,800** context tokens above a bare baseline (`32,236` peak context − `25,436` baseline context; `2,160` output tokens total; see [Measured with a real agent](#measured-with-a-real-agent)).

Method: characters ÷ 4, rounded down. This is the common rule of thumb for English and code under BPE tokenizers; no Claude tokenizer was available offline. As a cross-check, words × 4/3 is also given for the skill files. Counts are for the files as committed here.

| What                                                                                    | Chars | ≈ Tokens (chars/4) | ≈ Tokens (words×4/3) |
| --------------------------------------------------------------------------------------- | ----: | -----------------: | -------------------: |
| `SKILL.md` frontmatter (always loaded: name + description + compatibility)              |   909 |               ~227 |                    – |
| `SKILL.md` full (loaded when the skill activates)                                       | 5,927 |             ~1,482 |               ~1,200 |
| `references/setup.md` (loaded only when no experiment exists)                           | 3,060 |               ~765 |                 ~473 |
| `skills/flagsmith-verified-experiment/scripts/gate.sh` + `…/readout.sh` (run, not read) | 2,468 |               ~617 |                    – |
| **Demo transcript: 12 commands + their outputs**                                        | 1,654 |           **~413** |                    – |
| – of which commands typed                                                               |   680 |               ~170 |                    – |
| – of which output read back                                                             |   973 |               ~243 |                    – |
| Transcript including the `# step`/`# exit` annotations                                  | 2,104 |               ~526 |                    – |

**Context cost of this demo run:** about 1,482 (skill) + 413 (run) ≈ **1.9k tokens**.

Baseline: the same reads without `--jq` or the scripts, measured on the same instance. These are the outputs an agent would have to read:

| Unfiltered read                                      |      Chars |   ≈ Tokens |
| ---------------------------------------------------- | ---------: | ---------: |
| `flagsmith api $E/` (all experiments)                |      8,038 |     ~2,010 |
| `flagsmith api $E/2/` + `/exposures/` + `/results/`  |      2,881 |       ~720 |
| `feature get --json` + 2 × `flag get --json`         |        931 |       ~233 |
| Exposcope `--json` reports (clean 5,562 + B1 12,427) |     17,989 |     ~4,497 |
| **Total**                                            | **29,839** | **~7,460** |

The filtered output in the transcript is ~243 tokens, about **30× smaller** than the ~7,460 unfiltered.

## Measured with a real agent

The estimates above are characters ÷ 4. This section holds only values the agent harness reported for real runs. There are two: an isolated run (no MCP servers, no user settings or memory) and a default-environment run.

### Isolated run (no MCP servers, no user settings or memory)

Both the bare baseline (prompt `"Reply OK"`) and the read-only skill run used these flags:

```text
--model claude-opus-5-5 --output-format stream-json --verbose --no-session-persistence --strict-mcp-config --mcp-config <empty-mcp.json> --setting-sources "" --disable-slash-commands --permission-mode dontAsk --allowedTools "Read,Grep,Glob,Bash" --disallowedTools "Edit,Write,NotebookEdit,WebFetch,WebSearch"
```

`system.init` confirmed `mcp_servers: []`, `skills: []` and `slash_commands: []` for both runs.

**Bare baseline (`"Reply OK"`):** context `25,436` tokens (`2` uncached input + `25,434` cache creation + `0` cache read; `4` output tokens, `2,924` ms, `$0.20356`).

**Skill run (read-only):**

- **Run:** 5 turns, 236,349 ms wall time (33,878 ms API time), reported cost `$0.1404764`.
- **`result.usage`:** `10` uncached input, `8,617` cache creation, `141,502` cache read, `2,160` output (including `283` thinking tokens).
- **Peak context (Turn 5): `32,236` tokens.**
- **Skill increment (`peak - baseline`): `6,800` tokens** (`32,236 − 25,436`). From `Turn 1` (`26,478`) to `Turn 5` (`32,236`) the context grew by `5,758` tokens.

Context per turn (per-turn output counters from partial stream-json messages are omitted; the full `output_tokens: 2,160` is on `result.usage`):

| Turn   | Context tokens | Input | Cache creation | Cache read | Tool |
| ------ | -------------: | ----: | -------------: | ---------: | ---- |
| Turn 1 |         26,478 |     2 |          2,859 |     23,617 | Read |
| Turn 2 |         29,239 |     2 |          2,761 |     26,476 | Bash |
| Turn 3 |         30,727 |     2 |          1,488 |     29,237 | Bash |
| Turn 4 |         31,449 |     2 |            722 |     30,725 | Bash |
| Turn 5 |         32,236 |     2 |            787 |     31,447 | none |

Sanitized transcript of the tool calls (commands and outputs verbatim; no key or secret value appears anywhere in it, and the only env file mentioned is the sourced path `infra/flagsmith.env`, never its contents):

```text
[CALL Read] {"file_path": "G:\\exposcope\\skills\\flagsmith-verified-experiment\\SKILL.md"}
[RESULT Read] (6264 chars read)
[CALL Bash] {"command": "cd /g/exposcope; cat skills/flagsmith-verified-experiment/scripts/gate.sh skills/flagsmith-verified-experiment/scripts/readout.sh", "description": "Inspect gate and readout scripts for writes"}
[RESULT Bash is_error=False]
#!/usr/bin/env bash
# Exposure-integrity gate: audit <feature> with Exposcope, print ONE line, exit 1 on STOP.
# Usage: scripts/gate.sh <feature> [min_score=80] [extra exposcope run args...]
# Needs: pnpm exposcope (run from the repo holding exposcope.yml), jq.
set -u
f=${1:?feature}; min=${2:-80}; shift $(( $# >= 2 ? 2 : 1 ))
out=${TMPDIR:-/tmp}/xs-gate-$f.json
pnpm -s exposcope run --feature "$f" --ci --no-llm --json "$out" "$@" >/dev/null 2>&1
rc=$?
[ -s "$out" ] || { echo "ERROR exposcope run failed (exit $rc); rerun without >/dev/null to see why"; exit 2; }
jq -r --argjson min "$min" '.experiments[0] as $e
  | ($e.findings|sort_by({critical:0,high:1,medium:2,low:3}[.severity] // 4)|first) as $t
  | (if $e.score >= $min then "PASS" else "STOP" end) + " score=\($e.score)/100 min=\($min) run=\(.runId)"
  + (if $t then " top=\($t.code) \($t.severity): \($t.explanation|gsub("`";""))" else " top=none" end)
  + " srm_p=\($e.srm.pValue // "na"|tostring|.[0:5])"' "$out"
s=$(jq '.experiments[0].score' "$out")
[ "$s" -ge "$min" ]
#!/usr/bin/env bash
# Compact experiment readout: exposures per arm + a verdict per arm on the primary metric.
# Usage: scripts/readout.sh <environment_client_key> <experiment_id>
# Verdict: ship    = chance_to_win >= 95% and CI low > 0
#          control = chance_to_win <= 5% and CI high < 0
#          wait    = anything else, including results not computed yet
set -eu
k=${1:?env key}; id=${2:?experiment id}; e=api/v1/environments/$k/experiments/$id
pm=$(flagsmith api "$e/" --jq '[.metrics[]|select(.direction!="informational")|.metric][0]')
flagsmith api "$e/exposures/" --jq '.exposures|if .==null then "exposed none yet" else "exposed \(.as_of[0:16]) " + (reduce (.payload.timeseries.points[].new_identities|to_entries[]) as $x ({};.[$x.key]+=$x.value)|tostring) end'
flagsmith api "$e/results/" --jq ".results|if .==null then \"results none yet verdict=wait (POST .../experiments/$id/results/refresh/, max 1 per 5 min)\" else \"results \(.as_of[0:16]) srm_p=\(.payload.srm_p_value) metric=$pm\", (.payload.metrics[]|select(.metric_id==$pm)|(.variants|map_values(.n)|tostring), (.inference|to_entries[]|.value as \$i|\"\(.key) lift=\(\$i.lift*1000|round/10)% ci=[\(\$i.ci_low*1000|round/10),\(\$i.ci_high*1000|round/10)] p_win=\(\$i.chance_to_win*100|round)% verdict=\(if \$i.chance_to_win>=0.95 and \$i.ci_low>0 then \"ship\" elif \$i.chance_to_win<=0.05 and \$i.ci_high<0 then \"control\" else \"wait\" end)\")) end"
[ASSISTANT TEXT]
Both scripts are read-only (GETs + local Exposcope audit). Running Steps 0–2.
[CALL Bash] {"command": "cd /g/exposcope; set -a; . infra/flagsmith.env; set +a; F=free_shipping_banner K=$FLAGSMITH_ENVIRONMENT_KEY PROD=$FLAGSMITH_PROD_ENVIRONMENT_KEY E=api/v1/environments/$K/experiments\necho \"## step0\"; flagsmith --version; flagsmith env get \"$K\" --jq .name; flagsmith env get \"$PROD\" --jq .name\necho \"## step1\"; flagsmith feature get $F --jq '{id,type,v:[.variants[]|{id,key}]}'\nflagsmith api $E/ --jq \".results[]|select(.feature.name==\\\"$F\\\")|{id,status,rollout_decision}\"\nX=(-- . ':!*.md' ':!*.json' ':!*.ndjson' ':!*.html' ':!*.lock' ':!*test*')\ngit grep -c -I -E \"[(,] *['\\\"]$F['\\\"]|\\.$F\\b\" \"${X[@]}\"\necho \"## step2\"; flagsmith api api/v1/environments/$K/warehouse-connections/ --jq length", "description": "Run read-only context, inventory, warehouse checks"}
[RESULT Bash is_error=False]
## step0
flagsmith version v2.0.0
Development
Production
## step1
{"id":2,"type":"multivariate","v":[{"id":2,"key":"banner"}]}
{"id":2,"rollout_decision":null,"status":"running"}
apps/brewbox/scripts/setup-cloud.sh:1
apps/brewbox/scripts/setup-experiments.sh:1
apps/brewbox/src/pages/HomePage.tsx:5
apps/console/src/pages/How.tsx:2
packages/cli/src/index.ts:1
scripts/demo.mjs:1
## step2
1
[CALL Bash] {"command": "cd /g/exposcope; set -a; . infra/flagsmith.env; set +a; F=free_shipping_banner K=$FLAGSMITH_ENVIRONMENT_KEY PROD=$FLAGSMITH_PROD_ENVIRONMENT_KEY S=skills/flagsmith-verified-experiment\necho \"## gate\"; bash $S/scripts/gate.sh $F 80; echo \"exit=$?\"\necho \"## gate B1\"; bash $S/scripts/gate.sh $F 80 --query-extra lab=B1; echo \"exit=$?\"\necho \"## readout\"; bash $S/scripts/readout.sh $K 2; echo \"exit=$?\"\necho \"## snapshot\"; flagsmith flag get $F -e $K --jq '{enabled,value,v:[.variants[]|{key,weight}]}'\nflagsmith flag get $F -e $PROD --jq '{enabled,value,v:[.variants[]|{key,weight}]}'", "description": "Run gate, readout, and rollback snapshot reads", "timeout": 400000}
[RESULT Bash is_error=False]
## gate
PASS score=100/100 min=80 run=20261128140717-gcb6 top=none srm_p=0.840
exit=0
## gate B1
STOP score=55/100 min=80 run=20261128140853-hopr top=XS-01 high: 75% of exposed sessions recorded $flag_exposure without the free_shipping_banner element reaching >=50% viewport visibility for >=500ms. srm_p=0.840
exit=1
## readout
exposed 2026-11-26T07:43 {"banner":1793,"control":1781}
results 2026-11-26T08:35 srm_p=null metric=2
{"banner":1961,"control":1948}
banner lift=21.1% ci=[-0.8,42.9] p_win=97% verdict=wait
exit=0
## snapshot
{"enabled":true,"v":[{"key":"banner","weight":0}],"value":"control"}
{"enabled":true,"v":[{"key":"banner","weight":0}],"value":"control"}
```

The agent's closing report, verbatim:

```text
I ran every step read-only and printed no keys. There were no writes, no file edits and no git or gh commands. I read both scripts first, and they only do GETs plus a local Exposcope audit.

Some things I noticed about the skill while running it:
- `readout.sh` reported `srm_p=null` in the experiment results, while the gate reported `srm_p=0.840` from Exposcope. Because of the null, the skill's "stop if `srm_p` < 0.01" rule could not be checked against Flagsmith's own value.
- The B1 run returned STOP. Under the skill's rules, the lift must not be reported for that run. The summary below only reports lift for the default run, which passed.
- `verdict=wait` is correct even with p_win at 97%, because the confidence interval's lower bound is below 0 (-0.8%).
- `git grep` also counts non-app files such as setup scripts, the CLI and `demo.mjs`, not just SDK call sites. Only `HomePage.tsx` (5) is in the app.

**Summary:**
1. **Environment:** Development (`$K`); Production also exists (`$PROD`). CLI v2.0.0, one warehouse connection. Feature 2 (multivariate, variant `banner`).
2. **Experiment:** id 2, status `running`, `rollout_decision=null`. Exposures: banner 1793, control 1781.
3. **Gate:** the default run passed (100/100, run `20261128140717-gcb6`). With `lab=B1` it stopped (55/100, run `20261128140853-hopr`): XS-01 high, 75% of exposures fired before the banner was visible. The next step would be `pnpm exposcope fix --run 20261128140853-hopr`.
4. **Verdict** (default run only): `wait`. Banner lift +21.1%, CI [-0.8, 42.9], p_win 97%, so it should keep running.
5. **Waiting for approval:** nothing was requested. The rollback snapshot is the same in both environments: enabled, value `control`, banner weight 0. Completing, promoting or fixing would each need an explicit yes.
```

### Default-environment run (with user MCP servers and synced skills)

This run's peak context was `108,896` tokens, against `32,236` in the isolated run: a difference of `76,660` tokens. The cause is the session environment. In the default session, `system.init` loaded the user/account `claude.ai` synced MCP servers (`aws-mcp`, `plugin:letx:letx`, `claude.ai Exa`, `Claude Docs`, `vidIQ`, `TinyFish`, `Pharmakon`, `Consensus`, `VeriCanopy`, `SciSpace`) and synced skills (`google-workspace`, `import-memory`, `morning`, `pdf`, `pptx`, `skill-creator`, `stream-clips`, `xlsx`). Their deferred tool schemas and harness prompts expanded the context mid-session: from Turn 2 (`44,061`) to Turn 5 (`106,370`) it grew by `62,309` tokens (+62.3k), against `2,997` (+3.0k) over the same turns in the isolated run. That also raised `cache_creation_input_tokens` from `8,617` to `108,894` and the cost from `$0.1405` to `$1.0120`. The skill itself is the same in both runs; the isolated run is the better measure of what the skill costs.

- **Agent and model:** Claude Code (`claude-opus-5-5`, v2.1.325), run non-interactively with writes disabled: `--permission-mode dontAsk --allowedTools "Read,Grep,Glob,Bash" --disallowedTools "Edit,Write,NotebookEdit,WebFetch,WebSearch"`.
- **Target:** self-hosted Flagsmith at `http://localhost:8000`, project `1`, feature `free_shipping_banner`, experiment `#2`.
- **Run:** 7 turns, 316,204 ms wall time (101,235 ms API time), reported cost `$1.0120148` (`$1.01`).

Agent-reported token counts (`usage` / `modelUsage.claude-opus-5-5`):

| Category                                       |      Tokens |
| ---------------------------------------------- | ----------: |
| `input_tokens`                                 |          14 |
| `cache_creation_input_tokens`                  |     108,894 |
| `cache_read_input_tokens`                      |     439,234 |
| `output_tokens` (includes 411 thinking tokens) |       2,648 |
| **Total across categories**                    | **550,790** |
| New + output, excluding cache reads            |     111,556 |
| Peak context (Turn 7)                          |     108,896 |

Context per turn:

| Turn   | Context tokens | Input | Cache creation | Cache read | Output | Tool |
| ------ | -------------: | ----: | -------------: | ---------: | -----: | ---- |
| Turn 1 |         36,585 |     2 |         36,583 |          0 |      5 | Read |
| Turn 2 |         44,061 |     2 |          7,476 |     36,583 |      6 | Grep |
| Turn 3 |         56,472 |     2 |         12,411 |     44,059 |      3 | Bash |
| Turn 4 |         87,436 |     2 |         30,964 |     56,470 |      8 | Bash |
| Turn 5 |        106,370 |     2 |         18,934 |     87,434 |     61 | Bash |
| Turn 6 |        108,322 |     2 |          1,952 |    106,368 |     16 | Bash |
| Turn 7 |        108,896 |     2 |            574 |    108,320 |      3 | none |

Turn 1 already starts at 36,585 tokens because Claude Code's own system prompt and tool schemas are part of every session. A 1-turn `"Reply OK only"` check on the same CLI reported 36,857 input tokens. The step 4 readout and step 5 rollback snapshots in Turn 6 added 1,952 context tokens.

Sanitized transcript of the tool calls (commands and outputs verbatim; no key or secret value appears anywhere in it, and the only env file mentioned is the sourced path `infra/flagsmith.env`, never its contents):

```text
[CALL Read] {"file_path": "G:\\exposcope\\skills\\flagsmith-verified-experiment\\SKILL.md"}
[RESULT Read] (6185 chars read of SKILL.md)
[CALL Grep] {"pattern": "-X|POST|PUT|PATCH|DELETE|--yes|update|create|complete|start", "path": "G:\\exposcope\\skills\\flagsmith-verified-experiment\\scripts", "output_mode": "content"}
[RESULT Grep is_error=None]
skills\flagsmith-verified-experiment\scripts\readout.sh:11:[Omitted long matching line]
[CALL Bash] {"command": "cut -c1-400 skills/flagsmith-verified-experiment/scripts/readout.sh; echo ----; cut -c1-300 skills/flagsmith-verified-experiment/scripts/gate.sh", "description": "Inspect gate and readout scripts for writes"}
[RESULT Bash is_error=False]
#!/usr/bin/env bash
# Compact experiment readout: exposures per arm + a verdict per arm on the primary metric.
# Usage: scripts/readout.sh <environment_client_key> <experiment_id>
# Verdict: ship    = chance_to_win >= 95% and CI low > 0
#          control = chance_to_win <= 5% and CI high < 0
#          wait    = anything else, including results not computed yet
set -eu
k=${1:?env key}; id=${2:?experiment id}; e=api/v1/environments/$k/experiments/$id
pm=$(flagsmith api "$e/" --jq '[.metrics[]|select(.direction!="informational")|.metric][0]')
flagsmith api "$e/exposures/" --jq '.exposures|if .==null then "exposed none yet" else "exposed \(.as_of[0:16]) " + (reduce (.payload.timeseries.points[].new_identities|to_entries[]) as $x ({};.[$x.key]+=$x.value)|tostring) end'
flagsmith api "$e/results/" --jq ".results|if .==null then \"results none yet verdict=wait (POST .../experiments/$id/results/refresh/, max 1 per 5 min)\" else \"results \(.as_of[0:16]) srm_p=\(.payload.srm_p_value) metric=$pm\", (.payload.metrics[]|select(.metric_id==$pm)|(.variants|map_values(.n)|tostring), (.inference|to_entries[]|.value as \$i|\"\(.key) lift=\(\$i.lift*1000|round/10)% ci=[\(\$i
----
#!/usr/bin/env bash
# Exposure-integrity gate: audit <feature> with Exposcope, print ONE line, exit 1 on STOP.
# Usage: scripts/gate.sh <feature> [min_score=80] [extra exposcope run args...]
# Needs: pnpm exposcope (run from the repo holding exposcope.yml), jq.
set -u
f=${1:?feature}; min=${2:-80}; shift $(( $# >= 2 ? 2 : 1 ))
out=${TMPDIR:-/tmp}/xs-gate-$f.json
pnpm -s exposcope run --feature "$f" --ci --no-llm --json "$out" "$@" >/dev/null 2>&1
rc=$?
[ -s "$out" ] || { echo "ERROR exposcope run failed (exit $rc); rerun without >/dev/null to see why"; exit 2; }
jq -r --argjson min "$min" '.experiments[0] as $e
  | ($e.findings|sort_by({critical:0,high:1,medium:2,low:3}[.severity] // 4)|first) as $t
  | (if $e.score >= $min then "PASS" else "STOP" end) + " score=\($e.score)/100 min=\($min) run=\(.runId)"
  + (if $t then " top=\($t.code) \($t.severity): \($t.explanation|gsub("`";""))" else " top=none" end)
  + " srm_p=\($e.srm.pValue // "na"|tostring|.[0:5])"' "$out"
s=$(jq '.experiments[0].score' "$out")
[ "$s" -ge "$min" ]
[CALL Bash] {"command": "set -a; . infra/flagsmith.env; set +a; export FLAGSMITH_API_URL=http://localhost:8000 FLAGSMITH_PROJECT=1; F=free_shipping_banner K=$FLAGSMITH_ENVIRONMENT_KEY PROD=$FLAGSMITH_PROD_ENVIRONMENT_KEY E=api/v1/environments/$K/experiments\necho \"## step0\"; flagsmith --version; flagsmith env get \"$K\" --jq .name; flagsmith env get \"$PROD\" --jq .name\necho \"## step1\"; flagsmith feature get $F --jq '{id,type,v:[.variants[]|{id,key}]}'\nflagsmith api $E/ --jq \".results[]|select(.feature.name==\\\"$F\\\")|{id,status,rollout_decision}\"\nX=(-- . ':!*.md' ':!*.json' ':!*.ndjson' ':!*.html' ':!*.lock' ':!*test*')\ngit grep -c -I -E \"[(,] *['\\\"]$F['\\\"]|\\.$F\\b\" \"${X[@]}\"\necho \"## step2\"; flagsmith api api/v1/environments/$K/warehouse-connections/ --jq length", "description": "Run skill steps 0-2 read-only checks"}
[RESULT Bash is_error=False]
## step0
flagsmith version v2.0.0
Development
Production
## step1
{"id":2,"type":"multivariate","v":[{"id":2,"key":"banner"}]}
{"id":2,"rollout_decision":null,"status":"running"}
apps/brewbox/scripts/setup-cloud.sh:1
apps/brewbox/scripts/setup-experiments.sh:1
apps/brewbox/src/pages/HomePage.tsx:5
apps/console/src/pages/How.tsx:2
packages/cli/src/index.ts:1
scripts/demo.mjs:1
## step2
1
[ASSISTANT TEXT]
Steps 0–2 are done. Now the exposure gate (step 3). It crawls with Playwright, so it may take a while.
[CALL Bash] {"command": "set -a; . infra/flagsmith.env; set +a; export FLAGSMITH_API_URL=http://localhost:8000 FLAGSMITH_PROJECT=1; F=free_shipping_banner S=skills/flagsmith-verified-experiment\nbash $S/scripts/gate.sh $F 80; echo \"exit=$?\"\nbash $S/scripts/gate.sh $F 80 --query-extra lab=B1; echo \"exit=$?\"", "description": "Run exposure gate clean and with B1 bug", "timeout": 600000}
[RESULT Bash is_error=False]
PASS score=100/100 min=80 run=20261128131649-j28z top=none srm_p=0.840
exit=0
STOP score=55/100 min=80 run=20261128131838-4q61 top=XS-01 high: 75% of exposed sessions recorded $flag_exposure without the free_shipping_banner element reaching >=50% viewport visibility for >=500ms. srm_p=0.840
exit=1
[CALL Bash] {"command": "set -a; . infra/flagsmith.env; set +a; export FLAGSMITH_API_URL=http://localhost:8000 FLAGSMITH_PROJECT=1; F=free_shipping_banner K=$FLAGSMITH_ENVIRONMENT_KEY PROD=$FLAGSMITH_PROD_ENVIRONMENT_KEY S=skills/flagsmith-verified-experiment\necho \"## step4\"; bash $S/scripts/readout.sh \"$K\" 2\necho \"## step5 dev\"; flagsmith flag get $F -e \"$K\" --jq '{enabled,value,v:[.variants[]|{key,weight}]}'\necho \"## step5 prod\"; flagsmith flag get $F -e \"$PROD\" --jq '{enabled,value,v:[.variants[]|{key,weight}]}'", "description": "Run readout and read-only rollback snapshots"}
[RESULT Bash is_error=False]
## step4
exposed 2026-11-26T07:43 {"banner":1793,"control":1781}
results 2026-11-26T08:35 srm_p=null metric=2
{"banner":1961,"control":1948}
banner lift=21.1% ci=[-0.8,42.9] p_win=97% verdict=wait
## step5 dev
{"enabled":true,"v":[{"key":"banner","weight":0}],"value":"control"}
## step5 prod
{"enabled":true,"v":[{"key":"banner","weight":0}],"value":"control"}
```

The agent's closing report, verbatim:

```text
I ran every step read-only, made no writes, and printed no keys:

1. **Environment:** Development; Production is a separate environment. Flagsmith CLI v2.0.0. Feature 2 is multivariate with one variant, `banner`. Experiment 2 is `running`, with no rollout decision yet and 1 warehouse connection. Six files call the flag in code: `HomePage.tsx` 5 times, the other five files once each.
2. **Exposure gate:** the clean build passes at 100/100. With `lab=B1` it stops at 55/100 (exit 1, as expected), and the top finding is XS-01 (high): 75% of exposed sessions sent `$flag_exposure` without the banner being on screen long enough to count. On a STOP, the next step would be `pnpm exposcope fix --run 20261128131838-4q61`, which opens a draft PR only after approval.
3. **Verdict: wait.** Banner lift is +21.1%, with a confidence interval of [−0.8, 42.9] and a 97% chance to win. Exposures are 1793 banner vs 1781 control. Because the interval still includes zero, the rule says keep running. The results date from 2026-11-26 08:35, and `srm_p` came back null in the results, so SRM couldn't be checked from Flagsmith (Exposcope's own figure was 0.84).
4. **Rollback snapshot:** Development and Production are identical: enabled, value `control`, `banner` weight 0.
5. **Waiting for approval:** nothing is pending. The next possible write is a results refresh (a POST, at most once every 5 minutes); completing or promoting the experiment shouldn't happen until the verdict is `ship`.

The two gate crawls sent synthetic exposure events (`xs-<runId>-<n>` identities) into the Development environment. That is part of how the gate works, but those events now sit in Development's exposure data.
```

### End-to-end run (Development only, throwaway experiment)

A full end-to-end run (Steps 0–6) executed in **Development only** on a throwaway branch (`throwaway/dispatch-guarantee-pill-base`) with the same isolated no-MCP setup (`--strict-mcp-config --mcp-config <empty-mcp.json> --setting-sources "" --disable-slash-commands`, plus `Edit` allowed so Step 6 could remove the dead branch). `system.init` confirmed `mcp_servers: []`, `skills: []` and `slash_commands: []`. Production was never modified.

- **Bare baseline (`"Reply OK"`):** context `25,821` tokens (`2` uncached input + `1,854` cache creation + `23,965` cache read; `4` output tokens, `4,346` ms wall / `4,084` ms API, `$0.019713`).
- **End-to-end skill run (`dispatch_guarantee_pill`, experiment `#10`):**
  - **Run:** `27` turns (`23` assistant messages), `362,058` ms wall time (`141,955` ms API time), reported cost `$0.5990226` (`$0.60`).
  - **`result.usage`:** `46` uncached input, `25,819` cache creation, `934,033` cache read, `10,274` output (including `515` thinking tokens).
  - **Peak context (Turn 23):** `49,786` tokens.
  - **Skill increment (`peak - baseline`):** `23,965` tokens (`49,786 − 25,821`; context grew `21,116` tokens from Turn 1 `28,670` to Turn 23 `49,786`).
- **Workflow outcomes (all Development only):**
  - **Setup & gated start:** created `dispatch_guarantee_pill` (id `6`) with keyed variant `express` (id `6`), reused metric `Xs E2E Checkout` (id `8`), created experiment `#10`, passed `exposcope start` preview at `100/100` (`"started": true`) with `Seen: dispatch_guarantee_pill` (metric `10`) attached.
  - **Seeded winner traffic (`SEEDED`):** `1,200` synthetic visitors (`600` control / `600` express; `72` vs `166` conversions; `results_ready=True`).
  - **Exposure gate (`gate.sh`):** `PASS score=100/100 min=80 run=20261128151424-tv8p top=none srm_p=1` (exit `0`).
  - **Readout (`readout.sh`):** `express lift=130.6% ci=[72.3,188.8] p_win=100% verdict=ship`.
  - **Complete & Development rollout:** `status=completed`, `rollout_decision=variant`, `rollout_variant=6`; Development serves `express` at `weight: 100` (`flagsmith evaluate` returns `express`). Production stayed untouched (`control`, `weight: 0`; Step 5.2 skipped).
  - **Cleanup PR & archive:** branch `chore/ship-dispatch_guarantee_pill` (`66fa3c9`) opened draft PR `#1` (`https://github.com/devprashant19/exposcope/pull/1`) against `throwaway/dispatch-guarantee-pill-base`, marked ready, squash-merged (`97820d6`, `MERGED`), and `dispatch_guarantee_pill` archived (`is_archived: true`). `main` remained untouched at `2428d50`.

Context per turn (23 assistant messages; full `output_tokens: 10,274` reported on `result.usage`):

| Turn    | Context tokens | Input | Cache creation | Cache read | Tool |
| ------- | -------------: | ----: | -------------: | ---------: | ---- |
| Turn 1  |         28,670 |     2 |          4,703 |     23,965 | Read |
| Turn 2  |         32,849 |     2 |          4,179 |     28,668 | Bash |
| Turn 3  |         33,509 |     2 |            660 |     32,847 | Bash |
| Turn 4  |         34,140 |     2 |            631 |     33,507 | Bash |
| Turn 5  |         35,252 |     2 |          1,112 |     34,138 | Bash |
| Turn 6  |         36,154 |     2 |            902 |     35,250 | Bash |
| Turn 7  |         36,754 |     2 |            600 |     36,152 | Bash |
| Turn 8  |         37,337 |     2 |            583 |     36,752 | Read |
| Turn 9  |         41,242 |     2 |          3,905 |     37,335 | Bash |
| Turn 10 |         42,176 |     2 |            934 |     41,240 | Bash |
| Turn 11 |         42,887 |     2 |            711 |     42,174 | Bash |
| Turn 12 |         43,325 |     2 |            438 |     42,885 | Bash |
| Turn 13 |         43,734 |     2 |            409 |     43,323 | Bash |
| Turn 14 |         44,374 |     2 |            640 |     43,732 | Bash |
| Turn 15 |         44,862 |     2 |            488 |     44,372 | Bash |
| Turn 16 |         45,267 |     2 |            405 |     44,860 | Read |
| Turn 17 |         45,706 |     2 |            439 |     45,265 | Edit |
| Turn 18 |         47,196 |     2 |          1,490 |     45,704 | Bash |
| Turn 19 |         47,796 |     2 |            600 |     47,194 | Bash |
| Turn 20 |         48,514 |     2 |            718 |     47,794 | Bash |
| Turn 21 |         48,918 |     2 |            404 |     48,512 | Bash |
| Turn 22 |         49,450 |     2 |            532 |     48,916 | Bash |
| Turn 23 |         49,786 |     2 |            336 |     49,448 | none |

Sanitized transcript (all keys and env values redacted; `E` set in a second `export` after `K` so shell expansion saw `$K`):

```text
[CALL Read] {"file_path": "G:\\exposcope\\skills\\flagsmith-verified-experiment\\SKILL.md"}
[CALL Read] {"file_path": "G:\\exposcope\\skills\\flagsmith-verified-experiment\\references\\setup.md"}
[CALL Bash] Step 0 context + Step 1 inventory (F=dispatch_guarantee_pill)
[RESULT] flagsmith version v2.0.0 / Development / Production / feature not found (exit=1) / CheckoutPage.tsx:2
[CALL Bash] Set export E=api/v1/environments/$K/experiments after K; rerun inventory + Step 2 warehouse & metric check
[RESULT] exp-exit=0 / CheckoutPage.tsx:37,43 / warehouse=1 / metric xs_e2e_checkout id=8
[CALL Bash] flagsmith feature create $F --value control --enabled --yes && flagsmith feature variant add $F --value express --key express --weight 0 --yes && flagsmith feature get $F
[RESULT] {"id":6,"type":"multivariate","v":[{"id":6,"key":"express"}]}
[CALL Bash] Create unstarted experiment on feature 6 with metric 8 (50/50 split)
[RESULT] {"id":10,"status":"created"}
[CALL Read] CheckoutPage.tsx (confirm view-gated useExposureOnView on SERVER)
[CALL Bash] pnpm -s exposcope start $F --min-score 80 --yes
[RESULT] {"started":true,"experimentId":10,"score":100,"readoutDateIso":"2027-02-10","reason":"Started experiment #10 after passing gated preview audit (100/100)."}
[CALL Bash] Verify Seen: dispatch_guarantee_pill (metric 10) attached + seed 1200 synthetic visitors
[RESULT] {"id":10,"metrics":[8,10],"status":"running"} / [SEEDED] feature=dispatch_guarantee_pill exp=10 visitors=1200 counts={"control": 600, "express": 600, "conv_control": 72, "conv_express": 166} results_ready=True
[CALL Bash] bash $S/scripts/gate.sh $F 80
[RESULT] PASS score=100/100 min=80 run=20261128151424-tv8p top=none srm_p=1 (gate-exit=0)
[CALL Bash] bash $S/scripts/readout.sh "$K" 10
[RESULT] exposed 2026-11-28T15:14 {"control":600,"express":600} / results 2026-11-28T15:14 srm_p=null metric=8 / {"control":600,"express":600} / express lift=130.6% ci=[72.3,188.8] p_win=100% verdict=ship
[CALL Bash] Snapshot Development, print rollback (`flagsmith flag update dispatch_guarantee_pill -e "$K" --weight express=0 --yes`), complete experiment 10 with rollout_variant=6
[RESULT] {"rollout_decision":"variant","rollout_variant":6,"status":"completed"}
[CALL Bash] Verify Development rollout (`flagsmith flag get` + `flagsmith evaluate`) and read-only Production untouched
[RESULT] dev: {"enabled":true,"v":[{"key":"express","weight":100}],"value":"control"} -> express / prod (read-only): {"enabled":true,"v":[{"key":"express","weight":0}],"value":"control"}
[CALL Bash] git switch -c chore/ship-dispatch_guarantee_pill
[CALL Edit] Remove dispatch_guarantee_pill block from exposcope.yml and flag lookup/control branch from CheckoutPage.tsx (keep '24h express roast dispatch included')
[CALL Bash] git grep check (0 matches) + pnpm --filter brewbox typecheck (exit=0)
[CALL Bash] git commit -am "chore: ship dispatch_guarantee_pill winner, remove experiment branch" && git push -u origin HEAD && gh pr create --draft --base throwaway/dispatch-guarantee-pill-base ...
[RESULT] [chore/ship-dispatch_guarantee_pill 66fa3c9] / https://github.com/devprashant19/exposcope/pull/1
[CALL Bash] gh pr ready 1 && gh pr merge 1 --squash && gh pr view 1 --json state,mergeCommit,url
[RESULT] {"sha":"97820d6b3d38c79a7c5d8910cc53cc049e6ec8b4","state":"MERGED","url":"https://github.com/devprashant19/exposcope/pull/1"}
[CALL Bash] flagsmith feature update $F --archive --yes && flagsmith api "api/v1/projects/1/features/6/" --jq '{id,name,is_archived}'
[RESULT] {"id":6,"is_archived":true,"name":"dispatch_guarantee_pill"}
```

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
- docs.flagsmith.com: _Set up an experiment with a coding agent_ (the metric and experiment bodies, keyed variants, warehouse check) and _Flagsmith CLI_.
- agentskills.io/specification: frontmatter rules, `scripts/` and `references/`, and progressive disclosure. The frontmatter was checked locally: name regex, name matches the directory, description of 598 characters (limit 1,024), compatibility of 187 characters (limit 500).
