'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground } = require('./helpers/background-harness');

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

test('simulated: capture is off by default and legacy raw records are discarded', async () => {
  const legacy = {
    id: 1,
    rid: 'legacy-1',
    t: 1,
    method: 'GET',
    url: 'https://legacy.test/private/SYNTHETIC_LEGACY_PATH?token=SYNTHETIC_LEGACY_TOKEN',
    initiator: 'https://legacy.test/from?token=SYNTHETIC_LEGACY_INITIATOR',
    reqBody: { kind: 'raw', preview: 'SYNTHETIC_LEGACY_BODY' },
    reqHeaders: [{ n: 'Cookie', v: 'session=SYNTHETIC_LEGACY_COOKIE' }],
  };
  const { chrome, controls } = loadBackground({
    session: { records: [legacy], nextId: 2, paused: true },
  });

  const status = await controls.sendMessage({ cmd: 'status' });
  assert.equal(status.ok, true);
  assert.equal(status.capture, null);
  assert.equal(status.recordCount, 0);

  const stored = chrome.storage.session._snapshot();
  assert.equal(stored.recorderSchema, 2);
  assert.deepEqual(stored.records, []);
  assert.equal(stored.capture, null);
  assert.equal(JSON.stringify(stored).includes('SYNTHETIC_LEGACY'), false);

  await controls.fireWebRequest('onBeforeRequest', request('off-1'));
  await controls.timers.runAll();
  assert.deepEqual(chrome.storage.session._snapshot().records, []);
});

test('simulated: install or upgrade resets an active capture and stored records', async () => {
  const now = 2000000000000;
  const { chrome, controls } = loadBackground({
    now,
    session: {
      recorderSchema: 2,
      nextId: 3,
      records: [{ id: 1, rid: 'saved', t: now, method: 'GET', type: 'image', tabId: 7, frameId: 0, origin: 'https://example.test', initiatorOrigin: null, done: true }],
      capture: {
        v: 1,
        active: true,
        paused: false,
        scope: { type: 'tab', tabId: 7 },
        startedAt: now,
        expiresAt: now + 60000,
      },
    },
  });

  const before = await controls.sendMessage({ cmd: 'status' });
  assert.equal(before.capture.active, true);
  assert.equal(before.recordCount, 1);

  await Promise.all(chrome.runtime.onInstalled._fire({ reason: 'update' }));

  const after = await controls.sendMessage({ cmd: 'status' });
  assert.equal(after.capture, null);
  assert.equal(after.recordCount, 0);
  const stored = chrome.storage.session._snapshot();
  assert.deepEqual(stored.records, []);
  assert.equal(stored.capture, null);
});

test('simulated: browser startup resets an active capture and stored records', async () => {
  const now = 2100000000000;
  const { chrome, controls } = loadBackground({
    now,
    session: {
      recorderSchema: 2,
      nextId: 2,
      records: [{ id: 1, rid: 'saved', t: now, method: 'GET', type: 'image', tabId: 7, frameId: 0, origin: 'https://example.test', initiatorOrigin: null, done: true }],
      capture: {
        v: 1,
        active: true,
        paused: false,
        scope: { type: 'site', host: 'example.test' },
        startedAt: now,
        expiresAt: now + 60000,
      },
    },
  });

  await Promise.all(chrome.runtime.onStartup._fire());

  const status = await controls.sendMessage({ cmd: 'status' });
  assert.equal(status.capture, null);
  assert.equal(status.recordCount, 0);
  const stored = chrome.storage.session._snapshot();
  assert.deepEqual(stored.records, []);
  assert.equal(stored.capture, null);
});

test('simulated: tab scope captures only the selected tab', async () => {
  const { chrome, controls } = loadBackground();
  await beginCapture(controls, { type: 'tab', tabId: 7 });

  await controls.fireWebRequest('onBeforeRequest', request('in-tab', { tabId: 7, url: 'https://example.test/in' }));
  await controls.fireWebRequest('onBeforeRequest', request('out-of-tab', { tabId: 8, url: 'https://example.test/out' }));
  await controls.fireWebRequest('onCompleted', { requestId: 'in-tab', tabId: 7, statusCode: 200 });
  await controls.timers.runAll();

  const records = chrome.storage.session._snapshot().records;
  assert.equal(records.length, 1);
  assert.equal(records[0].origin, 'https://example.test');
  assert.equal(records[0].tabId, 7);
});

test('simulated: site scope captures the host and requests initiated by it', async () => {
  const { chrome, controls } = loadBackground();
  const capture = await beginCapture(controls, { type: 'site', host: 'Example.Test.' });
  assert.equal(capture.scope.host, 'example.test');

  await controls.fireWebRequest('onBeforeRequest', request('site-destination', {
    url: 'https://example.test/direct',
    initiator: 'https://elsewhere.test/',
  }));
  await controls.fireWebRequest('onBeforeRequest', request('site-initiator', {
    url: 'https://cdn.assets.test/app.js',
    initiator: 'https://example.test/page',
  }));
  await controls.fireWebRequest('onBeforeRequest', request('outside-site', {
    url: 'https://other.test/page',
    initiator: 'https://unrelated.test/',
  }));
  await controls.timers.runAll();

  const records = chrome.storage.session._snapshot().records;
  assert.equal(records.length, 2);
  assert.deepEqual(records.map((record) => record.origin).sort(), [
    'https://cdn.assets.test',
    'https://example.test',
  ]);
});

test('simulated: synthetic tokens never enter stored records', async () => {
  const { chrome, controls } = loadBackground();
  await beginCapture(controls, { type: 'tab', tabId: 7 });

  const tokens = [
    'SYNTHETIC_USERINFO_PASSWORD',
    'SYNTHETIC_FILE_NAME',
    'SYNTHETIC_QUERY',
    'SYNTHETIC_FRAGMENT',
    'SYNTHETIC_INITIATOR',
    'SYNTHETIC_FORM_TOKEN',
    'SYNTHETIC_HEADER_TOKEN',
    'SYNTHETIC_COOKIE',
    'SYNTHETIC_SET_COOKIE',
    'SYNTHETIC_REDIRECT_START',
    'SYNTHETIC_REDIRECT_TOKEN',
    'SYNTHETIC_REDIRECT_FRAGMENT',
    'SYNTHETIC_RAW_FILE',
  ];

  const first = request('token-a', {
    tabId: 7,
    url: 'https://synthetic-user:SYNTHETIC_USERINFO_PASSWORD@example.test/uploads/SYNTHETIC_FILE_NAME.txt?token=SYNTHETIC_QUERY#SYNTHETIC_FRAGMENT',
    initiator: 'https://other.test/page?token=SYNTHETIC_INITIATOR#frag',
    requestBody: {
      formData: {
        token: ['SYNTHETIC_FORM_TOKEN'],
        upload: ['SYNTHETIC_FILE_NAME.txt'],
      },
    },
  });
  await controls.fireWebRequest('onBeforeRequest', first);
  await controls.fireWebRequest('onSendHeaders', {
    ...first,
    requestHeaders: [
      { name: 'X-Api-Key', value: 'SYNTHETIC_HEADER_TOKEN' },
      { name: 'Cookie', value: 'session=SYNTHETIC_COOKIE' },
    ],
  });
  await controls.fireWebRequest('onResponseStarted', {
    ...first,
    statusCode: 200,
    responseHeaders: [{ name: 'set-cookie', value: 'token=SYNTHETIC_SET_COOKIE' }],
  });
  await controls.fireWebRequest('onCompleted', { ...first, statusCode: 200 });

  const redirected = request('token-b', {
    tabId: 7,
    url: 'https://example.test/start?token=SYNTHETIC_REDIRECT_START',
    initiator: 'https://example.test/',
  });
  await controls.fireWebRequest('onBeforeRequest', redirected);
  await controls.fireWebRequest('onBeforeRedirect', {
    ...redirected,
    statusCode: 302,
    redirectUrl: 'https://example.test/next?token=SYNTHETIC_REDIRECT_TOKEN#SYNTHETIC_REDIRECT_FRAGMENT',
  });

  const rawBody = request('token-c', {
    tabId: 7,
    url: 'https://example.test/upload',
    requestBody: { raw: [{ file: 'SYNTHETIC_RAW_FILE.bin', bytes: new Uint8Array([1, 2, 3]) }] },
  });
  await controls.fireWebRequest('onBeforeRequest', rawBody);
  await controls.timers.runAll();

  const stored = chrome.storage.session._snapshot();
  assert.equal(stored.records.length, 3);
  const serialized = JSON.stringify(stored.records);
  for (const token of tokens) {
    assert.equal(serialized.includes(token), false, `${token} must not be stored`);
  }

  const firstRecord = stored.records.find((record) => record.rid === 'token-a');
  assert.equal(firstRecord.origin, 'https://example.test');
  assert.equal(firstRecord.initiatorOrigin, 'https://other.test');

  const allowedKeys = new Set([
    'id', 'rid', 't', 'method', 'type', 'tabId', 'frameId', 'origin', 'initiatorOrigin',
    'done', 'endT', 'durationMs', 'status', 'redirectOrigin', 'error',
  ]);
  for (const record of stored.records) {
    for (const key of Object.keys(record)) {
      assert.equal(allowedKeys.has(key), true, `unexpected stored record field: ${key}`);
    }
    for (const forbidden of ['url', 'initiator', 'redirectUrl', 'reqBody', 'reqHeaders', 'resHeaders', 'ip', 'statusLine', 'fromCache']) {
      assert.equal(forbidden in record, false, `${forbidden} must not be stored`);
    }
  }

  const redirectRecord = stored.records.find((record) => record.rid === 'token-b');
  assert.equal(redirectRecord.redirectOrigin, 'https://example.test');
});

test('simulated: traffic after capture expiry is not captured', async () => {
  const { chrome, controls, clock } = loadBackground({ now: 3000000000000 });
  await beginCapture(controls, { type: 'tab', tabId: 7 }, 1);

  await controls.fireWebRequest('onBeforeRequest', request('before-expiry'));
  clock.advance(61000);
  await controls.fireWebRequest('onBeforeRequest', request('after-expiry', { url: 'https://example.test/late' }));
  await controls.fireWebRequest('onCompleted', { requestId: 'before-expiry', statusCode: 200 });
  await controls.timers.runAll();

  const stored = chrome.storage.session._snapshot();
  assert.equal(stored.records.length, 1);
  assert.equal(stored.records[0].rid, 'before-expiry');
  assert.equal(stored.capture.active, false);
});

test('simulated: proxy authentication works while capture is off', async () => {
  const { chrome, controls } = loadBackground({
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
  const status = await controls.sendMessage({ cmd: 'status' });
  assert.equal(status.capture, null);

  const challenge = {
    requestId: 'auth-off-1',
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
  const stored = chrome.storage.session._snapshot();
  assert.deepEqual(stored.records, []);
  assert.equal(stored.capture, null);
});

test('simulated: capture start requires a valid scope and bounded expiry', async () => {
  const { controls } = loadBackground();
  const invalid = [
    { cmd: 'captureStart', scope: { type: 'tab', tabId: 7 }, durationMinutes: 0 },
    { cmd: 'captureStart', scope: { type: 'tab', tabId: 7 }, durationMinutes: 61 },
    { cmd: 'captureStart', scope: { type: 'tab', tabId: -1 }, durationMinutes: 5 },
    { cmd: 'captureStart', scope: { type: 'site', host: 'https://example.test/path' }, durationMinutes: 5 },
    { cmd: 'captureStart', scope: { type: 'site', host: 'example.test/path' }, durationMinutes: 5 },
    { cmd: 'captureStart', scope: { type: 'site', host: 'user@example.test' }, durationMinutes: 5 },
    { cmd: 'captureStart', scope: { type: 'other' }, durationMinutes: 5 },
  ];
  for (const message of invalid) {
    const result = await controls.sendMessage(message);
    assert.equal(result.ok, false);
  }
  const status = await controls.sendMessage({ cmd: 'status' });
  assert.equal(status.capture, null);
  assert.equal(status.recordCount, 0);
});