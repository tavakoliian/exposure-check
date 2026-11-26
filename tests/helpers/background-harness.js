'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createChromeMock } = require('./chrome-mock');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const BACKGROUND_PATH = path.join(REPO_ROOT, 'background.js');

/*
 * Loads the real background.js inside a VM sandbox with simulated Chrome APIs
 * and deterministic timers. No browser, profile, proxy account, or network is
 * used. Everything produced by this harness is a simulated API result.
 */
function loadBackground(options = {}) {
  const { chrome, controls } = createChromeMock(options);
  const timers = controls.timers;
  const clock = { now: options.now === undefined ? Date.now() : options.now };
  class SandboxDate extends Date {
    static now() {
      return clock.now;
    }
  }

  const sandbox = {
    chrome,
    console,
    Date: SandboxDate,
    setTimeout: (fn, ms, ...args) => timers.setTimeout(fn, ms, ...args),
    clearTimeout: (id) => timers.clearTimeout(id),
    TextDecoder,
    TextEncoder,
    URL,
    URLSearchParams,
  };

  vm.createContext(sandbox);
  const source = fs.readFileSync(BACKGROUND_PATH, 'utf8');
  vm.runInContext(source, sandbox, { filename: 'background.js' });

  const clockControls = {
    now() {
      return clock.now;
    },
    advance(ms) {
      clock.now += ms;
    },
    set(value) {
      clock.now = value;
    },
  };
  controls.clock = clockControls;

  return { chrome, controls, sandbox, clock: clockControls, repoRoot: REPO_ROOT };
}

module.exports = { loadBackground, REPO_ROOT };