'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground } = require('./helpers/background-harness');

const USER = 'synthetic-user-7c1';
const PASS = 'synthetic-pass-9f2';

function config({ generation = 1, proxy = {}, profile = {} } = {}) {
  return {
    enabled: true,
    preset: 'ny',
    generation,
    proxy: {
      on: true,
      scheme: 'http',
      host: '127.0.0.1',
      port: 3128,
      user: USER,
      pass: PASS,
      ...proxy,
    },
    ...profile,
  };
}

function proxySettings({ scheme = 'http', host = '127.0.0.1', port = 3128, levelOfControl = 'controlled_by_this_extension' } = {}) {
  return {
    value: {
      mode: 'fixed_servers',
      rules: { singleProxy: { scheme, host, port }, bypassList: ['<local>'] },
    },
    levelOfControl,
  };
}

function loadCase({ spoofCfg = config(), settings = proxySettings() } = {}) {
  return loadBackground({ local: { spoofCfg }, proxySettings: settings });
}

function challenge(requestId, overrides = {}) {
  return {
    requestId,
    isProxy: true,
    url: 'https://example.test/',
    method: 'GET',
    type: 'main_frame',
    tabId: 1,
    frameId: 0,
    timeStamp: 1,
    scheme: 'basic',
    challenger: { host: '127.0.0.1', port: 3128 },
    ...overrides,
  };
}

async function ready(controls) {
  const status = await controls.sendMessage({ cmd: 'status' });
  assert.equal(status.ok, true);
  return status;
}

const credentials = { authCredentials: { username: USER, password: PASS } };

test('simulated: a matching proxy challenge authenticates on the bound HTTP endpoint', async () => {
  const { controls } = loadCase();
  const status = await ready(controls);
  assert.deepEqual(status.proxyAuth.binding, { scheme: 'http', host: '127.0.0.1', port: 3128, generation: 1 });

  const result = await controls.fireAuthRequired(challenge('match-1'));
  assert.deepEqual(result, credentials);

  const after = await ready(controls);
  const diagnostic = after.proxyAuth.diagnostics.find((entry) => entry.requestId === 'match-1');
  assert.equal(diagnostic.outcome, 'authenticated');
  assert.equal(diagnostic.reason, 'matched');
  assert.equal(JSON.stringify(after.proxyAuth).includes(PASS), false);
});

test('simulated: origin auth and unrelated proxy challengers receive no credentials', async () => {
  const { controls } = loadCase();
  await ready(controls);

  const origin = await controls.fireAuthRequired(challenge('origin-1', { isProxy: false }));
  assert.deepEqual(origin, {});
  assert.equal(JSON.stringify(origin).includes(PASS), false);

  const otherHost = await controls.fireAuthRequired(challenge('unrelated-1', {
    challenger: { host: '203.0.113.9', port: 3128 },
  }));
  assert.deepEqual(otherHost, {});

  const otherPort = await controls.fireAuthRequired(challenge('unrelated-2', {
    challenger: { host: '127.0.0.1', port: 8081 },
  }));
  assert.deepEqual(otherPort, {});
});

test('simulated: disabled profiles and non-HTTP(S) transports receive no saved credentials', async () => {
  const disabled = loadCase({ spoofCfg: config({ profile: { enabled: false } }) });
  await ready(disabled.controls);
  assert.deepEqual(await disabled.controls.fireAuthRequired(challenge('disabled-1')), {});

  const proxyOff = loadCase({ spoofCfg: config({ proxy: { on: false } }) });
  await ready(proxyOff.controls);
  assert.deepEqual(await proxyOff.controls.fireAuthRequired(challenge('proxy-off-1')), {});

  const socks = loadCase({
    spoofCfg: config({ proxy: { scheme: 'socks5' } }),
    settings: proxySettings({ scheme: 'socks5' }),
  });
  await ready(socks.controls);
  assert.deepEqual(await socks.controls.fireAuthRequired(challenge('socks-1')), {});
});

test('simulated: a stale configuration generation receives no saved credentials', async () => {
  const { chrome, controls } = loadCase();
  let status = await ready(controls);
  assert.equal(status.proxyAuth.binding.generation, 1);

  await chrome.storage.local.set({ spoofCfg: config({ generation: 2, proxy: { host: '192.0.2.10' } }) });
  status = await ready(controls);
  assert.equal(status.proxyAuth.binding.generation, 1, 'the verified binding stays on the old endpoint');

  const result = await controls.fireAuthRequired(challenge('stale-1'));
  assert.deepEqual(result, {});
  assert.equal(JSON.stringify(result).includes(PASS), false);
  assert.deepEqual(await controls.fireAuthRequired(challenge('stale-1')), { cancel: true });
  const after = await ready(controls);
  const diagnostic = after.proxyAuth.diagnostics.find((entry) => entry.requestId === 'stale-1');
  assert.equal(diagnostic ? diagnostic.reason : null, 'stale-generation');
});

test('simulated: an effective endpoint change is not served by the old binding', async () => {
  const { chrome, controls } = loadCase();
  await ready(controls);

  await chrome.proxy.settings.set({
    value: { mode: 'fixed_servers', rules: { singleProxy: { scheme: 'http', host: '198.51.100.7', port: 8080 } } },
    scope: 'regular',
  });

  const result = await controls.fireAuthRequired(challenge('endpoint-change-1'));
  assert.deepEqual(result, {});
  assert.equal(JSON.stringify(result).includes(PASS), false);
  const repeat = await controls.fireAuthRequired(challenge('endpoint-change-1'));
  assert.deepEqual(repeat, { cancel: true });
  assert.equal(JSON.stringify(repeat).includes(PASS), false);
});

test('simulated: a policy override finishes auth with no credentials', async () => {
  const { chrome, controls } = loadCase();
  await ready(controls);

  chrome.proxy.settings._setLevelOfControl('controlled_by_other_extensions');
  const result = await controls.fireAuthRequired(challenge('policy-1'));
  assert.deepEqual(result, {});
  assert.equal(JSON.stringify(result).includes(PASS), false);
  assert.deepEqual(await controls.fireAuthRequired(challenge('policy-1')), { cancel: true });
});

test('simulated: storage and settings lookup failures finish safely without credentials', async () => {
  const localFail = loadCase();
  await ready(localFail.controls);
  localFail.controls.injectFailure('storage.local.get', new Error('synthetic storage failure'));
  const stored = await localFail.controls.fireAuthRequired(challenge('storage-fail-1'));
  assert.deepEqual(stored, {});
  assert.deepEqual(await localFail.controls.fireAuthRequired(challenge('storage-fail-1')), { cancel: true });
  const localStatus = await ready(localFail.controls);
  assert.equal(
    localStatus.proxyAuth.diagnostics.find((entry) => entry.requestId === 'storage-fail-1').reason,
    'lookup-failed'
  );

  const settingsFail = loadCase();
  await ready(settingsFail.controls);
  settingsFail.controls.injectFailure('proxy.settings.get', new Error('synthetic settings failure'));
  const changed = await settingsFail.controls.fireAuthRequired(challenge('settings-fail-1'));
  assert.deepEqual(changed, {});
  assert.deepEqual(await settingsFail.controls.fireAuthRequired(challenge('settings-fail-1')), { cancel: true });
  const settingsStatus = await ready(settingsFail.controls);
  assert.equal(
    settingsStatus.proxyAuth.diagnostics.find((entry) => entry.requestId === 'settings-fail-1').reason,
    'lookup-failed'
  );
});

test('simulated: retry state stops loops and is released on completed and failed requests', async () => {
  const { controls } = loadCase();
  await ready(controls);

  assert.deepEqual(await controls.fireAuthRequired(challenge('retry-1')), credentials);
  const repeat = await controls.fireAuthRequired(challenge('retry-1'));
  assert.deepEqual(repeat, { cancel: true });
  assert.equal(JSON.stringify(repeat).includes(PASS), false);

  await controls.fireWebRequest('onCompleted', { requestId: 'retry-1', statusCode: 200 });
  assert.deepEqual(await controls.fireAuthRequired(challenge('retry-1')), credentials);

  assert.deepEqual(await controls.fireAuthRequired(challenge('retry-2')), credentials);
  await controls.fireWebRequest('onErrorOccurred', { requestId: 'retry-2', error: 'net::ERR_PROXY_CONNECTION_FAILED' });
  assert.deepEqual(await controls.fireAuthRequired(challenge('retry-2')), credentials);
});

test('simulated: per-request retry state stays bounded', async () => {
  const { controls } = loadCase();
  await ready(controls);

  for (let index = 0; index < 210; index += 1) {
    await controls.fireAuthRequired(challenge(`bounded-${index}`));
  }
  const status = await ready(controls);
  assert.ok(status.proxyAuth.retryCount <= 200, `retry state grew to ${status.proxyAuth.retryCount}`);
});

test('simulated: endpoint matching is canonical for hostname, port, and IPv6 forms', async () => {
  const hostname = loadCase({
    spoofCfg: config({ proxy: { host: 'Proxy.Example.TEST.', port: '3128' } }),
    settings: proxySettings({ host: 'proxy.example.test', port: 3128 }),
  });
  await ready(hostname.controls);
  const hostnameResult = await hostname.controls.fireAuthRequired(challenge('canon-host', {
    challenger: { host: 'PROXY.EXAMPLE.TEST.', port: '3128' },
  }));
  assert.deepEqual(hostnameResult, credentials);

  const ipv6 = loadCase({
    spoofCfg: config({ proxy: { host: '[::1]', port: '3128' } }),
    settings: proxySettings({ host: '::1', port: 3128 }),
  });
  await ready(ipv6.controls);
  const ipv6Result = await ipv6.controls.fireAuthRequired(challenge('canon-v6', {
    challenger: { host: '::1', port: 3128 },
  }));
  assert.deepEqual(ipv6Result, credentials);
});

test('simulated: the challenge auth scheme is not treated as the proxy transport', async () => {
  const { controls } = loadCase();
  await ready(controls);

  for (const authScheme of ['digest', 'ntlm', 'basic']) {
    const result = await controls.fireAuthRequired(challenge(`scheme-${authScheme}`, { scheme: authScheme }));
    assert.deepEqual(result, credentials);
  }
});

test('simulated: proxy auth diagnostics contain no credential values', async () => {
  const { controls } = loadCase();
  await ready(controls);

  await controls.fireAuthRequired(challenge('diag-auth'));
  await controls.fireAuthRequired(challenge('diag-origin', { isProxy: false }));
  await controls.fireAuthRequired(challenge('diag-unrelated', {
    challenger: { host: '203.0.113.5', port: 9 },
  }));

  const status = await ready(controls);
  const serialized = JSON.stringify(status.proxyAuth);
  assert.equal(serialized.includes(USER), false);
  assert.equal(serialized.includes(PASS), false);
  for (const diagnostic of status.proxyAuth.diagnostics) {
    assert.equal('username' in diagnostic || 'password' in diagnostic, false);
  }
});