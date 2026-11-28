---
name: exposcope
description: Audit Flagsmith experiment exposure events (`$flag_exposure`) against real viewport visibility, diagnose XS-01..XS-14 distortions, generate approved codemod fixes, and safely restart or gate Flagsmith experiments.
---

# Exposcope Skill

Exposcope checks whether Flagsmith `$flag_exposure` events match what users actually saw on screen.

## Read-Only Workflows (Safe Anywhere)

```bash
# Audit all configured experiments against local/preview app + Flagsmith
exposcope run --all --xray

# CI / PR gate (never mutates Flagsmith or git)
exposcope run --ci --sarif exposcope.sarif

# Re-diagnose an existing crawl without re-launching browser
exposcope diagnose --run-id <runId>

# Compare score & dilution trend across historical runs
exposcope trend
```

## Fix + Human-Approved Lifecycle Actions

Never bypass Exposcope's approval prompts or run Flagsmith writes in CI:

```bash
# 1. Generate deterministic codemod patches on a new branch and verify score recovery
exposcope fix --run <runId> --with-seen

# 2. Preview Safe Restart plan (dry-run by default)
exposcope restart <feature> --after-score <score>

# 3. Execute Safe Restart only after fix PR merges (requires 2x type-name approvals)
exposcope restart <feature> --after-score <score> --pr <number> --execute

# 4. Gate a new Flagsmith experiment start on passing preview audit
exposcope start <feature>

# 5. Install informational Seen: <feature> metric in Flagsmith
exposcope metrics install <feature>
```

## MCP Server (Read-Only for Coding Agents)

Start `exposcope-mcp` (`exposcope mcp`) to expose four read-only tools:

- `exposcope_list_runs`
- `exposcope_get_audit`
- `exposcope_explain_finding` (`XS-01`..`XS-14`)
- `exposcope_run_audit`
