# Memory console smoke

`run.mjs` evaluates both generated DSH and Hermes GUI bundles with React 18 and jsdom.
The host registration and daemon transport are stubbed. No browser, tunnel, or running
daemon is needed. This checks the rendered controls and their requests, not visual layout.

```sh
cd tools/dsh-console-smoke
npm install          # once: jsdom + react 18
npm run all          # → SMOKE PASS + PROXY PASS
```

If these Node dependencies are already installed elsewhere, set
`EVENTMEM_TEST_NODE_MODULES` to that `node_modules` path.

`run.mjs` checks the three spaces, health/restart confirmation, real archive responses,
project and kind deep links, engine counters, log filtering, and the existing schedule
and history preview contracts. It also checks that saving future settings cannot start
historical work. `proxy.mjs` checks the exact method/path allowlist, denied routes, and
traversal rejection before a request reaches the daemon.
