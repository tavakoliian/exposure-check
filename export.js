'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BEIExport = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const REPORT_SCHEMA = 'bei-report/1';
  const RECORD_SCHEMA = 'minimized/2';
  const GROUP_IDS = ['request_records', 'location', 'network_addresses', 'fingerprints', 'device_signals'];
  const NET_KEYS = ['ipv4', 'ipv6', 'cf', 'ipinfo', 'tls', 'echo', 'echoHttp', 'webrtc', 'dns', 'geo', 'media', 'fonts'];
  const PERMISSION_KEYS = ['geolocation', 'notifications', 'camera', 'microphone', 'clipboard-read', 'clipboard-write', 'persistent-storage', 'midi', 'accelerometer', 'gyroscope', 'magnetometer', 'screen-wake-lock', 'local-fonts', 'idle-detection', 'window-management', 'background-sync'];
  const MEDIA_QUERY_KEYS = ['prefers-color-scheme', 'prefers-reduced-motion', 'prefers-contrast', 'prefers-reduced-data', 'prefers-reduced-transparency', 'forced-colors', 'inverted-colors', 'hover', 'any-hover', 'pointer', 'any-pointer', 'color-gamut', 'dynamic-range', 'display-mode'];
  const FEATURE_KEYS = ['isSecureContext', 'crossOriginIsolated', 'serviceWorker', 'webAssembly', 'sharedArrayBuffer', 'bluetooth', 'usb', 'hid', 'serial', 'xr', 'share', 'clipboard', 'webTransport', 'rtcPeerConnection', 'indexedDB', 'mediaSession'];
  const DEVICE_COUNT_KEYS = ['audioinput', 'audiooutput', 'videoinput'];
  const PROXY_HEADER_NAMES = ['x-forwarded-for', 'via', 'forwarded', 'x-real-ip', 'client-ip', 'x-client-ip', 'true-client-ip', 'proxy-connection'];
  const PERMISSION_STATES = ['granted', 'denied', 'prompt', 'unsupported'];

  function asObject(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  }

  function text(value, max) {
    if (typeof value !== 'string') return undefined;
    const s = value.trim();
    return s ? s.slice(0, max || 256) : undefined;
  }

  function number(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  }

  function boolean(value) {
    return typeof value === 'boolean' ? value : undefined;
  }

  function textArray(value, maxItems, maxLength) {
    if (!Array.isArray(value)) return undefined;
    return value
      .filter((x) => typeof x === 'string')
      .slice(0, maxItems || 50)
      .map((x) => x.slice(0, maxLength || 128));
  }

  function objectArray(value, mapper, maxItems) {
    if (!Array.isArray(value)) return undefined;
    return value
      .slice(0, maxItems || 50)
      .map((x) => clean(mapper(asObject(x) || {})))
      .filter((x) => Object.keys(x).length > 0);
  }

  function clean(value) {
    if (Array.isArray(value)) {
      return value.map(clean).filter((x) => x !== undefined);
    }
    if (value && typeof value === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(value)) {
        const cleaned = clean(v);
        if (cleaned !== undefined) out[k] = cleaned;
      }
      return out;
    }
    return value === undefined ? undefined : value;
  }

  function pick(source, keys, mapper) {
    const obj = asObject(source);
    if (!obj) return undefined;
    const out = {};
    for (const key of keys) {
      const value = mapper ? mapper(obj[key]) : obj[key];
      if (value !== undefined) out[key] = value;
    }
    return Object.keys(out).length ? out : undefined;
  }

  function isoTime(value) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
    try {
      return new Date(value).toISOString();
    } catch {
      return undefined;
    }
  }

  function originValue(value) {
    const raw = text(value, 300);
    if (!raw) return undefined;
    try {
      const origin = new URL(raw).origin;
      return origin && origin !== 'null' ? origin.slice(0, 300) : undefined;
    } catch {
      return undefined;
    }
  }

  function exportTime(value) {
    if (typeof value === 'string') {
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
    }
    return new Date().toISOString();
  }

  function stateOf(value) {
    if (value === undefined) return 'not_run';
    if (value && typeof value === 'object' && value.error !== undefined) return 'error';
    if (value && typeof value === 'object' && value.success === false) return 'unavailable';
    return 'ok';
  }

  function permissionState(value) {
    return PERMISSION_STATES.includes(value) ? value : 'unknown';
  }

  function capability(value) {
    if (value === undefined) return undefined;
    const obj = asObject(value);
    if (!obj || obj.error !== undefined) return false;
    return obj.supported === true || typeof obj.hash === 'string' || number(obj.sum) !== undefined;
  }

  function permissionSummary(value) {
    const obj = asObject(value);
    if (!obj) return undefined;
    return pick(obj, PERMISSION_KEYS, permissionState);
  }

  function mediaQuerySummary(value) {
    const obj = asObject(value);
    if (!obj) return undefined;
    const out = {};
    for (const key of MEDIA_QUERY_KEYS) {
      const list = textArray(obj[key], 10, 40);
      if (list) out[key] = list;
    }
    return Object.keys(out).length ? out : undefined;
  }

  function featureSummary(value) {
    return pick(value, FEATURE_KEYS, boolean);
  }

  function brandList(value) {
    return objectArray(value, (x) => ({ brand: text(x.brand, 80), version: text(x.version, 24) }), 20);
  }

  function clientSummary(value) {
    const c = asObject(value);
    if (!c) return { status: 'not_collected' };
    const nav = asObject(c.navigator) || {};
    const intl = asObject(c.intl) || {};
    const media = asObject(c.mediaDevices) || {};
    const fonts = asObject(c.fontsDetected) || {};
    const voices = asObject(c.speechVoices) || {};
    return clean({
      status: 'collected',
      language: text(nav.language, 40),
      languages: textArray(nav.languages, 12, 40),
      region: {
        timeZone: text(intl.timeZone, 80),
        locale: text(intl.locale, 40),
        calendar: text(intl.calendar, 30),
        numberingSystem: text(intl.numberingSystem, 30),
        hour12: boolean(intl.hour12),
        offsetNowMin: number(intl.offsetNowMin),
      },
      privacy: {
        webdriver: boolean(nav.webdriver),
        doNotTrack: typeof nav.doNotTrack === 'string' || typeof nav.doNotTrack === 'boolean' ? nav.doNotTrack : undefined,
        globalPrivacyControl: boolean(nav.globalPrivacyControl),
        cookieEnabled: boolean(nav.cookieEnabled),
        pdfViewerEnabled: boolean(nav.pdfViewerEnabled),
        pluginsCount: Array.isArray(nav.plugins) ? nav.plugins.length : undefined,
        mimeTypesCount: number(nav.mimeTypesCount),
      },
      permissions: permissionSummary(c.permissions),
      mediaQueries: mediaQuerySummary(c.mediaQueries),
      features: featureSummary(c.features),
      capabilities: {
        webgl: capability(c.webgl),
        webgl2: capability(c.webgl2),
        webgpu: capability(c.webgpu),
        canvas: capability(c.canvas),
        audio: capability(c.audio),
        fontsDetectedCount: number(fonts.count),
        speechVoicesCount: number(voices.count),
        mediaDeviceCounts: pick(media.counts, DEVICE_COUNT_KEYS, number),
        mediaLabelsVisible: boolean(media.labelsVisible),
      },
    });
  }

  function familySummary(value, family) {
    const state = stateOf(value);
    const obj = asObject(value);
    return clean({
      status: state,
      family,
      present: state === 'ok' && !!obj && typeof obj.ip === 'string',
    });
  }

  function cloudflareSummary(value) {
    const state = stateOf(value);
    if (state !== 'ok') return { status: state };
    const obj = asObject(value) || {};
    return clean({
      status: 'ok',
      country: text(obj.loc, 8),
      colo: text(obj.colo, 8),
      tls: text(obj.tls, 24),
      http: text(obj.http, 16),
      warp: text(obj.warp, 16),
      gateway: text(obj.gateway, 24),
      clockSkewSec: number(obj.clockSkewSec),
    });
  }

  function geoIpSummary(value) {
    const state = stateOf(value);
    if (state !== 'ok') return { status: state };
    const obj = asObject(value) || {};
    const timezone = asObject(obj.timezone);
    return clean({
      status: 'ok',
      type: text(obj.type, 16),
      countryCode: text(obj.country_code, 8),
      timezone: text(timezone && timezone.id, 80),
    });
  }

  function echoSummary(value) {
    const state = stateOf(value);
    if (state !== 'ok') return { status: state };
    const headers = asObject(asObject(value) && asObject(value).headers) || {};
    const names = Object.keys(headers).map((x) => x.toLowerCase());
    return clean({
      status: 'ok',
      headerCount: names.length,
      proxyHeaderCount: PROXY_HEADER_NAMES.filter((x) => names.includes(x)).length,
    });
  }

  function webrtcSummary(value) {
    const state = stateOf(value);
    if (state !== 'ok') return { status: state };
    const obj = asObject(value) || {};
    const candidates = Array.isArray(obj.candidates) ? obj.candidates : [];
    const publicIPs = Array.isArray(obj.publicIPs) ? obj.publicIPs : [];
    const localIPs = Array.isArray(obj.localIPs) ? obj.localIPs : [];
    return clean({
      status: 'ok',
      candidateCount: candidates.length,
      publicCount: publicIPs.length,
      localCount: localIPs.length,
      mdnsCount: localIPs.filter((x) => typeof x === 'string' && x.endsWith('.local')).length,
    });
  }

  function dnsSummary(value) {
    const state = stateOf(value);
    if (state !== 'ok') return { status: state };
    const obj = asObject(value) || {};
    const servers = Array.isArray(obj.servers) ? obj.servers : [];
    return clean({
      status: 'ok',
      serverCount: servers.length,
    });
  }

  function geolocationSummary(value) {
    const state = stateOf(value);
    if (state !== 'ok') {
      const obj = asObject(value) || {};
      const code = typeof obj.error === 'string' ? obj.error.charAt(0) : '';
      return {
        status: code === '1' ? 'permission_denied' : code === '2' ? 'unavailable' : code === '3' ? 'timeout' : 'error',
      };
    }
    return { status: 'reported' };
  }

  function mediaSummary(value) {
    const state = stateOf(value);
    if (state !== 'ok') return { status: state };
    const obj = asObject(value) || {};
    const counts = {};
    const devices = Array.isArray(obj.devices) ? obj.devices : [];
    for (const device of devices) {
      if (typeof device !== 'string') continue;
      const kind = device.split(':')[0];
      if (DEVICE_COUNT_KEYS.includes(kind)) counts[kind] = (counts[kind] || 0) + 1;
    }
    return clean({
      status: 'ok',
      deviceCounts: Object.keys(counts).length ? counts : undefined,
    });
  }

  function fontsSummary(value) {
    const state = stateOf(value);
    if (state !== 'ok') return { status: state };
    const obj = asObject(value) || {};
    return clean({ status: 'ok', count: number(obj.count) });
  }

  function networkSummary(value) {
    const n = asObject(value) || {};
    return clean({
      ipv4: familySummary(n.ipv4, 'IPv4'),
      ipv6: familySummary(n.ipv6, 'IPv6'),
      cloudflare: cloudflareSummary(n.cf),
      geoIp: geoIpSummary(n.ipinfo),
      tls: { status: stateOf(n.tls) },
      headerEcho: echoSummary(n.echo),
      plaintextHeaderEcho: echoSummary(n.echoHttp),
      webrtc: webrtcSummary(n.webrtc),
      dns: dnsSummary(n.dns),
      geolocation: geolocationSummary(n.geo),
      media: mediaSummary(n.media),
      localFonts: fontsSummary(n.fonts),
    });
  }

  function networkCoverage(value) {
    const n = asObject(value) || {};
    const out = {};
    for (const key of NET_KEYS) out[key] = stateOf(n[key]);
    return out;
  }

  function profileSummary(value) {
    const p = asObject(value);
    if (!p) return undefined;
    const proxy = asObject(p.proxy) || {};
    return clean({
      enabled: boolean(p.enabled),
      preset: text(p.preset, 24),
      webrtcProtection: boolean(p.webrtc),
      route: {
        proxyEnabled: boolean(proxy.on),
        scheme: ['http', 'https', 'socks5'].includes(proxy.scheme) ? proxy.scheme : undefined,
        endpointConfigured: !!(text(proxy.host, 255) && text(String(proxy.port || ''), 6)),
      },
    });
  }

  function captureSummary(value, recordCount) {
    const c = asObject(value);
    if (!c) return { configured: false, recordCount };
    const scope = asObject(c.scope) || {};
    return clean({
      configured: true,
      active: !!c.active,
      paused: !!c.paused,
      scopeType: ['tab', 'site'].includes(scope.type) ? scope.type : undefined,
      recordCount,
    });
  }

  function recordError(value) {
    const s = text(value, 80);
    if (!s) return undefined;
    return /^net::[A-Z0-9_]+$/.test(s) ? s : 'request failed';
  }

  function recordSummary(value) {
    const r = asObject(value) || {};
    return clean({
      at: isoTime(r.t),
      method: text(r.method, 24),
      type: text(r.type, 48),
      status: Number.isInteger(r.status) ? r.status : undefined,
      origin: originValue(r.origin),
      initiatorOrigin: originValue(r.initiatorOrigin),
      redirectOrigin: originValue(r.redirectOrigin),
      durationMs: number(r.durationMs),
      error: recordError(r.error),
    });
  }

  function locationGroup(value) {
    const n = asObject(value) || {};
    const out = {};
    const geo = asObject(n.geo);
    if (geo) {
      if (geo.error !== undefined) {
        out.deviceGeolocation = geolocationSummary(geo);
      } else {
        out.deviceGeolocation = clean({
          status: 'reported',
          latitude: number(geo.lat),
          longitude: number(geo.lon),
          accuracyM: number(geo.accuracyM),
          altitudeM: number(geo.altitude),
          measuredAt: text(geo.timestamp, 40),
        });
      }
    }
    const ipinfo = asObject(n.ipinfo);
    if (ipinfo) {
      const state = stateOf(ipinfo);
      if (state !== 'ok') {
        out.ipGeolocation = { status: state };
      } else {
        const timezone = asObject(ipinfo.timezone);
        out.ipGeolocation = clean({
          status: 'reported',
          country: text(ipinfo.country, 80),
          countryCode: text(ipinfo.country_code, 8),
          region: text(ipinfo.region, 80),
          regionCode: text(ipinfo.region_code, 12),
          city: text(ipinfo.city, 80),
          postal: text(ipinfo.postal, 24),
          latitude: number(ipinfo.latitude),
          longitude: number(ipinfo.longitude),
          timezone: text(timezone && timezone.id, 80),
        });
      }
    }
    const cf = asObject(n.cf);
    if (cf && cf.error === undefined && (cf.loc || cf.colo)) {
      out.cloudflare = clean({ country: text(cf.loc, 8), colo: text(cf.colo, 8) });
    }
    return clean(out);
  }

  function networkAddressesGroup(value) {
    const n = asObject(value) || {};
    const out = {};
    for (const [key, family] of [['ipv4', 'IPv4'], ['ipv6', 'IPv6']]) {
      const item = asObject(n[key]);
      if (item && typeof item.ip === 'string') out[key] = clean({ address: text(item.ip, 80), family });
    }
    const cf = asObject(n.cf);
    if (cf && typeof cf.ip === 'string') out.cloudflare = clean({ address: text(cf.ip, 80) });
    const webrtc = asObject(n.webrtc);
    if (webrtc && webrtc.error === undefined) {
      out.webrtc = clean({
        publicAddresses: textArray(webrtc.publicIPs, 24, 80),
        localAddresses: textArray(webrtc.localIPs, 24, 80),
        candidates: objectArray(webrtc.candidates, (x) => ({
          address: text(x.ip, 80),
          port: number(x.port),
          protocol: text(x.proto, 12),
          type: text(x.type, 16),
        })),
      });
    }
    const dns = asObject(n.dns);
    if (dns && Array.isArray(dns.servers)) {
      out.dnsServers = objectArray(dns.servers, (x) => ({ address: text(x.ip, 80) }));
    }
    return clean(out);
  }

  function fingerprintsGroup(client, network) {
    const c = asObject(client) || {};
    const n = asObject(network) || {};
    const out = {};
    const canvas = asObject(c.canvas);
    if (canvas && typeof canvas.hash === 'string') out.canvasHash = text(canvas.hash, 128);
    const audio = asObject(c.audio);
    if (audio) {
      out.audioHash = text(audio.hash, 128);
      out.audioSum = number(audio.sum);
    }
    const webgl = asObject(c.webgl);
    if (webgl && typeof webgl.extensionsHash === 'string') out.webglExtensionsHash = text(webgl.extensionsHash, 128);
    const webgl2 = asObject(c.webgl2);
    if (webgl2 && typeof webgl2.extensionsHash === 'string') out.webgl2ExtensionsHash = text(webgl2.extensionsHash, 128);
    const voices = asObject(c.speechVoices);
    if (voices && typeof voices.hash === 'string') out.speechVoicesHash = text(voices.hash, 128);
    const tls = asObject(n.tls);
    if (tls && tls.error === undefined) {
      const t = asObject(tls.tls) || {};
      const http2 = asObject(tls.http2) || {};
      out.tls = clean({
        ja3Hash: text(t.ja3_hash, 80),
        ja4: text(t.ja4, 80),
        http2AkamaiHash: text(http2.akamai_fingerprint_hash, 80),
      });
    }
    return clean(out);
  }

  function deviceSignalsGroup(client, network) {
    const c = asObject(client) || {};
    const n = asObject(network) || {};
    const nav = asObject(c.navigator) || {};
    const out = {
      navigator: clean({
        userAgent: text(nav.userAgent, 512),
        appVersion: text(nav.appVersion, 512),
        platform: text(nav.platform, 80),
        vendor: text(nav.vendor, 80),
        product: text(nav.product, 80),
        hardwareConcurrency: number(nav.hardwareConcurrency),
        deviceMemory: number(nav.deviceMemory),
        maxTouchPoints: number(nav.maxTouchPoints),
        plugins: textArray(nav.plugins, 60, 100),
      }),
    };
    const ua = asObject(c.userAgentData);
    if (ua) {
      const high = asObject(ua.highEntropy) || {};
      out.userAgentData = clean({
        platform: text(ua.platform, 40),
        mobile: boolean(ua.mobile),
        brands: brandList(ua.brands),
        highEntropy: {
          architecture: text(high.architecture, 24),
          bitness: text(high.bitness, 8),
          model: text(high.model, 80),
          platformVersion: text(high.platformVersion, 40),
          uaFullVersion: text(high.uaFullVersion, 40),
          wow64: boolean(high.wow64),
          fullVersionList: brandList(high.fullVersionList),
        },
      });
    }
    const screen = asObject(c.screen);
    if (screen) {
      out.screen = clean({
        width: number(screen.width),
        height: number(screen.height),
        availWidth: number(screen.availWidth),
        availHeight: number(screen.availHeight),
        availLeft: number(screen.availLeft),
        availTop: number(screen.availTop),
        colorDepth: number(screen.colorDepth),
        pixelDepth: number(screen.pixelDepth),
        orientation: text(screen.orientation, 32),
        isExtended: boolean(screen.isExtended),
      });
    }
    const windowInfo = asObject(c.window);
    if (windowInfo) {
      out.window = clean({
        innerWidth: number(windowInfo.innerWidth),
        innerHeight: number(windowInfo.innerHeight),
        outerWidth: number(windowInfo.outerWidth),
        outerHeight: number(windowInfo.outerHeight),
        devicePixelRatio: number(windowInfo.devicePixelRatio),
        screenX: number(windowInfo.screenX),
        screenY: number(windowInfo.screenY),
        visualViewportScale: number(windowInfo.visualViewportScale),
        historyLength: number(windowInfo.historyLength),
      });
    }
    for (const key of ['webgl', 'webgl2']) {
      const gl = asObject(c[key]);
      if (!gl || gl.error !== undefined) continue;
      out[key] = clean({
        vendor: text(gl.vendor, 120),
        renderer: text(gl.renderer, 160),
        unmaskedVendor: text(gl.unmaskedVendor, 120),
        unmaskedRenderer: text(gl.unmaskedRenderer, 160),
        version: text(gl.version, 120),
        glsl: text(gl.glsl, 120),
        maxTextureSize: number(gl.maxTextureSize),
        maxViewportDims: Array.isArray(gl.maxViewportDims) ? gl.maxViewportDims.filter((x) => typeof x === 'number').slice(0, 2) : undefined,
      });
    }
    const gpu = asObject(c.webgpu);
    if (gpu && gpu.error === undefined) {
      out.webgpu = clean({
        supported: boolean(gpu.supported),
        vendor: text(gpu.vendor, 120),
        architecture: text(gpu.architecture, 120),
        device: text(gpu.device, 120),
        description: text(gpu.description, 160),
        features: textArray(gpu.features, 40, 80),
      });
    }
    const fonts = asObject(c.fontsDetected);
    if (fonts) {
      out.fonts = clean({ count: number(fonts.count), families: textArray(fonts.fonts, 100, 120) });
    }
    const voices = asObject(c.speechVoices);
    if (voices) {
      out.speechVoices = clean({ count: number(voices.count), sample: textArray(voices.sample, 20, 160) });
    }
    const media = asObject(n.media);
    if (media && media.error === undefined) {
      const clientMedia = asObject(c.mediaDevices) || {};
      out.mediaDevices = clean({
        counts: pick(clientMedia.counts, DEVICE_COUNT_KEYS, number),
        labelsVisible: boolean(clientMedia.labelsVisible),
        labels: textArray(media.devices, 40, 200),
      });
    }
    const connection = asObject(c.connection);
    if (connection) {
      out.connection = clean({
        effectiveType: text(connection.effectiveType, 16),
        downlink: number(connection.downlink),
        rtt: number(connection.rtt),
        saveData: boolean(connection.saveData),
        type: text(connection.type, 16),
      });
    }
    return clean(out);
  }

  function buildReport(input) {
    const opts = asObject(input && input.groups) || {};
    const groups = {};
    for (const id of GROUP_IDS) groups[id] = opts[id] === true;
    const selectedGroups = GROUP_IDS.filter((id) => groups[id]);
    const records = Array.isArray(input && input.records) ? input.records : [];
    const report = clean({
      schema: REPORT_SCHEMA,
      kind: selectedGroups.length ? 'diagnostic_share' : 'safe_default',
      exportedAt: exportTime(input && input.exportedAt),
      selectedGroups,
      profile: profileSummary(input && input.profile),
      coverage: {
        client: input && input.client ? 'collected' : 'not_collected',
        network: networkCoverage(input && input.network),
        capture: captureSummary(input && input.capture, records.length),
      },
      client: clientSummary(input && input.client),
      network: networkSummary(input && input.network),
      records: groups.request_records
        ? { selected: true, schema: RECORD_SCHEMA, available: records.length, items: records.map(recordSummary) }
        : { selected: false, available: records.length },
    });
    if (groups.location) report.location = locationGroup(input && input.network);
    if (groups.network_addresses) report.networkAddresses = networkAddressesGroup(input && input.network);
    if (groups.fingerprints) report.fingerprints = fingerprintsGroup(input && input.client, input && input.network);
    if (groups.device_signals) report.deviceSignals = deviceSignalsGroup(input && input.client, input && input.network);
    return report;
  }

  return { REPORT_SCHEMA, RECORD_SCHEMA, GROUP_IDS, buildReport };
});