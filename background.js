'use strict';
// Opt-in request recorder. Capture starts off. Only minimized metadata is kept in memory and chrome.storage.session.
const MAX_RECORDS = 800;
const OWN = `chrome-extension://${chrome.runtime.id}`;
const RECORDER_SCHEMA = 2;
const CAPTURE_SCHEMA = 1;
const MAX_CAPTURE_MINUTES = 60;
const HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

let records = [];
let byId = new Map(); // in-flight requestId -> minimized record
let nextId = 1;
let capture = null; // { v, active, paused, scope, startedAt, expiresAt }
let flushTimer = null;

const ready = chrome.storage.session.get(['records', 'recorderSchema', 'capture', 'nextId']).then(async (d) => {
  const currentSchema = d.recorderSchema === RECORDER_SCHEMA;
  // Records from the pre-minimization schema are discarded, not restored.
  records = currentSchema && Array.isArray(d.records) ? d.records : [];
  nextId = currentSchema && Number.isInteger(d.nextId) ? d.nextId : 1;
  capture = currentSchema ? normalizeLoadedCapture(d.capture) : null;
  byId = new Map(records.filter((r) => !r.done && r.rid).map((r) => [r.rid, r]));
  await persistNow();
});

function originOf(raw) {
  if (!raw) return null;
  try {
    const origin = new URL(raw).origin;
    return origin && origin !== 'null' ? origin : null;
  } catch {
    return null;
  }
}

function hostOf(raw) {
  if (!raw) return '';
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function normalizeSiteHost(input) {
  if (typeof input !== 'string') return null;
  const host = input.trim().toLowerCase().replace(/\.$/, '');
  if (!host || host.length > 253 || !HOST_RE.test(host)) return null;
  return host;
}

function normalizeLoadedCapture(value) {
  if (!value || value.v !== CAPTURE_SCHEMA || !value.active) return null;
  if (!Number.isFinite(value.expiresAt) || value.expiresAt <= Date.now()) return null;
  const scope = value.scope;
  if (!scope) return null;
  if (scope.type === 'tab') {
    if (!Number.isInteger(scope.tabId) || scope.tabId < 1) return null;
    return {
      v: CAPTURE_SCHEMA,
      active: true,
      paused: !!value.paused,
      scope: { type: 'tab', tabId: scope.tabId },
      startedAt: Number.isFinite(value.startedAt) ? value.startedAt : Date.now(),
      expiresAt: value.expiresAt,
    };
  }
  if (scope.type === 'site') {
    const host = normalizeSiteHost(scope.host);
    if (!host) return null;
    return {
      v: CAPTURE_SCHEMA,
      active: true,
      paused: !!value.paused,
      scope: { type: 'site', host },
      startedAt: Number.isFinite(value.startedAt) ? value.startedAt : Date.now(),
      expiresAt: value.expiresAt,
    };
  }
  return null;
}

function captureIsActive() {
  return !!(capture && capture.active && !capture.paused && Date.now() < capture.expiresAt);
}

function expireCaptureIfNeeded() {
  if (capture && capture.active && Date.now() >= capture.expiresAt) {
    capture = { ...capture, active: false, paused: false };
    scheduleFlush();
  }
}

function inScope(d) {
  if (!capture || !capture.scope) return false;
  const scope = capture.scope;
  if (scope.type === 'tab') return d.tabId === scope.tabId;
  if (scope.type === 'site') {
    const destination = hostOf(d.url);
    const initiator = hostOf(d.initiator);
    return destination === scope.host || initiator === scope.host;
  }
  return false;
}

const skip = (d) => d.url.startsWith('chrome-extension://') || (d.initiator || '').startsWith(OWN);

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(async () => {
    flushTimer = null;
    await persistNow();
  }, 400);
}

async function persistNow() {
  const payload = { records, nextId, capture, recorderSchema: RECORDER_SCHEMA };
  try {
    await chrome.storage.session.set(payload);
    return { ok: true };
  } catch (e) {
    // Quota fallback: keep the newest half, rebuild in-flight indexes, retry once.
    records = records.slice(Math.floor(records.length / 2));
    byId = new Map(records.filter((r) => !r.done && r.rid).map((r) => [r.rid, r]));
    try {
      await chrome.storage.session.set({ ...payload, records });
      return { ok: false, error: String((e && e.message) || e) };
    } catch (e2) {
      return { ok: false, error: String((e2 && e2.message) || e2) };
    }
  }
}

function mk(d) {
  const r = {
    id: nextId++,
    rid: d.requestId,
    t: Math.round(d.timeStamp),
    method: d.method,
    type: d.type,
    tabId: d.tabId,
    frameId: d.frameId,
    origin: originOf(d.url),
    initiatorOrigin: originOf(d.initiator),
    done: false,
  };
  records.push(r);
  byId.set(d.requestId, r);
  if (records.length > MAX_RECORDS) {
    for (const old of records.splice(0, records.length - MAX_RECORDS)) {
      if (byId.get(old.rid) === old) byId.delete(old.rid);
    }
  }
  return r;
}

function finish(r) {
  const now = Date.now();
  r.done = true;
  r.endT = now;
  r.durationMs = Math.max(0, now - r.t);
}

function sanitizeError(raw) {
  const text = String(raw || '');
  return /^net::[A-Z0-9_]+$/.test(text) ? text : 'request failed';
}

async function onBefore(d) {
  await ready;
  expireCaptureIfNeeded();
  if (!captureIsActive()) return;
  if (skip(d) || !inScope(d)) return;
  mk(d);
  scheduleFlush();
}

async function onResp(d) {
  await ready;
  const r = byId.get(d.requestId);
  if (!r) return;
  if (Number.isInteger(d.statusCode)) r.status = d.statusCode;
  scheduleFlush();
}

async function onRedirect(d) {
  forgetAuthRetry(d.requestId);
  await ready;
  const r = byId.get(d.requestId);
  if (!r) return;
  if (Number.isInteger(d.statusCode)) r.status = d.statusCode;
  r.redirectOrigin = originOf(d.redirectUrl);
  finish(r);
  byId.delete(d.requestId);
  scheduleFlush();
}

async function onDone(d) {
  forgetAuthRetry(d.requestId);
  await ready;
  const r = byId.get(d.requestId);
  if (!r) return;
  if (r.status === undefined && Number.isInteger(d.statusCode)) r.status = d.statusCode;
  finish(r);
  byId.delete(d.requestId);
  scheduleFlush();
}

async function onErr(d) {
  forgetAuthRetry(d.requestId);
  await ready;
  const r = byId.get(d.requestId);
  if (!r) return;
  r.error = sanitizeError(d.error);
  finish(r);
  byId.delete(d.requestId);
  scheduleFlush();
}

const F = { urls: ['<all_urls>'] };
chrome.webRequest.onBeforeRequest.addListener(onBefore, F);
chrome.webRequest.onResponseStarted.addListener(onResp, F);
chrome.webRequest.onBeforeRedirect.addListener(onRedirect, F);
chrome.webRequest.onCompleted.addListener(onDone, F);
chrome.webRequest.onErrorOccurred.addListener(onErr, F);

function startCapture(message) {
  const durationMinutes = Number(message.durationMinutes);
  if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > MAX_CAPTURE_MINUTES) {
    return { ok: false, error: 'invalid duration' };
  }
  const scope = message.scope;
  let normalized;
  if (scope && scope.type === 'tab') {
    const tabId = Number(scope.tabId);
    if (!Number.isInteger(tabId) || tabId < 1) return { ok: false, error: 'invalid tab' };
    normalized = { type: 'tab', tabId };
  } else if (scope && scope.type === 'site') {
    const host = normalizeSiteHost(scope.host);
    if (!host) return { ok: false, error: 'invalid host' };
    normalized = { type: 'site', host };
  } else {
    return { ok: false, error: 'invalid scope' };
  }
  const now = Date.now();
  capture = {
    v: CAPTURE_SCHEMA,
    active: true,
    paused: false,
    scope: normalized,
    startedAt: now,
    expiresAt: now + durationMinutes * 60000,
  };
  records = [];
  byId.clear();
  nextId = 1;
  return { ok: true, capture };
}

function stopCapture() {
  if (capture) capture = { ...capture, active: false, paused: false };
  return { ok: true, capture };
}

async function resetRecorder() {
  records = [];
  byId = new Map();
  nextId = 1;
  capture = null;
  await persistNow();
}

chrome.runtime.onMessage.addListener((m, _s, send) => {
  (async () => {
    await ready;
    const cmd = m && m.cmd;
    try {
      if (cmd === 'clear') {
        records = [];
        byId.clear();
      } else if (cmd === 'pause') {
        expireCaptureIfNeeded();
        if (!capture || !capture.active || Date.now() >= capture.expiresAt) {
          send({ ok: false, error: 'no active capture' });
          return;
        }
        capture = { ...capture, paused: !!m.value };
      } else if (cmd === 'captureStart') {
        const result = startCapture(m);
        if (!result.ok) {
          send(result);
          return;
        }
      } else if (cmd === 'captureStop') {
        stopCapture();
      } else if (cmd === 'clearCredentials') {
        await authReady;
        await authRefresh;
        await chrome.storage.session.remove(AUTH_CREDENTIALS_KEY);
        send({ ok: true, capture, recordCount: records.length, proxyAuth: await authStatus() });
        return;
      } else if (cmd === 'status') {
        await authReady;
        await authRefresh;
        send({ ok: true, capture, recordCount: records.length, proxyAuth: await authStatus() });
        return;
      } else {
        send({ ok: false, error: 'unknown command' });
        return;
      }
      await persistNow();
      send({ ok: true, capture, recordCount: records.length });
    } catch (e) {
      send({ ok: false, error: String((e && e.message) || e) });
    }
  })();
  return true;
});

chrome.runtime.onInstalled.addListener(() => ready.then(resetRecorder));
chrome.runtime.onStartup.addListener(() => ready.then(resetRecorder));

chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') }));

/*
 * Proxy authentication is bound to the enabled, effective HTTP(S) endpoint.
 *
 * Credentials are only offered when all of these agree:
 *   - the challenge is for a proxy (origin auth never receives credentials),
 *   - the saved profile is enabled with the proxy on and uses HTTP(S) transport,
 *   - the effective chrome.proxy setting is controlled by this extension and its
 *     singleProxy host/port/scheme match the saved profile,
 *   - the challenger host/port match that same canonical endpoint, and
 *   - the saved configuration generation matches the generation of the binding.
 *
 * The challenge's auth scheme (basic/digest/ntlm) is never treated as the proxy
 * transport; transport comes from the effective proxy settings.
 */
const AUTH_BINDING_KEY = 'proxyAuthBinding';
const AUTH_BINDING_SCHEMA = 1;
const AUTH_CREDENTIALS_KEY = 'proxyCredentials';
const AUTH_CREDENTIALS_SCHEMA = 1;
const MAX_AUTH_TRIES = 200;
const MAX_AUTH_DIAGNOSTICS = 25;
const PROXY_TRANSPORTS = new Set(['http', 'https']);

const authTried = new Map(); // requestId -> first challenge timestamp
const authDiagnostics = [];
let authBinding = null;
let authRefresh = Promise.resolve();

function canonicalHost(input) {
  if (typeof input !== 'string') return '';
  let host = input.trim().toLowerCase().replace(/\.$/, '');
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  return host;
}

function canonicalPort(input) {
  const port = typeof input === 'number' ? input : Number(String(input == null ? '' : input).trim());
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

function configEndpoint(cfg) {
  const px = cfg && cfg.proxy;
  if (!cfg || cfg.enabled !== true || !px || px.on !== true) return null;
  const scheme = typeof px.scheme === 'string' ? px.scheme.toLowerCase() : '';
  if (!PROXY_TRANSPORTS.has(scheme)) return null;
  const host = canonicalHost(px.host);
  const port = canonicalPort(px.port);
  if (!host || port === null) return null;
  return { scheme, host, port };
}

function effectiveEndpoint(value) {
  if (!value || value.mode !== 'fixed_servers' || !value.rules) return null;
  const single = value.rules.singleProxy;
  if (!single) return null;
  const scheme = typeof single.scheme === 'string' ? single.scheme.toLowerCase() : '';
  if (!PROXY_TRANSPORTS.has(scheme)) return null;
  const host = canonicalHost(single.host);
  const port = canonicalPort(single.port);
  if (!host || port === null) return null;
  return { scheme, host, port };
}

function challengerEndpoint(challenger) {
  if (!challenger) return null;
  const host = canonicalHost(challenger.host);
  const port = canonicalPort(challenger.port);
  if (!host || port === null) return null;
  return { host, port };
}

function sameEndpoint(a, b) {
  return !!a && !!b && a.host === b.host && a.port === b.port;
}

function sameTransport(a, b) {
  return sameEndpoint(a, b) && a.scheme === b.scheme;
}

function configGeneration(cfg) {
  return cfg && Number.isInteger(cfg.generation) && cfg.generation >= 0 ? cfg.generation : 0;
}

function normalizeBinding(raw) {
  if (!raw || raw.v !== AUTH_BINDING_SCHEMA) return null;
  const scheme = typeof raw.scheme === 'string' ? raw.scheme.toLowerCase() : '';
  const host = canonicalHost(raw.host);
  const port = canonicalPort(raw.port);
  const generation = Number.isInteger(raw.generation) && raw.generation >= 0 ? raw.generation : null;
  if (!PROXY_TRANSPORTS.has(scheme) || !host || port === null || generation === null) return null;
  return { v: AUTH_BINDING_SCHEMA, scheme, host, port, generation };
}

function normalizeCredentials(raw) {
  if (!raw || raw.v !== AUTH_CREDENTIALS_SCHEMA) return null;
  const scheme = typeof raw.scheme === 'string' ? raw.scheme.toLowerCase() : '';
  const host = canonicalHost(raw.host);
  const port = canonicalPort(raw.port);
  const generation = Number.isInteger(raw.generation) && raw.generation >= 0 ? raw.generation : null;
  const username = typeof raw.username === 'string' ? raw.username : '';
  const password = typeof raw.password === 'string' ? raw.password : '';
  if (!PROXY_TRANSPORTS.has(scheme) || !host || port === null || generation === null || username === '') return null;
  return { v: AUTH_CREDENTIALS_SCHEMA, username, password, scheme, host, port, generation };
}

// Legacy 1.3.0 builds kept credentials inside spoofCfg in persistent storage.
// Move any found values into session-only storage, then strip the legacy fields
// so storage.local/sync never keeps a durable proxy username or password.
async function migrateLegacyCredentials() {
  try {
    const { spoofCfg } = await chrome.storage.local.get('spoofCfg');
    const px = spoofCfg && spoofCfg.proxy;
    if (!px) return;
    const hasUser = Object.prototype.hasOwnProperty.call(px, 'user');
    const hasPass = Object.prototype.hasOwnProperty.call(px, 'pass');
    if (!hasUser && !hasPass) return;
    const desired = configEndpoint(spoofCfg);
    if (desired && typeof px.user === 'string' && px.user !== '') {
      await chrome.storage.session.set({
        [AUTH_CREDENTIALS_KEY]: {
          v: AUTH_CREDENTIALS_SCHEMA,
          username: px.user,
          password: typeof px.pass === 'string' ? px.pass : '',
          scheme: desired.scheme,
          host: desired.host,
          port: desired.port,
          generation: configGeneration(spoofCfg),
        },
      });
    }
    const proxy = { ...px };
    delete proxy.user;
    delete proxy.pass;
    await chrome.storage.local.set({ spoofCfg: { ...spoofCfg, proxy } });
  } catch {
    // A failed migration leaves the legacy fields for the next attempt. Auth only
    // ever supplies session-stored credentials, so a partial migration discloses none.
  }
}

async function reconcileStoredCredentials(desired, generation) {
  try {
    const stored = await chrome.storage.session.get(AUTH_CREDENTIALS_KEY);
    const raw = stored && stored[AUTH_CREDENTIALS_KEY];
    if (raw === undefined) return;
    const credentials = normalizeCredentials(raw);
    if (!credentials || !desired || !sameTransport(credentials, desired) || credentials.generation !== generation) {
      await chrome.storage.session.remove(AUTH_CREDENTIALS_KEY);
    }
  } catch {
    // Best-effort cleanup; auth re-validates live session state before use.
  }
}

async function refreshAuthBinding() {
  try {
    const [{ spoofCfg }, settings] = await Promise.all([
      chrome.storage.local.get('spoofCfg'),
      chrome.proxy.settings.get({}),
    ]);
    const desired = configEndpoint(spoofCfg);
    const generation = configGeneration(spoofCfg);
    await reconcileStoredCredentials(desired, generation);
    if (!desired) {
      // Disabled/absent profile: drop the binding so no stale endpoint stays bound.
      authBinding = null;
      await chrome.storage.session.remove(AUTH_BINDING_KEY);
      return;
    }
    const transport = effectiveEndpoint(settings && settings.value);
    if (settings.levelOfControl !== 'controlled_by_this_extension' || !transport || !sameTransport(desired, transport)) {
      // A change or policy override is in progress. Keep the previous binding so a
      // mismatch is detectable; auth re-validates against live state every time.
      return;
    }
    authBinding = {
      v: AUTH_BINDING_SCHEMA,
      scheme: transport.scheme,
      host: transport.host,
      port: transport.port,
      generation,
    };
    await chrome.storage.session.set({ [AUTH_BINDING_KEY]: authBinding });
  } catch {
    // Leave the prior binding in place; auth still re-validates live storage/settings.
  }
}

function scheduleAuthRefresh() {
  authRefresh = authRefresh
    .then(async () => {
      await migrateLegacyCredentials();
      await refreshAuthBinding();
    })
    .catch(() => {});
  return authRefresh;
}

const authReady = (async () => {
  try {
    const stored = await chrome.storage.session.get(AUTH_BINDING_KEY);
    authBinding = normalizeBinding(stored && stored[AUTH_BINDING_KEY]);
  } catch {
    authBinding = null;
  }
  // Run migration and the initial refresh on the same serialized chain as later changes.
  await scheduleAuthRefresh();
})();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.spoofCfg) scheduleAuthRefresh();
});

async function authStatus() {
  let credentials = null;
  try {
    const stored = await chrome.storage.session.get(AUTH_CREDENTIALS_KEY);
    const normalized = normalizeCredentials(stored && stored[AUTH_CREDENTIALS_KEY]);
    if (normalized) {
      credentials = {
        scheme: normalized.scheme,
        host: normalized.host,
        port: normalized.port,
        generation: normalized.generation,
      };
    }
  } catch {
    credentials = null;
  }
  return {
    binding: authBinding
      ? { scheme: authBinding.scheme, host: authBinding.host, port: authBinding.port, generation: authBinding.generation }
      : null,
    credentials,
    retryCount: authTried.size,
    diagnostics: authDiagnostics.slice(-20).map((entry) => ({ ...entry })),
  };
}

function rememberAuthRetry(requestId) {
  if (!requestId) return;
  authTried.set(requestId, Date.now());
  while (authTried.size > MAX_AUTH_TRIES) {
    const oldest = authTried.keys().next().value;
    authTried.delete(oldest);
  }
}

function forgetAuthRetry(requestId) {
  if (requestId) authTried.delete(requestId);
}

function logAuth(entry) {
  authDiagnostics.push({ at: Date.now(), ...entry });
  if (authDiagnostics.length > MAX_AUTH_DIAGNOSTICS) {
    authDiagnostics.splice(0, authDiagnostics.length - MAX_AUTH_DIAGNOSTICS);
  }
}

async function handleAuthRequired(d) {
  const requestId = d && d.requestId;
  const authScheme = d && typeof d.scheme === 'string' ? d.scheme : null;
  if (!d || d.isProxy !== true) {
    logAuth({ requestId, authScheme, outcome: 'ignored', reason: 'origin' });
    return {};
  }
  if (requestId && authTried.has(requestId)) {
    // The browser re-challenged the same request after we already answered:
    // stop the retry loop without repeating credentials.
    logAuth({ requestId, authScheme, outcome: 'cancelled', reason: 'retry' });
    return { cancel: true };
  }
  if (requestId) rememberAuthRetry(requestId);

  try {
    await authReady;
    await authRefresh;
    const bindingAtStart = authBinding;
    const [{ spoofCfg }, stored, settings] = await Promise.all([
      chrome.storage.local.get('spoofCfg'),
      chrome.storage.session.get(AUTH_CREDENTIALS_KEY),
      chrome.proxy.settings.get({}),
    ]);
    const credentials = normalizeCredentials(stored && stored[AUTH_CREDENTIALS_KEY]);
    const desired = configEndpoint(spoofCfg);
    if (!desired) {
      logAuth({ requestId, authScheme, outcome: 'no-credentials', reason: 'profile-disabled' });
      return {};
    }
    if (!bindingAtStart || authBinding !== bindingAtStart || bindingAtStart.generation !== configGeneration(spoofCfg)) {
      logAuth({ requestId, authScheme, outcome: 'no-credentials', reason: 'stale-generation' });
      return {};
    }
    if (!credentials) {
      logAuth({ requestId, authScheme, outcome: 'no-credentials', reason: 'missing-credentials' });
      return {};
    }
    if (credentials.generation !== bindingAtStart.generation || !sameTransport(credentials, bindingAtStart)) {
      logAuth({ requestId, authScheme, outcome: 'no-credentials', reason: 'stale-credentials' });
      return {};
    }
    const challenger = challengerEndpoint(d.challenger);
    if (!sameEndpoint(challenger, bindingAtStart)) {
      logAuth({ requestId, authScheme, outcome: 'no-credentials', reason: 'unrelated-challenger' });
      return {};
    }
    if (!settings || settings.levelOfControl !== 'controlled_by_this_extension') {
      logAuth({ requestId, authScheme, outcome: 'no-credentials', reason: 'policy-override' });
      return {};
    }
    const transport = effectiveEndpoint(settings.value);
    if (!sameTransport(transport, bindingAtStart) || !sameTransport(desired, bindingAtStart)) {
      logAuth({ requestId, authScheme, outcome: 'no-credentials', reason: 'endpoint-change' });
      return {};
    }
    logAuth({
      requestId,
      authScheme,
      outcome: 'authenticated',
      reason: 'matched',
      scheme: bindingAtStart.scheme,
      host: bindingAtStart.host,
      port: bindingAtStart.port,
      generation: bindingAtStart.generation,
      plaintextLeg: bindingAtStart.scheme === 'http',
    });
    return { authCredentials: { username: credentials.username, password: credentials.password } };
  } catch {
    // Missing or failed lookup: finish with no credentials rather than throw.
    logAuth({ requestId, authScheme, outcome: 'no-credentials', reason: 'lookup-failed' });
    return {};
  }
}

chrome.webRequest.onAuthRequired.addListener((d, cb) => {
  handleAuthRequired(d).then(cb, () => cb({}));
}, { urls: ['<all_urls>'] }, ['asyncBlocking']);