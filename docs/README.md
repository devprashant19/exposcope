# Exposcope documentation

Every page, in four groups: how it works, how to check the results, reference for running it, and notes for working on it. The [README](../README.md) is the argument for the project; these pages hold the detail it links to.

## How it works

| Document                              | What it answers                                                                                                                             |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| [ARCHITECTURE.md](../ARCHITECTURE.md) | What runs where, how a run flows from plan to report to fix, which package depends on which, and why MCP and the GitHub Action cannot write |
| [How it works](how-it-works.md)       | How a crawl decides "exposed" and "seen", what the SDK call tracer records, and how the score and the corrected lift are computed           |
| [Findings catalogue](findings.md)     | What each code `XS-01`–`XS-14` means, how it is detected, what it does to a result, and which codemod fixes it                              |
| [Flagsmith integration](flagsmith.md) | Every Flagsmith CLI command, REST endpoint and SDK call Exposcope uses, on self-hosted and on Cloud, and how they differ                    |
| [Data model](data-model.md)           | What a run writes to `.exposcope/runs/<runId>/`, the shape of `audit.json` and `sessions.ndjson`, and the console API responses             |
| [Decisions log](../DECISIONS.md)      | Why it is built this way, what the alternatives were, and what each choice costs                                                            |

## Checking the results

| Document                                                    | What it answers                                                                                                      |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| [TESTING.md](../TESTING.md)                                 | How to go from nothing to convinced: the hosted demo, the replay, the test suite, the bug-lab and the Cloud evidence |
| [Bug-lab results](../bug-lab/RESULTS.md)                    | The latest measured run of all ten planted bugs and the clean build                                                  |
| [Validation](validation.md)                                 | What Exposcope found in Flagsmith's own PayPal button tutorial, rebuilt as written, and on Flagsmith Cloud           |
| [Cloud evidence](evidence/cloud/README.md)                  | The Flagsmith Cloud runs, with the API calls and screenshots that back them                                          |
| [Benchmark](benchmark.md)                                   | How long a crawl takes, measured                                                                                     |
| [Sample PR summary](evidence/phase-07/pr-summary-sample.md) | What the GitHub Action posts on a pull request                                                                       |
| [Phase 0 spikes](../spikes/RESULTS.md)                      | The early experiments that established the SDK facts the detectors rely on                                           |

## Running it

| Document                                        | What it answers                                                                                                                                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Deployment](deployment.md)                     | Six ways to run it: the replay, the Docker demo, self-hosted with the CLI, Flagsmith Cloud, the GitHub Action and the hosted static console                               |
| [Use on your own app](use-on-your-app.md)       | Point Exposcope at your URL: `init`, a run, reading the score, and the GitHub Action                                                                                      |
| [CLI reference](cli.md)                         | Every `exposcope` command and flag, which ones only read and which can write, and how the approval gate decides                                                           |
| [Environment variables](environment.md)         | Every variable the code reads, its default, whether it is secret, and the order the env files load in                                                                     |
| [Troubleshooting](troubleshooting.md)           | Problems that have happened, how to tell them apart, and the fix for each                                                                                                 |
| [FAQ](faq.md)                                   | Short answers on privacy, statistics, Cloud and what Exposcope will not do                                                                                                |
| [Pinned versions](../infra/VERSIONS.md)         | The Flagsmith, Postgres, Playwright and toolchain versions everything was measured with                                                                                   |
| [Exposcope skill](../skills/exposcope/SKILL.md) | The Agent Skill that runs audits from a coding agent; the experiment-lifecycle skill is [flagsmith-verified-experiment](../skills/flagsmith-verified-experiment/SKILL.md) |

## Working on it

| Document                                                                                  | What it answers                                                                                       |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [Development](development.md)                                                             | Setup, the build order, each test suite, and what to change when you add a finding                    |
| [AGENTS.md](../AGENTS.md)                                                                 | The rules that are easy to break by accident, with the file that enforces each                        |
| [CONTRIBUTING.md](../CONTRIBUTING.md)                                                     | How to propose a change and what CI checks                                                            |
| [Console UI](ui.md)                                                                       | Every route and its data source, the story home page, design tokens, motion and performance decisions |
| [Console motion](design/console-motion.md) and [story redesign](design/story-redesign.md) | The design notes behind the console and the scroll story                                              |
| [Demo script](demo-script.md)                                                             | The script for the recorded demo                                                                      |

## Start here instead

- **Evaluating this?** → [`TESTING.md`](../TESTING.md)
- **Just want to know what it is?** → [`README.md`](../README.md)
- **Working on the code?** → [`AGENTS.md`](../AGENTS.md) has the rules that are easy to break by accident

Nothing here repeats the README. Where a topic is already covered well there, these pages link to it rather than restate it.
