# Memory atlas

Open **Memory Console → Graph** (记忆后台 → 图谱) in DSH or Hermes. The entrance has a calendar and a project list. Clicking a day or project opens its galaxy; clicking a distant galaxy flies to it. The back button returns to the entrance without clearing filters. The mode icon cycles between following the host, paper and obsidian.

- The command bar runs semantic search on Enter, or jumps to IDs such as `12`, `#56`, and `30-42`. Results pulse in place and the search-result popover can restrict the graph to matching atoms.
- The breadcrumb switches dimension or galaxy; its **Range** submenu holds project and date filters. Session has a separate popover. The dock toggles atom kinds, relationship types (including judged pairs with no explicit relation), one-hop expansion, gray edges, and relation labels.
- The chart has no permanent event text. Hover a star to preview it and illuminate its direct relations; click to lock the full memory in the detail card. Related IDs jump to their atoms; relationship buttons open the underlying edge records. Click empty space to unlock the card.
- Drag the background to pan or scroll to zoom. Ctrl/Command-click, Shift-click or Shift-drag the background select multiple stars. Drag a star in the focus galaxy to save its position. Event text/kind/project, batch edits and relationship corrections keep their existing routes. Restoring layout deliberately clears saved positions; resetting the view does not.

## Maintain the two host clients

The two clients share the graph sources in [`shared/graph/`](../shared/graph/) and the console palette in [`shared/theme/tokens.js`](../shared/theme/tokens.js). The plugin uses the host's light/dark mode, not its accent or skin colors. The Appearance control in the console header and the graph Dock changes the same preference: follow the host, force light, or force dark. Use the shared tokens for future console styling; the Canvas-only inks live in [`shared/graph/theme.js`](../shared/graph/theme.js).

The graph's host-specific adapters translate only the transport: DSH uses its existing console/daemon endpoints, and Hermes continues to use the headless desktop provider and its existing dashboard REST endpoints. The generator writes the DSH client plus the Hermes GUI and graph desktop plugins, without changing their transport contracts:

```sh
node tools/build-graph.mjs
node tools/build-graph.mjs --check
python tools/sync_hermes_core.py --check
node --test tests/test_graph_canvas.cjs tests/test_graph_geometry.cjs tests/test_graph_filters.cjs tests/test_graph_theme.cjs
```

The canvas is mounted only on the chart. It arranges focus stars by timestamp along one or two logarithmic arms and uses spatial indices for picking and culling. Peripheral clouds and labels are drawn only when their full bounds fit inside both the fixed margins and the measured HUD safe area. Ordinary idle has no redraws; camera flights, a short hover transition, and visible search-hit pulses are the only animations. Reduced motion disables pulsing. The [two-host Chromium smoke](../tools/graph-atlas-smoke/README.md) uses fixture data and does not connect to an active console or daemon.

Graph projects retain their existing IDs, names and statuses. `created_ts` is an additive DB timestamp; `description` and `intro` are optional text from existing `front/projects/<name>/summary.md` and `context.md`. Empty metadata is not fabricated. The daemon uses `front_memory_root` when configured; the independent Hermes dashboard reads the `front` directory next to its selected profile's DB. No schema migration is required. Both readers preserve ordinary saved position rows; the atlas projects old 3D positions into 2D, and only an explicit drag writes new coordinates.
