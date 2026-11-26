# Browser Exposure Inspector

Browser Exposure Inspector is a Chrome and Chromium extension that shows what your browser exposes to websites. Inspect browser fingerprint signals, run optional network diagnostics, record requests for a single site or tab, and export a redacted JSON report.

The extension uses Manifest V3 and has a Persian (Farsi), right-to-left dashboard.

## Install

Requires **Chrome or Chromium 119+** on desktop. There is no build step.

```sh
git clone https://github.com/tavakoliian/exposure-check.git
cd exposure-check
```

You can also download the source from **Code → Download ZIP** on GitHub and extract it.

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select the folder containing `manifest.json`.
3. Click **Browser Exposure Inspector** in the browser’s Extensions menu to open the dashboard.

## Use the dashboard

1. **Inspect browser signals.** Open **JavaScript and fingerprint** to see your user agent, Client Hints, locale, time zone, screen details, fonts, WebGL, and canvas and audio fingerprints. The **Summary** tab flags possible inconsistencies between browser and network readings after you run the probes.
2. **Run network diagnostics.** In **Network**, review the listed services, give consent, and run the probes for public IP, approximate IP location, HTTP headers as seen by a test endpoint, TLS and HTTP/2 fingerprints, WebRTC candidates, and DNS resolvers. The external services can see your IP and connection details. Separate controls let you check precise location, media device labels, and local fonts.
3. **Record requests.** In **Live request monitor**, choose an exact hostname or one tab, set a duration, and start capture. Capture is off by default. It keeps origin-level metadata such as method, type, status, and time in the extension’s session storage. It omits URL paths, query strings, headers, cookies, and bodies.
4. **Export results.** Open **Safe export** to preview, copy, or download the JSON. By default, the report includes summaries and which checks ran. Request records, raw IP addresses, precise location, fingerprint hashes, and detailed device signals each require a separate selection.

## Optional U.S. profile

The U.S. profile is off by default. It can change selected signals, such as language, time zone, and geolocation, on new or reloaded pages. It also offers a WebRTC privacy setting and a browser proxy you provide. The profile alone does not change your public IP, DNS, or TLS fingerprint. The proxy applies to browser traffic and does not provide a system-wide kill switch.

## Permissions and limits

The extension requests host access to all sites for request monitoring and the optional profile. The full list of Chrome permissions is in [`manifest.json`](manifest.json). JavaScript readings come from the extension dashboard, so a website may see different values depending on its context and permissions. The extension cannot directly inspect raw network packets, Chrome’s internal traffic, or traffic from other applications.

## Development

Use Node.js 22+ and npm to run the offline test suite from the repository root. There are no npm dependencies to install.

```sh
npm test
```

Run `npm run test:baseline` for the baseline tests only. The suite uses Node’s built-in test runner and mocked Chrome APIs. See the [test documentation](tests/README.md) and [manual browser smoke test](tests/SMOKE-TEST.md).

| File | Purpose |
| --- | --- |
| [`manifest.json`](manifest.json) | Extension entry points and permissions |
| [`background.js`](background.js) | Service worker for request capture and proxy authentication |
| [`dashboard.html`](dashboard.html), [`dashboard.js`](dashboard.js), [`dashboard.css`](dashboard.css) | Dashboard, inspection, and diagnostics |
| [`export.js`](export.js) | JSON report generation and redaction |
| [`inject.js`](inject.js), `preset-*.js`, [`strict-on.js`](strict-on.js) | Optional regional profile scripts |
