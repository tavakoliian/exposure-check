// Runs in the PAGE's world at document_start (registered dynamically by the dashboard).
// The same function body is re-used as a prelude inside Web Workers when "strict mode" is on.
(() => {
  'use strict';
  const K1 = '__SPOOF_PRESET__', K2 = '__SPOOF_STRICT__';
  const pid = self[K1], pstrict = !!self[K2];
  try { delete self[K1]; delete self[K2]; } catch {}
  if (!pid) return;
  (function spoof(id, strict) {
    'use strict';
    const PRESETS = {
      ny: { tz: 'America/New_York', lat: 40.7128, lon: -74.006 },
      chi: { tz: 'America/Chicago', lat: 41.8781, lon: -87.6298 },
      den: { tz: 'America/Denver', lat: 39.7392, lon: -104.9903 },
      la: { tz: 'America/Los_Angeles', lat: 34.0522, lon: -118.2437 },
      phx: { tz: 'America/Phoenix', lat: 33.4484, lon: -112.074 },
      anc: { tz: 'America/Anchorage', lat: 61.2181, lon: -149.9003 },
      hnl: { tz: 'Pacific/Honolulu', lat: 21.3069, lon: -157.8583 },
    };
    const P = PRESETS[id]; if (!P) return;
    const IN_WORKER = typeof window === 'undefined';
    const SRC = '(' + Function.prototype.toString.call(spoof) + ')(' + JSON.stringify(id) + ',false)';
    const sec = (fn) => { try { fn(); } catch (e) { /* unsupported in this context */ } };
    const SEED = (Math.random() * 4294967296) >>> 0;

    const origToString = Function.prototype.toString;
    const nativeStr = new WeakMap();
    const tsProxy = new Proxy(origToString, { apply(t, th, a) { return nativeStr.has(th) ? nativeStr.get(th) : Reflect.apply(t, th, a); } });
    nativeStr.set(tsProxy, origToString.call(origToString));
    Object.defineProperty(Function.prototype, 'toString', { value: tsProxy, writable: true, configurable: true, enumerable: false });

    function patchMethod(o, k, impl) {
      if (!o || typeof o[k] !== 'function') return;
      const orig = o[k];
      const rep = function (...a) { return impl.call(this, orig, a); };
      try { Object.defineProperty(rep, 'name', { value: orig.name }); Object.defineProperty(rep, 'length', { value: orig.length }); } catch {}
      nativeStr.set(rep, origToString.call(orig));
      const d = Object.getOwnPropertyDescriptor(o, k);
      Object.defineProperty(o, k, { value: rep, writable: true, configurable: true, enumerable: d ? d.enumerable : false });
    }
    function patchGetter(o, k, val) {
      const d = o && Object.getOwnPropertyDescriptor(o, k);
      if (!d || !d.get) return;
      const g = function () { return val; };
      try { Object.defineProperty(g, 'name', { value: d.get.name }); } catch {}
      nativeStr.set(g, origToString.call(d.get));
      Object.defineProperty(o, k, { ...d, get: g });
    }
    const wrapGlobal = (name, proxy, orig) => {
      nativeStr.set(proxy, origToString.call(orig));
      Object.defineProperty(self, name, { value: proxy, writable: true, configurable: true, enumerable: false });
    };

    /* --- navigator (main thread and workers), screen, connection --- */
    sec(() => {
      const N = (typeof Navigator !== 'undefined' ? Navigator : WorkerNavigator).prototype;
      patchGetter(N, 'language', 'en-US'); patchGetter(N, 'languages', Object.freeze(['en-US', 'en']));
      patchGetter(N, 'hardwareConcurrency', 8); patchGetter(N, 'deviceMemory', 8);
    });
    sec(() => {
      const vals = { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, availLeft: 0, availTop: 0, colorDepth: 24, pixelDepth: 24 };
      for (const [k, v] of Object.entries(vals)) patchGetter(Screen.prototype, k, v);
    });
    sec(() => {
      const C = NetworkInformation.prototype;
      patchGetter(C, 'effectiveType', '4g'); patchGetter(C, 'rtt', 50); patchGetter(C, 'downlink', 10); patchGetter(C, 'saveData', false);
    });

    /* --- time zone: Date (getters, setters, constructor, parse) and Intl --- */
    sec(() => {
      const TZ = P.tz, ODTF = Intl.DateTimeFormat, OD = Date, DP = OD.prototype;
      const getTime = DP.getTime, setTime = DP.setTime, nativeParse = OD.parse;
      const OG = [DP.getFullYear, DP.getMonth, DP.getDate, DP.getHours, DP.getMinutes, DP.getSeconds, DP.getMilliseconds];
      const f1 = new ODTF('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' });
      const f2 = new ODTF('en-US', { timeZone: TZ, timeZoneName: 'long' });
      const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const z = (n, w = 2) => String(n).padStart(w, '0');
      const locT = (t) => {
        if (t !== t) return null;
        const p = {}; for (const x of f1.formatToParts(t)) p[x.type] = x.value;
        const o = { y: +p.year, mo: +p.month - 1, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second, wd: WD.indexOf(p.weekday), t };
        o.ms = ((t % 1000) + 1000) % 1000;
        o.off = Math.round((t - o.ms - OD.UTC(o.y, o.mo, o.d, o.h, o.mi, o.s)) / 60000);
        return o;
      };
      const loc = (d) => locT(getTime.call(d));
      const fromLocal = (y, mo, d, h, mi, s, ms) => {
        const g = OD.UTC(y, mo, d, h, mi, s, ms); if (g !== g) return NaN;
        let t = g;
        for (let i = 0; i < 3; i++) { const l = locT(t); if (!l) return NaN; t = g + l.off * 60000; }
        return t;
      };
      const nm = (t) => f2.formatToParts(t).find((x) => x.type === 'timeZoneName').value;
      const gmt = (o) => `GMT${o.off > 0 ? '-' : '+'}${z(Math.floor(Math.abs(o.off) / 60))}${z(Math.abs(o.off) % 60)}`;
      const dstr = (o) => `${WD[o.wd]} ${MO[o.mo]} ${z(o.d)} ${z(o.y, 4)}`;
      const tstr = (o) => `${z(o.h)}:${z(o.mi)}:${z(o.s)} ${gmt(o)} (${nm(o.t)})`;

      const g = (k, fn) => patchMethod(DP, k, function () { const o = loc(this); return o ? fn(o) : NaN; });
      g('getFullYear', (o) => o.y); g('getMonth', (o) => o.mo); g('getDate', (o) => o.d); g('getDay', (o) => o.wd);
      g('getHours', (o) => o.h); g('getMinutes', (o) => o.mi); g('getSeconds', (o) => o.s); g('getTimezoneOffset', (o) => o.off);
      const s = (k, fn) => patchMethod(DP, k, function (orig, a) { const o = loc(this); return o ? fn(o) : orig.apply(this, a); });
      s('toString', (o) => `${dstr(o)} ${tstr(o)}`); s('toDateString', dstr); s('toTimeString', tstr);

      // setters: [first field index, max args]
      const SET = { setFullYear: [0, 3], setMonth: [1, 2], setDate: [2, 1], setHours: [3, 4], setMinutes: [4, 3], setSeconds: [5, 2], setMilliseconds: [6, 1] };
      for (const [k, [start, max]] of Object.entries(SET)) {
        patchMethod(DP, k, function (orig, a) {
          const o = loc(this); if (!o || !a.length) return setTime.call(this, NaN);
          const f = [o.y, o.mo, o.d, o.h, o.mi, o.s, o.ms];
          for (let i = 0; i < Math.min(a.length, max); i++) f[start + i] = Number(a[i]);
          return setTime.call(this, fromLocal(...f));
        });
      }
      // strings without an explicit zone are local-time strings: re-interpret them in the fake zone
      const parseStr = (str) => {
        const t = nativeParse.call(OD, str); if (t !== t) return t;
        const x = String(str).trim();
        if (/^\d{4}(-\d{2}(-\d{2})?)?$/.test(x)) return t;                       // date-only ISO = UTC
        if (/[+-]\d{2}:?\d{2}\s*(\([^)]*\))?$/.test(x) || /(\d|\s)(Z|GMT|UTC|UT)\b/i.test(x)) return t;
        const r = new OD(t);
        return fromLocal(...OG.map((fn) => fn.call(r)));
      };
      patchMethod(OD, 'parse', function (orig, a) { return parseStr(a[0]); });
      const DP2 = new Proxy(OD, {
        construct(t, a, nt) {
          if (a.length >= 2) {
            const [y, mo, d = 1, h = 0, mi = 0, sc = 0, ms = 0] = a.map(Number);
            return Reflect.construct(t, [fromLocal(y >= 0 && y <= 99 ? 1900 + y : y, mo, d, h, mi, sc, ms)], nt);
          }
          if (a.length === 1 && typeof a[0] === 'string') return Reflect.construct(t, [parseStr(a[0])], nt);
          return Reflect.construct(t, a, nt);
        },
        apply() { return DP.toString.call(new OD()); },
      });
      wrapGlobal('Date', DP2, OD);
      Object.defineProperty(DP, 'constructor', { value: DP2, writable: true, configurable: true, enumerable: false });

      const withDefaults = (a, tz) => {
        a = [...a]; if (a[0] === undefined) a[0] = 'en-US';
        if (tz) { const o = { ...(a[1] || {}) }; if (o.timeZone === undefined) o.timeZone = TZ; a[1] = o; }
        return a;
      };
      ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'].forEach((k) => patchMethod(DP, k, function (orig, a) { return orig.apply(this, withDefaults(a, true)); }));
      patchMethod(Number.prototype, 'toLocaleString', function (orig, a) { return orig.apply(this, withDefaults(a, false)); });
      patchMethod(String.prototype, 'localeCompare', function (orig, a) { const b = [...a]; if (b[1] === undefined) b[1] = 'en-US'; return orig.apply(this, b); });
      for (const name of ['DateTimeFormat', 'NumberFormat', 'Collator', 'PluralRules', 'RelativeTimeFormat', 'ListFormat']) {
        const O = Intl[name]; if (!O) continue;
        const fix = (a) => withDefaults(a, name === 'DateTimeFormat');
        const Px = new Proxy(O, { construct: (t, a, nt) => Reflect.construct(t, fix(a), nt), apply: (t, th, a) => Reflect.construct(t, fix(a)) });
        nativeStr.set(Px, origToString.call(O));
        Object.defineProperty(Intl, name, { value: Px, writable: true, configurable: true, enumerable: false });
      }
    });

    /* --- geolocation (answers without a permission prompt) --- */
    sec(() => {
      const GP = Geolocation.prototype; let wid = 0;
      const jit = () => (Math.random() - 0.5) * 0.02;
      const lat = P.lat + jit(), lon = P.lon + jit(), acc = 25 + Math.round(Math.random() * 40);
      const pos = () => ({ coords: { latitude: lat, longitude: lon, accuracy: acc, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() });
      patchMethod(GP, 'getCurrentPosition', function (orig, a) { if (typeof a[0] === 'function') setTimeout(() => a[0](pos()), 30 + Math.random() * 120); });
      patchMethod(GP, 'watchPosition', function (orig, a) { const i = ++wid; if (typeof a[0] === 'function') setTimeout(() => a[0](pos()), 60); return i; });
      patchMethod(GP, 'clearWatch', function () {});
    });

    /* --- speech voices, keyboard layout (both reveal region) --- */
    sec(() => { patchMethod(SpeechSynthesis.prototype, 'getVoices', function (orig, a) { return orig.apply(this, a).filter((v) => /^en[-_]US$/i.test(v.lang)); }); });
    sec(() => {
      const E = [['Backquote', '`'], ['Minus', '-'], ['Equal', '='], ['BracketLeft', '['], ['BracketRight', ']'], ['Backslash', '\\'], ['Semicolon', ';'], ['Quote', "'"], ['Comma', ','], ['Period', '.'], ['Slash', '/']];
      '1234567890'.split('').forEach((c) => E.push(['Digit' + c, c]));
      'abcdefghijklmnopqrstuvwxyz'.split('').forEach((c) => E.push(['Key' + c.toUpperCase(), c]));
      patchMethod(Keyboard.prototype, 'getLayoutMap', function () { return Promise.resolve(new Map(E)); });
    });

    /* --- canvas / audio noise, WebGL renderer masking --- */
    sec(() => {
      const noise = (d) => { for (let i = 0; i < d.length; i += 4) { const h = Math.imul((i >>> 2) ^ SEED, 2654435761) >>> 0; if (h % 53 === 0) d[i + ((h >>> 8) % 3)] ^= 1; } };
      const CP = CanvasRenderingContext2D.prototype, HP = HTMLCanvasElement.prototype;
      const gid = CP.getImageData, is2d = new WeakSet();
      patchMethod(HP, 'getContext', function (orig, a) { const r = orig.apply(this, a); if (r && a[0] === '2d') is2d.add(this); return r; });
      patchMethod(CP, 'getImageData', function (orig, a) { const r = orig.apply(this, a); noise(r.data); return r; });
      const clone = (c) => {
        if (!is2d.has(c) || !c.width || !c.height || c.width * c.height > 4e6) return null;
        const im = gid.call(c.getContext('2d'), 0, 0, c.width, c.height); noise(im.data);
        const t = document.createElement('canvas'); t.width = c.width; t.height = c.height;
        t.getContext('2d').putImageData(im, 0, 0); return t;
      };
      patchMethod(HP, 'toDataURL', function (orig, a) { let t = null; try { t = clone(this); } catch {} return orig.apply(t || this, a); });
      patchMethod(HP, 'toBlob', function (orig, a) { let t = null; try { t = clone(this); } catch {} return orig.apply(t || this, a); });
    });
    sec(() => {
      const seen = new WeakSet();
      patchMethod(AudioBuffer.prototype, 'getChannelData', function (orig, a) {
        const d = orig.apply(this, a);
        if (!seen.has(this)) { seen.add(this); for (let i = 0; i < d.length; i += 7) d[i] += ((((Math.imul(i, 2654435761) ^ SEED) >>> 0) % 2001) - 1000) * 1e-9; }
        return d;
      });
    });
    sec(() => {
      const plat = navigator.platform || '';
      const [V, R] = /Win/i.test(plat) ? ['Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)']
        : /Mac/i.test(plat) ? ['Google Inc. (Apple)', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)']
        : ['Google Inc. (Intel)', 'ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)'];
      for (const C of [self.WebGLRenderingContext, self.WebGL2RenderingContext]) {
        if (!C) continue;
        patchMethod(C.prototype, 'getParameter', function (orig, a) { if (a[0] === 0x9245) return V; if (a[0] === 0x9246) return R; return orig.apply(this, a); });
      }
    });

    /* --- strict mode: run the same spoof inside dedicated Web Workers (experimental) --- */
    if (strict && !IN_WORKER) sec(() => {
      const OW = self.Worker; if (!OW) return;
      const readBlob = (u) => { const x = new XMLHttpRequest(); x.open('GET', u, false); x.send(); return x.responseText; };
      const mkBlob = (txt) => URL.createObjectURL(new Blob([txt], { type: 'text/javascript' }));
      const Wp = new Proxy(OW, {
        construct(t, a, nt) {
          try {
            const [u, o] = a; const abs = new URL(String(u), document.baseURI); let main;
            if (abs.protocol === 'blob:') main = mkBlob(SRC + ';\n' + readBlob(abs.href));
            else if (abs.protocol === 'http:' || abs.protocol === 'https:') {
              const pre = mkBlob(SRC);
              const isModule = !!(o && o.type === 'module');
              main = mkBlob(isModule ? `import ${JSON.stringify(pre)};\nimport ${JSON.stringify(abs.href)};` : `importScripts(${JSON.stringify(pre)},${JSON.stringify(abs.href)});`);
            } else return Reflect.construct(t, a, nt);
            return Reflect.construct(t, [main, o], nt);
          } catch (e) { return Reflect.construct(t, a, nt); }
        },
      });
      wrapGlobal('Worker', Wp, OW);
    });
  })(pid, pstrict);
})();
