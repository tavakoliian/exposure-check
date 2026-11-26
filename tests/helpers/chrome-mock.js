'use strict';

/*
 * Controllable, in-memory Chrome extension API doubles for offline tests.
 *
 * These doubles are SIMULATED API results. They never contact Chrome, a proxy,
 * or any external service. Later tasks can inject failures at individual API
 * call sites with controls.injectFailure(path, error).
 *
 * Failure path names follow the call shape, for example:
 *   storage.local.get
 *   storage.session.set
 *   proxy.settings.get
 *   privacy.network.webRTCIPHandlingPolicy.set
 *   scripting.registerContentScripts
 *   declarativeNetRequest.updateDynamicRules
 *   tabs.create
 *   browsingData.remove
 */

function clone(value) {
  if (value === undefined) return undefined;
  return structuredClone(value);
}

function makeEvent() {
  const listeners = [];
  return {
    addListener(fn, filter, extra) {
      if (typeof fn !== 'function') throw new TypeError('listener must be a function');
      listeners.push({ fn, filter: clone(filter), extra: clone(extra) });
    },
    removeListener(fn) {
      const index = listeners.findIndex((entry) => entry.fn === fn);
      if (index >= 0) listeners.splice(index, 1);
    },
    hasListener(fn) {
      return listeners.some((entry) => entry.fn === fn);
    },
    _listeners: listeners,
    _fire(...args) {
      return listeners.map((entry) => entry.fn(...args));
    },
  };
}

function createFailures() {
  const queues = new Map();
  return {
    inject(path, error) {
      if (typeof path !== 'string' || !path) throw new TypeError('failure path must be a non-empty string');
      const list = queues.get(path) || [];
      list.push(error instanceof Error ? error : new Error(String(error)));
      queues.set(path, list);
    },
    maybeFail(path) {
      const list = queues.get(path);
      if (!list || list.length === 0) return;
      const error = list.shift();
      if (list.length === 0) queues.delete(path);
      throw error;
    },
    pending(path) {
      return (queues.get(path) || []).length;
    },
    clear() {
      queues.clear();
    },
  };
}

function createTimers() {
  let sequence = 0;
  let pending = [];
  return {
    setTimeout(fn, ms = 0, ...args) {
      const id = ++sequence;
      pending.push({ id, fn, ms: Number(ms) || 0, args });
      return id;
    },
    clearTimeout(id) {
      pending = pending.filter((timer) => timer.id !== id);
    },
    async runAll() {
      const batch = pending.slice().sort((a, b) => a.ms - b.ms || a.id - b.id);
      pending = [];
      const results = [];
      for (const timer of batch) results.push(await timer.fn(...timer.args));
      return results;
    },
    pending() {
      return pending.map(({ id, ms }) => ({ id, ms }));
    },
    clear() {
      pending = [];
    },
  };
}

function createStorageArea(areaName, seed, failures, notify) {
  const data = {};
  for (const [key, value] of Object.entries(seed || {})) data[key] = clone(value);

  function read(keys) {
    if (keys === undefined || keys === null) return clone(data);
    if (typeof keys === 'string') {
      return Object.prototype.hasOwnProperty.call(data, keys) ? { [keys]: clone(data[keys]) } : {};
    }
    if (Array.isArray(keys)) {
      const out = {};
      for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(data, key)) out[key] = clone(data[key]);
      }
      return out;
    }
    if (typeof keys === 'object') {
      const out = {};
      for (const [key, fallback] of Object.entries(keys)) {
        out[key] = Object.prototype.hasOwnProperty.call(data, key) ? clone(data[key]) : clone(fallback);
      }
      return out;
    }
    throw new TypeError('Unsupported storage.get keys');
  }

  return {
    async get(keys) {
      failures.maybeFail(`storage.${areaName}.get`);
      return read(keys);
    },
    async set(items) {
      failures.maybeFail(`storage.${areaName}.set`);
      if (!items || typeof items !== 'object') throw new TypeError('storage.set requires an object');
      const changes = {};
      for (const [key, value] of Object.entries(items)) {
        changes[key] = { oldValue: clone(data[key]), newValue: clone(value) };
        data[key] = clone(value);
      }
      if (Object.keys(changes).length) notify(changes, areaName);
    },
    async remove(keys) {
      failures.maybeFail(`storage.${areaName}.remove`);
      const list = Array.isArray(keys) ? keys : [keys];
      const changes = {};
      for (const key of list) {
        if (!Object.prototype.hasOwnProperty.call(data, key)) continue;
        changes[key] = { oldValue: clone(data[key]) };
        delete data[key];
      }
      if (Object.keys(changes).length) notify(changes, areaName);
    },
    async clear() {
      failures.maybeFail(`storage.${areaName}.clear`);
      const changes = {};
      for (const [key, value] of Object.entries(data)) changes[key] = { oldValue: clone(value) };
      for (const key of Object.keys(data)) delete data[key];
      if (Object.keys(changes).length) notify(changes, areaName);
    },
    async setAccessLevel() {
      failures.maybeFail(`storage.${areaName}.setAccessLevel`);
    },
    _snapshot() {
      return clone(data);
    },
    _seed(items) {
      for (const [key, value] of Object.entries(items || {})) data[key] = clone(value);
    },
  };
}

function createSetting(label, failures, initial = {}) {
  const state = {
    value: clone(initial.value === undefined ? null : initial.value),
    levelOfControl: initial.levelOfControl || 'controllable_by_this_extension',
  };
  return {
    async set(details = {}) {
      failures.maybeFail(`${label}.set`);
      if (!Object.prototype.hasOwnProperty.call(details, 'value')) throw new TypeError('setting.set requires value');
      state.value = clone(details.value);
      state.levelOfControl = 'controlled_by_this_extension';
    },
    async get() {
      failures.maybeFail(`${label}.get`);
      return clone(state);
    },
    async clear() {
      failures.maybeFail(`${label}.clear`);
      state.value = null;
      state.levelOfControl = 'controllable_by_this_extension';
    },
    _state: state,
    _setLevelOfControl(level) {
      state.levelOfControl = level;
    },
    _setValue(value, levelOfControl) {
      state.value = clone(value);
      if (levelOfControl) state.levelOfControl = levelOfControl;
    },
  };
}

function createChromeMock(options = {}) {
  const failures = createFailures();
  const timers = createTimers();

  const storageOnChanged = makeEvent();
  const notifyStorage = (changes, areaName) => storageOnChanged._fire(changes, areaName);

  const storage = {
    local: createStorageArea('local', options.local, failures, notifyStorage),
    session: createStorageArea('session', options.session, failures, notifyStorage),
    sync: createStorageArea('sync', options.sync, failures, notifyStorage),
    onChanged: storageOnChanged,
  };

  const webRequest = {
    onBeforeRequest: makeEvent(),
    onBeforeSendHeaders: makeEvent(),
    onSendHeaders: makeEvent(),
    onHeadersReceived: makeEvent(),
    onResponseStarted: makeEvent(),
    onBeforeRedirect: makeEvent(),
    onCompleted: makeEvent(),
    onErrorOccurred: makeEvent(),
    onAuthRequired: makeEvent(),
  };

  const proxy = {
    settings: createSetting('proxy.settings', failures, options.proxySettings),
    onProxyError: makeEvent(),
  };

  const privacy = {
    network: {
      webRTCIPHandlingPolicy: createSetting(
        'privacy.network.webRTCIPHandlingPolicy',
        failures,
        options.webRTCIPHandlingPolicy
      ),
      networkPredictionEnabled: createSetting(
        'privacy.network.networkPredictionEnabled',
        failures,
        options.networkPredictionEnabled
      ),
    },
  };

  let executeScriptResult = options.executeScriptResult === undefined ? null : options.executeScriptResult;
  const registeredScripts = new Map();
  const scripting = {
    async registerContentScripts(scripts = []) {
      failures.maybeFail('scripting.registerContentScripts');
      for (const script of scripts) {
        if (!script || !script.id) throw new TypeError('content script requires id');
        registeredScripts.set(script.id, clone(script));
      }
    },
    async unregisterContentScripts(filter = {}) {
      failures.maybeFail('scripting.unregisterContentScripts');
      for (const id of filter.ids || []) registeredScripts.delete(id);
    },
    async getRegisteredContentScripts() {
      failures.maybeFail('scripting.getRegisteredContentScripts');
      return [...registeredScripts.values()].map((script) => clone(script));
    },
    async executeScript(injection = {}) {
      failures.maybeFail('scripting.executeScript');
      return [{ result: clone(executeScriptResult), frameId: (injection.target && injection.target.frameId) || 0 }];
    },
    _registered() {
      return [...registeredScripts.values()].map((script) => clone(script));
    },
  };

  let dynamicRules = [];
  const declarativeNetRequest = {
    async updateDynamicRules({ removeRuleIds = [], addRules = [] } = {}) {
      failures.maybeFail('declarativeNetRequest.updateDynamicRules');
      if (removeRuleIds.length) {
        const removed = new Set(removeRuleIds);
        dynamicRules = dynamicRules.filter((rule) => !removed.has(rule.id));
      }
      for (const rule of addRules) dynamicRules.push(clone(rule));
    },
    async getDynamicRules() {
      failures.maybeFail('declarativeNetRequest.getDynamicRules');
      return dynamicRules.map((rule) => clone(rule));
    },
    _rules() {
      return dynamicRules.map((rule) => clone(rule));
    },
  };

  const tabsById = new Map();
  let lastTabId = 0;
  const tabs = {
    async create(props = {}) {
      failures.maybeFail('tabs.create');
      const id = props.id === undefined ? ++lastTabId : props.id;
      lastTabId = Math.max(lastTabId, id);
      const tab = {
        id,
        url: props.url || 'about:blank',
        status: props.status || 'complete',
        active: props.active === undefined ? true : !!props.active,
        windowId: 1,
      };
      tabsById.set(id, tab);
      return clone(tab);
    },
    async get(id) {
      failures.maybeFail('tabs.get');
      const tab = tabsById.get(id);
      if (!tab) {
        const error = new Error(`No tab with id: ${id}.`);
        error.code = 'TAB_NOT_FOUND';
        throw error;
      }
      return clone(tab);
    },
    async remove(ids) {
      failures.maybeFail('tabs.remove');
      const list = Array.isArray(ids) ? ids : [ids];
      for (const id of list) tabsById.delete(id);
    },
    async update(id, props = {}) {
      failures.maybeFail('tabs.update');
      const tab = tabsById.get(id);
      if (!tab) throw new Error(`No tab with id: ${id}.`);
      Object.assign(tab, clone(props));
      return clone(tab);
    },
    _tabs() {
      return [...tabsById.values()].map((tab) => clone(tab));
    },
    _setStatus(id, status) {
      const tab = tabsById.get(id);
      if (tab) tab.status = status;
    },
  };

  const browsingDataCalls = [];
  const browsingData = {
    async remove(removeOptions, dataTypes) {
      failures.maybeFail('browsingData.remove');
      browsingDataCalls.push({ options: clone(removeOptions), types: clone(dataTypes) });
    },
    _calls() {
      return browsingDataCalls.map((call) => clone(call));
    },
  };

  const runtimeOnMessage = makeEvent();
  const runtime = {
    id: 'test-extension-id',
    lastError: undefined,
    getURL(pathname) {
      return `chrome-extension://test-extension-id/${String(pathname).replace(/^\//, '')}`;
    },
    onMessage: runtimeOnMessage,
    onInstalled: makeEvent(),
    onStartup: makeEvent(),
  };

  const action = {
    onClicked: makeEvent(),
  };

  const chrome = {
    runtime,
    storage,
    webRequest,
    proxy,
    privacy,
    scripting,
    declarativeNetRequest,
    tabs,
    browsingData,
    action,
  };

  async function fireWebRequest(eventName, details) {
    const event = webRequest[eventName];
    if (!event) throw new Error(`Unknown webRequest event: ${eventName}`);
    return Promise.all(event._listeners.map((entry) => entry.fn(clone(details))));
  }

  function fireAuthRequired(details) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({ _timeout: true });
      }, 2000);
      const done = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(clone(result));
      };
      try {
        const returns = webRequest.onAuthRequired._fire(clone(details), done);
        if (!settled && returns.length === 0) {
          settled = true;
          clearTimeout(timer);
          resolve(undefined);
        }
      } catch (error) {
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  function sendMessage(message, sender = { id: 'test-extension-id' }) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('No response from the simulated onMessage listener (timeout).'));
      }, 2000);
      const done = (response) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(clone(response));
      };
      let async = false;
      try {
        for (const { fn } of runtimeOnMessage._listeners) {
          const returned = fn(clone(message), clone(sender), done);
          if (returned === true) async = true;
        }
      } catch (error) {
        settled = true;
        clearTimeout(timer);
        reject(error);
        return;
      }
      if (!async && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve(undefined);
      }
    });
  }

  runtime.sendMessage = (message, sender) => sendMessage(message, sender);

  const controls = {
    timers,
    fireWebRequest,
    fireAuthRequired,
    sendMessage,
    injectFailure(path, error) {
      failures.inject(path, error);
    },
    clearFailures() {
      failures.clear();
    },
    pendingFailures(path) {
      return failures.pending(path);
    },
    setExecuteScriptResult(value) {
      executeScriptResult = clone(value);
    },
    setTabStatus(id, status) {
      tabs._setStatus(id, status);
    },
  };

  return { chrome, controls };
}

module.exports = { createChromeMock };