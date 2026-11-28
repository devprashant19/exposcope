# Third-Party Audit: `AJ1904/poemdle-app`

- **Repository:** https://github.com/AJ1904/poemdle-app @ `a909bf0`
- **Licence:** MIT
- **SDK:** `flagsmith` `^3.23.2` (Create React App, `react-scripts` `5.0.1`)
- **Target environment:** Self-hosted Flagsmith `2.295.2` (`http://localhost:8000`, Development environment only)

## One-line configuration diff (kept local outside this repo)

```diff
diff --git a/src/index.js b/src/index.js
index b188bc3..f0f9d4b 100644
--- a/src/index.js
+++ b/src/index.js
@@ -12,7 +12,8 @@ const root = ReactDOM.createRoot(document.getElementById('root'));
 root.render(
     <React.StrictMode>
     <FlagsmithProvider flagsmith={flagsmith} options={{
-        environmentID: '<YOUR_FLAGSMITH_ENV_ID>',
+        environmentID: '$K',
+        api: 'http://localhost:8000/api/v1/',
       }}>
       <BrowserRouter>
         <Routes>
```

## Flagsmith objects created (Development)

- `hints` (`STANDARD`, enabled): feature id `7`
- `score_tracking` (`STANDARD`, enabled): feature id `8`
- `footer` (`MULTIVARIATE`, default `"control"`, option `"compact"` with key `"compact"` `mv_id=7`): feature id `9`
- Metric `Poem Solved` (event `poem_solved`, direction `up`): metric id `11`
- Experiment `Poemdle Footer Layout` (50/50 split, 100% rollout, `status=running`): experiment id `11`

## Commands run

```bash
pnpm -s exposcope init --non-interactive --force -c G:/exposcope-audits/poemdle-app/exposcope.yml \
  --app-url http://localhost:3000 --feature footer --selector footer --api-url http://localhost:8000/api/v1/
# Set app.identity.adapter: sdk and plan.identitiesPerVariant: 5 in exposcope.yml

BROWSER=none PORT=3000 npm start   # in G:/exposcope-audits/poemdle-app
pnpm -s exposcope run -c G:/exposcope-audits/poemdle-app/exposcope.yml \
  --run-id poemdle-sdk --xray --no-llm --no-start --ci
```

## Measured result

- **Run ID:** `poemdle-sdk` (`10` identities × `6` profiles = `60` sessions)
- **Exposure Integrity Score:** **`40/100`**

| Finding                  | Severity |   Rate | Breakdown                                      | What happened (plain English)                                                                                                                                                                                                                                                                                            |
| ------------------------ | -------- | -----: | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `XS-02` Missing exposure | High     | `100%` | `control: 100%`, `compact: 100%`; `full: 100%` | `<footer>` sits below the fold (`y = 1057` desktop, `y = 1766` mobile), so only `full` scroll sessions saw it (`inViewMs = 13,336 ms`). Every visible enrolled session emitted zero `$flag_exposure` events because `flagsmith@3.23.2` predates Flagsmith Experimentation and `src/Home.js` only reads `footer.enabled`. |

- **Identity finding (`sdk` adapter):** `poemdle-app` never calls `flagsmith.identify()` itself, so real visitors only hit `/api/v1/flags/` with no user ID and cannot be split into experiment arms without app code changes. During the crawl, Exposcope's `sdk` adapter found `window.flagsmith` (exposed by `FlagsmithProvider`) and called `identify('xs-poemdle-sdk-...')`, which triggered `/api/v1/identities/?identifier=...` on self-hosted Flagsmith.
- **SRM / Flagsmith `/exposures/`:** `0` exposures recorded in both arms (`observed: { control: 0, compact: 0 }`).

## Artifacts

- [`audit.json`](audit.json)
- [`cli-calls.log`](cli-calls.log) (environment key redacted as `$K`)
- [`report.html`](report.html)
- Screenshots:
  - [`xs-poemdle-sdk-1-footer-no-scroll-1-full.png`](screenshots/xs-poemdle-sdk-1-footer-no-scroll-1-full.png) (`no-scroll`, `footer` off-screen)
  - [`xs-poemdle-sdk-1-footer-full-3-full.png`](screenshots/xs-poemdle-sdk-1-footer-full-3-full.png) (`full` scroll, `control`, `footer` visible)
  - [`xs-poemdle-sdk-5-footer-full-33-full.png`](screenshots/xs-poemdle-sdk-5-footer-full-33-full.png) (`full` scroll, `compact`, `footer` visible)

## Skipped candidate: `parthiv11/mystery-pokemon`

`github.com/parthiv11/mystery-pokemon` (`@ e27abe0`, MIT) was inspected and skipped because its flagged button (`speech_enabled` in `src/Game.jsx`) only renders behind a login screen (`src/Login.jsx`) that requires a separate backend (`VITE_BACKEND_URL`, `parthiv11/mystery-server`) not present in the repository.
