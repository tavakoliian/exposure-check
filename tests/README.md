# Offline verification baseline

This directory is the BEI-01 baseline for the extension. It runs the real
`background.js` against in-memory Chrome API doubles. Nothing here needs a
browser profile, proxy account, extension install, or network access.

## Single command

```powershell
npm test
```

Equivalent focused run:

```powershell
npm run test:baseline
```

Node.js **20 or newer** is required (the suite uses `node:test` and
`node:assert`). Tested on Node **22.16.0** / npm **10.9.2** on Windows, but the
command is platform-neutral.

## Simulated versus browser-observed

Keep these two result classes separate in reports:

| Result class | Where it comes from | How it is labeled |
|---|---|---|
| **Simulated** | `npm test`. The real extension scripts run in a VM with controllable Chrome API doubles and deterministic timers. No real browser, proxy, or service is involved. | Test names start with `simulated:`. |
| **Browser-observed** | Manual Chromium smoke test in `SMOKE-TEST.md`. A real unpacked extension runs in a real disposable profile. | Recorded in the smoke-test result template with the exact Chrome version, OS, and profile. |

An offline pass proves code paths behave against the doubles. It does **not**
prove Chromium behavior, an egress route, or a successful proxy connection.
Do not merge the two result sets.

## Chrome API doubles

`tests/helpers/chrome-mock.js` provides:

- **storage**: `local`, `session`, `sync`, `onChanged`, get/set/remove/clear.
- **settings**: `proxy.settings` and `privacy.network.webRTCIPHandlingPolicy`,
  `privacy.network.networkPredictionEnabled`, including `levelOfControl`.
- **web requests**: every event registered by `background.js`, including
  `onAuthRequired` with `asyncBlocking` callbacks.
- **messages**: `runtime.onMessage` plus a `sendMessage` control that resolves
  the response.
- Supporting doubles used by the extension: `runtime`, `action`, `tabs`,
  `scripting`, `declarativeNetRequest`, `browsingData`.
- Deterministic **timers**: `controls.timers.runAll()` flushes queued work.
- Deterministic **clock**: `loadBackground()` returns `clock.advance(ms)` for
  capture-expiry tests without waiting in real time.

`tests/helpers/background-harness.js` loads the real `background.js` into a VM
sandbox with those doubles.

### Injecting a failure

```js
const { loadBackground } = require('./helpers/background-harness');

const { controls } = loadBackground();
controls.injectFailure('storage.session.set', new Error('QUOTA_BYTES quota exceeded'));
// ... drive a request or send a message ...
await controls.timers.runAll();
```

Each injected failure applies to the next call at that path. Available path
patterns include:

- `storage.<area>.get|set|remove|clear`
- `proxy.settings.get|set|clear`
- `privacy.network.webRTCIPHandlingPolicy.get|set|clear`
- `privacy.network.networkPredictionEnabled.get|set|clear`
- `scripting.registerContentScripts|unregisterContentScripts|executeScript`
- `declarativeNetRequest.updateDynamicRules`
- `tabs.create|get|remove|update`
- `browsingData.remove`

Use synthetic credentials and documentation-range addresses (for example
`192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`). Do not commit captures
containing real browsing data.

## Versions and platforms in scope

- **Chromium**: Chrome/Chromium desktop **119+**. `manifest.json` declares
  `minimum_chrome_version: 119` because `dashboard.js` uses the
  `matchOriginAsFallback` content-script option, which requires Chrome 119+.
- **Platforms**: Windows, macOS, and Linux desktop Chromium. Android, iOS, and
  non-Chromium browsers are out of scope for this baseline.
- **Alternate Chromium builds** (Edge, Brave, and similar) are not verified by
  this baseline. Record them separately if tested.
- **Node.js**: 20+ for the offline runner.

## Dependency policy

No third-party test or runtime dependencies are used; the suite relies on
Node's built-in test runner. `package-lock.json` pins the empty dependency tree
so a clean checkout has a reproducible install state. If a dependency becomes
necessary, add it with a lockfile and state its purpose here.

## Layout

```
tests/
  README.md                       this file
  SMOKE-TEST.md                   manual browser smoke-test guide
  baseline.test.js                deterministic offline checks
  capture.test.js                 opt-in capture, minimization, scope, expiry
  auth.test.js                    endpoint/generation-bound proxy authentication
  helpers/
    chrome-mock.js                controllable Chrome API doubles
    background-harness.js         loads background.js into a VM sandbox
```