# Graph Atlas Chromium smoke

This verifies the **generated** DSH and Hermes graph artifacts in isolated, fake
hosts. It neither builds nor deploys them. The runner reads their exact bytes and
prints SHA-256 sums, so stale or mismatched build inputs are visible.

## Run

From the repository root, after generating both host artifacts via the project's
normal build commands:

```powershell
py -3.12 tools/graph-atlas-smoke/run.py --channel chrome
```

On other platforms, use `python3` in place of `py -3.12`. `--host dsh` and
`--host hermes` run just one artifact. `--feature` runs only the console
archive/budget edit checks (add/delete one standing preference through the
guarded raw-snapshot endpoint, then save one recall budget field). With no
browser option the runner uses Playwright's bundled Chromium; `--channel
chrome`, `--channel msedge`, or `--chromium <path>` use an already installed
browser. `--screenshots` captures
just the project entry, matches-only scene, or a failure, in a fresh system temp
directory (printed before the run); no screenshots are written to the checkout.

Dependencies are Python 3.10+ with `playwright`, a Chromium-family browser, and
local React + ReactDOM **18 UMD files**. Tested with Python 3.12, Playwright
1.49.1, Chrome 158.0.8127.91, and React/ReactDOM 18.3.1. The default React dependency
location reuses `tools/dsh-console-smoke/node_modules`; give `--modules <path>`
for any other local `node_modules` containing those packages. For a clean setup,
install `playwright==1.49.1` in your Python environment and put `react@18.3.1`
and `react-dom@18.3.1` in a local throwaway npm prefix (`npm install --prefix
<temp-prefix> react@18.3.1 react-dom@18.3.1`), then pass its `node_modules`.
No Node process is required for the smoke run. If you lack a system browser,
`python -m playwright install chromium` is the explicit Playwright setup step.

## Isolation and coverage

- Playwright fulfills only known, local file bodies on a virtual `.invalid`
  origin; all other browser network requests are blocked and fail the test.
  No local server, real daemon, credentials, desktop shell, or host profile are
  needed. Each host runs in a fresh context with UTC, light browser preference,
  and blocked service workers.
- The DSH shim loads the production loader registration, provides its React,
  slot, effect, and localization contracts, mounts the real console, and opens
  its graph tab. The Hermes shim imports the actual ESM straight from the served
  artifact bytes, resolves `react` via an import map, and invokes the plugin's
  real registration/export/disposal path. It only mocks the host REST API.
- The two entry cards, date navigation, project metadata, inactive-card native
  inertness, persistent Canvas with inert entry state, keyboard focus, host theme changes and
  manual overrides, multiple type/relationship toggles, session and nested
  range filters, ordinal and semantic searches, painted highlights, and
  matches-only counts are asserted in both hosts.
- Real Canvas2D operations are observed, not emulated. The runner verifies wheel
  zoom, middle-button pan, clicking a painted star, Ctrl-click batch selection,
  and idle draw/rAF stability after camera flight. Batch applies only to the
  two known fixture IDs; the exact method, route, and request payload are
  checked along with the subsequent fixture reload. Returning to an entry card keeps the same inert Canvas, and disposing the host unmounts the graph.
- The console edit pass opens 档案, adds and deletes one standing preference,
  asserts the exact raw `expected`/`text` snapshots posted to
  `mem/front/preferences`, then saves `budget_tokens` from the 引擎 budget card
  and asserts the `POST config` body carries only that recall field.
- A separate catalog fixture verifies both actual Canvas palettes, the three
  neutral star magnitudes, fine mineral rings and bounded micro-halos, dashed
  guides, cubic relations and direction arrows. The fixture checks focal span
  on wide windows and full satellite dot and label bounds against all four HUD
  margins; use `--width 900 --height 690` to exercise the narrow HUD arrangement.

## Optional large fixture comparison

Run the same command with `--bench` to use a deterministic 1,000-atom fixture
across 10 dates and 10 projects, with 333 explicit edges and 4,000 grey pairs.
It focuses one date, enables grey pairs, discards 10 warmup wheel frames, and
reports p50/p95 across 80 alternating wheel frames. Callback script includes
Canvas2D submission, not GPU raster/compositing or presentation. Synthetic
wheel dispatch to the sampled rAF callback is a separate, cadence-sensitive
measurement, **not** FPS. The probe asserts an idle period with no new draws or
rAF requests; it sets no performance threshold. Effective rendering changes with
focus, culling, browser and viewport, so compare like-for-like runs. Neither
mode claims compatibility with an installed host shell.
