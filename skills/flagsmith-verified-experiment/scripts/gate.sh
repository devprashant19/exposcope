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
