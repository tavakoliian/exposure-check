'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadBackground, REPO_ROOT } = require('./helpers/background-harness');

const read = (relativePath) => fs.readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');

function request(requestId, overrides = {}) {
  return {
    requestId,
    url: 'https://example.test/page',
    method: 'GET',
    type: 'main_frame',
    tabId: 7,
    frameId: 0,
    initiator: 'https://example.test',
    timeStamp: 1710000000000,
    ...overrides,
  };
}

async function beginCapture(controls, scope = { type: 'tab', tabId: 7 }, durationMinutes = 5) {
  const result = await controls.sendMessage({ cmd: 'captureStart', scope, durationMinutes });
  assert.equal(result.ok, true);
  return result.capture;
}

test('offline: manifest is MV3 and its declared entry points exist', () => {
  const manifest = JSON.parse(read('manifest.json'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background.service_worker, 'background.js');
  assert.ok(fs.existsSync(path.join(REPO_ROOT, manifest.background.service_worker)));
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'dashboard.html')));
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'dashboard.js')));
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'dashboard.css')));
});

test('offline: minimum Chromium version covers origin-fallback injection', () => {
  const manifest = JSON.parse(read('manifest.json'));
  const usesOriginFallback = read('dashboard.js').includes('matchOriginAsFallback');
  assert.equal(usesOriginFallback, true, 'dashboard.js is expected to use matchOriginAsFallback');
  const minimum = Number(manifest.minimum_chrome_version);
  assert.ok(minimum >= 119, `minimum_chrome_version must be >= 119 while matchOriginAsFallback is used (got ${manifest.minimum_chrome_version})`);
});

test('offline: dashboard.html defines every element id referenced by dashboard.js', () => {
  const htmlIds = new Set([...read('dashboard.html').matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
  const referenced = new Set([...read('dashboard.js').matchAll(/\$\('#([A-Za-z0-9_-]+)'\)/g)].map((match) => match[1]));
  const missing = [...referenced].filter((id) => !htmlIds.has(id));
  assert.deepEqual(missing, [], `missing dashboard element ids: ${missing.join(', ')}`);
});

test('offline: smoke-test guide covers unpacked loading, dashboard, and service worker', () => {
  const guide = read('tests/SMOKE-TEST.md');
  assert.match(guide, /load unpacked/i);
  assert.match(guide, /dashboard/i);
  assert.match(guide, /service worker/i);
  assert.match(guide, /disposable/i);
});

test('offline: dashboard load path does not start a capture', () => {
  const source = read('dashboard.js');
  const loadStart = source.indexOf('async function loadRecords()');
  const loadEnd = source.indexOf('/* ---------- capture session ---------- */', loadStart);
  const loadBody = source.slice(loadStart, loadEnd);
  assert.ok(loadBody.length > 0);
  assert.match(loadBody, /chrome\.storage\.session\.get/);
  assert.doesNotMatch(loadBody, /captureStart|sendMessage/);

  const initStart = source.indexOf('function init()');
  const initEnd = source.indexOf('async function loadClient', initStart);
  const initBody = source.slice(initStart, initEnd);
  assert.ok(initBody.length > 0);
  assert.doesNotMatch(initBody, /cmd:\s*'captureStart'/);
});

test('simulated: background registers minimal webRequest, auth, message, and action listeners', () => {
  const { chrome } = loadBackground();
  for (const eventName of [
    'onBeforeRequest',
    'onResponseStarted',
    'onBeforeRedirect',
    'onCompleted',
    'onErrorOccurred',
    'onAuthRequired',
  ]) {
    assert.equal(chrome.webRequest[eventName]._listeners.length, 1, `${eventName} has one listener`);
  }
  assert.equal(chrome.webRequest.onSendHeaders._listeners.length, 0, 'no header collection listener is registered');
  assert.equal(chrome.webRequest.onBeforeRequest._listeners[0].extra, undefined, 'no requestBody capture is requested');
  assert.equal(chrome.webRequest.onResponseStarted._listeners[0].extra, undefined, 'no response header capture is requested');
  assert.equal(chrome.webRequest.onBeforeRedirect._listeners[0].extra, undefined, 'no redirect header capture is requested');
  assert.deepEqual(chrome.webRequest.onAuthRequired._listeners[0].extra, ['asyncBlocking']);
  assert.equal(chrome.runtime.onMessage._listeners.length, 1);
  assert.equal(chrome.action.onClicked._listeners.length, 1);
});

test('simulated: clicking the action opens the dashboard URL', async () => {
  const { chrome } = loadBackground();
  await Promise.all(chrome.action.onClicked._fire());
  const tabs = chrome.tabs._tabs();
  assert.equal(tabs.length, 1);
  assert.equal(tabs[0].url, 'chrome-extension://test-extension-id/dashboard.html');
});

test('simulated: a request lifecycle is recorded in session storage', async () => {
  const { chrome, controls } = loadBackground();
  const details = request('req-1');
  await beginCapture(controls);

  await controls.fireWebRequest('onBeforeRequest', details);
  await controls.fireWebRequest('onResponseStarted', {
    ...details,
    statusCode: 200,
    statusLine: 'HTTP/1.1 200 OK',
    responseHeaders: [{ name: 'content-type', value: 'text/html' }],
    ip: '203.0.113.10',
    fromCache: false,
  });
  await controls.fireWebRequest('onCompleted', {
    ...details,
    statusCode: 200,
    ip: '203.0.113.10',
    fromCache: false,
  });
  await controls.timers.runAll();

  const stored = chrome.storage.session._snapshot();
  assert.equal(stored.records.length, 1);
  const record = stored.records[0];
  assert.equal(record.rid, 'req-1');
  assert.equal(record.origin, 'https://example.test');
  assert.equal(record.initiatorOrigin, 'https://example.test');
  assert.equal(record.url, undefined);
  assert.equal(record.ip, undefined);
  assert.equal(record.method, 'GET');
  assert.equal(record.status, 200);
  assert.equal(record.tabId, 7);
  assert.equal(record.done, true);
  assert.equal(typeof record.durationMs, 'number');
});

test('simulated: extension-own traffic is not captured', async () => {
  const { chrome, controls } = loadBackground();
  await beginCapture(controls);
  await controls.fireWebRequest('onBeforeRequest', request('own-1', {
    url: 'chrome-extension://test-extension-id/dashboard.html',
    initiator: null,
  }));
  await controls.fireWebRequest('onBeforeRequest', request('own-2', {
    url: 'https://example.test/second',
    initiator: 'chrome-extension://test-extension-id',
  }));
  await controls.fireWebRequest('onBeforeRequest', request('normal-1'));
  await controls.timers.runAll();

  const stored = chrome.storage.session._snapshot();
  assert.equal(stored.records.length, 1);
  assert.equal(stored.records[0].origin, 'https://example.test');
});

test('simulated: message doubles pause capture and clear committed records', async () => {
  const { chrome, controls } = loadBackground();
  await beginCapture(controls);

  await controls.fireWebRequest('onBeforeRequest', request('req-1'));
  await controls.timers.runAll();
  assert.equal(chrome.storage.session._snapshot().records.length, 1);

  const paused = await controls.sendMessage({ cmd: 'pause', value: true });
  assert.equal(paused.ok, true);
  assert.equal(paused.capture.paused, true);
  await controls.timers.runAll();

  await controls.fireWebRequest('onBeforeRequest', request('req-2'));
  await controls.timers.runAll();
  const pausedSnapshot = chrome.storage.session._snapshot();
  assert.equal(pausedSnapshot.records.length, 1, 'paused capture ignores new requests');
  assert.equal(pausedSnapshot.capture.paused, true);

  const cleared = await controls.sendMessage({ cmd: 'clear' });
  assert.equal(cleared.ok, true);
  await controls.timers.runAll();
  const clearedSnapshot = chrome.storage.session._snapshot();
  assert.deepEqual(clearedSnapshot.records, []);
  assert.equal(clearedSnapshot.capture.active, true, 'clearing records does not end the session');
});

test('simulated: proxy auth uses saved credentials once and then cancels retries', async () => {
  const { controls } = loadBackground({
    local: {
      spoofCfg: {
        enabled: true,
        preset: 'ny',
        generation: 1,
        proxy: { on: true, scheme: 'http', host: '127.0.0.1', port: 3128, user: 'synthetic-user', pass: 'synthetic-pass' },
      },
    },
    proxySettings: {
      value: { mode: 'fixed_servers', rules: { singleProxy: { scheme: 'http', host: '127.0.0.1', port: 3128 }, bypassList: ['<local>'] } },
      levelOfControl: 'controlled_by_this_extension',
    },
  });
  const challenge = {
    requestId: 'auth-1',
    isProxy: true,
    url: 'https://example.test/',
    method: 'GET',
    type: 'main_frame',
    tabId: 1,
    frameId: 0,
    timeStamp: 1,
    scheme: 'basic',
    challenger: { host: '127.0.0.1', port: 3128 },
  };

  assert.deepEqual(await controls.fireAuthRequired(challenge), {
    authCredentials: { username: 'synthetic-user', password: 'synthetic-pass' },
  });
  assert.deepEqual(await controls.fireAuthRequired(challenge), { cancel: true });

  const originChallenge = { ...challenge, requestId: 'auth-2', isProxy: false };
  assert.deepEqual(await controls.fireAuthRequired(originChallenge), {});

  const withoutConfig = loadBackground();
  assert.deepEqual(await withoutConfig.controls.fireAuthRequired({ ...challenge, requestId: 'auth-3' }), {});
});

test('simulated: injected storage quota failure exercises the flush fallback', async () => {
  const { chrome, controls } = loadBackground();
  await beginCapture(controls);
  for (let index = 0; index < 4; index += 1) {
    await controls.fireWebRequest('onBeforeRequest', request(`quota-${index}`, {
      url: `https://example.test/quota-${index}`,
      type: 'xmlhttprequest',
    }));
  }

  controls.injectFailure('storage.session.set', new Error('QUOTA_BYTES quota exceeded'));
  await controls.timers.runAll();

  const stored = chrome.storage.session._snapshot();
  assert.equal(stored.records.length, 2, 'the fallback keeps the newest half');
  assert.equal(controls.pendingFailures('storage.session.set'), 0);
});

test('simulated: settings doubles expose effective value and control level', async () => {
  const { chrome, controls } = loadBackground();

  await chrome.proxy.settings.set({
    value: {
      mode: 'fixed_servers',
      rules: { singleProxy: { scheme: 'http', host: '127.0.0.1', port: 3128 }, bypassList: ['<local>'] },
    },
    scope: 'regular',
  });
  const applied = await chrome.proxy.settings.get({});
  assert.equal(applied.levelOfControl, 'controlled_by_this_extension');
  assert.equal(applied.value.rules.singleProxy.host, '127.0.0.1');

  controls.injectFailure('proxy.settings.set', new Error('synthetic settings failure'));
  await assert.rejects(
    () => chrome.proxy.settings.set({ value: { mode: 'direct' }, scope: 'regular' }),
    /synthetic settings failure/
  );
  assert.equal(controls.pendingFailures('proxy.settings.set'), 0);

  await chrome.proxy.settings.clear({});
  const cleared = await chrome.proxy.settings.get({});
  assert.equal(cleared.value, null);
});