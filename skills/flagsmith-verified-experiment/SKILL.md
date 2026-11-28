---
name: flagsmith-verified-experiment
description: Runs a Flagsmith A/B experiment end to end with the Flagsmith CLI v2. It inventories the flag and its code call sites, sets up the flag, metric and experiment outside Production, and proves exposure integrity with Exposcope before anyone trusts the result. It then reads the results compactly, completes the experiment with the winner, rolls it out, removes the dead branch in a gh PR and archives the flag. Every production-affecting step stops and asks first, and each one has a rollback. Use when asked to set up, check, read, decide or roll out a Flagsmith experiment, or to "ship the winner".
license: MIT
compatibility: Flagsmith CLI v2+, Flagsmith 2.263+ with Experimentation and a warehouse, git, gh, jq, bash; Exposcope (pnpm exposcope + Playwright Chromium) with an exposcope.yml entry for the feature.
metadata:
  author: exposcope
  version: '1.0'
---

# Verified experiment: prove exposure, then ship the winner

Flagsmith counts everyone who sent `$flag_exposure`. When that event fires while the variation is off screen, both arms dilute: the lift shrinks toward zero and SRM still passes. So the exposure gate (step 3) runs **before** anyone reads the result.

## Rules

- **ASK** marks a write. Show the exact command, wait for an explicit yes, then run it. The CLI refuses non-interactive writes without `--yes`. Add `--yes` only after that human yes.
- If `flagsmith env get "$K" --jq .name` looks like production, or the human says the environment is live, do no setup writes unless they confirm Production by name.
- Keep keys in env vars (`FLAGSMITH_API_KEY`, or `flagsmith login`). Never print or commit them.
- Every read ends in `--jq`, so never dump raw JSON. On any error: stop, show it, and don't work around it.

## 0. Context

```bash
export FLAGSMITH_API_URL=http://localhost:8000   # self-hosted only
export FLAGSMITH_PROJECT=<project id|name>       # or a flagsmith.json written by `flagsmith init`
F=<feature>; K=<env client key>; E=api/v1/environments/$K/experiments; S=<this skill dir>
flagsmith env get "$K" --jq .name
```

## 1. Inventory

```bash
flagsmith feature get $F --jq '{id,type,v:[.variants[]|{id,key}]}'
flagsmith api $E/ --jq ".results[]|select(.feature.name==\"$F\")|{id,status,rollout_decision}"
X=(-- . ':!*.md' ':!*.json' ':!*.ndjson' ':!*.html' ':!*.lock' ':!*test*')
git grep -c -I -E "[(,] *['\"]$F['\"]|\.$F\b" "${X[@]}"   # SDK call sites per file
```

- No experiment: go to step 2.
- `created`: start it through the gate in setup step 5.
- `running`: go to step 3.
- `completed`: report its `rollout_decision`, then go to step 6.

## 2. Set up (non-production only, ASK)

Follow [references/setup.md](references/setup.md): keyed variants, metric, an experiment that isn't started yet, exposure at the point of view, then a gated start.

## 3. Exposure gate (read-only)

```bash
bash $S/scripts/gate.sh $F 80          # prints: PASS|STOP score=.. top=<XS code> <why>
```

On STOP, don't read or report the lift. Give the human the top finding in one line, then offer `pnpm exposcope fix --run <runId>` (draft PR after approval). The results are biased until the fix ships and the experiment restarts (`pnpm exposcope restart $F --after-score <n>`, a dry run by default).

## 4. Read results

```bash
bash $S/scripts/readout.sh $K <id>     # exposures per arm + lift/CI/p_win + verdict per arm
```

- `verdict=wait`: keep it running. To refresh, use `flagsmith api $E/<id>/results/refresh/ -X POST` (at most once every 5 minutes).
- Stop if `srm_p` < 0.01.

## 5. Decide and roll out (ASK, one approval per command)

Before any write, save the current state for rollback:
`flagsmith flag get $F -e $K --jq '{enabled,value,v:[.variants[]|{key,weight}]}'`

1. **Complete with the decision.** This step is terminal. It serves the winner at 100% in `$K` and removes the rollout override:
   `flagsmith api $E/<id>/complete/ -F rollout_decision=variant -F rollout_variant=<variant id> --jq '{status,rollout_decision,rollout_variant}'`
   If control won, use `-F rollout_decision=control`. To serve nothing, use `-F rollout_decision=disable`.
2. **Promote to Production** (only if `$K` isn't Production; name Production in the ask):
   `flagsmith flag update $F -e <prod key> --weight <winner key>=100`
3. **Verify** in each environment: `flagsmith flag get $F -e <key> --jq '{enabled,v:[.variants[]|{key,weight}]}'`

## 6. Clean up

```bash
git switch -c chore/ship-$F
# Keep the winning branch at each call site from step 1, and delete the flag lookup and the losing branch
git grep -n -I -E "[(,] *['\"]$F['\"]|\.$F\b" "${X[@]}"   # expect no app call sites left
git commit -am "chore: ship $F winner, remove experiment branch"
git push -u origin HEAD && gh pr create --draft --title "Ship $F winner" --body "Experiment <id>: <decision>; exposure gate <score>/100."   # ASK
```

Archive the flag only after the PR is merged and deployed (`gh pr view <n> --json state --jq .state` must print `MERGED`). Archiving is project-wide, so ask first:
`flagsmith feature update $F --archive`

## Rollback

| After                        | Undo                                                                                                                                                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Started, variant misbehaving | `flagsmith api $E/<id>/complete/ -F rollout_decision=control` serves control and removes the rollout override. `pause/` only stops exposure counting; the rollout keeps serving the variant                  |
| Completed                    | `flagsmith flag update $F -e $K --weight <winner key>=0` serves control again; `flagsmith flag disable $F -e $K` is the kill switch. A completed experiment can't reopen, so a retest needs a new experiment |
| Promoted                     | Same commands with `-e <prod key>`                                                                                                                                                                           |
| Cleanup PR merged            | `git revert -m 1 <merge sha>`, then `gh pr create`. Keep the flag unarchived until the revert ships                                                                                                          |
| Archived                     | `flagsmith feature update $F --unarchive`                                                                                                                                                                    |

Report each run in at most 5 lines: environment, experiment id and status, gate result, verdict, and what is waiting for approval.

Tested with: Antigravity (Gemini Hydrogen 4) and Claude Code (Opus 5.5)
