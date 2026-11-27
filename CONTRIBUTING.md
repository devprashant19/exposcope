# Contributing

Bug reports and pull requests are welcome. The most useful are a case where Exposcope reports a finding that is not real, or misses one that is: each of those becomes a fixture, and sometimes a planted bug in the bug-lab. Exposcope is maintained by one person, so there is no promise about how fast anything is reviewed.

## Getting it running

See [`docs/development.md`](docs/development.md). For how the code is laid out and the rules that are easy to break, read [AGENTS.md](AGENTS.md): it is written for coding agents and is just as short for people.

## Proposing a change

Open an issue first for anything larger than a fix, so the approach can be agreed before you write it. Then open a pull request from a branch.

## Before you open a pull request

```bash
pnpm build
pnpm typecheck
pnpm lint
pnpm test
```

All four must pass. CI runs the same four (`.github/workflows/ci.yml`), plus a gitleaks scan over the whole history.

- **A detector change needs fixtures,** at least three positive and three negative, and a run of `pnpm bug-lab` if you have Docker. Say in the pull request whether you ran it. Each planted bug must still produce exactly its own finding, and the clean build must still score 100.
- **A codemod needs a test** showing that it rewrites the bug and leaves clean code alone.
- **Format only the files you changed** (`pnpm exec prettier --write <files>`). Do not run `pnpm format` on the whole repo: see [docs/development.md](docs/development.md#formatting).
- If a change makes a number or a claim in the docs untrue, change the doc in the same commit.
- Commits carry no `Co-Authored-By` or "Generated with" lines.

## Safety rules a change must keep

These are what make Exposcope safe to point at a real Flagsmith project. A pull request that breaks one will not be merged:

- Every `git push`, `gh pr create` and Flagsmith write goes through `approve()` in `packages/agent/src/approve.ts`, which defaults to No and refuses in CI.
- Planning, crawling, diagnosing, the console, the MCP server and the GitHub Action never write to Flagsmith or to a git remote.
- Everything runs with `--no-llm`. The Claude helpers stay optional.
- Every output passes through `redactKnownSecrets`. Identities are synthetic (`xs-<runId>-<n>`).
- Never commit `infra/*.env` or any real key. Run `bash infra/install-hooks.sh` to scan staged files before each commit (it needs `gitleaks` installed).

Why each rule exists: [DECISIONS.md](DECISIONS.md).

## Reporting a bug

Include the Exposcope commit, the Flagsmith version (self-hosted or Cloud), the exact command, and its output. For a wrong or missing finding, attach the run's `audit.json` and the relevant lines of `sessions.ndjson` from `.exposcope/runs/<runId>/`. Check them for keys first: they are redacted on write, but check anyway. There is no security policy file yet. Report a vulnerability, or anything that holds a key, to the repository owner privately, not in a public issue.

## Licence

By contributing you agree that your contribution is released under the [MIT License](LICENSE), the same as the rest of the project.
