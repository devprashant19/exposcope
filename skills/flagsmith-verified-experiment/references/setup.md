# Set up a new experiment (non-production environment only)

Run only when step 1 found no experiment for `$F`. Show the human the plan (flag, variants, metric event, split) and get one **yes** before the first write.

```bash
# Guard: refuse if this prints a production-like name (unless the human confirmed Production by name)
flagsmith env get "$K" --jq .name
# Experiments need a warehouse: 0 means stop and send the human to docs.flagsmith.com/experimentation/connect-a-warehouse
flagsmith api api/v1/environments/$K/warehouse-connections/ --jq length
```

1. **Flag.** `feature create` is project-wide: with `--enabled` every environment, Production included, serves `control`. So `control` must be today's behaviour.
   ```bash
   flagsmith feature create $F --value control --enabled --description "<hypothesis>"
   flagsmith feature variant add $F --value <value> --key <key> --weight 0   # one per variation
   flagsmith feature get $F --jq '[.variants[]|{id,key}]'                    # every variant needs a key
   ```
   A variant without a key records no exposures. `control` is reserved. `--variants` cannot set keys.
2. **Metric.** Reuse one if the event already exists, otherwise create it. The event name is case-sensitive and must match the code.
   ```bash
   flagsmith api api/v1/environments/$K/experiment-metrics/ --jq '.results[]|select(.definition.event=="<event>")|.id'
   echo '{"name":"<name>","aggregation":"occurrence","direction":"up","definition":{"version":1,"event":"<event>"}}' \
     | flagsmith api api/v1/environments/$K/experiment-metrics/ --input - --jq .id
   ```
3. **Experiment.** Create it, but don't start it yet: starting locks the flag and turns the rollout on. Control gets whatever the variants leave over.
   ```bash
   echo '{"feature":<flag id>,"name":"<name>","hypothesis":"<hypothesis>",
     "metrics":[{"metric":<metric id>,"expected_direction":"increase"}],
     "experiment_rollout":{"enabled":true,"rollout_percentage":100,
       "feature_state_value":{"type":"string","value":"control"},
       "multivariate_feature_state_values":[{"multivariate_feature_option":<variant id>,"percentage_allocation":50}]}}' \
     | flagsmith api $E/ --input - --jq '{id,status}'
   ```
4. **Code.** Show the diff first, and edit nothing until the human confirms. Identify the user, then call `getExperimentFlag("$F")` (or `useExperiment`) **where the variation is actually seen**, not at page load. Track the conversion event where success happens, and flush buffered events on exit. Keep keys out of git.
5. **Start through the gate (ASK).** Exposcope audits the preview build and starts the experiment only if the score is at least the minimum. It may also install an informational `Seen: $F` metric.
   ```bash
   pnpm -s exposcope start $F --min-score 80 --yes | jq -c '{started,score,reason}'
   ```
   `started:false`: show the reason, fix the code (`pnpm exposcope fix --run <runId>`) and rerun.

Sources: docs.flagsmith.com/experimentation/set-up-with-a-coding-agent, `flagsmith <cmd> --help` (CLI v2.0.0).
