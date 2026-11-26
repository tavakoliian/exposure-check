'use strict';
const $ = (s, r = document) => r.querySelector(s);
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) e.append(c);   // strings become text nodes (no HTML parsing => XSS-safe)
  return e;
}
const S = { client: null, net: {}, records: [], selected: null, capture: null };
const RECORDER_SCHEMA = 2;
const safe = async (fn) => { try { return await fn(); } catch (e) { return { error: String((e && e.message) || e) }; } };
async function sha(str) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 32);
}
const getJSON = async (url) => {
  const r = await fetch(url, { cache: 'no-store', credentials: 'omit' });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  return r.json();
};
const setStatus = (t) => { $('#status').textContent = t || ''; };

/* ---------- generic renderers ---------- */
function renderObj(obj) {
  const t = el('table', { class: 'kv' });
  for (const [k, v] of Object.entries(obj ?? {})) {
    let cell;
    if (v === null || v === undefined) cell = el('span', { class: 'dim' }, String(v));
    else if (typeof v !== 'object') cell = String(v);
    else if (Array.isArray(v) && v.every((x) => typeof x !== 'object')) cell = v.join(', ');
    else cell = el('pre', {}, JSON.stringify(v, null, 1));
    t.append(el('tr', {}, el('th', {}, k), el('td', { dir: 'ltr' }, cell)));
  }
  return t;
}
const card = (title, body, note) => el('section', { class: 'card' }, el('h3', {}, title), note ? el('p', { class: 'note' }, note) : null, body);

/* ---------- Layer C: client-side (JS) collection ---------- */
async function webglInfo(ver) {
  const gl = document.createElement('canvas').getContext(ver);
  if (!gl) return { supported: false };
  const d = gl.getExtension('WEBGL_debug_renderer_info');
  const exts = gl.getSupportedExtensions() || [];
  return {
    supported: true, vendor: gl.getParameter(gl.VENDOR), renderer: gl.getParameter(gl.RENDERER),
    unmaskedVendor: d ? gl.getParameter(d.UNMASKED_VENDOR_WEBGL) : null,
    unmaskedRenderer: d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : null,
    version: gl.getParameter(gl.VERSION), glsl: gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE), maxViewportDims: Array.from(gl.getParameter(gl.MAX_VIEWPORT_DIMS)),
    extensionsCount: exts.length, extensionsHash: await sha(exts.join()),
  };
}
async function webgpuInfo() {
  if (!navigator.gpu) return { supported: false };
  const a = await navigator.gpu.requestAdapter();
  if (!a) return { supported: true, adapter: null };
  const info = a.info || (a.requestAdapterInfo ? await a.requestAdapterInfo() : {});
  return { supported: true, vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description, features: [...a.features] };
}
async function canvasHash() {
  const c = document.createElement('canvas'); c.width = 280; c.height = 60;
  const x = c.getContext('2d');
  x.textBaseline = 'alphabetic'; x.fillStyle = '#f60'; x.fillRect(100, 1, 62, 20);
  x.fillStyle = '#069'; x.font = '15px Arial'; x.fillText('Cwm fjordbank glyphs vext quiz, \u{1F603} \u0633\u0644\u0627\u0645', 2, 15);
  x.fillStyle = 'rgba(102,204,0,.7)'; x.font = '18px serif'; x.fillText('Cwm fjordbank glyphs vext quiz', 4, 45);
  x.globalCompositeOperation = 'multiply'; x.fillStyle = 'rgb(255,0,255)'; x.beginPath(); x.arc(50, 50, 30, 0, Math.PI * 2); x.fill();
  return { hash: await sha(c.toDataURL()) };
}
async function audioHash() {
  const ctx = new OfflineAudioContext(1, 5000, 44100);
  const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = 10000;
  const comp = ctx.createDynamicsCompressor();
  [['threshold', -50], ['knee', 40], ['ratio', 12], ['attack', 0], ['release', 0.25]].forEach(([k, v]) => { comp[k].value = v; });
  o.connect(comp); comp.connect(ctx.destination); o.start(0);
  const d = (await ctx.startRendering()).getChannelData(0).slice(4500);
  let sum = 0; for (const v of d) sum += Math.abs(v);
  return { sum, hash: await sha(Array.from(d).join()) };
}
const FONT_LIST = ['Arial', 'Arial Black', 'Calibri', 'Cambria', 'Comic Sans MS', 'Consolas', 'Courier New', 'Georgia', 'Impact', 'Lucida Console', 'Segoe UI', 'Segoe UI Emoji', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana', 'Helvetica', 'Helvetica Neue', 'Menlo', 'Monaco', 'Geneva', 'Optima', 'Palatino', 'Futura', 'Gill Sans', 'Avenir', 'Apple Color Emoji', 'Roboto', 'Noto Sans', 'Noto Color Emoji', 'Ubuntu', 'DejaVu Sans', 'Liberation Sans', 'Cantarell', 'Open Sans', 'Fira Code', 'Vazirmatn', 'B Nazanin', 'IRANSans', 'MS Gothic', 'SimSun', 'Microsoft YaHei', 'Malgun Gothic'];
function detectFonts() {
  const x = document.createElement('canvas').getContext('2d');
  const bases = ['monospace', 'sans-serif', 'serif'], txt = 'mmmmmmmmmmlli\u0633\u0644\u0627\u0645';
  const w = (f) => { x.font = `72px ${f}`; return x.measureText(txt).width; };
  const baseW = bases.map((b) => w(b));
  return FONT_LIST.filter((f) => bases.some((b, i) => w(`'${f}',${b}`) !== baseW[i]));
}
async function voices() {
  let v = speechSynthesis.getVoices();
  if (!v.length) await new Promise((r) => { speechSynthesis.addEventListener('voiceschanged', r, { once: true }); setTimeout(r, 800); });
  v = speechSynthesis.getVoices();
  return { count: v.length, sample: v.slice(0, 12).map((x) => `${x.name} (${x.lang})`), hash: await sha(v.map((x) => x.name + x.lang).join()) };
}
async function permissionStates() {
  const names = ['geolocation', 'notifications', 'camera', 'microphone', 'clipboard-read', 'clipboard-write', 'persistent-storage', 'midi', 'accelerometer', 'gyroscope', 'magnetometer', 'screen-wake-lock', 'local-fonts', 'idle-detection', 'window-management', 'background-sync'];
  const out = {};
  await Promise.all(names.map(async (name) => {
    try { out[name] = (await navigator.permissions.query({ name })).state; } catch { out[name] = 'unsupported'; }
  }));
  return out;
}
function mediaQueries() {
  const spec = {
    'prefers-color-scheme': ['dark', 'light'], 'prefers-reduced-motion': ['reduce', 'no-preference'], 'prefers-contrast': ['more', 'less', 'custom', 'no-preference'],
    'prefers-reduced-data': ['reduce'], 'prefers-reduced-transparency': ['reduce'], 'forced-colors': ['active', 'none'], 'inverted-colors': ['inverted', 'none'],
    hover: ['hover', 'none'], 'any-hover': ['hover', 'none'], pointer: ['fine', 'coarse', 'none'], 'any-pointer': ['fine', 'coarse', 'none'],
    'color-gamut': ['srgb', 'p3', 'rec2020'], 'dynamic-range': ['high', 'standard'], 'display-mode': ['browser', 'standalone', 'fullscreen'],
  };
  const out = {};
  for (const [k, vals] of Object.entries(spec)) out[k] = vals.filter((v) => matchMedia(`(${k}: ${v})`).matches);
  return out;
}
async function collectClient() {
  const n = navigator, ro = Intl.DateTimeFormat().resolvedOptions(), out = {};
  out.navigator = {
    userAgent: n.userAgent, appVersion: n.appVersion, platform: n.platform, vendor: n.vendor, product: n.product,
    language: n.language, languages: n.languages, hardwareConcurrency: n.hardwareConcurrency, deviceMemory: n.deviceMemory,
    maxTouchPoints: n.maxTouchPoints, webdriver: n.webdriver, cookieEnabled: n.cookieEnabled, doNotTrack: n.doNotTrack,
    globalPrivacyControl: n.globalPrivacyControl, onLine: n.onLine, pdfViewerEnabled: n.pdfViewerEnabled,
    plugins: [...n.plugins].map((p) => p.name), mimeTypesCount: n.mimeTypes.length,
  };
  out.userAgentData = await safe(async () => {
    const u = n.userAgentData; if (!u) return { supported: false };
    const hi = await u.getHighEntropyValues(['architecture', 'bitness', 'fullVersionList', 'model', 'platformVersion', 'uaFullVersion', 'wow64']);
    return { brands: u.brands, mobile: u.mobile, platform: u.platform, highEntropy: hi };
  });
  out.screen = {
    width: screen.width, height: screen.height, availWidth: screen.availWidth, availHeight: screen.availHeight, availLeft: screen.availLeft, availTop: screen.availTop,
    colorDepth: screen.colorDepth, pixelDepth: screen.pixelDepth, orientation: screen.orientation && screen.orientation.type, isExtended: screen.isExtended,
  };
  out.window = {
    innerWidth, innerHeight, outerWidth, outerHeight, devicePixelRatio, screenX, screenY,
    visualViewportScale: window.visualViewport && visualViewport.scale, historyLength: history.length, referrer: document.referrer || '(empty)',
  };
  out.intl = {
    timeZone: ro.timeZone, locale: ro.locale, calendar: ro.calendar, numberingSystem: ro.numberingSystem, hour12: ro.hour12,
    offsetNowMin: new Date().getTimezoneOffset(), offsetJanMin: new Date(2024, 0, 1).getTimezoneOffset(), offsetJulMin: new Date(2024, 6, 1).getTimezoneOffset(),
    dateString: new Date().toString(), numberSample: new Intl.NumberFormat().format(1234567.89),
  };
  out.mediaQueries = mediaQueries();
  out.connection = n.connection ? { effectiveType: n.connection.effectiveType, downlink: n.connection.downlink, rtt: n.connection.rtt, saveData: n.connection.saveData, type: n.connection.type } : { supported: false };
  out.storage = await safe(async () => ({ ...(await n.storage.estimate()), persisted: await n.storage.persisted() }));
  out.battery = await safe(async () => { const b = await n.getBattery(); return { level: b.level, charging: b.charging, chargingTime: b.chargingTime, dischargingTime: b.dischargingTime }; });
  out.webgl = await safe(() => webglInfo('webgl'));
  out.webgl2 = await safe(() => webglInfo('webgl2'));
  out.webgpu = await safe(webgpuInfo);
  out.canvas = await safe(canvasHash);
  out.audio = await safe(audioHash);
  out.fontsDetected = await safe(() => { const f = detectFonts(); return { count: f.length, fonts: f }; });
  out.speechVoices = await safe(voices);
  out.permissions = await safe(permissionStates);
  out.mediaDevices = await safe(async () => {
    const d = await n.mediaDevices.enumerateDevices(); const c = {};
    d.forEach((x) => { c[x.kind] = (c[x.kind] || 0) + 1; });
    return { counts: c, labelsVisible: d.some((x) => x.label) };
  });
  out.features = {
    isSecureContext, crossOriginIsolated, serviceWorker: 'serviceWorker' in n, webAssembly: typeof WebAssembly === 'object',
    sharedArrayBuffer: typeof SharedArrayBuffer === 'function', bluetooth: 'bluetooth' in n, usb: 'usb' in n, hid: 'hid' in n, serial: 'serial' in n,
    xr: 'xr' in n, share: 'share' in n, clipboard: 'clipboard' in n, webTransport: typeof WebTransport === 'function', rtcPeerConnection: typeof RTCPeerConnection === 'function',
    notification: typeof Notification === 'function' && Notification.permission, indexedDB: 'indexedDB' in window, mediaSession: 'mediaSession' in n,
  };
  return out;
}

/* ---------- Layer A/B/D probes (external) ---------- */
async function cfTrace() {
  const r = await fetch('https://www.cloudflare.com/cdn-cgi/trace', { cache: 'no-store', credentials: 'omit' });
  const kv = Object.fromEntries((await r.text()).trim().split('\n').map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)]; }));
  const d = r.headers.get('date');
  kv.clockSkewSec = d ? Math.round((Date.parse(d) - Date.now()) / 1000) : null;
  return kv;
}
function webrtc(timeout = 4000) {
  return new Promise((resolve) => {
    const found = []; let pc;
    try { pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }); } catch (e) { return resolve({ error: String(e) }); }
    const done = () => {
      try { pc.close(); } catch {}
      resolve({
        publicIPs: [...new Set(found.filter((c) => c.type === 'srflx').map((c) => c.ip))],
        localIPs: [...new Set(found.filter((c) => c.type === 'host').map((c) => c.ip))],
        candidates: found,
      });
    };
    pc.createDataChannel('x');
    pc.onicecandidate = (e) => {
      if (!e.candidate) return done();
      const m = e.candidate.candidate.split(' ');
      found.push({ ip: m[4], port: m[5], proto: m[2], type: m[m.indexOf('typ') + 1] });
    };
    pc.createOffer().then((o) => pc.setLocalDescription(o)).catch((e) => resolve({ error: String(e) }));
    setTimeout(done, timeout);
  });
}
async function dnsLeak() {
  const opt = { cache: 'no-store', credentials: 'omit' };
  const id = (await (await fetch('https://bash.ws/id', opt)).text()).trim();
  // Each lookup of a unique subdomain reaches bash.ws's DNS server through YOUR resolver; HTTP failure is irrelevant.
  await Promise.all(Array.from({ length: 10 }, (_, i) => fetch(`https://${i + 1}.${id}.bash.ws`, { ...opt, mode: 'no-cors' }).catch(() => {})));
  const res = await getJSON(`https://bash.ws/dnsleak/test/${id}?json`);
  if (!Array.isArray(res)) return res;
  return { servers: res.filter((x) => x.type === 'dns'), conclusion: res.filter((x) => x.type === 'conclusion').map((x) => x.ip) };
}
async function runProbes() {
  $('#runProbes').disabled = true; setStatus('در حال اجرای آزمون‌ها…');
  const tasks = {
    ipv4: () => getJSON('https://api.ipify.org?format=json'),
    ipv6: () => getJSON('https://api6.ipify.org?format=json'),
    cf: cfTrace,
    ipinfo: () => getJSON('https://ipwho.is/'),
    tls: () => getJSON('https://tls.peet.ws/api/all'),
    echo: () => getJSON('https://httpbin.org/headers'),
    echoHttp: () => getJSON('http://httpbin.org/headers'),
    webrtc, dns: dnsLeak,
  };
  await Promise.all(Object.entries(tasks).map(async ([k, fn]) => { S.net[k] = await safe(fn); renderNet(); }));
  setStatus('آزمون‌ها تمام شد.'); $('#runProbes').disabled = !$('#consent').checked;
  renderSummary(); refreshExportIfOpen();
}
const geo = () => new Promise((res) => navigator.geolocation.getCurrentPosition(
  (p) => res({ lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: p.coords.accuracy, altitude: p.coords.altitude, timestamp: new Date(p.timestamp).toISOString() }),
  (e) => res({ error: `${e.code}: ${e.message}` }), { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }));
async function mediaProbe() {
  let granted = 'none';
  for (const c of [{ audio: true, video: true }, { audio: true }, { video: true }]) {
    try { (await navigator.mediaDevices.getUserMedia(c)).getTracks().forEach((t) => t.stop()); granted = JSON.stringify(c); break; } catch (e) { granted = 'denied: ' + e.name; }
  }
  const d = await navigator.mediaDevices.enumerateDevices();
  return { granted, devices: d.map((x) => `${x.kind}: ${x.label || '(no label)'}`) };
}
async function localFonts() {
  const f = await window.queryLocalFonts();
  return { count: f.length, families: [...new Set(f.map((x) => x.family))].slice(0, 100) };
}

/* ---------- analysis ---------- */
const rad = (d) => (d * Math.PI) / 180;
function km(a, b, c, d) {
  const x = Math.sin(rad(c - a) / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(rad(d - b) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}
function analyze() {
  const F = []; const add = (l, m) => F.push({ l, m }); const c = S.client, n = S.net;
  const sp = S.spoof && S.spoof.enabled ? SP_EXP[S.spoof.preset] : null;
  if (c) {
    const ua = c.userAgentData, plat = c.navigator.platform || '';
    if (ua && ua.platform) {
      const map = { Windows: /win/i, macOS: /mac/i, Linux: /linux|x11/i, Android: /linux|android|arm/i, 'Chrome OS': /cros|linux/i };
      const re = map[ua.platform];
      if (re && !re.test(plat)) add('warn', `ناهمخوانی پلتفرم: UA-CH می‌گوید ${ua.platform} ولی navigator.platform برابر ${plat} است (نشانه‌ی spoof یا افزونه).`);
      else add('ok', 'پلتفرم در UA-CH و navigator.platform سازگار است.');
    }
    if (c.navigator.webdriver) add('warn', 'navigator.webdriver برابر true است؛ سایت‌ها می‌بینند که مرورگر در حالت اتوماسیون است.');
    if (c.navigator.globalPrivacyControl) add('info', 'سیگنال Sec-GPC فعال است و به سایت‌ها ارسال می‌شود.');
  }
  if (!n.cf && !n.ipinfo) { add('info', 'آزمون‌های شبکه هنوز اجرا نشده‌اند؛ تحلیل IP/WebRTC/DNS فعلاً ممکن نیست.'); return F; }
  const ip4 = n.ipv4 && n.ipv4.ip, ip6 = n.ipv6 && n.ipv6.ip, info = n.ipinfo && !n.ipinfo.error ? n.ipinfo : null;
  add('info', `IPv4: ${ip4 || 'ندارد/نامعلوم'} | IPv6: ${ip6 || 'ندارد/نامعلوم'}`);
  if (n.cf && n.cf.ip && ip4 && ip6 && ![ip4, ip6].includes(n.cf.ip)) add('warn', 'IP دیده‌شده توسط Cloudflare با هیچ‌یک از IPهای ipify یکی نیست؛ مسیر خروجی (پروکسی/VPN split) متفاوت است.');
  if (info && info.timezone) {
    const tz = sp ? (TZ_TO_PRESET[info.timezone.id] === S.spoof.preset ? info.timezone.id : sp.tz) : (c && c.intl.timeZone);
    if (tz && info.timezone.id !== tz) add('warn', `منطقه‌ی زمانی مرورگر (${tz}) با منطقه‌ی زمانی IP (${info.timezone.id}) فرق دارد. نشانه‌ی VPN/پروکسی است، یا نام مستعار هم‌ارز منطقه (مثلاً Asia/Calcutta) و در این صورت false positive.`);
    else if (tz) add('ok', 'منطقه‌ی زمانی مرورگر با IP هم‌خوان است.');
  }
  if (info && c) {
    const reg = sp ? 'US' : (c.navigator.language.split('-')[1] || '').toUpperCase();
    if (reg && info.country_code && reg !== info.country_code) add('info', `منطقه‌ی زبان مرورگر (${reg}) با کشور IP (${info.country_code}) فرق دارد؛ برای مهاجر/VPN/زبان انگلیسی آمریکایی عادی است.`);
  }
  const w = n.webrtc;
  if (w && !w.error) {
    const known = new Set([ip4, ip6, n.cf && n.cf.ip].filter(Boolean));
    const leaks = w.publicIPs.filter((x) => !known.has(x));
    if (leaks.length) add('warn', `WebRTC یک IP عمومی نشان می‌دهد که با IP وب یکی نیست: ${leaks.join(', ')} (احتمال نشت پشت VPN).`);
    else if (w.publicIPs.length) add('ok', 'IP عمومی WebRTC با IP وب یکی است.');
    const priv = w.localIPs.filter((x) => !x.endsWith('.local'));
    if (priv.length) add('warn', `IP محلی در WebRTC آشکار است: ${priv.join(', ')}`);
    else if (w.localIPs.length) add('ok', 'IP محلی با نام mDNS پنهان شده است.');
  }
  const dns = n.dns;
  if (dns && dns.servers && info) {
    const diff = dns.servers.filter((s) => s.country && info.country_code && String(s.country).toUpperCase() !== info.country_code && String(s.country_name || '').toUpperCase() !== String(info.country).toUpperCase());
    if (dns.servers.length && diff.length) add('warn', `${diff.length} سرور DNS در کشوری غیر از کشور IP شما هستند (احتمال DNS leak یا استفاده از DNS عمومی خارجی).`);
    else if (dns.servers.length) add('ok', `${dns.servers.length} سرور DNS دیده شد و کشورشان با IP هم‌خوان است.`);
  }
  const g = n.geo;
  if (g && !g.error && info && info.latitude != null) {
    const d = Math.round(km(g.lat, g.lon, info.latitude, info.longitude));
    add(d > 150 ? 'warn' : 'ok', `فاصله‌ی موقعیت GPS/Wi-Fi با موقعیت IP حدود ${d} کیلومتر است${d > 150 ? ' (IP-geolocation معمولاً در حد شهر است؛ اختلاف زیاد یعنی VPN/اپراتور موبایل)' : '.'}`);
  }
  if (n.cf && Math.abs(n.cf.clockSkewSec) > 300) add('warn', `ساعت سیستم حدود ${n.cf.clockSkewSec} ثانیه با سرور اختلاف دارد؛ این اختلاف خودش اثرانگشت است.`);
  if (n.echo && n.echo.headers && c) {
    const al = (n.echo.headers['Accept-Language'] || '').split(',')[0].trim().toLowerCase();
    if (sp) add(al === 'en-us' ? 'ok' : 'warn', al === 'en-us' ? 'Accept-Language ارسالی en-US است.' : `Accept-Language ارسالی ${al} است (قانون DNR اعمال نشده).`);
    else if (al && al !== (c.navigator.languages[0] || '').toLowerCase()) add('info', `Accept-Language ارسالی (${al}) با navigator.languages[0] (${c.navigator.languages[0]}) فرق دارد.`);
  }
  if (info) {
    if (sp && info.country_code !== 'US') add('warn', `پروفایل آمریکا فعال است ولی IP متعلق به ${info.country_code} است؛ ریجن واقعی از IP لو می‌رود.`);
    const org = [info.connection && info.connection.org, info.connection && info.connection.isp].filter(Boolean).join(' / ');
    if (org && HOSTING_RE.test(org)) add('warn', `IP به‌نظر دیتاسنتر/هاستینگ است (${org}). سایت‌ها این رنج‌ها را اغلب پروکسی می‌دانند.`);
  }
  const eh = n.echoHttp && n.echoHttp.headers;
  if (eh) {
    const names = Object.keys(eh).map((x) => x.toLowerCase());
    const bad = ['x-forwarded-for', 'via', 'forwarded', 'x-real-ip', 'client-ip', 'x-client-ip', 'true-client-ip', 'proxy-connection'].filter((k) => names.includes(k));
    if (bad.length) add('warn', `روی HTTP ساده هدرهای شناساگر دیده شد: ${bad.join(', ')}. ممکن است پروکسی آن‌ها را اضافه کرده باشد (یا خود سرویس httpbin)؛ یک پروکسی «elite/high-anonymity» بگیرید.`);
    else add('ok', 'روی HTTP ساده هدر شناساگر پروکسی (X-Forwarded-For، Via و...) دیده نشد.');
  } else if (n.echoHttp && n.echoHttp.error) add('info', 'آزمون هدرهای پروکسی روی HTTP ساده انجام نشد: ' + n.echoHttp.error);
  const t = n.tls;
  if (t && !t.error) add('info', `JA3 hash: ${(t.tls && t.tls.ja3_hash) ?? 'N/A'} | JA4: ${(t.tls && t.tls.ja4) ?? 'N/A'} | HTTP/2 (Akamai) hash: ${(t.http2 && t.http2.akamai_fingerprint_hash) ?? 'N/A'}. این‌ها اثرانگشت پشته‌ی شبکه‌ی Chrome‌اند و بین کاربران هم‌نسخه مشترک‌اند.`);
  return F;
}
function renderSummary() {
  const n = S.net, c = S.client;
  const facts = {
    'IPv4': n.ipv4 && (n.ipv4.ip || n.ipv4.error), 'IPv6': n.ipv6 && (n.ipv6.ip || 'ندارد یا قابل‌دسترسی نیست'),
    'Location (by IP)': n.ipinfo && !n.ipinfo.error ? [n.ipinfo.city, n.ipinfo.region, n.ipinfo.country].filter(Boolean).join(', ') : undefined,
    'ISP / ASN': n.ipinfo && n.ipinfo.connection ? `${n.ipinfo.connection.isp} / AS${n.ipinfo.connection.asn}` : undefined,
    'Browser time zone': c && c.intl.timeZone, 'Language': c && c.navigator.languages.join(', '),
    'User-Agent': c && c.navigator.userAgent, 'Canvas hash': c && c.canvas.hash, 'WebGL renderer': c && c.webgl.unmaskedRenderer,
  };
  for (const k of Object.keys(facts)) if (facts[k] === undefined) delete facts[k];
  $('#keyfacts').replaceChildren(card('اطلاعات کلیدی', renderObj(facts)));
  $('#findings').replaceChildren(...analyze().map((f) => el('li', { class: 'l-' + f.l }, (f.l === 'ok' ? '✓ ' : f.l === 'warn' ? '⚠ ' : 'ℹ ') + f.m)));
}
const NET_TITLES = {
  ipv4: 'IPv4 (ipify)', ipv6: 'IPv6 (ipify)', cf: 'Cloudflare trace (IP، loc، colo، TLS، HTTP، اختلاف ساعت)', ipinfo: 'GeoIP و ISP (ipwho.is)',
  tls: 'اثرانگشت TLS و HTTP/2 که سرور می‌بیند (tls.peet.ws)', echo: 'هدرهایی که یک سرور echo دریافت کرد (httpbin، HTTPS)', echoHttp: 'هدرها روی HTTP ساده (برای تشخیص هدرهای افزوده‌ی پروکسی)', webrtc: 'WebRTC / STUN', dns: 'DNS leak (bash.ws)',
  geo: 'Geolocation API', media: 'دستگاه‌های رسانه', fonts: 'فونت‌های محلی (queryLocalFonts)',
};
function renderNet() {
  $('#netOut').replaceChildren(...Object.keys(S.net).map((k) => card(NET_TITLES[k] || k, renderObj(S.net[k] && S.net[k].error !== undefined && Object.keys(S.net[k]).length === 1 ? { error: S.net[k].error } : S.net[k]))));
}
function renderClient() {
  const T = { navigator: 'Navigator', userAgentData: 'User-Agent Client Hints', screen: 'صفحه‌نمایش', window: 'پنجره', intl: 'زبان و منطقه‌ی زمانی', mediaQueries: 'ترجیحات (media queries)', connection: 'Network Information', storage: 'ذخیره‌سازی', battery: 'باتری', webgl: 'WebGL', webgl2: 'WebGL2', webgpu: 'WebGPU', canvas: 'Canvas fingerprint', audio: 'Audio fingerprint', fontsDetected: 'فونت‌های شناسایی‌شده', speechVoices: 'صداهای speechSynthesis', permissions: 'وضعیت Permissionها', mediaDevices: 'دستگاه‌های رسانه', features: 'قابلیت‌ها' };
  $('#clientOut').replaceChildren(...Object.entries(S.client).map(([k, v]) => card(T[k] || k, renderObj(v))));
}

/* ---------- live monitor ---------- */
function originOfUrl(raw) {
  try { const u = new URL(raw); return u.origin && u.origin !== 'null' ? u.origin : null; } catch { return null; }
}
function renderDetail() {
  const r = S.records.find((x) => x.id === S.selected), box = $('#detail');
  if (!r) { box.replaceChildren(el('p', { class: 'dim' }, 'یک درخواست را انتخاب کنید.')); return; }
  box.replaceChildren(
    el('h4', {}, 'General'),
    renderObj({
      origin: r.origin, initiatorOrigin: r.initiatorOrigin, method: r.method, type: r.type, status: r.status, redirectOrigin: r.redirectOrigin,
      error: r.error, tabId: r.tabId, frameId: r.frameId, startedAt: new Date(r.t).toISOString(), durationMs: r.durationMs,
    }),
    el('p', { class: 'note' }, 'ثبت کمینه است: مسیر، پرس‌وجو، هدر، کوکی، بدنه و IP ذخیره نمی‌شوند.'));
}
function renderMonitor() {
  const q = $('#filter').value.trim().toLowerCase();
  let rows = q ? S.records.filter((r) => [r.origin, r.method, r.type, r.status, r.initiatorOrigin].join(' ').toLowerCase().includes(q)) : S.records;
  rows = rows.slice(-300).reverse();
  $('#count').textContent = `${S.records.length} درخواست ثبت شده | ${rows.length} نمایش`;
  $('#rows').replaceChildren(...rows.map((r) => {
    const sc = r.error ? 'serr' : 's' + String(r.status || 0)[0];
    const time = new Date(r.t).toLocaleTimeString('en-GB', { hour12: false }) + '.' + String(r.t % 1000).padStart(3, '0');
    const flags = [r.initiatorOrigin && r.origin && r.initiatorOrigin !== r.origin ? 'x-origin' : null, r.redirectOrigin ? 'redirect' : null].filter(Boolean);
    return el('tr', { class: r.id === S.selected ? 'sel' : '', onclick: () => { S.selected = r.id; renderMonitor(); renderDetail(); } },
      el('td', {}, time), el('td', {}, r.method), el('td', { class: sc }, r.error || r.status || '…'), el('td', {}, r.type),
      el('td', { title: r.origin || '' }, r.origin || '(unknown)'), el('td', { title: r.initiatorOrigin || '' }, r.initiatorOrigin || ''),
      el('td', {}, flags.map((f) => el('span', { class: 'chip' }, f))));
  }));
}
let rt = null;
const scheduleRender = () => { if (!rt) rt = setTimeout(() => { rt = null; renderMonitor(); renderDetail(); }, 300); };
async function loadRecords() {
  const d = await chrome.storage.session.get(['records', 'capture', 'recorderSchema']);
  const currentSchema = d.recorderSchema === RECORDER_SCHEMA;
  S.records = currentSchema && Array.isArray(d.records) ? d.records : [];
  S.capture = currentSchema ? (d.capture || null) : null;
  renderCapture(); renderMonitor(); renderDetail();
}

/* ---------- capture session ---------- */
const captureScopeLabel = (c) => (!c || !c.scope ? '' : c.scope.type === 'tab' ? `تب ${c.scope.tabId}` : `سایت ${c.scope.host}`);
const captureIsActive = (c) => !!(c && c.active && Date.now() < c.expiresAt);
function renderCapture() {
  const c = S.capture, state = $('#capState');
  if (!c) state.textContent = 'ثبت خاموش است. برای شروع، محدوده و مدت را انتخاب کنید.';
  else if (!c.active) state.textContent = `جلسه پایان یافت (${captureScopeLabel(c)}).`;
  else if (Date.now() >= c.expiresAt) state.textContent = `جلسه منقضی شد (${captureScopeLabel(c)}). ثبت متوقف است.`;
  else {
    const end = new Date(c.expiresAt).toLocaleTimeString('en-GB', { hour12: false });
    state.textContent = `${c.paused ? 'توقف موقت' : 'فعال'} — ${captureScopeLabel(c)} — پایان ${end}`;
  }
  const active = captureIsActive(c);
  $('#capPause').disabled = !active;
  $('#capStop').disabled = !(c && c.active);
  $('#capPause').textContent = c && c.paused ? 'ادامه‌ی ثبت' : 'توقف موقت';
  $('#capStart').textContent = active ? 'شروع جلسه‌ی جدید' : 'شروع ثبت';
}
async function refreshCaptureTabs() {
  const select = $('#capTab');
  let selfId = null;
  try { const self = await chrome.tabs.getCurrent(); selfId = self && self.id; } catch {}
  let tabs = [];
  try { tabs = await chrome.tabs.query({}); } catch {}
  const options = tabs
    .filter((t) => t.id !== selfId && /^https?:\/\//i.test(t.url || ''))
    .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))
    .map((t) => el('option', { value: String(t.id) }, `${t.id} — ${originOfUrl(t.url) || '(unknown)'}`));
  select.replaceChildren(...options);
  if (!options.length) select.append(el('option', { value: '' }, '(تب HTTP(S) باز نیست)'));
  select.disabled = !options.length;
}
function syncScopeInputs() {
  const isTab = $('#capScopeType').value === 'tab';
  $('#capSite').hidden = isTab;
  $('#capTab').hidden = !isTab;
  $('#capRefreshTabs').hidden = !isTab;
  if (isTab) refreshCaptureTabs();
}
async function startCapture() {
  const scopeType = $('#capScopeType').value;
  const scope = scopeType === 'tab'
    ? { type: 'tab', tabId: Number($('#capTab').value) }
    : { type: 'site', host: $('#capSite').value.trim() };
  const durationMinutes = Number($('#capDuration').value);
  if (scope.type === 'tab' && (!Number.isInteger(scope.tabId) || scope.tabId < 1)) { setStatus('یک تب معتبر انتخاب کنید.'); return; }
  if (scope.type === 'site' && !scope.host) { setStatus('میزبان سایت را وارد کنید (مثلاً example.com).'); return; }
  setStatus('در حال شروع ثبت…');
  const res = await safe(() => chrome.runtime.sendMessage({ cmd: 'captureStart', scope, durationMinutes }));
  if (!res || res.ok !== true) { setStatus('شروع ثبت نشد: ' + ((res && res.error) || 'پاسخ نامعتبر')); return; }
  S.records = []; S.selected = null; S.capture = res.capture;
  renderCapture(); renderMonitor(); renderDetail(); refreshExportIfOpen(); setStatus('ثبت شروع شد.');
}
async function toggleCapturePause() {
  if (!captureIsActive(S.capture)) return;
  const res = await safe(() => chrome.runtime.sendMessage({ cmd: 'pause', value: !S.capture.paused }));
  if (res && res.capture) { S.capture = res.capture; renderCapture(); } else setStatus('تغییر وضعیت ثبت نشد.');
}
async function stopCapture() {
  const res = await safe(() => chrome.runtime.sendMessage({ cmd: 'captureStop' }));
  if (res && res.ok) { S.capture = res.capture || null; renderCapture(); refreshExportIfOpen(); } else setStatus('پایان ثبت ناموفق بود.');
}

/* ---------- export ---------- */
const EXPORT_GROUP_LABELS = {
  request_records: 'درخواست‌ها',
  location: 'مکان',
  network_addresses: 'آدرس‌های شبکه',
  fingerprints: 'اثرانگشت‌ها',
  device_signals: 'مشخصات دستگاه',
};
let exportReportJSON = '';
function exportOptions() {
  return {
    request_records: $('#expRecords').checked,
    location: $('#expLocation').checked,
    network_addresses: $('#expNetwork').checked,
    fingerprints: $('#expFingerprints').checked,
    device_signals: $('#expLabels').checked,
  };
}
function buildExportReport() {
  return BEIExport.buildReport({
    exportedAt: new Date().toISOString(),
    client: S.client,
    network: S.net,
    records: S.records,
    profile: S.spoof,
    capture: S.capture,
    groups: exportOptions(),
  });
}
function refreshExportPreview() {
  const report = buildExportReport();
  exportReportJSON = JSON.stringify(report, null, 2);
  $('#exportPreview').textContent = exportReportJSON;
  const selected = report.selectedGroups.map((id) => EXPORT_GROUP_LABELS[id] || id);
  const sensitive = selected.length > 0;
  $('#exportSelection').textContent = sensitive
    ? `گروه‌های حساس انتخاب‌شده: ${selected.join('، ')} — این فایل دیگر «ایمن» نیست.`
    : 'خروجی ایمن پیش‌فرض — هیچ گروه حساسی انتخاب نشده است.';
  $('#exportSelection').className = sensitive ? 'export-warning' : 'dim';
  $('#exportDialog').classList.toggle('has-sensitive', sensitive);
}
function refreshExportIfOpen() {
  const dialog = $('#exportDialog');
  if (dialog && dialog.open) refreshExportPreview();
}
function openExportDialog() {
  refreshExportPreview();
  const dialog = $('#exportDialog');
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}
function downloadExportReport() {
  if (!exportReportJSON) refreshExportPreview();
  const blob = new Blob([exportReportJSON], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: `inspector-${exportReportJSON.includes('"kind": "safe_default"') ? 'safe' : 'diagnostic'}-${Date.now()}.json` });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
}
async function copyExportReport() {
  try {
    if (!exportReportJSON) refreshExportPreview();
    await navigator.clipboard.writeText(exportReportJSON);
    setStatus('JSON در کلیپ‌بورد کپی شد.');
  } catch (e) {
    setStatus('کپی نشد: ' + ((e && e.message) || e));
  }
}

/* ---------- limits tab ---------- */
const LIMITS = [
  'اثرانگشت TCP (TTL، window، ترتیب optionها) و بایت‌های خام TLS ClientHello فقط در سمت سرور یا با Wireshark دیده می‌شوند. افزونه فقط نتیجه‌ی همان را از tls.peet.ws می‌پرسد.',
  'درخواست‌های DNS خود مرورگر، OCSP/CRL، Safe Browsing، به‌روزرسانی، sync، crash report و ترافیک سیستم‌عامل یا برنامه‌های دیگر از دید افزونه پنهان‌اند. برای آن‌ها از chrome://net-export یا Wireshark استفاده کنید.',
  'این نسخه هدرهای درخواست/پاسخ، کوکی، بدنه و مسیر URL را عمداً ثبت نمی‌کند. webRequest هم برخی هدرهایی را که لایه‌ی شبکه‌ی Chrome بعد از آخرین نقطه‌ی قابل‌مشاهده اضافه می‌کند نمی‌بیند و pseudo-headerهای HTTP/2 و ترتیب فریم‌ها را نشان نمی‌دهد.',
  'درخواست‌های صفحات chrome://، افزونه‌ی خودِ ما، و (بسته به نسخه) فروشگاه Chrome برای افزونه‌ها قابل‌مشاهده یا ثبت نیست. صفحات داخل Incognito فقط اگر در chrome://extensions اجازه‌ی Incognito بدهید ثبت می‌شوند.',
  'محتوای فریم‌های WebSocket و بدنه‌ی پاسخ‌ها ثبت نمی‌شود؛ در ثبت کمینه فقط مبدأ، متد، نوع، وضعیت و زمان نگه داشته می‌شود.',
  'ثبت درخواست‌ها پیش‌فرض خاموش است و پس از پایان مدت جلسه متوقف می‌شود. در حالت «سایت» فقط همان میزبان و درخواست‌های آغازشده از آن ثبت می‌شوند؛ ترافیک سایر تب‌ها یا سایت‌ها دیده نمی‌شود.',
  'رفتار و داده‌هایی که فقط با تعامل شما ساخته می‌شوند (حرکت ماوس، ریتم تایپ) ثبت نشده‌اند. تشخیص ad-blocker هم به سایت وابسته است.',
  'IP محلی WebRTC معمولاً با mDNS پنهان است. مقدار واقعی فقط بعد از اعطای مجوز دوربین/میکروفون ممکن است ظاهر شود.',
  'مقادیر Canvas/Audio/WebGL در صفحه‌ی افزونه ممکن است با مقادیر دیده‌شده در یک سایت تفاوت جزئی داشته باشند. افزونه‌های ضدردیابی و Brave/Firefox می‌توانند این‌ها را تصادفی کنند.',
  'Client Hintهای پرجزئیات فقط وقتی همراه درخواست می‌روند که سایت با Accept-CH بخواهد. اینجا با getHighEntropyValues دیده می‌شوند که چیزی را «ارسال‌شده» نشان نمی‌دهد، فقط «قابل‌دسترس».',
  'نتیجه‌ی GeoIP، DNS leak و تحلیل‌ها وابسته به سرویس‌های ثالث و تقریبی‌اند. نشانه‌اند، نه اثبات. اگر سرویسی از دسترس خارج یا قالبش عوض شود آن بخش خطا می‌دهد.',
  'حتی با پروکسی: شهرت IP (دیتاسنتر/لیست سیاه)، تأخیر شبکه (RTT) نسبت به سرور، اثرانگشت TLS مرورگر، فونت‌های نصب‌شده، Service Workerها، و حساب‌های واردشده (Google/Sync) و کوکی‌های قدیمی هنوز می‌توانند هویت یا ریجن را لو بدهند.',
  'پروکسی تنظیم‌شده توسط افزونه «kill switch» واقعی نیست: اگر افزونه غیرفعال یا حذف شود، یا افزونه‌ی دیگری کنترل را بگیرد، اتصال مستقیم برمی‌گردد. برای تضمین بیشتر از VPN سیستمی با kill switch استفاده کنید. ترافیک داخلی Chrome را با chrome://net-export یا Wireshark بسنجید.',
  'پنجره‌ی Incognito فقط وقتی جعل می‌شود که در chrome://extensions اجازه‌ی Incognito بدهید.',
  'Geolocation یک مختصات ثابت در شهر پیش‌تنظیم است و ممکن است با شهر واقعی IP شما چند صد کیلومتر فاصله داشته باشد.',
];

/* ---------- US profile (spoofing) ---------- */
const SP_ID = 'spoof-main', SP_RULE = 1;
const SP_RT = ['main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object', 'xmlhttprequest', 'ping', 'media', 'websocket', 'other'];
const SP_DEFAULT = { enabled: false, preset: 'ny', webrtc: true, strict: false, generation: 0, proxy: { on: false, scheme: 'https', host: '', port: '' } };
const CREDS_KEY = 'proxyCredentials';
const SP_EXP = { ny: { tz: 'America/New_York', jan: 300, word: 'Eastern' }, chi: { tz: 'America/Chicago', jan: 360, word: 'Central' }, den: { tz: 'America/Denver', jan: 420, word: 'Mountain' }, la: { tz: 'America/Los_Angeles', jan: 480, word: 'Pacific' }, phx: { tz: 'America/Phoenix', jan: 420, word: 'Mountain' }, anc: { tz: 'America/Anchorage', jan: 540, word: 'Alaska' }, hnl: { tz: 'Pacific/Honolulu', jan: 600, word: 'Hawaii' } };
const TZ_TO_PRESET = { 'America/New_York': 'ny', 'America/Detroit': 'ny', 'America/Kentucky/Louisville': 'ny', 'America/Indiana/Indianapolis': 'ny', 'America/Chicago': 'chi', 'America/Menominee': 'chi', 'America/Denver': 'den', 'America/Boise': 'den', 'America/Los_Angeles': 'la', 'America/Phoenix': 'phx', 'America/Anchorage': 'anc', 'America/Juneau': 'anc', 'Pacific/Honolulu': 'hnl' };
const HOSTING_RE = /hosting|cloud|vps|data ?cent|server|colo|digitalocean|amazon|aws|google|microsoft|azure|ovh|hetzner|linode|akamai|vultr|m247|leaseweb|choopa|quadranet|datacamp|psychz|dedicated|packet|oracle/i;
const spShow = (out) => $('#spStatus').replaceChildren(...out.map((f) => el('li', { class: 'l-' + f.l }, (f.l === 'ok' ? '✓ ' : f.l === 'warn' ? '⚠ ' : 'ℹ ') + f.m)));
function spRenderAuth(auth) {
  const node = $('#spAuthState');
  if (!node) return;
  const binding = auth && auth.binding;
  const credentials = auth && auth.credentials;
  if (credentials) {
    node.textContent = `اعتبارنامه‌ی پروکسی فقط در حافظه‌ی نشست برای ${credentials.scheme}://${credentials.host}:${credentials.port} (نسل ${credentials.generation}) نگه داشته شده است. با بستن/راه‌اندازی مجدد مرورگر یا پاک‌کردن اعتبارنامه دوباره لازم می‌شود. این وضعیت به‌معنای تأیید مسیر نیست.`
      + (credentials.scheme === 'http' ? ' توجه: لینک پروکسی HTTP رمزگذاری‌نشده است.' : '');
  } else if (binding) {
    node.textContent = `اتصال پروکسی به ${binding.scheme}://${binding.host}:${binding.port} (نسل ${binding.generation}) بسته شده است، ولی اعتبارنامه‌ای در حافظه‌ی نشست نیست؛ مسیر احرازشده/تأییدشده گزارش نمی‌شود.`;
  } else {
    node.textContent = 'هیچ اتصال پروکسی معتبری برای احراز هویت بسته نشده است؛ اعتبارنامه‌ای ارسال نمی‌شود.';
  }
}
async function refreshAuthDisplay() {
  const st = await safe(() => chrome.runtime.sendMessage({ cmd: 'status' }));
  spRenderAuth(st && st.proxyAuth ? st.proxyAuth : null);
}
async function spLoad() {
  const { spoofCfg } = await chrome.storage.local.get('spoofCfg');
  const merged = { ...SP_DEFAULT, ...(spoofCfg || {}) };
  const c = {
    ...merged,
    proxy: {
      on: !!(merged.proxy && merged.proxy.on),
      scheme: (merged.proxy && merged.proxy.scheme) || SP_DEFAULT.proxy.scheme,
      host: (merged.proxy && merged.proxy.host) || '',
      port: (merged.proxy && merged.proxy.port) || '',
    },
  };
  $('#spEnable').checked = c.enabled; $('#spPreset').value = c.preset; $('#spWebrtc').checked = c.webrtc; $('#spStrict').checked = !!c.strict;
  $('#spProxyOn').checked = c.proxy.on; $('#spScheme').value = c.proxy.scheme; $('#spHost').value = c.proxy.host; $('#spPort').value = c.proxy.port;
  $('#spUser').value = ''; $('#spPass').value = '';
  S.spoof = c;
  await refreshAuthDisplay();
  if (c.enabled) {
    const notes = [{ l: 'info', m: 'پروفایل آمریکا فعال است (' + c.preset + ').' }];
    if (c.proxy.on && c.proxy.scheme === 'http') notes.push({ l: 'warn', m: 'پروکسی HTTP بدون رمز فعال است؛ لینک بین مرورگر و پروکسی رمزگذاری‌نشده است.' });
    spShow(notes);
  }
}
async function spApply() {
  const prevGeneration = Number.isInteger(S.spoof && S.spoof.generation) ? S.spoof.generation : 0;
  const username = $('#spUser').value.trim();
  const password = $('#spPass').value;
  const hasCredentials = username !== '' || password !== '';
  const c = {
    enabled: $('#spEnable').checked, preset: $('#spPreset').value, webrtc: $('#spWebrtc').checked, strict: $('#spStrict').checked,
    generation: prevGeneration + 1,
    proxy: { on: $('#spProxyOn').checked, scheme: $('#spScheme').value, host: $('#spHost').value.trim(), port: $('#spPort').value.trim() },
  };
  const out = []; const add = (l, m) => out.push({ l, m });
  const port = Number(c.proxy.port);
  let proxyErr = '';
  if (c.enabled && c.proxy.on) {
    if (!c.proxy.host || !(port >= 1 && port <= 65535)) proxyErr = 'host یا port پروکسی نامعتبر است.';
    else if (hasCredentials && (username === '' || password === '')) proxyErr = 'نام‌کاربری و رمز هر دو برای احراز هویت لازم‌اند.';
    else if (hasCredentials && c.proxy.scheme === 'socks5') proxyErr = 'Chrome از احراز هویت SOCKS5 پشتیبانی نمی‌کند؛ برای SOCKS5 رمز وارد نکنید.';
    else if (hasCredentials && c.proxy.scheme !== 'https') proxyErr = 'ارسال اعتبارنامه روی پروکسی HTTP رمزگذاری‌نشده است. برای احراز هویت پروکسی HTTPS انتخاب کنید؛ پروکسی HTTP فقط بدون رمز مجاز است.';
  }
  if (proxyErr) {
    add('warn', proxyErr + ' چیزی اعمال نشد.');
  } else {
    try {
      try { await chrome.scripting.unregisterContentScripts({ ids: [SP_ID] }); } catch {}
      await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [SP_RULE] });
      if (c.enabled) {
        const js = [`preset-${c.preset}.js`, ...(c.strict ? ['strict-on.js'] : []), 'inject.js'];
        await chrome.scripting.registerContentScripts([{ id: SP_ID, js, matches: ['<all_urls>'], allFrames: true, runAt: 'document_start', world: 'MAIN', matchOriginAsFallback: true, persistAcrossSessions: true }]);
        await chrome.declarativeNetRequest.updateDynamicRules({ addRules: [{ id: SP_RULE, priority: 1, action: { type: 'modifyHeaders', requestHeaders: [{ header: 'Accept-Language', operation: 'set', value: 'en-US,en;q=0.9' }] }, condition: { urlFilter: '|http', resourceTypes: SP_RT } }] });
        add('ok', 'اسکریپت جعل ثبت شد' + (c.strict ? ' (با جعل داخل Workerها)' : ' (بدون جعل داخل Workerها؛ Workerها هنوز اطلاعات واقعی را نشان می‌دهند)') + '. تب‌ها را ریلود کنید.');
        add('ok', 'هدر Accept-Language در همه‌ی درخواست‌ها به en-US,en;q=0.9 تغییر می‌کند.');
      } else add('info', 'پروفایل غیرفعال است و همه‌ی تغییرات برداشته شد.');
      const wr = chrome.privacy.network.webRTCIPHandlingPolicy;
      if (c.enabled && c.webrtc) await wr.set({ value: 'disable_non_proxied_udp' }); else await wr.clear({});
      const wl = await wr.get({});
      if (c.enabled && c.webrtc) add(wl.levelOfControl === 'controlled_by_this_extension' ? 'ok' : 'warn', `سیاست WebRTC: ${wl.value} (${wl.levelOfControl})`);
      try { const np = chrome.privacy.network.networkPredictionEnabled; if (c.enabled) await np.set({ value: false }); else await np.clear({}); } catch {}
      if (c.enabled && c.proxy.on) {
        await chrome.proxy.settings.set({ value: { mode: 'fixed_servers', rules: { singleProxy: { scheme: c.proxy.scheme, host: c.proxy.host, port }, bypassList: ['<local>'] } }, scope: 'regular' });
        const pl = await chrome.proxy.settings.get({});
        add(pl.levelOfControl === 'controlled_by_this_extension' ? 'ok' : 'warn', `پروکسی ${c.proxy.scheme}://${c.proxy.host}:${port} (${pl.levelOfControl}). IP را با آزمون‌های شبکه تأیید کنید.`);
        if (c.proxy.scheme === 'http' && !hasCredentials) add('warn', 'حالت پروکسی HTTP بدون رمز: لینک بین مرورگر و پروکسی رمزگذاری‌نشده (unencrypted) است.');
      } else { await chrome.proxy.settings.clear({}); if (c.enabled) add('warn', 'پروکسی تنظیم نشده؛ IP و DNS شما همچنان واقعی‌اند و ریجن اصلی از همین راه قابل‌تشخیص است.'); }
      await chrome.storage.local.set({ spoofCfg: c }); S.spoof = c;
      if (hasCredentials && c.enabled && c.proxy.on && c.proxy.scheme === 'https') {
        const storedHost = c.proxy.host.toLowerCase().replace(/\.$/, '').replace(/^\[/, '').replace(/\]$/, '');
        await chrome.storage.session.set({
          [CREDS_KEY]: { v: 1, username, password, scheme: c.proxy.scheme, host: storedHost, port, generation: c.generation },
        });
        add('ok', 'اعتبارنامه فقط در حافظه‌ی نشست نگه داشته شد؛ در storage.local/sync ذخیره نمی‌شود و پس از راه‌اندازی مجدد مرورگر دوباره لازم است.');
      } else {
        await chrome.storage.session.remove(CREDS_KEY);
        if (hasCredentials) add('info', 'اعتبارنامه ذخیره نشد چون پروکسی HTTPS فعال نبود.');
      }
      $('#spUser').value = ''; $('#spPass').value = '';
      await refreshAuthDisplay();
    } catch (e) { add('warn', 'خطا: ' + ((e && e.message) || e)); }
  }
  spShow(out);
}
async function spForgetCreds() {
  const res = await safe(() => chrome.runtime.sendMessage({ cmd: 'clearCredentials' }));
  if (!res || res.ok !== true) {
    spShow([{ l: 'warn', m: 'پاک‌کردن اعتبارنامه انجام نشد: ' + ((res && res.error) || 'پاسخ نامعتبر') }]);
    return;
  }
  $('#spPass').value = '';
  $('#spUser').value = '';
  spRenderAuth(res.proxyAuth ? res.proxyAuth : null);
  spShow([{ l: 'ok', m: 'اعتبارنامه‌ی پروکسی از حافظه‌ی نشست پاک شد؛ افزونه دیگر آن را ارسال نمی‌کند.' }]);
}
// Runs INSIDE a real web page (MAIN world): reports what a site's JavaScript would see.
async function pageProbe() {
  const o = {}; const ro = Intl.DateTimeFormat().resolvedOptions();
  o.language = navigator.language; o.languages = [...navigator.languages]; o.tz = ro.timeZone; o.locale = ro.locale;
  o.iso = new Date(2026, 0, 1, 12).toISOString(); o.str = new Date(2026, 0, 1, 12).toString();
  const n = new Date('2026-01-01T12:00:00'); o.naiveHours = n.getHours(); o.naiveIso = n.toISOString();
  const st = new Date(Date.UTC(2026, 0, 1, 12)); st.setHours(8); o.setterHours = st.getHours();
  o.ctorOk = (new Date() instanceof Date) && new Date().constructor === Date;
  o.hw = navigator.hardwareConcurrency; o.mem = navigator.deviceMemory; o.screen = screen.width + 'x' + screen.height;
  o.conn = navigator.connection ? { rtt: navigator.connection.rtt, type: navigator.connection.effectiveType } : null;
  try { const gl = document.createElement('canvas').getContext('webgl'); o.webgl = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL); } catch { o.webgl = null; }
  try { o.voices = [...new Set(speechSynthesis.getVoices().map((v) => v.lang))]; } catch { o.voices = null; }
  try { const m = await navigator.keyboard.getLayoutMap(); o.kb = { KeyQ: m.get('KeyQ'), KeyY: m.get('KeyY'), KeyZ: m.get('KeyZ'), size: m.size }; } catch { o.kb = null; }
  o.worker = await new Promise((res) => {
    try {
      const code = 'postMessage({language:navigator.language,tz:Intl.DateTimeFormat().resolvedOptions().timeZone,hw:navigator.hardwareConcurrency,iso:new Date(2026,0,1,12).toISOString()})';
      const w = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
      w.onmessage = (e) => { res(e.data); w.terminate(); }; w.onerror = () => res({ error: 'worker error' });
      setTimeout(() => res({ error: 'timeout' }), 4000);
    } catch (e) { res({ error: String(e) }); }
  });
  return o;
}
async function spSelfTest() {
  const { spoofCfg } = await chrome.storage.local.get('spoofCfg');
  if (!spoofCfg || !spoofCfg.enabled) { spShow([{ l: 'warn', m: 'ابتدا پروفایل را فعال و «اعمال» کنید.' }]); return; }
  const e = SP_EXP[spoofCfg.preset]; const out = []; const add = (l, m) => out.push({ l, m });
  spShow([{ l: 'info', m: 'در حال باز کردن example.com در یک تب پس‌زمینه…' }]);
  let tab;
  try {
    tab = await chrome.tabs.create({ url: 'https://example.com/', active: false });
    for (let i = 0; i < 60; i++) { const t = await chrome.tabs.get(tab.id); if (t.status === 'complete') break; await new Promise((r) => setTimeout(r, 400)); }
    const [{ result: r }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: pageProbe });
    const ok = (c, good, bad) => add(c ? 'ok' : 'warn', c ? good : bad);
    ok(r.language === 'en-US' && r.languages.join() === 'en-US,en', 'زبان: en-US', `زبان نشت می‌کند: ${r.language} / ${r.languages}`);
    ok(r.tz === e.tz && r.locale === 'en-US', `Intl: ${r.tz} / ${r.locale}`, `Intl نشت می‌کند: ${r.tz} / ${r.locale}`);
    const iso = `2026-01-01T${String(12 + e.jan / 60).padStart(2, '0')}:00:00.000Z`;
    ok(r.iso === iso && r.str.includes(e.word), 'سازنده‌ی Date(y,m,d,h) در منطقه‌ی جعلی تفسیر می‌شود.', `سازنده‌ی Date نشت می‌کند: ${r.iso} | ${r.str}`);
    ok(r.naiveHours === 12 && r.naiveIso === iso, 'رشته‌ی تاریخ بدون منطقه درست تفسیر می‌شود.', `پارس رشته نشت می‌کند: ${r.naiveIso}`);
    ok(r.setterHours === 8, 'setterهای Date درست‌اند.', `setHours نشت می‌کند: ${r.setterHours}`);
    ok(r.ctorOk, 'Date instanceof و constructor سالم است.', 'Date.constructor/instanceof خراب شده است.');
    ok(r.hw === 8 && r.screen === '1920x1080', `سخت‌افزار: ${r.hw} هسته، صفحه ${r.screen}`, `سخت‌افزار/صفحه نشت می‌کند: ${r.hw}، ${r.screen}`);
    add('info', `WebGL renderer: ${r.webgl} | connection: ${JSON.stringify(r.conn)}`);
    if (r.voices && r.voices.length) ok(r.voices.every((l) => /^en[-_]US$/i.test(l)), 'صداهای TTS فقط en-US‌اند.', `صداهای TTS نشت می‌کنند: ${r.voices.join(', ')}`);
    else add('info', 'فهرست صداها خالی یا هنوز بارگذاری‌نشده بود؛ نتیجه‌ی قطعی ندارد.');
    if (r.kb) ok(r.kb.KeyQ === 'q' && r.kb.KeyY === 'y' && r.kb.KeyZ === 'z', 'چیدمان کیبورد US QWERTY گزارش می‌شود.', `چیدمان کیبورد نشت می‌کند: ${JSON.stringify(r.kb)}`);
    const w = r.worker || {};
    if (w.error) add('info', 'تست Worker انجام نشد: ' + w.error);
    else if (w.language === 'en-US' && w.tz === e.tz && w.iso === iso) add('ok', 'داخل Worker هم زبان و منطقه‌ی زمانی جعلی است.');
    else add('warn', `داخل Web Worker نشت وجود دارد (language=${w.language}, tz=${w.tz}, hw=${w.hw}). ${spoofCfg.strict ? 'حالت سخت‌گیرانه روشن است ولی اعمال نشد؛ احتمالاً CSP صفحه.' : 'حالت سخت‌گیرانه را روشن کنید.'}`);
    add('info', 'تست نشده در اینجا: Geolocation (برای جلوگیری از پرسش مجوز)، IP، DNS و TLS. آن‌ها را با آزمون‌های شبکه و browserleaks.com بسنجید.');
  } catch (err) { add('warn', 'خطا در تست: ' + ((err && err.message) || err)); }
  if (tab) { try { await chrome.tabs.remove(tab.id); } catch {} }
  spShow(out);
}

async function spMatch() {
  const out = []; const add = (l, m) => out.push({ l, m });
  try {
    const i = await getJSON('https://ipwho.is/');
    if (!i.success) throw new Error(i.message || 'lookup failed');
    add('info', `IP فعلی (از دید اینترنت): ${i.ip} — ${i.city}, ${i.region}, ${i.country} (${i.timezone && i.timezone.id})`);
    if (i.country_code === 'US') add('ok', 'IP آمریکایی است.'); else add('warn', `IP آمریکایی نیست (${i.country_code}). پروکسی/VPN فعال نیست یا کشور اشتباه است.`);
    const org = [i.connection && i.connection.org, i.connection && i.connection.isp].filter(Boolean).join(' / ');
    add(HOSTING_RE.test(org) ? 'warn' : 'info', HOSTING_RE.test(org) ? `ISP/سازمان «${org}» شبیه دیتاسنتر/هاستینگ است؛ سایت‌ها IPهای دیتاسنتر را معمولاً به‌عنوان پروکسی می‌شناسند. پروکسی residential کمتر مشکوک است.` : `ISP/سازمان: ${org || 'نامعلوم'} (تشخیص دیتاسنتر قطعی نیست).`);
    const pr = TZ_TO_PRESET[i.timezone && i.timezone.id];
    if (pr) { $('#spPreset').value = pr; add('ok', `منطقه‌ی زمانی IP (${i.timezone.id}) با پیش‌تنظیم «${pr}» هماهنگ شد. «اعمال تغییرات» را بزنید.`); }
    else add('warn', `برای منطقه‌ی زمانی IP (${i.timezone && i.timezone.id}) پیش‌تنظیمی ندارم؛ پروکسی در یکی از مناطق فهرست‌شده بگیرید.`);
  } catch (e) { add('warn', 'خطا: ' + ((e && e.message) || e)); }
  spShow(out);
}
async function spClear() {
  if (!confirm('کوکی‌ها، کش، localStorage، IndexedDB و Service Workerهای همه‌ی سایت‌ها پاک می‌شود و از همه‌ی حساب‌ها خارج می‌شوید. ادامه می‌دهید؟')) return;
  try {
    await chrome.browsingData.remove({ since: 0 }, { cache: true, cacheStorage: true, cookies: true, indexedDB: true, localStorage: true, serviceWorkers: true });
    spShow([{ l: 'ok', m: 'پاک شد. توجه: ورود به حساب Google/Chrome (Sync) هنوز هویت شما را به آن سرویس‌ها می‌دهد؛ بهتر است با یک پروفایل تازه و بدون ورود کار کنید.' }]);
  } catch (e) { spShow([{ l: 'warn', m: 'خطا: ' + ((e && e.message) || e) }]); }
}

/* ---------- wiring ---------- */
function init() {
  $('#limitsOut').append(el('ul', { class: 'lim' }, LIMITS.map((t) => el('li', {}, t))));
  $('#tabs').addEventListener('click', (e) => {
    const t = e.target.dataset && e.target.dataset.tab; if (!t) return;
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b === e.target));
    document.querySelectorAll('.tab').forEach((s) => { s.hidden = s.id !== 'tab-' + t; });
  });
  $('#consent').addEventListener('change', (e) => { $('#runProbes').disabled = !e.target.checked; });
  $('#runProbes').addEventListener('click', runProbes);
  $('#btnGeo').addEventListener('click', async () => { S.net.geo = await geo(); renderNet(); renderSummary(); refreshExportIfOpen(); });
  $('#btnMedia').addEventListener('click', async () => { S.net.media = await safe(mediaProbe); renderNet(); refreshExportIfOpen(); });
  $('#btnFonts').addEventListener('click', async () => { S.net.fonts = await safe(localFonts); renderNet(); refreshExportIfOpen(); });
  $('#export').addEventListener('click', openExportDialog);
  $('#exportDownload').addEventListener('click', downloadExportReport);
  $('#exportCopy').addEventListener('click', copyExportReport);
  $('#exportClose').addEventListener('click', () => $('#exportDialog').close());
  ['expRecords', 'expLocation', 'expNetwork', 'expFingerprints', 'expLabels'].forEach((id) => $('#' + id).addEventListener('change', refreshExportPreview));
  $('#filter').addEventListener('input', renderMonitor);
  $('#clear').addEventListener('click', async () => {
    const res = await safe(() => chrome.runtime.sendMessage({ cmd: 'clear' }));
    if (!res || res.ok !== true) { setStatus('پاک‌کردن انجام نشد.'); return; }
    S.records = []; S.selected = null; if (res.capture !== undefined) S.capture = res.capture;
    renderCapture(); renderMonitor(); renderDetail(); refreshExportIfOpen();
  });
  $('#capScopeType').addEventListener('change', syncScopeInputs);
  $('#capRefreshTabs').addEventListener('click', refreshCaptureTabs);
  $('#capStart').addEventListener('click', startCapture);
  $('#capPause').addEventListener('click', toggleCapturePause);
  $('#capStop').addEventListener('click', stopCapture);
  $('#refreshClient').addEventListener('click', loadClient);
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'session') return;
    if (ch.records) { S.records = ch.records.newValue || []; scheduleRender(); refreshExportIfOpen(); }
    if (ch.capture) { S.capture = ch.capture.newValue || null; renderCapture(); refreshExportIfOpen(); }
    if (ch.proxyAuthBinding || ch[CREDS_KEY]) refreshAuthDisplay();
  });
  $('#spApply').addEventListener('click', spApply); $('#spForgetCreds').addEventListener('click', spForgetCreds); $('#spTest').addEventListener('click', spSelfTest); $('#spMatch').addEventListener('click', spMatch); $('#spClear').addEventListener('click', spClear); spLoad();
  syncScopeInputs();
  setInterval(renderCapture, 1000);
  loadRecords(); loadClient();
}
async function loadClient() {
  setStatus('در حال جمع‌آوری داده‌های جاوااسکریپت…');
  S.client = await collectClient(); renderClient(); renderSummary(); refreshExportIfOpen(); setStatus('');
}
init();
