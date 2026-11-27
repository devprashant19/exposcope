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
