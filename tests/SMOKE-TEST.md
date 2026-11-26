# Browser smoke test (browser-observed)

Run this manually in a disposable Chromium profile. It checks that the unpacked
extension loads, the dashboard opens, and the MV3 service worker starts. It does
**not** test a proxy route, DNS, WebRTC, or any external diagnostic service.

Offline `npm test` results are **simulated**. Results from this guide are
**browser-observed**; record them separately.

## Prerequisites

- Chrome or Chromium desktop **119 or newer** (manifest minimum).
- A disposable profile that is not signed in and has no other extensions.
- No real proxy account or credentials.

## Steps

1. Record the environment.
   - Open `chrome://version` and copy the full version string and OS.
   - Note the profile path you are about to use.

2. Start Chrome with a fresh disposable profile.
   - Windows PowerShell:
     ```powershell
     & "$env:ProgramFiles\Google\Chrome\Application\chrome.exe" `
       --user-data-dir="$env:TEMP\bei-smoke-profile" `
       --no-first-run --no-default-browser-check
     ```
   - macOS:
     ```bash
     "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
       --user-data-dir=/tmp/bei-smoke-profile --no-first-run
     ```
   - Linux:
     ```bash
     google-chrome --user-data-dir=/tmp/bei-smoke-profile --no-first-run
     ```
   - Do not sign in to Chrome. Use a new directory, not an existing profile.

3. Load the unpacked extension.
   - Go to `chrome://extensions`.
   - Enable **Developer mode**.
   - Choose **Load unpacked** and select the repository root (the directory
     containing `manifest.json`).
   - Confirm the card shows **Browser Exposure Inspector** version **1.3.0**
     with no load error.

4. Check the dashboard starts and capture is off.
   - Click the extension's toolbar action (the extension has no popup, so this
     opens `dashboard.html` in a tab).
   - Confirm the page title renders, the six tabs are present, and the summary
     panel appears.
   - Open the **live monitor** tab. Confirm it says capture is off and that
     opening the dashboard did not create a capture session.
   - On `chrome://extensions`, click **Reload** for the unpacked extension,
     reopen the dashboard, and confirm capture is still off.
   - Open DevTools for the dashboard tab and confirm there are no uncaught
     exceptions.

5. Check the service worker starts.
   - On `chrome://extensions`, use the extension card's **service worker**
     inspect link (Inspect views) to open the MV3 worker DevTools.
   - If the worker shows **Inactive**, click the toolbar action once to wake it,
     then reopen the inspect link.
   - Confirm the worker is running and its console has no startup errors.
   - Optional: `chrome://serviceworker-internals` should list the extension
     worker while it is active.

6. Confirm an explicit capture session records only minimized metadata.
   - In the dashboard's **live monitor** tab, choose **site** scope and enter
     `example.com` (or choose a specific HTTP(S) tab), pick a short duration,
     and click **start**.
   - Open `https://example.com/path?token=SYNTHETIC_BROWSER_TOKEN#frag` in the
     selected scope. Confirm the request appears with an **origin** only.
   - Confirm the monitor and detail view show no path, query, fragment, request
     or response headers, cookies, body, file name, or IP address.
   - Confirm a request from another host outside the selected tab/site does not
     appear.
   - Click **stop** (or wait for expiry) and confirm new requests are no longer
     added. Starting a new session should clear the previous records.
   - Do not configure a proxy or run external network probes for this baseline.

7. Clean up.
   - Close Chrome.
   - Delete the disposable profile directory, for example
     `%TEMP%\bei-smoke-profile` on Windows or `/tmp/bei-smoke-profile`.
   - Confirm no smoke-test profile is reused for normal browsing.

## Result template

```
Date:
Chrome version (chrome://version):
OS:
Disposable profile path:
Extension loads without error:        yes / no
Dashboard opens and renders:          yes / no
Capture off on dashboard open:        yes / no
Capture off after extension reload:   yes / no
Dashboard console errors:
Service worker started:               yes / no / inactive until action click
Service worker console errors:
Request appears after explicit start: yes / no
Stored record shows origin only:      yes / no
Out-of-scope request excluded:        yes / no
Capture stops at expiry/stop:         yes / no
Notes:
```

A failure at any step is a browser-observed failure. Do not record it as an
offline test failure, and do not record simulated `npm test` output as a
Chromium pass.

## Optional proxy-authentication and credential checks (BEI-04/BEI-05, browser-observed)

This check needs a proxy you control locally. Use only synthetic credentials and
a disposable browser profile. Do not use a production proxy account. Credential
auth requires an HTTPS proxy transport; plaintext HTTP is allowed only without
credentials and must show the unencrypted-leg warning.

1. Start a controlled HTTPS proxy with Basic authentication using synthetic
   credentials, forwarding to a controlled test page. Record host and port.
2. In the disposable profile, load the unpacked extension and open the dashboard.
   Enable the profile and proxy, choose HTTPS, enter the same host, port, and
   synthetic credentials, and click **Apply**.
3. Confirm the dashboard's auth line names the scheme, host, port, and generation,
   says credentials are session-only, and does not claim a verified route. Browse
   through the proxy and confirm it accepted the synthetic credentials.
4. Confirm the username/password fields are empty after Apply; reopening the
   dashboard must not refill a saved password.
5. In the service worker DevTools console run `chrome.storage.local.get('spoofCfg')`
   and `chrome.storage.sync.get(null)`. Confirm neither holds a proxy username or
   password. `chrome.storage.session.get('proxyCredentials')` may hold them because
   session storage is trusted and non-persistent.
6. Change only the proxy host or port and Apply. Confirm the old credentials are
   not sent to the new endpoint. Disable the profile or click **Clear session
   credentials**, then trigger a request and confirm none are supplied.
7. Close and restart the browser, reopen the dashboard, and confirm the password
   field is empty, the auth line reports no session credentials without calling
   the route verified, and a proxy challenge receives no credentials until they
   are re-entered.
8. Try choosing HTTP with credentials and Apply. Confirm the change is rejected
   before the proxy setting changes. Choose HTTP without credentials and confirm
   the unencrypted proxy-leg warning is shown.
9. Open the service worker DevTools console and the dashboard. Confirm neither
   displays the synthetic username or password beyond the browser's auth response.

Record: proxy scheme/host/port, whether the matching endpoint authenticated,
whether persistent local/sync storage held credentials, whether restart/disable/
clear stopped credential supply, whether HTTP-with-credentials was rejected, and
whether any credential value appeared in logs or UI text.