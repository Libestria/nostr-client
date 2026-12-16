var APP_TITLE = "Libestria Web - Client Nostr";
var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target2, all) => {
  for (var name in all)
    __defProp(target2, name, { get: all[name], enumerable: true });
};

// js/state.js
var state_exports = {};
__export(state_exports, {
  bus: () => bus,
  createStore: () => createStore,
  state: () => state
});
function createStore(initial = {}) {
  const data = { ...initial };
  const subs = /* @__PURE__ */ new Map();
  return {
    get: (key) => data[key],
    set(key, value) {
      if (data[key] === value) return;
      data[key] = value;
      (subs.get(key) || []).forEach((fn) => fn(value));
    },
    on(key, fn) {
      if (!subs.has(key)) subs.set(key, /* @__PURE__ */ new Set());
      subs.get(key).add(fn);
      return () => subs.get(key).delete(fn);
    }
  };
}
var target, bus, state;
var init_state = __esm({
  "js/state.js"() {
    target = new EventTarget();
    bus = {
      on: (name, fn) => target.addEventListener(name, (e) => fn(e.detail)),
      emit: (name, detail) => target.dispatchEvent(new CustomEvent(name, { detail }))
    };
    state = createStore({
      settings: null,
      session: null,
      online: navigator.onLine,
      lists: { status: "idle", pub: null, search: null, dm: null },
      // listes de relais du compte
      listsProgress: { running: false, done: 0, total: 0 },
      signerReady: false,
      // signeur distant reconstruit au démarrage (ou aucun à reconstruire)
      published: null
      // dernier événement publié par l'utilisateur
    });
  }
});

// js/nostr/http.js
async function readJsonLimited(res, max = 1e5) {
  const declared = Number(res.headers?.get?.("content-length"));
  if (Number.isFinite(declared) && declared > max) throw new Error("too-large");
  if (typeof res.text !== "function") return res.json();
  const text2 = await res.text();
  if (text2.length > max) throw new Error("too-large");
  return JSON.parse(text2);
}
var init_http = __esm({
  "js/nostr/http.js"() {
  }
});

// js/relays/relay.js
var relay_exports = {};
__export(relay_exports, {
  Relay: () => Relay
});
var MAX_EVENTS_PER_SEC, MAX_MESSAGE_CHARS, BACKOFF_MAX_MS, countSeq, Relay;
var init_relay = __esm({
  "js/relays/relay.js"() {
    init_http();
    MAX_EVENTS_PER_SEC = 500;
    MAX_MESSAGE_CHARS = 1e6;
    BACKOFF_MAX_MS = 6e4;
    countSeq = 0;
    Relay = class {
      constructor(url, hooks) {
        this.url = url;
        this.hooks = hooks;
        this.read = true;
        this.write = true;
        this.dm = false;
        this.scope = "account";
        this.authenticated = false;
        this.authPending = null;
        this.state = "idle";
        this.latency = null;
        this.error = null;
        this.notice = null;
        this.info = void 0;
        this.stats = { events: 0, invalid: 0, dropped: 0 };
        this.maxSubs = 8;
        this.authChallenge = null;
        this.trace = [];
        this.got = /* @__PURE__ */ new Map();
        this.subs = /* @__PURE__ */ new Map();
        this.pendingOk = /* @__PURE__ */ new Map();
        this.counts = /* @__PURE__ */ new Map();
        this.active = /* @__PURE__ */ new Set();
        this.ws = null;
        this.timer = null;
        this.attempt = 0;
        this.wanted = false;
        this.win = { t: 0, n: 0 };
      }
      connect() {
        this.wanted = true;
        if (!this.ws && !this.timer) this._open();
      }
      close() {
        this.wanted = false;
        clearTimeout(this.timer);
        this.timer = null;
        this._failPending("closed");
        this._failCounts();
        const ws = this.ws;
        this.ws = null;
        this.active.clear();
        try {
          ws?.close();
        } catch {
        }
        this._set("closed");
      }
      reconnectNow() {
        if (!this.wanted || this.ws) return;
        clearTimeout(this.timer);
        this.timer = null;
        this.attempt = 0;
        this._open();
      }
      addSub(sub5) {
        this.subs.set(sub5.id, sub5);
        this._pump();
      }
      removeSub(id) {
        if (this.active.has(id)) this._send(["CLOSE", id]);
        this.active.delete(id);
        this.subs.delete(id);
        this.authTried?.delete(id);
        this._pump();
      }
      _set(state2) {
        this.state = state2;
        this.hooks.onChange();
      }
      _open() {
        this.timer = null;
        this._set("connecting");
        const t0 = performance.now();
        let ws;
        try {
          ws = new WebSocket(this.url);
        } catch {
          this.error = "url";
          this._set("retrying");
          return this._retry();
        }
        this.ws = ws;
        ws.onopen = () => {
          this.latency = Math.round(performance.now() - t0);
          this.authChallenge = null;
          this.authenticated = false;
          this.authTried = null;
          this.attempt = 0;
          this.error = null;
          this.active.clear();
          this._t("connecté");
          this._set("open");
          this._fetchInfo();
          this._pump();
        };
        ws.onmessage = (m) => this._onMessage(m.data);
        ws.onerror = () => {
          this.error = "connexion";
        };
        ws.onclose = () => {
          if (this.ws !== ws) return;
          this.ws = null;
          this.active.clear();
          this._t("connexion fermée");
          this._failPending("closed");
          this._failCounts();
          if (this.wanted) {
            this._set("retrying");
            this._retry();
          } else this._set("closed");
        };
      }
      _retry() {
        if (!this.wanted) return;
        const delay = Math.min(BACKOFF_MAX_MS, 1e3 * 2 ** this.attempt) * (0.5 + Math.random() / 2);
        this.attempt++;
        this.timer = setTimeout(() => this._open(), delay);
        this.timer?.unref?.();
      }
      // Publication : résout { url, ok, message } à la réception du OK du relais (ou après un délai).
      // Si le relais exige une authentification (NIP-42), on s'authentifie puis on réessaie une fois.
      async publish(event, timeout = 8e3) {
        let res = await this._publishOnce(event, timeout);
        if (!res.ok && /^auth-required/i.test(res.message) && await this.authenticate()) res = await this._publishOnce(event, timeout);
        return res;
      }
      _publishOnce(event, timeout) {
        return new Promise((resolve) => {
          if (this.state !== "open") return resolve({ url: this.url, ok: false, message: "not-connected" });
          const timer4 = setTimeout(() => {
            this.pendingOk.delete(event.id);
            resolve({ url: this.url, ok: false, message: "timeout" });
          }, timeout);
          timer4?.unref?.();
          this.pendingOk.set(event.id, (ok, message) => {
            clearTimeout(timer4);
            resolve({ url: this.url, ok, message });
          });
          this._send(["EVENT", event]);
        });
      }
      // NIP-42 : à la demande seulement (le relais a répondu « auth-required »), jamais à la connexion.
      authenticate() {
        if (this.authenticated) return Promise.resolve(true);
        this.authPending ||= (async () => {
          const challenge = this.authChallenge;
          if (!this.hooks.sign || typeof challenge !== "string" || !challenge || this.state !== "open") return false;
          let signed;
          try {
            signed = await this.hooks.sign({ kind: 22242, created_at: Math.floor(Date.now() / 1e3), tags: [["relay", this.url], ["challenge", challenge]], content: "" });
          } catch {
            return false;
          }
          if (!signed?.id) return false;
          const ok = await new Promise((resolve) => {
            const timer4 = setTimeout(() => {
              this.pendingOk.delete(signed.id);
              resolve(false);
            }, 8e3);
            timer4?.unref?.();
            this.pendingOk.set(signed.id, (accepted) => {
              clearTimeout(timer4);
              resolve(accepted);
            });
            this._send(["AUTH", signed]);
          });
          this.authenticated = ok;
          return ok;
        })().finally(() => {
          this.authPending = null;
        });
        return this.authPending;
      }
      _failPending(message) {
        for (const [id, cb] of this.pendingOk) {
          this.pendingOk.delete(id);
          cb(false, message);
        }
      }
      _failCounts() {
        for (const cb of [...this.counts.values()]) cb(null);
      }
      // NIP-45 : nombre d'événements correspondant aux filtres, ou null (relais sans COUNT, refus, délai dépassé).
      count(filters, timeout = 4e3) {
        return new Promise((resolve) => {
          if (this.state !== "open") return resolve(null);
          const id = `c${(++countSeq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
          const timer4 = setTimeout(() => done3(null), timeout);
          const done3 = (n) => {
            clearTimeout(timer4);
            this.counts.delete(id);
            resolve(n);
          };
          this.counts.set(id, done3);
          this._send(["COUNT", id, ...filters]);
        });
      }
      _t(text2) {
        const d = /* @__PURE__ */ new Date();
        this.trace.push(`${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")} ${String(text2).slice(0, 90)}`);
        if (this.trace.length > 16) this.trace.shift();
      }
      _send(msg) {
        if (msg[0] === "REQ") {
          const f = msg[2] ?? {};
          this._t(`REQ ${msg[1]} k${(f.kinds ?? []).join(",")}${f.until ? " until" : ""}${f.since ? " since" : ""}`);
        } else if (msg[0] === "AUTH") this._t("AUTH envoyé");
        if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg));
      }
      _pump() {
        if (this.state !== "open") return;
        for (const sub5 of this.subs.values()) {
          if (this.active.size >= this.maxSubs) break;
          if (!this.active.has(sub5.id)) {
            this._send(["REQ", sub5.id, ...sub5.relayFilters?.get(this.url) ?? sub5.filters]);
            this.active.add(sub5.id);
          }
        }
      }
      _onMessage(raw) {
        if (typeof raw !== "string" || raw.length > MAX_MESSAGE_CHARS) {
          this.stats.dropped++;
          return;
        }
        let msg;
        try {
          msg = JSON.parse(raw);
        } catch {
          return;
        }
        if (!Array.isArray(msg)) return;
        switch (msg[0]) {
          case "EVENT": {
            const now2 = Date.now();
            if (now2 - this.win.t > 1e3) this.win = { t: now2, n: 0 };
            if (++this.win.n > MAX_EVENTS_PER_SEC) {
              this.stats.dropped++;
              return;
            }
            const sub5 = this.subs.get(msg[1]);
            this.got.set(msg[1], (this.got.get(msg[1]) ?? 0) + 1);
            if (sub5) this.hooks.onEvent(this, sub5, msg[2]);
            break;
          }
          case "EOSE":
            this._t(`EOSE ${msg[1]} ${this.got.get(msg[1]) ?? 0} evt`);
            this.got.delete(msg[1]);
            this.subs.get(msg[1])?.markEose(this.url);
            break;
          case "COUNT": {
            const cb = this.counts.get(msg[1]);
            const n = msg[2]?.count;
            if (cb) cb(Number.isSafeInteger(n) && n >= 0 ? n : null);
            break;
          }
          case "CLOSED": {
            if (this.counts.has(msg[1])) {
              this.counts.get(msg[1])(null);
              break;
            }
            const sub5 = this.subs.get(msg[1]);
            this._t(`CLOSED ${msg[1]} ${String(msg[2] ?? "").slice(0, 50)}`);
            this.got.delete(msg[1]);
            this.active.delete(msg[1]);
            this.notice = String(msg[2] ?? "").slice(0, 200);
            if (sub5 && /^auth-required/i.test(this.notice) && !this.authTried?.has(msg[1])) {
              (this.authTried ||= /* @__PURE__ */ new Set()).add(msg[1]);
              this.authenticate().then((ok) => {
                if (ok) this._pump();
                else {
                  this.hooks.onClosed?.(this, sub5, this.notice);
                  this.hooks.onChange();
                }
              });
              break;
            }
            if (sub5) this.hooks.onClosed?.(this, sub5, this.notice);
            this.hooks.onChange();
            break;
          }
          case "OK": {
            this._t(`OK ${msg[2] === true ? "oui" : "non"} ${String(msg[3] ?? "").slice(0, 40)}`);
            const cb = this.pendingOk.get(msg[1]);
            if (cb) {
              this.pendingOk.delete(msg[1]);
              cb(msg[2] === true, String(msg[3] ?? "").slice(0, 200));
            }
            break;
          }
          case "NOTICE":
            this.notice = String(msg[1] ?? "").slice(0, 200);
            this.hooks.onChange();
            break;
          case "AUTH":
            this._t("AUTH défi reçu");
            this.authChallenge = typeof msg[1] === "string" ? msg[1] : null;
            break;
          default:
            break;
        }
      }
      async _fetchInfo() {
        if (this.info !== void 0) return;
        this.info = null;
        const ctl = new AbortController();
        const timer4 = setTimeout(() => ctl.abort(), 5e3);
        try {
          const res = await fetch(this.url.replace(/^wss:/, "https:"), {
            headers: { Accept: "application/nostr+json" },
            credentials: "omit",
            referrerPolicy: "no-referrer",
            signal: ctl.signal
          });
          if (!res.ok) return;
          const j = await readJsonLimited(res);
          const s = (v) => typeof v === "string" ? v.slice(0, 200) : void 0;
          this.info = {
            name: s(j.name),
            description: s(j.description),
            software: s(j.software),
            nips: Array.isArray(j.supported_nips) ? j.supported_nips.filter(Number.isInteger).slice(0, 200) : void 0
          };
          const ms = j?.limitation?.max_subscriptions;
          if (Number.isInteger(ms) && ms > 0) {
            this.maxSubs = Math.min(10, ms);
            this._pump();
          }
          this.hooks.onChange();
        } catch {
        } finally {
          clearTimeout(timer4);
        }
      }
    };
  }
});

// js/relays/subscription.js
var QUIET_MS, GRACE_MS, Subscription;
var init_subscription = __esm({
  "js/relays/subscription.js"() {
    QUIET_MS = 300;
    GRACE_MS = 3e3;
    Subscription = class {
      constructor({ id, filters, closeOnEose = false, onevent, oneose, onClose, eoseTimeout = 8e3, maxEvents = 1e3, scope = "general", relayFilters = null }) {
        Object.assign(this, { id, filters, closeOnEose, onevent, oneose, onClose, maxEvents, scope, relayFilters });
        this.count = 0;
        this.pending = 0;
        this.eoseWaiting = false;
        this.seen = /* @__PURE__ */ new Set();
        this.relays = /* @__PURE__ */ new Set();
        this.eosed = /* @__PURE__ */ new Set();
        this.closed = false;
        this.eoseFired = false;
        this.timedOut = false;
        this.startedAt = Date.now();
        this.graceTimer = null;
        this.quietTimer = null;
        this.timer = setTimeout(() => {
          this.timedOut = true;
          this._fireEose();
          this._finish();
        }, eoseTimeout);
        this.timer?.unref?.();
      }
      attach(url) {
        this.relays.add(url);
      }
      detach(url) {
        this.relays.delete(url);
        this.eosed.delete(url);
        this._check();
      }
      markEose(url) {
        if (this.relays.has(url)) {
          this.eosed.add(url);
          this._check();
        }
      }
      _check() {
        if (this.relays.size === 0 || this.closed) return;
        if (this.eosed.size >= this.relays.size) {
          this._fireEose();
          this._finish();
          return;
        }
        if (this.eoseFired) return;
        if (!this.graceTimer && this.eosed.size >= 1) {
          this.graceTimer = setTimeout(() => this._fireEose(), GRACE_MS);
          this.graceTimer?.unref?.();
        }
        if (this.eosed.size >= Math.ceil(this.relays.size / 2)) this._quiet();
      }
      _quiet() {
        clearTimeout(this.quietTimer);
        this.quietTimer = setTimeout(() => this._fireEose(), QUIET_MS);
        this.quietTimer?.unref?.();
      }
      touch() {
        if (this.quietTimer && !this.eoseFired) this._quiet();
      }
      // un événement vient d'être livré : le calme repart
      _fireEose() {
        if (this.eoseFired || this.closed) return;
        if (this.pending > 0) {
          this.eoseWaiting = true;
          return;
        }
        this.eoseFired = true;
        clearTimeout(this.graceTimer);
        clearTimeout(this.quietTimer);
        this.oneose?.();
        this._finish();
      }
      // fermeture (closeOnEose) : quand tous les relais ont répondu, ou à l'échéance générale ; sinon les relais en retard restent écoutés
      _finish() {
        if (this.closeOnEose && this.eoseFired && !this.closed && this.pending === 0 && (this.timedOut || this.relays.size > 0 && this.eosed.size >= this.relays.size)) this.close();
      }
      settle() {
        if (this.eoseWaiting && this.pending === 0) {
          this.eoseWaiting = false;
          this._fireEose();
          this._finish();
        } else if (this.pending === 0) this._finish();
      }
      close() {
        if (this.closed) return;
        this.closed = true;
        clearTimeout(this.timer);
        clearTimeout(this.graceTimer);
        clearTimeout(this.quietTimer);
        this.onClose?.(this);
      }
    };
  }
});

// js/nostr/relayurl.js
var relayurl_exports = {};
__export(relayurl_exports, {
  isPrivateIPv4: () => isPrivateIPv4,
  normalizeRelayUrl: () => normalizeRelayUrl
});
function isPrivateIPv4(h) {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 0 || a === 10 || a === 127 || a === 169 && b === 254 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 100 && b >= 64 && b <= 127 || a >= 224;
}
function normalizeRelayUrl(input) {
  let u;
  try {
    u = new URL(String(input).trim());
  } catch {
    return null;
  }
  if (u.protocol !== "wss:" || u.username || u.password || u.hash) return null;
  const h = u.hostname.toLowerCase();
  if (h.startsWith("[") || !h.includes(".") || isPrivateIPv4(h)) return null;
  if (/\.(local|localhost|internal|lan|home|intranet)$/.test(h)) return null;
  const path = u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "");
  const out = `wss://${u.host.toLowerCase()}${path}${u.search}`;
  return out.length <= 200 ? out : null;
}
var init_relayurl = __esm({
  "js/nostr/relayurl.js"() {
  }
});

// js/nostr/events.js
var events_exports = {};
__export(events_exports, {
  MAX_FUTURE_SECONDS: () => MAX_FUTURE_SECONDS,
  eventKey: () => eventKey,
  isAddressable: () => isAddressable,
  isReplaceable: () => isReplaceable,
  isTooFarInFuture: () => isTooFarInFuture,
  isValidShape: () => isValidShape,
  matchesAny: () => matchesAny,
  matchesFilter: () => matchesFilter,
  matchesTemplate: () => matchesTemplate,
  replaceKey: () => replaceKey
});
function isValidShape(e) {
  if (!e || typeof e !== "object" || Array.isArray(e)) return false;
  if (!isStr(e.id) || !HEX64.test(e.id) || !isStr(e.pubkey) || !HEX64.test(e.pubkey) || !isStr(e.sig) || !HEX128.test(e.sig)) return false;
  if (!Number.isInteger(e.created_at) || e.created_at < 0) return false;
  if (!Number.isInteger(e.kind) || e.kind < 0 || e.kind > 65535) return false;
  if (!isStr(e.content) || e.content.length > 2e5) return false;
  if (!Array.isArray(e.tags) || e.tags.length > 3e3) return false;
  for (const tag of e.tags) {
    if (!Array.isArray(tag) || tag.length > 64) return false;
    for (const v of tag) if (!isStr(v) || v.length > 8192) return false;
  }
  return true;
}
function matchesFilter(e, f) {
  if (f.ids && !f.ids.some((p) => e.id.startsWith(p))) return false;
  if (f.authors && !f.authors.some((p) => e.pubkey.startsWith(p))) return false;
  if (f.kinds && !f.kinds.includes(e.kind)) return false;
  if (f.since !== void 0 && e.created_at < f.since) return false;
  if (f.until !== void 0 && e.created_at > f.until) return false;
  for (const [k, vals] of Object.entries(f)) {
    if (k.length === 2 && k[0] === "#" && Array.isArray(vals)) {
      if (!e.tags.some((tag) => tag[0] === k[1] && vals.includes(tag[1]))) return false;
    }
  }
  return true;
}
function replaceKey(e) {
  if (isReplaceable(e.kind)) return `${e.kind}:${e.pubkey}:`;
  if (isAddressable(e.kind)) return `${e.kind}:${e.pubkey}:${e.tags.find((t2) => t2[0] === "d")?.[1] ?? ""}`;
  return null;
}
function matchesTemplate(ev, tpl, pubkey) {
  return !!ev && ev.pubkey === pubkey && ev.kind === tpl.kind && ev.content === tpl.content && JSON.stringify(ev.tags) === JSON.stringify(tpl.tags);
}
var HEX64, HEX128, MAX_FUTURE_SECONDS, isStr, isTooFarInFuture, eventKey, matchesAny, isReplaceable, isAddressable;
var init_events = __esm({
  "js/nostr/events.js"() {
    HEX64 = /^[0-9a-f]{64}$/;
    HEX128 = /^[0-9a-f]{128}$/;
    MAX_FUTURE_SECONDS = 900;
    isStr = (v) => typeof v === "string";
    isTooFarInFuture = (e, now2 = Math.floor(Date.now() / 1e3)) => e.created_at > now2 + MAX_FUTURE_SECONDS;
    eventKey = (e) => e.id + e.sig;
    matchesAny = (e, filters) => filters.some((f) => matchesFilter(e, f));
    isReplaceable = (k) => k === 0 || k === 3 || k >= 1e4 && k < 2e4;
    isAddressable = (k) => k >= 3e4 && k < 4e4;
  }
});

// js/relays/seen.js
var seen_exports = {};
__export(seen_exports, {
  noteSeen: () => noteSeen,
  seenOn: () => seenOn
});
function noteSeen(id, url) {
  if (typeof id !== "string" || typeof url !== "string") return;
  let set2 = seen.get(id);
  if (!set2) {
    if (seen.size >= MAX) seen.delete(seen.keys().next().value);
    set2 = /* @__PURE__ */ new Set();
    seen.set(id, set2);
  }
  set2.add(url);
}
var seen, MAX, seenOn;
var init_seen = __esm({
  "js/relays/seen.js"() {
    seen = /* @__PURE__ */ new Map();
    MAX = 3e3;
    seenOn = (id) => [...seen.get(id) ?? []];
  }
});

// js/nostr/verifier.js
var verifier_exports = {};
__export(verifier_exports, {
  verifyEvent: () => verifyEvent
});
async function mainVerify(event) {
  try {
    lib ||= await import("./vendor/nostr-tools-2.26.0.bundle.js");
    return typeof lib.verifyEvent === "function" && lib.verifyEvent(event) === true;
  } catch {
    return false;
  }
}
function start() {
  try {
    worker = new Worker(new URL("./verify-worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => {
      const p = pending.get(data.id);
      if (p) {
        pending.delete(data.id);
        p.resolve(data.ok === true);
      }
    };
    worker.onerror = () => {
      mode = "main";
      worker?.terminate();
      worker = null;
      for (const [id, p] of pending) {
        pending.delete(id);
        mainVerify(p.event).then(p.resolve);
      }
    };
    mode = "worker";
  } catch {
    mode = "main";
  }
}
function verifyEvent(event) {
  if (mode === "init") start();
  if (mode === "main") return mainVerify(event);
  return new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, { resolve, event });
    worker.postMessage({ id, event });
  });
}
var worker, mode, seq, lib, pending;
var init_verifier = __esm({
  "js/nostr/verifier.js"() {
    worker = null;
    mode = "init";
    seq = 0;
    lib = null;
    pending = /* @__PURE__ */ new Map();
  }
});

// js/relays/pool.js
var pool_exports = {};
__export(pool_exports, {
  Pool: () => Pool,
  pool: () => pool
});
var VERIFIED_MAX, LIMIT_DEFAULT, LIMIT_MAX, MAX_IN_FLIGHT, MAX_OUTBOX_RELAYS, MUTE_MS, MUTE_MIN_AGE_MS, OUTBOX_GRACE_MS, counter, Pool, pool;
var init_pool = __esm({
  "js/relays/pool.js"() {
    init_relay();
    init_subscription();
    init_relayurl();
    init_events();
    init_seen();
    VERIFIED_MAX = 5e3;
    LIMIT_DEFAULT = 100;
    LIMIT_MAX = 500;
    MAX_IN_FLIGHT = 300;
    MAX_OUTBOX_RELAYS = 24;
    MUTE_MS = 30 * 60 * 1e3;
    MUTE_MIN_AGE_MS = 3e3;
    OUTBOX_GRACE_MS = 2e4;
    counter = 0;
    Pool = class {
      constructor({ verify } = {}) {
        this.verify = verify ?? ((ev) => Promise.resolve().then(() => (init_verifier(), verifier_exports)).then((m) => m.verifyEvent(ev)));
        this.signer = null;
        this.onVerified = null;
        this.relays = /* @__PURE__ */ new Map();
        this.subs = /* @__PURE__ */ new Map();
        this.listeners = /* @__PURE__ */ new Set();
        this.verified = /* @__PURE__ */ new Set();
        this.muted = /* @__PURE__ */ new Map();
        this.inFlight = 0;
        this.emitTimer = null;
        this.hooks = {
          onChange: () => this._emit(),
          onEvent: (relay, sub5, ev) => this._onEvent(relay, sub5, ev),
          onClosed: (relay, sub5, notice) => {
            if (notice) (sub5.failed ||= /* @__PURE__ */ new Set()).add(relay.url);
            sub5.markEose(relay.url);
          },
          sign: (tpl) => this.signer ? this.signer(tpl) : null
        };
      }
      // Relais du compte : { url, read, write, dm }. Les relais « dm » restent connectés en arrière-plan
      // mais ne reçoivent que les abonnements de messagerie (scope « dm »).
      setRelays(list) {
        const wanted = /* @__PURE__ */ new Map();
        for (const r of Array.isArray(list) ? list : []) {
          const url = normalizeRelayUrl(r?.url);
          if (!url) continue;
          const cur = wanted.get(url);
          const flags = { read: r.read === true || r.read !== false && r.dm !== true, write: r.write === true || r.write !== false && r.dm !== true, dm: r.dm === true };
          wanted.set(url, cur ? { read: cur.read || flags.read, write: cur.write || flags.write, dm: cur.dm || flags.dm } : flags);
        }
        for (const [url, relay] of [...this.relays]) {
          if (relay.scope === "account" && !wanted.has(url)) {
            this._detachAll(relay);
            relay.close();
            this.relays.delete(url);
          }
        }
        for (const [url, flags] of wanted) {
          let relay = this.relays.get(url);
          if (!relay) {
            relay = new Relay(url, this.hooks);
            this.relays.set(url, relay);
          }
          relay.scope = "account";
          Object.assign(relay, flags);
          this._sync(relay);
          relay.connect();
        }
        this._emit();
      }
      // Relais temporaires pour le modèle outbox : lecture seule, fermés peu après leur dernier abonnement.
      _ensureOutbox(urls) {
        for (const raw of urls) {
          const url = normalizeRelayUrl(raw);
          if (!url || this.relays.has(url)) continue;
          if ([...this.relays.values()].filter((r) => r.scope === "outbox").length >= MAX_OUTBOX_RELAYS) break;
          const relay = new Relay(url, this.hooks);
          relay.scope = "outbox";
          relay.read = true;
          relay.write = false;
          this.relays.set(url, relay);
          relay.connect();
        }
      }
      _gcOutbox() {
        setTimeout(() => {
          for (const [url, relay] of [...this.relays]) {
            if (relay.scope === "outbox" && relay.subs.size === 0) {
              relay.close();
              this.relays.delete(url);
            }
          }
          this._emit();
        }, OUTBOX_GRACE_MS).unref?.();
      }
      // Un abonnement doit-il être envoyé à ce relais ?
      _wants(relay, sub5) {
        if (sub5.relayFilters) return sub5.relayFilters.has(relay.url);
        if (sub5.scope === "dm") return relay.dm;
        if (sub5.scope === "write") return relay.write && relay.scope === "account";
        return relay.read && relay.scope === "account";
      }
      _sync(relay) {
        for (const s of this.subs.values()) {
          const want = this._wants(relay, s), has = s.relays.has(relay.url);
          if (want && !has) {
            relay.addSub(s);
            s.attach(relay.url);
          } else if (!want && has) {
            relay.removeSub(s.id);
            s.detach(relay.url);
          }
        }
      }
      // scope : 'general' (relais de lecture du compte) | 'write' (relais d'écriture : listes personnelles) | 'dm' (relais de messagerie).
      // relayFilters : Map(url → filtres) pour le modèle outbox ; seuls ces relais reçoivent la demande.
      subscribe(filters, { closeOnEose = false, onevent, oneose, maxEvents, scope = "general", relayFilters = null } = {}) {
        const clean3 = (arr) => (Array.isArray(arr) ? arr : [arr]).slice(0, 10).map((f) => ({
          ...f,
          limit: Math.min(Number.isInteger(f.limit) && f.limit > 0 ? f.limit : LIMIT_DEFAULT, LIMIT_MAX)
        }));
        const list = clean3(filters);
        let perRelay = null;
        if (relayFilters) {
          perRelay = /* @__PURE__ */ new Map();
          for (const [url, f] of relayFilters) {
            const u = normalizeRelayUrl(url);
            if (u && f?.length && !this.isMuted(u)) perRelay.set(u, clean3(f));
          }
          this._ensureOutbox([...perRelay.keys()]);
          for (const url of [...perRelay.keys()]) if (!this.relays.has(url)) perRelay.delete(url);
        }
        const sub5 = new Subscription({
          id: `s${(++counter).toString(36)}${Math.random().toString(36).slice(2, 6)}`,
          filters: list,
          closeOnEose,
          onevent,
          oneose,
          maxEvents,
          scope,
          relayFilters: perRelay,
          onClose: (s) => this._remove(s)
        });
        this.subs.set(sub5.id, sub5);
        if (perRelay && perRelay.size === 0) setTimeout(() => {
          sub5.timedOut = true;
          sub5._fireEose();
          sub5._finish();
        }, 0);
        for (const relay of this.relays.values()) if (this._wants(relay, sub5)) {
          relay.addSub(sub5);
          sub5.attach(relay.url);
        }
        return sub5;
      }
      status() {
        return [...this.relays.values()].map((r) => ({
          url: r.url,
          state: r.state,
          latency: r.latency,
          error: r.error,
          notice: r.notice,
          read: r.read,
          write: r.write,
          dm: r.dm,
          scope: r.scope,
          authenticated: r.authenticated,
          trace: r.trace.slice(),
          name: r.info?.name,
          events: r.stats.events,
          invalid: r.stats.invalid,
          dropped: r.stats.dropped,
          subs: r.active.size
        }));
      }
      onChange(fn) {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
      }
      // NIP-45 : nombre d'événements correspondant aux filtres, d'après les relais de lecture connectés qui gèrent COUNT.
      // Plus grande valeur reçue (un relais ne voit qu'une partie du réseau) ; null si aucun relais n'a répondu.
      async count(filters, { timeout = 4e3 } = {}) {
        const list = (Array.isArray(filters) ? filters : [filters]).slice(0, 10);
        const targets3 = [...this.relays.values()].filter((r) => r.state === "open" && r.read && r.scope === "account" && (!Array.isArray(r.info?.nips) || r.info.nips.includes(45)));
        const res = (await Promise.all(targets3.map((r) => r.count(list, timeout)))).filter((n) => n != null);
        return res.length ? Math.max(...res) : null;
      }
      // Publie sur les relais d'écriture connectés : [{ url, ok, message }]
      publish(event) {
        const targets3 = [...this.relays.values()].filter((r) => r.write && r.scope === "account" && r.state === "open");
        return Promise.all(targets3.map((r) => r.publish(event)));
      }
      // Publie sur les relais de messagerie du compte (connectés en arrière-plan) : [{ url, ok, message }]
      publishDm(event) {
        const targets3 = [...this.relays.values()].filter((r) => r.dm && r.scope === "account" && r.state === "open");
        return Promise.all(targets3.map((r) => r.publish(event)));
      }
      reconnectAll() {
        for (const r of this.relays.values()) r.reconnectNow();
      }
      closeAll() {
        for (const s of [...this.subs.values()]) s.close();
        for (const r of this.relays.values()) r.close();
        this.relays.clear();
      }
      _attachAll(relay) {
        for (const s of this.subs.values()) {
          relay.addSub(s);
          s.attach(relay.url);
        }
      }
      _detachAll(relay) {
        for (const s of this.subs.values()) {
          relay.removeSub(s.id);
          s.detach(relay.url);
        }
      }
      // Relais temporaire (outbox) qui n'a jamais répondu pendant une requête arrivée à son terme : ignoré pendant MUTE_MS.
      isMuted(url) {
        const until = this.muted.get(url);
        if (until === void 0) return false;
        if (Date.now() < until) return true;
        this.muted.delete(url);
        return false;
      }
      _noteSilent(sub5) {
        if (!sub5.relayFilters || !(sub5.eoseFired || sub5.timedOut) || Date.now() - sub5.startedAt < MUTE_MIN_AGE_MS) return;
        for (const url of sub5.relays) {
          const relay = this.relays.get(url);
          if (relay?.scope === "outbox" && !sub5.eosed.has(url) && relay.state !== "open") this.muted.set(url, Date.now() + MUTE_MS);
        }
      }
      _remove(sub5) {
        this._noteSilent(sub5);
        this.subs.delete(sub5.id);
        for (const r of this.relays.values()) r.removeSub(sub5.id);
        if (sub5.relayFilters) this._gcOutbox();
      }
      _emit() {
        if (this.emitTimer) return;
        this.emitTimer = setTimeout(() => {
          this.emitTimer = null;
          this.listeners.forEach((fn) => fn());
        }, 100);
        this.emitTimer?.unref?.();
      }
      _remember(key) {
        this.verified.add(key);
        if (this.verified.size > VERIFIED_MAX) this.verified.delete(this.verified.values().next().value);
      }
      _onEvent(relay, sub5, ev) {
        relay.stats.events++;
        if (!isValidShape(ev) || isTooFarInFuture(ev) || !matchesAny(ev, sub5.relayFilters?.get(relay.url) ?? sub5.filters)) {
          relay.stats.invalid++;
          return;
        }
        noteSeen(ev.id, relay.url);
        const key = eventKey(ev);
        if (sub5.seen.has(key)) return;
        sub5.seen.add(key);
        const deliver = () => {
          if (sub5.closed) return;
          sub5.onevent?.(ev, relay.url);
          sub5.touch();
          if (++sub5.count >= sub5.maxEvents) sub5.close();
        };
        if (this.verified.has(key)) return deliver();
        if (this.inFlight >= MAX_IN_FLIGHT) {
          relay.stats.dropped++;
          sub5.seen.delete(key);
          return;
        }
        this.inFlight++;
        sub5.pending++;
        Promise.resolve(this.verify(ev)).then((ok) => {
          if (!ok) {
            relay.stats.invalid++;
            this._emit();
            return;
          }
          if (!this.verified.has(key)) {
            this._remember(key);
            try {
              this.onVerified?.(ev);
            } catch {
            }
          }
          deliver();
        }).catch(() => {
          relay.stats.invalid++;
        }).finally(() => {
          this.inFlight--;
          sub5.pending--;
          sub5.settle();
        });
      }
    };
    pool = new Pool();
  }
});

// js/storage/db.js
function open() {
  dbPromise ||= new Promise((resolve, reject) => {
    const r = indexedDB.open("nostr-client", 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains("events")) {
        const ev = db.createObjectStore("events", { keyPath: "id" });
        ev.createIndex("kind", "kind");
        ev.createIndex("pubkey", "pubkey");
        ev.createIndex("created_at", "created_at");
      }
      if (!db.objectStoreNames.contains("replaceable")) db.createObjectStore("replaceable", { keyPath: "key" });
      if (!db.objectStoreNames.contains("dms")) {
        const dm = db.createObjectStore("dms", { keyPath: "id" });
        dm.createIndex("me", "me");
        dm.createIndex("conv", "conv");
      }
      if (!db.objectStoreNames.contains("dmseen")) db.createObjectStore("dmseen", { keyPath: "id" });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbPromise;
}
var pend = /* @__PURE__ */ new Map(), pendWaiters = [], pendTimer = null, pendChain = Promise.resolve();
var PEND_DELAY = 200, PEND_MAX = 50;
function putEvent(ev) {
  const key = replaceKey(ev);
  const k = key || ev.id;
  const cur = pend.get(k);
  if (!cur || key && (ev.created_at > cur.created_at || ev.created_at === cur.created_at && ev.id < cur.id)) pend.set(k, ev);
  const p = new Promise((resolve) => pendWaiters.push(resolve));
  if (pend.size >= PEND_MAX) flushPending();
  else pendTimer ||= setTimeout(flushPending, PEND_DELAY);
  return p;
}
function flushPending() {
  if (pendTimer) {
    clearTimeout(pendTimer);
    pendTimer = null;
  }
  if (!pend.size) return pendChain;
  const batch = [...pend.values()];
  const waiters = pendWaiters;
  pend = /* @__PURE__ */ new Map();
  pendWaiters = [];
  pendChain = pendChain.then(() => writeBatch(batch)).then((ok) => {
    waiters.forEach((r) => r(ok));
  });
  return pendChain;
}
function ready() {
  return flushPending().then(open);
}
function writeBatch(batch) {
  return open().then((db) => new Promise((resolve) => {
    const tx = db.transaction(["events", "replaceable"], "readwrite");
    const events = tx.objectStore("events");
    const rep = tx.objectStore("replaceable");
    for (const ev of batch) {
      const key = replaceKey(ev);
      if (!key) {
        events.put(ev);
        continue;
      }
      const get2 = rep.get(key);
      get2.onsuccess = () => {
        const cur = get2.result;
        if (cur && (cur.created_at > ev.created_at || cur.created_at === ev.created_at && cur.id <= ev.id)) return;
        if (cur) events.delete(cur.id);
        rep.put({ key, id: ev.id, created_at: ev.created_at });
        events.put(ev);
      };
    }
    tx.oncomplete = () => resolve(true);
    tx.onerror = tx.onabort = () => resolve(false);
  })).catch(() => false);
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushPending();
  });
  window.addEventListener("pagehide", () => {
    flushPending();
  });
}
function getReplaceable(kind2, pubkey, d = "") {
  return ready().then((db) => new Promise((resolve) => {
    const tx = db.transaction(["events", "replaceable"]);
    const g = tx.objectStore("replaceable").get(`${kind2}:${pubkey}:${d}`);
    g.onerror = () => resolve(null);
    g.onsuccess = () => {
      if (!g.result) return resolve(null);
      const e = tx.objectStore("events").get(g.result.id);
      e.onsuccess = () => resolve(e.result ?? null);
      e.onerror = () => resolve(null);
    };
  })).catch(() => null);
}
function latest({ kinds, limit = 30, until } = {}) {
  return ready().then((db) => new Promise((resolve) => {
    const out = [];
    const range2 = until === void 0 ? null : IDBKeyRange.upperBound(until);
    const req = db.transaction("events").objectStore("events").index("created_at").openCursor(range2, "prev");
    req.onsuccess = () => {
      const c = req.result;
      if (!c || out.length >= limit) return resolve(out);
      if (!kinds || kinds.includes(c.value.kind)) out.push(c.value);
      c.continue();
    };
    req.onerror = () => resolve(out);
  })).catch(() => []);
}
function prune(max = 3e3) {
  return ready().then((db) => new Promise((resolve) => {
    const store = db.transaction("events", "readwrite").objectStore("events");
    const count = store.count();
    count.onsuccess = () => {
      let excess = count.result - max;
      if (excess <= 0) return resolve(0);
      const cur = store.index("created_at").openCursor();
      cur.onsuccess = () => {
        const c = cur.result;
        if (!c || excess <= 0) return resolve(0);
        if (!isReplaceable(c.value.kind) && !isAddressable(c.value.kind)) {
          c.delete();
          excess--;
        }
        c.continue();
      };
    };
    count.onerror = () => resolve(0);
  })).catch(() => 0);
}
function deleteEvent(id) {
  return ready().then((db) => new Promise((resolve) => {
    const tx = db.transaction("events", "readwrite");
    tx.objectStore("events").delete(id);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
  })).catch(() => false);
}
function getEvent(id) {
  return ready().then((db) => new Promise((resolve) => {
    const req = db.transaction("events").objectStore("events").get(id);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => resolve(null);
  })).catch(() => null);
}
function listDms(me3) {
  return open().then((db) => new Promise((resolve) => {
    const req = db.transaction("dms").objectStore("dms").index("me").getAll(me3);
    req.onsuccess = () => resolve((req.result ?? []).sort((a, b) => b.created_at - a.created_at));
    req.onerror = () => resolve([]);
  })).catch(() => []);
}
function clearDms() {
  return open().then((db) => new Promise((resolve) => {
    const tx = db.transaction(["dms", "dmseen"], "readwrite");
    tx.objectStore("dms").clear();
    tx.objectStore("dmseen").clear();
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
  })).catch(() => false);
}
var dbPromise, idb, putDm, markDmSeen, isDmSeen;
var init_db = __esm({
  "js/storage/db.js"() {
    init_events();
    dbPromise = null;
    idb = (store, mode2, fn) => open().then((db) => new Promise((resolve) => {
      const tx = db.transaction(store, mode2);
      let out;
      try {
        out = fn(tx.objectStore(store));
      } catch {
        resolve(null);
        return;
      }
      tx.oncomplete = () => resolve(typeof IDBRequest !== "undefined" && out instanceof IDBRequest ? out.result : true);
      tx.onerror = () => resolve(null);
    })).catch(() => null);
    putDm = (rec) => idb("dms", "readwrite", (s) => s.put(rec));
    markDmSeen = (id) => idb("dmseen", "readwrite", (s) => s.put({ id }));
    isDmSeen = (id) => idb("dmseen", "readonly", (s) => s.get(id)).then((r) => !!r);
  }
});

// js/nostr/relaylists.js
var relaylists_exports = {};
__export(relaylists_exports, {
  LISTS: () => LISTS,
  LIST_KEYS: () => LIST_KEYS,
  MAX_LIST_RELAYS: () => MAX_LIST_RELAYS,
  creationTemplate: () => creationTemplate,
  latestEvent: () => latestEvent,
  listTemplate: () => listTemplate,
  relaysFromEvent: () => relaysFromEvent,
  tagUrls: () => tagUrls
});
function relaysFromEvent(event, key) {
  const def = LISTS[key];
  if (!def || !event || event.kind !== def.kind || !Array.isArray(event.tags)) return [];
  const byUrl = /* @__PURE__ */ new Map();
  for (const tag of event.tags) {
    if (!Array.isArray(tag) || tag[0] !== def.tag) continue;
    const url = normalizeRelayUrl(tag[1]);
    if (!url) continue;
    let read3 = true, write2 = true;
    if (def.rw && tag[2] === "read") write2 = false;
    else if (def.rw && tag[2] === "write") read3 = false;
    const cur = byUrl.get(url);
    if (cur) {
      cur.read ||= read3;
      cur.write ||= write2;
    } else if (byUrl.size < MAX_LIST_RELAYS) byUrl.set(url, { url, read: read3, write: write2 });
  }
  return [...byUrl.values()];
}
function latestEvent(events, kind2) {
  let best = null;
  for (const ev of events) {
    if (ev?.kind !== kind2) continue;
    if (!best || ev.created_at > best.created_at || ev.created_at === best.created_at && ev.id < best.id) best = ev;
  }
  return best;
}
function tagUrls(event, key) {
  const def = LISTS[key];
  if (!def || !event || event.kind !== def.kind || !Array.isArray(event.tags)) return [];
  const out = /* @__PURE__ */ new Set();
  for (const tag of event.tags) {
    if (!Array.isArray(tag) || tag[0] !== def.tag) continue;
    const url = normalizeRelayUrl(tag[1]);
    if (url) out.add(url);
  }
  return [...out];
}
function listTemplate(key, event, op, now2 = Math.floor(Date.now() / 1e3)) {
  const def = LISTS[key];
  const url = normalizeRelayUrl(op?.url);
  if (!def) throw new Error("INVALID_LIST");
  if (!url) throw new Error("INVALID_URL");
  const base = event && event.kind === def.kind && Array.isArray(event.tags) ? event : null;
  const current2 = relaysFromEvent(base, key);
  const has = tagUrls(base, key).includes(url);
  const read3 = def.rw ? op.read !== false : true;
  const write2 = def.rw ? op.write !== false : true;
  if (op.type !== "remove" && !read3 && !write2) throw new Error("INVALID_ROLE");
  let tags = (base?.tags ?? []).map((tg) => Array.isArray(tg) ? [...tg] : tg);
  const isMine = (tg) => Array.isArray(tg) && tg[0] === def.tag && normalizeRelayUrl(tg[1]) === url;
  if (op.type === "add") {
    if (has) throw new Error("DUPLICATE");
    if (current2.length >= MAX_LIST_RELAYS) throw new Error("MAX");
    tags.push(makeTag(key, url, read3, write2));
  } else if (op.type === "remove") {
    if (!has) throw new Error("NOT_FOUND");
    if (key === "pub" && tagUrls(base, key).length <= 1) throw new Error("LAST");
    tags = tags.filter((tg) => !isMine(tg));
  } else if (op.type === "role") {
    if (!has || !def.rw) throw new Error("NOT_FOUND");
    let done3 = false;
    tags = tags.flatMap((tg) => {
      if (!isMine(tg)) return [tg];
      if (done3) return [];
      done3 = true;
      return [makeTag(key, url, read3, write2)];
    });
  } else throw new Error("INVALID_OP");
  return {
    kind: def.kind,
    created_at: Math.max(now2, (base?.created_at ?? 0) + 1),
    tags,
    content: typeof base?.content === "string" ? base.content : ""
  };
}
function creationTemplate(key, urls, now2 = Math.floor(Date.now() / 1e3)) {
  const def = LISTS[key];
  if (!def) throw new Error("INVALID_LIST");
  const clean3 = [...new Set((urls ?? []).map(normalizeRelayUrl).filter(Boolean))].slice(0, MAX_LIST_RELAYS);
  if (!clean3.length) throw new Error("EMPTY");
  return { kind: def.kind, created_at: now2, tags: clean3.map((u) => makeTag(key, u, true, true)), content: "" };
}
var LISTS, LIST_KEYS, MAX_LIST_RELAYS, makeTag;
var init_relaylists = __esm({
  "js/nostr/relaylists.js"() {
    init_relayurl();
    LISTS = Object.freeze({
      pub: Object.freeze({ kind: 10002, tag: "r", rw: true }),
      search: Object.freeze({ kind: 10007, tag: "relay", rw: false }),
      dm: Object.freeze({ kind: 10050, tag: "relay", rw: false })
    });
    LIST_KEYS = Object.keys(LISTS);
    MAX_LIST_RELAYS = 12;
    makeTag = (key, url, read3, write2) => {
      const def = LISTS[key];
      if (!def.rw || read3 && write2) return [def.tag, url];
      return [def.tag, url, read3 ? "read" : "write"];
    };
  }
});

// js/relays/discovery.js
var discovery_exports = {};
__export(discovery_exports, {
  DISCOVERY_KINDS: () => DISCOVERY_KINDS,
  discoverAccount: () => discoverAccount
});
function fetchFromRelay(url, pubkey, { WS, connectTimeout, fetchTimeout }) {
  return new Promise((resolve) => {
    const subId = `d${Math.random().toString(36).slice(2, 8)}`;
    const events = [];
    let ws, opened = false, done3 = false, t1, t2;
    const finish2 = (value) => {
      if (done3) return;
      done3 = true;
      clearTimeout(t1);
      clearTimeout(t2);
      try {
        ws?.close();
      } catch {
      }
      resolve(value);
    };
    t1 = setTimeout(() => finish2(null), connectTimeout);
    try {
      ws = new WS(url);
    } catch {
      return finish2(null);
    }
    ws.onopen = () => {
      opened = true;
      clearTimeout(t1);
      t2 = setTimeout(() => finish2(events), fetchTimeout);
      try {
        ws.send(JSON.stringify(["REQ", subId, { kinds: DISCOVERY_KINDS, authors: [pubkey], limit: 20 }]));
      } catch {
        finish2(null);
      }
    };
    ws.onmessage = (m) => {
      let msg;
      try {
        msg = JSON.parse(m.data);
      } catch {
        return;
      }
      if (!Array.isArray(msg) || msg[1] !== subId) return;
      if (msg[0] === "EVENT") {
        const ev = msg[2];
        if (events.length < 50 && isValidShape(ev) && ev.pubkey === pubkey && DISCOVERY_KINDS.includes(ev.kind)) events.push(ev);
      } else if (msg[0] === "EOSE") finish2(events);
      else if (msg[0] === "CLOSED") finish2(null);
    };
    ws.onerror = () => {
    };
    ws.onclose = () => finish2(opened ? events : null);
  });
}
async function fetchMany(urls, pubkey, opts, onDone) {
  const events = [];
  let responded = 0, next = 0;
  const worker2 = async () => {
    while (next < urls.length) {
      const res = await fetchFromRelay(urls[next++], pubkey, opts);
      if (res) {
        responded++;
        events.push(...res);
      }
      onDone();
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency, urls.length) }, worker2));
  return { events, responded };
}
async function pickBest(all, kind2, verify) {
  const candidates = [...all.values()].filter((e) => e.kind === kind2).sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1)).slice(0, 5);
  for (const ev of candidates) {
    try {
      if (await verify(ev)) return ev;
    } catch {
    }
  }
  return null;
}
async function discoverAccount(pubkey, { boot: boot2, verify = defaultVerify, onProgress, WS = globalThis.WebSocket, ...rest } = {}) {
  const opts = { ...DEFAULTS, ...rest, WS };
  const urls = [...new Set((boot2 ?? []).map(normalizeRelayUrl).filter(Boolean))];
  const all = /* @__PURE__ */ new Map();
  let responded = 0, total = urls.length, done3 = 0;
  const tick = () => onProgress?.({ done: ++done3, total });
  const wave = async (list) => {
    const r = await fetchMany(list, pubkey, opts, tick);
    responded += r.responded;
    for (const ev of r.events) all.set(ev.id, ev);
  };
  onProgress?.({ done: 0, total });
  await wave(urls);
  const first2 = await pickBest(all, 10002, verify);
  const known = new Set(urls);
  const extra = relaysFromEvent(first2, "pub").map((r) => r.url).filter((u) => !known.has(u));
  if (extra.length) {
    total += extra.length;
    await wave(extra);
  }
  if (!responded) throw new Error("RELAY_LOAD_FAILED");
  const events = {};
  for (const kind2 of DISCOVERY_KINDS) events[kind2] = await pickBest(all, kind2, verify);
  return { events, responded, total };
}
var DISCOVERY_KINDS, DEFAULTS, defaultVerify;
var init_discovery = __esm({
  "js/relays/discovery.js"() {
    init_events();
    init_relayurl();
    init_relaylists();
    DISCOVERY_KINDS = [0, 10002, 10007, 10050];
    DEFAULTS = { concurrency: 8, connectTimeout: 6e3, fetchTimeout: 6e3 };
    defaultVerify = (ev) => Promise.resolve().then(() => (init_verifier(), verifier_exports)).then((m) => m.verifyEvent(ev));
  }
});

// js/nostr/profile.js
var profile_exports = {};
__export(profile_exports, {
  PROFILE_FIELDS: () => PROFILE_FIELDS,
  buildProfileTemplate: () => buildProfileTemplate,
  cleanText: () => cleanText,
  isDeletedAccount: () => isDeletedAccount,
  parseProfile: () => parseProfile,
  safeUrl: () => safeUrl
});
function cleanText(v, max, { multiline = false } = {}) {
  if (typeof v !== "string") return "";
  const s = multiline ? v.replace(/\r\n?/g, "\n").replace(CTRL_MULTI, "") : v.replace(/\s+/g, " ").replace(CTRL_LINE, "");
  return s.trim().slice(0, max);
}
function safeUrl(v) {
  if (typeof v !== "string" || v.length > 500) return null;
  let u;
  try {
    u = new URL(v.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || !u.hostname.includes(".")) return null;
  return u.href;
}
function parseProfile(event) {
  if (!event || event.kind !== 0 || typeof event.content !== "string") return null;
  let j;
  try {
    j = JSON.parse(event.content);
  } catch {
    return null;
  }
  if (!j || typeof j !== "object" || Array.isArray(j)) return null;
  const lud16 = cleanText(j.lud16, 120);
  const lud06 = cleanText(j.lud06, 1600);
  return {
    name: cleanText(j.name, 60),
    displayName: cleanText(j.display_name ?? j.displayName, 60),
    about: cleanText(j.about, 1e3, { multiline: true }),
    picture: safeUrl(j.picture),
    banner: safeUrl(j.banner),
    nip05: cleanText(j.nip05, 120),
    lud16: LUD16.test(lud16) ? lud16 : "",
    ...LNURL_RE.test(lud06) ? { lud06 } : {}
  };
}
function buildProfileTemplate(previous, fields, created_at = Math.floor(Date.now() / 1e3)) {
  let base = {};
  if (previous?.kind === 0) {
    try {
      const j = JSON.parse(previous.content);
      if (j && typeof j === "object" && !Array.isArray(j)) base = j;
    } catch {
    }
  }
  const out = { ...base };
  for (const key of PROFILE_FIELDS) {
    if (!(key in fields)) continue;
    const raw = String(fields[key] ?? "").trim();
    if (key !== "about" && /[\r\n]/.test(raw)) throw new Error(`INVALID_${key}`);
    if (raw.length > MAX2[key]) throw new Error(`TOO_LONG_${key}`);
    if (!raw) {
      delete out[key];
      continue;
    }
    if (URL_FIELDS.has(key) && !safeUrl(raw)) throw new Error(`INVALID_${key}`);
    if (key === "lud16" && !LUD16.test(raw)) throw new Error(`INVALID_${key}`);
    if (key === "nip05" && !NIP05.test(raw)) throw new Error(`INVALID_${key}`);
    out[key] = URL_FIELDS.has(key) ? safeUrl(raw) : raw;
  }
  const at = Math.max(created_at, (previous?.created_at ?? 0) + 1);
  return { kind: 0, created_at: at, tags: Array.isArray(previous?.tags) ? previous.tags : [], content: JSON.stringify(out) };
}
function isDeletedAccount(profile) {
  const norm = (v) => typeof v === "string" ? v.trim().replace(/\s+/g, " ").toLowerCase() : "";
  return norm(profile?.displayName) === "deleted account" || norm(profile?.name) === "deleted account";
}
var range, INVISIBLE, CTRL_LINE, CTRL_MULTI, LUD16, LNURL_RE, PROFILE_FIELDS, URL_FIELDS, MAX2, NIP05;
var init_profile = __esm({
  "js/nostr/profile.js"() {
    range = (...pairs) => pairs.map(([a, b]) => `\\u${a.toString(16).padStart(4, "0")}-\\u${b.toString(16).padStart(4, "0")}`).join("");
    INVISIBLE = [[127, 159], [8203, 8207], [8232, 8233], [8234, 8238], [8288, 8297], [65279, 65279]];
    CTRL_LINE = new RegExp(`[${range([0, 31], ...INVISIBLE)}]`, "g");
    CTRL_MULTI = new RegExp(`[${range([0, 8], [11, 12], [14, 31], ...INVISIBLE)}]`, "g");
    LUD16 = /^[a-z0-9._+-]{1,64}@[a-z0-9.-]{1,200}\.[a-z]{2,}$/i;
    LNURL_RE = /^lnurl1[0-9a-z]{8,1500}$/i;
    PROFILE_FIELDS = ["name", "display_name", "about", "picture", "banner", "website", "lud16", "nip05"];
    URL_FIELDS = /* @__PURE__ */ new Set(["picture", "banner", "website"]);
    MAX2 = { name: 60, display_name: 60, about: 1e3, picture: 500, banner: 500, website: 500, lud16: 120, nip05: 120 };
    NIP05 = /^(?:[a-z0-9._-]{1,64}@)?[a-z0-9.-]{1,200}\.[a-z]{2,}$/i;
  }
});

// js/relays/lookup.js
var lookup_exports = {};
__export(lookup_exports, {
  createLookup: () => createLookup,
  lookupCount: () => lookupCount,
  lookupEvents: () => lookupEvents,
  lookupLatest: () => lookupLatest,
  lookupLatestIdx: () => lookupLatestIdx,
  lookupProfiles: () => lookupProfiles,
  indexLookup: () => indexLookup,
  indexRelay: () => indexRelay,
  isIndexKind: () => isIndexKind
});
function runRelay(url, tasks, { WS, connectTimeout, fetchTimeout, maxEvents }) {
  return new Promise((resolve) => {
    let ws, done3 = false, t1, t2;
    const open3 = /* @__PURE__ */ new Map();
    const finish2 = () => {
      if (done3) return;
      done3 = true;
      clearTimeout(t1);
      clearTimeout(t2);
      try {
        ws?.close();
      } catch {
      }
      resolve();
    };
    const settle = (id) => {
      open3.delete(id);
      if (!open3.size) finish2();
    };
    t1 = setTimeout(finish2, connectTimeout);
    try {
      ws = new WS(url);
    } catch {
      return finish2();
    }
    ws.onopen = () => {
      clearTimeout(t1);
      t2 = setTimeout(finish2, fetchTimeout);
      tasks.forEach((task, i) => {
        const id = `l${i.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        open3.set(id, task);
        try {
          ws.send(JSON.stringify(task.type === "count" ? ["COUNT", id, task.filter] : ["REQ", id, ...task.filters]));
        } catch {
          finish2();
        }
      });
      if (!tasks.length) finish2();
    };
    ws.onmessage = (m) => {
      let msg;
      try {
        msg = JSON.parse(m.data);
      } catch {
        return;
      }
      if (!Array.isArray(msg)) return;
      const task = open3.get(msg[1]);
      if (!task) return;
      if (msg[0] === "EVENT" && task.type === "req") {
        const ev = msg[2];
        if (task.events.size < maxEvents && isValidShape(ev) && matchesAny(ev, task.filters)) task.events.set(ev.id, ev);
      } else if (msg[0] === "COUNT" && task.type === "count") {
        const n = msg[2]?.count;
        if (Number.isSafeInteger(n) && n >= 0) task.value = Math.max(task.value ?? 0, n);
        settle(msg[1]);
      } else if (msg[0] === "EOSE" || msg[0] === "CLOSED") settle(msg[1]);
    };
    ws.onerror = () => {
    };
    ws.onclose = finish2;
  });
}
function indexRelay() {
  return "wss://purplepag.es";
}
function isIndexKind(kind2) {
  return [0, 3, 1e4, 10002, 10003, 10007, 10050, 10063].includes(kind2);
}
async function lookupLatestIdx(kind2, pubkey) {
  if (!isIndexKind(kind2)) return lookupLatest(kind2, pubkey);
  const both = await Promise.all([indexLookup.lookupLatest(kind2, pubkey).catch(() => null), lookupLatest(kind2, pubkey).catch(() => null)]);
  return both.filter(Boolean).sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1))[0] ?? null;
}
function createLookup(opts = {}) {
  const o = { ...DEFAULTS2, ...opts };
  const bootList = o.boot ?? (() => Promise.resolve().then(() => (init_account(), account_exports)).then((m) => m.bootRelays()));
  const verify = o.verify ?? ((ev) => Promise.resolve().then(() => (init_verifier(), verifier_exports)).then((m) => m.verifyEvent(ev)));
  const WS = () => o.WS ?? globalThis.WebSocket;
  const memo = /* @__PURE__ */ new Map();
  let batch = null;
  async function flush4(tasks) {
    let urls = [];
    try {
      urls = [...new Set((await bootList()).map(normalizeRelayUrl).filter(Boolean))].filter((u) => o.boot || u !== indexRelay());
    } catch {
    }
    let next = 0;
    const worker2 = async () => {
      while (next < urls.length) await runRelay(urls[next++], tasks, { ...o, WS: WS() });
    };
    await Promise.all(Array.from({ length: Math.min(o.concurrency, urls.length) }, worker2));
    for (const task of tasks) task.resolve(task.type === "count" ? task.value : [...task.events.values()]);
  }
  function enqueue2(task) {
    return new Promise((resolve) => {
      task.resolve = resolve;
      if (!batch) {
        batch = { tasks: [] };
        const b = batch;
        setTimeout(() => {
          batch = null;
          flush4(b.tasks);
        }, o.windowMs);
      }
      batch.tasks.push(task);
    });
  }
  const lookupEvents2 = (filters) => enqueue2({ type: "req", filters: (Array.isArray(filters) ? filters : [filters]).slice(0, 10), events: /* @__PURE__ */ new Map() });
  const lookupCount2 = (filter) => enqueue2({ type: "count", filter, value: null });
  function lookupLatest2(kind2, pubkey) {
    const key = `${kind2}:${pubkey}`, hit = memo.get(key);
    if (hit && Date.now() - hit.at < o.ttl) return hit.promise;
    const promise = (async () => {
      const evs = (await lookupEvents2([{ kinds: [kind2], authors: [pubkey], limit: 3 }])).filter((e) => e.kind === kind2 && e.pubkey === pubkey).sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1)).slice(0, 3);
      for (const ev of evs) {
        try {
          if (await verify(ev)) return ev;
        } catch {
        }
      }
      return null;
    })();
    memo.set(key, { at: Date.now(), promise });
    return promise;
  }
  async function lookupProfiles2(pubkeys) {
    const authors = [...new Set(pubkeys)].slice(0, 50);
    if (!authors.length) return [];
    const best = /* @__PURE__ */ new Map();
    for (const ev of await lookupEvents2([{ kinds: [0], authors, limit: authors.length * 2 }])) {
      const cur = best.get(ev.pubkey);
      if (ev.kind === 0 && (!cur || ev.created_at > cur.created_at)) best.set(ev.pubkey, ev);
    }
    const out = [];
    for (const ev of best.values()) {
      try {
        if (await verify(ev)) out.push(ev);
      } catch {
      }
    }
    return out;
  }
  return { lookupEvents: lookupEvents2, lookupCount: lookupCount2, lookupLatest: lookupLatest2, lookupProfiles: lookupProfiles2 };
}
var DEFAULTS2, lookupEvents, lookupCount, lookupLatest, lookupProfiles, indexLookup;
var init_lookup = __esm({
  "js/relays/lookup.js"() {
    init_events();
    init_relayurl();
    DEFAULTS2 = { windowMs: 120, concurrency: 16, connectTimeout: 6e3, fetchTimeout: 6e3, maxEvents: 400, ttl: 12e4 };
    ({ lookupEvents, lookupCount, lookupLatest, lookupProfiles } = createLookup());
    indexLookup = createLookup({ boot: () => Promise.resolve([indexRelay()]) });
  }
});

// js/profiles.js
function onProfiles(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function notify() {
  if (notifyTimer) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = null;
    listeners.forEach((fn) => fn());
  }, 120);
}
function acceptProfileEvent(ev) {
  if (ev?.kind !== 0) return;
  const cur = cache.get(ev.pubkey);
  if (cur && cur.created_at >= ev.created_at) return;
  const profile = parseProfile(ev);
  if (!profile) return;
  cache.set(ev.pubkey, { profile, created_at: ev.created_at });
  notify();
}
function retryMissing(authors) {
  for (const pk of authors) {
    if (cache.has(pk)) {
      attempts.delete(pk);
      continue;
    }
    const n = attempts.get(pk) ?? 0;
    if (n >= RETRY_MS.length) continue;
    attempts.set(pk, n + 1);
    setTimeout(() => {
      if (!cache.has(pk)) {
        queue.add(pk);
        flushTimer ||= setTimeout(flush, 40);
      }
    }, RETRY_MS[n]);
  }
}
function bootFallback(authors) {
  setTimeout(async () => {
    const missing = authors.filter((pk) => !cache.has(pk));
    if (!missing.length) return;
    try {
      for (const ev of await lookupProfiles(missing)) {
        acceptProfileEvent(ev);
        putEvent(ev);
      }
    } catch {
    }
  }, 2e3);
}
async function flush() {
  flushTimer = null;
  const list = [...queue];
  queue.clear();
  await Promise.all(list.map((pk) => getReplaceable(0, pk).then((ev) => ev && acceptProfileEvent(ev))));
  for (let i = 0; i < list.length; i += 50) {
    const authors = list.slice(i, i + 50);
    indexLookup.lookupProfiles(authors).then((evs) => {
      for (const ev of evs) {
        acceptProfileEvent(ev);
        putEvent(ev);
      }
    }).catch(() => {
    });
    pool.subscribe([{ kinds: [0], authors, limit: authors.length * 2 }], { closeOnEose: true, onevent: acceptProfileEvent, maxEvents: 300, oneose: () => {
      bootFallback(authors);
      retryMissing(authors);
    } });
  }
}
function requestProfile(pk, { force = false } = {}) {
  if (!/^[0-9a-f]{64}$/.test(pk) || asked.has(pk) && !force) return;
  asked.add(pk);
  queue.add(pk);
  flushTimer ||= setTimeout(flush, 40);
}
var cache, asked, queue, listeners, flushTimer, notifyTimer, getCached, cachedProfiles, attempts, RETRY_MS;
var init_profiles = __esm({
  "js/profiles.js"() {
    init_pool();
    init_db();
    init_profile();
    init_lookup();
    init_db();
    cache = /* @__PURE__ */ new Map();
    asked = /* @__PURE__ */ new Set();
    queue = /* @__PURE__ */ new Set();
    listeners = /* @__PURE__ */ new Set();
    flushTimer = null;
    notifyTimer = null;
    getCached = (pk) => cache.get(pk)?.profile ?? null;
    cachedProfiles = () => [...cache].map(([pk, v]) => ({ pk, profile: v.profile }));
    attempts = /* @__PURE__ */ new Map();
    RETRY_MS = [4e3, 12e3, 3e4];
  }
});

// js/relays/oneshot.js
var oneshot_exports = {};
__export(oneshot_exports, {
  publishToMany: () => publishToMany
});
function publishOne(url, event, { WS, connectTimeout, okTimeout, sign }) {
  return new Promise((resolve) => {
    let ws, done3 = false, t1, t2, challenge = null, authed = false, authId = null;
    const finish2 = (ok, message) => {
      if (done3) return;
      done3 = true;
      clearTimeout(t1);
      clearTimeout(t2);
      try {
        ws?.close();
      } catch {
      }
      resolve({ url, ok, message });
    };
    t1 = setTimeout(() => finish2(false, "not-connected"), connectTimeout);
    try {
      ws = new WS(url);
    } catch {
      return finish2(false, "not-connected");
    }
    ws.onopen = () => {
      clearTimeout(t1);
      t2 = setTimeout(() => finish2(false, "timeout"), okTimeout);
      send(["EVENT", event]);
    };
    const send = (msg) => {
      try {
        ws.send(JSON.stringify(msg));
      } catch {
        finish2(false, "send-failed");
      }
    };
    const authenticate = async () => {
      if (authed || authId || !sign || !challenge) return finish2(false, "auth-required");
      let signed;
      try {
        signed = await sign({ kind: 22242, created_at: Math.floor(Date.now() / 1e3), tags: [["relay", url], ["challenge", challenge]], content: "" });
      } catch {
        return finish2(false, "auth-required");
      }
      if (!signed?.id || done3) return finish2(false, "auth-required");
      authId = signed.id;
      send(["AUTH", signed]);
    };
    ws.onmessage = (m) => {
      let msg;
      try {
        msg = JSON.parse(m.data);
      } catch {
        return;
      }
      if (!Array.isArray(msg)) return;
      if (msg[0] === "AUTH" && typeof msg[1] === "string") challenge = msg[1];
      else if (msg[0] === "OK" && msg[1] === authId) {
        if (msg[2] === true) {
          authed = true;
          send(["EVENT", event]);
        } else finish2(false, "auth-failed");
      } else if (msg[0] === "OK" && msg[1] === event.id) {
        const message = String(msg[3] ?? "").slice(0, 200);
        if (msg[2] !== true && /^auth-required/i.test(message) && !authed) authenticate();
        else finish2(msg[2] === true, message);
      }
    };
    ws.onerror = () => {
    };
    ws.onclose = () => finish2(false, "closed");
  });
}
async function publishToMany(urls, event, { WS = globalThis.WebSocket, onProgress, ...rest } = {}) {
  const opts = { ...DEFAULTS3, ...rest, WS };
  const list = [...new Set((urls ?? []).map(normalizeRelayUrl).filter(Boolean))];
  const out = new Array(list.length);
  let next = 0, done3 = 0;
  const worker2 = async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await publishOne(list[i], event, opts);
      onProgress?.({ done: ++done3, total: list.length });
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency, list.length) }, worker2));
  return out;
}
var DEFAULTS3;
var init_oneshot = __esm({
  "js/relays/oneshot.js"() {
    init_relayurl();
    DEFAULTS3 = { concurrency: 8, connectTimeout: 6e3, okTimeout: 8e3 };
  }
});

// js/account.js
var account_exports = {};
__export(account_exports, {
  applyCreated: () => applyCreated,
  applyListEvent: () => applyListEvent,
  bootRelays: () => bootRelays,
  buildLists: () => buildLists,
  createLists: () => createLists,
  editList: () => editList,
  listTargets: () => listTargets,
  loadAccountLists: () => loadAccountLists,
  poolRelays: () => poolRelays,
  publishListEvent: () => publishListEvent,
  resetAccount: () => resetAccount,
  suggestedRelays: () => suggestedRelays
});
async function suggestedRelays() {
  try {
    const res = await fetch(new URL("data/suggested-relays.json", import.meta.url));
    const j = res.ok ? await res.json() : {};
    const out = {};
    for (const key of LIST_KEYS) out[key] = Array.isArray(j[key]) ? j[key].filter((u) => typeof u === "string") : [];
    return out;
  } catch {
    return { pub: [], search: [], dm: [] };
  }
}
async function bootRelays() {
  const res = await fetch(new URL("data/boot-relays.json", import.meta.url));
  if (!res.ok) throw new Error("boot-relays");
  const list = await res.json();
  return Array.isArray(list) ? list.filter((u) => typeof u === "string") : [];
}
function buildLists(byKind, status) {
  const out = { status, pub: null, search: null, dm: null };
  for (const key of LIST_KEYS) {
    const ev = byKind[LISTS[key].kind];
    if (ev) out[key] = { event: ev, created_at: ev.created_at, relays: relaysFromEvent(ev, key) };
  }
  return out;
}
function poolRelays(lists) {
  return [...lists.pub?.relays ?? [], ...(lists.dm?.relays ?? []).map((r) => ({ url: r.url, read: false, write: false, dm: true }))];
}
function applyRelays(relays, apply3) {
  const key = JSON.stringify(relays);
  if (key === appliedKey) return;
  appliedKey = key;
  apply3(relays);
}
function resetAccount({ apply: apply3 = (r) => pool.setRelays(r) } = {}) {
  token++;
  appliedKey = "[]";
  apply3([]);
  state.set("lists", { status: "idle", pub: null, search: null, dm: null });
  state.set("listsProgress", { running: false, done: 0, total: 0 });
}
async function loadAccountLists(pubkey, {
  discover = async (pk, o) => discoverAccount(pk, { boot: await bootRelays(), ...o }),
  cache: cache2 = { get: getReplaceable, put: putEvent },
  apply: apply3 = (r) => pool.setRelays(r)
} = {}) {
  const my = ++token;
  const cached = {};
  for (const kind2 of KINDS) cached[kind2] = await cache2.get(kind2, pubkey);
  if (my !== token) return;
  cached[0] && acceptProfileEvent(cached[0]);
  let lists = buildLists(cached, cached[10002] ? "ready" : "loading");
  state.set("lists", lists);
  applyRelays(poolRelays(lists), apply3);
  state.set("listsProgress", { running: true, done: 0, total: 0 });
  try {
    const found = await discover(pubkey, { onProgress: (p) => {
      if (my === token) state.set("listsProgress", { running: true, ...p });
    } });
    if (my !== token) return;
    const merged = {};
    for (const kind2 of KINDS) {
      const mine = state.get("lists")[LIST_KEYS.find((k) => LISTS[k].kind === kind2)]?.event;
      const ev = latestEvent([cached[kind2], found.events[kind2], mine].filter(Boolean), kind2);
      merged[kind2] = ev;
      if (found.events[kind2]) cache2.put(found.events[kind2]);
    }
    merged[0] && acceptProfileEvent(merged[0]);
    lists = buildLists(merged, merged[10002] ? "ready" : "empty");
    state.set("lists", lists);
    applyRelays(poolRelays(lists), apply3);
  } catch {
    if (my !== token) return;
    if (!lists.pub) state.set("lists", { ...lists, status: "error" });
  } finally {
    if (my === token) state.set("listsProgress", { running: false, done: 0, total: 0 });
  }
}
function currentEvents() {
  const lists = state.get("lists");
  const byKind = {};
  for (const key of LIST_KEYS) if (lists[key]?.event) byKind[LISTS[key].kind] = lists[key].event;
  return byKind;
}
function applyListEvent(event, { cache: cache2 = { put: putEvent }, apply: apply3 = (r) => pool.setRelays(r) } = {}) {
  const byKind = currentEvents();
  byKind[event.kind] = event;
  const lists = buildLists(byKind, byKind[10002] ? "ready" : state.get("lists").status);
  state.set("lists", lists);
  cache2.put(event);
  if (event.kind === 10002 || event.kind === 10050) applyRelays(poolRelays(lists), apply3);
}
async function listTargets(key, event, previous, { boot: boot2 = async () => [indexRelay()] } = {}) {
  let boots = [];
  try {
    boots = await boot2();
  } catch {
  }
  const pubWrite = (state.get("lists").pub?.relays ?? []).filter((r) => r.write).map((r) => r.url);
  return [.../* @__PURE__ */ new Set([...boots, ...tagUrls(event, key), ...tagUrls(previous, key), ...pubWrite])];
}
async function publishListEvent(key, event, previous, { publish: publish2 = publishToMany, boot: boot2, onProgress } = {}) {
  const targets3 = await listTargets(key, event, previous, { boot: boot2 });
  const results = await publish2(targets3, event, { onProgress });
  return { event, results, ok: results.filter((r) => r.ok).length, total: results.length };
}
function editList(key, op, { signer, publish: publish2, boot: boot2, onProgress, cache: cache2, apply: apply3, now: now2 } = {}) {
  const run2 = async () => {
    if (!signer) throw new Error("NO_SIGNER");
    const previous = state.get("lists")[key]?.event ?? null;
    const tpl = listTemplate(key, previous, op, now2);
    let signed;
    try {
      signed = await signer.signEvent(tpl);
    } catch {
      throw new Error("SIGN_FAILED");
    }
    applyListEvent(signed, { cache: cache2, apply: apply3 });
    const res = await publishListEvent(key, signed, previous, { publish: publish2, boot: boot2, onProgress });
    return res;
  };
  const p = queue2.then(run2, run2);
  queue2 = p.catch(() => {
  });
  return p;
}
function createLists(selection, { signer, publish: publish2, boot: boot2, onProgress, now: now2 } = {}) {
  const run2 = async () => {
    if (!signer) throw new Error("NO_SIGNER");
    if (!selection?.pub?.length) throw new Error("EMPTY");
    const out = {};
    for (const key of LIST_KEYS) {
      if (!selection[key]?.length) continue;
      const tpl = creationTemplate(key, selection[key], now2);
      let signed;
      try {
        signed = await signer.signEvent(tpl);
      } catch {
        throw new Error("SIGN_FAILED");
      }
      out[key] = await publishListEvent(key, signed, null, { publish: publish2, boot: boot2, onProgress });
    }
    return out;
  };
  const p = queue2.then(run2, run2);
  queue2 = p.catch(() => {
  });
  return p;
}
function applyCreated(created, opts) {
  for (const key of LIST_KEYS) if (created[key]) applyListEvent(created[key].event, opts);
}
var KINDS, token, appliedKey, queue2;
var init_account = __esm({
  "js/account.js"() {
    init_state();
    init_pool();
    init_db();
    init_discovery();
    init_profiles();
    init_oneshot();
    init_relaylists();
    KINDS = [0, 10002, 10007, 10050];
    token = 0;
    appliedKey = "[]";
    queue2 = Promise.resolve();
  }
});

// js/netinfo.js
var netinfo_exports = {};
__export(netinfo_exports, {
  imetaDims: () => imetaDims,
  saveData: () => saveData
});
function saveData() {
  const c = typeof navigator !== "undefined" ? navigator.connection : null;
  return !!c && (c.saveData === true || /(^|-)2g$/.test(c.effectiveType || ""));
}
function imetaDims(tags) {
  const map = /* @__PURE__ */ new Map();
  for (const tag of Array.isArray(tags) ? tags : []) {
    if (tag?.[0] !== "imeta") continue;
    let url = null, dim = null;
    for (const part of tag.slice(1)) {
      if (typeof part !== "string") continue;
      if (part.startsWith("url ")) url = part.slice(4).trim();
      else if (part.startsWith("dim ")) dim = /^(\d{1,5})x(\d{1,5})$/.exec(part.slice(4).trim());
    }
    if (url && dim && +dim[1] > 0 && +dim[2] > 0) map.set(url, { w: +dim[1], h: +dim[2] });
  }
  return map;
}
var init_netinfo = __esm({
  "js/netinfo.js"() {
  }
});

// js/nostr/nip05.js
var nip05_exports = {};
__export(nip05_exports, {
  parseIdentifier: () => parseIdentifier,
  resolveNip05: () => resolveNip05
});
function parseIdentifier(input) {
  let s = String(input).trim().toLowerCase();
  if (!s) return null;
  if (!s.includes("@")) s = `_@${s}`;
  const parts = s.split("@");
  if (parts.length !== 2) return null;
  const [name, domain] = parts;
  return NAME.test(name) && DOMAIN.test(domain) ? { name, domain } : null;
}
async function resolveNip05(input, { timeout = 1e4, fetchFn = fetch, service = NIP05_SERVICE } = {}) {
  const id = parseIdentifier(input);
  if (!id) throw new Error("invalid");
  const ctl = new AbortController();
  const timer4 = setTimeout(() => ctl.abort(), timeout);
  try {
    const url = `${service}?domain=${encodeURIComponent(id.domain)}&name=${encodeURIComponent(id.name)}`;
    const res = await fetchFn(url, { redirect: "error", credentials: "omit", referrerPolicy: "no-referrer", signal: ctl.signal });
    if (res.status === 404) throw new Error("not-found");
    if (!res.ok) throw new Error("http");
    const json = await readJsonLimited(res);
    const pubkey = json?.pubkey;
    if (typeof pubkey !== "string" || !/^[0-9a-f]{64}$/.test(pubkey)) throw new Error("not-found");
    const list = json.relays;
    const relays = Array.isArray(list) ? list.filter((r) => typeof r === "string" && /^wss:\/\/\S+$/.test(r)).slice(0, 8) : [];
    return { pubkey, relays, ...id };
  } finally {
    clearTimeout(timer4);
  }
}
var DOMAIN, NAME, NIP05_SERVICE;
var init_nip05 = __esm({
  "js/nostr/nip05.js"() {
    init_http();
    DOMAIN = /^(?=.{1,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/;
    NAME = /^[a-z0-9._-]+$/;
    NIP05_SERVICE = "https://nip05-libestria.libestria.workers.dev/";
  }
});

// js/nip05check.js
var nip05check_exports = {};
__export(nip05check_exports, {
  cachedNip05: () => cachedNip05,
  checkNip05: () => checkNip05
});
function pump() {
  while (running < MAX_PARALLEL && queue3.length) {
    const job = queue3.shift();
    running++;
    job().finally(() => {
      running--;
      pump();
    });
  }
}
function checkNip05(pubkey, nip05, { resolve = resolveNip05 } = {}) {
  const key = `${pubkey}|${nip05}`;
  if (done.has(key)) return Promise.resolve(done.get(key));
  if (recentlyDown(key)) return Promise.resolve("unreachable");
  if (pending2.has(key)) return pending2.get(key);
  const p = new Promise((res) => {
    queue3.push(async () => {
      let r;
      try {
        r = (await resolve(nip05)).pubkey === pubkey ? "ok" : "bad";
      } catch (e) {
        r = e?.message === "not-found" ? "bad" : "unreachable";
      }
      if (r === "unreachable") down.set(key, Date.now());
      else done.set(key, r);
      pending2.delete(key);
      res(r);
    });
    pump();
  });
  pending2.set(key, p);
  return p;
}
var down, DOWN_TTL, done, pending2, MAX_PARALLEL, running, queue3, recentlyDown, cachedNip05;
var init_nip05check = __esm({
  "js/nip05check.js"() {
    init_nip05();
    down = /* @__PURE__ */ new Map();
    DOWN_TTL = 6e5;
    done = /* @__PURE__ */ new Map();
    pending2 = /* @__PURE__ */ new Map();
    MAX_PARALLEL = 4;
    running = 0;
    queue3 = [];
    recentlyDown = (key) => Date.now() - (down.get(key) ?? 0) < DOWN_TTL;
    cachedNip05 = (pubkey, nip05) => {
      const key = `${pubkey}|${nip05}`;
      return done.get(key) ?? (recentlyDown(key) ? "unreachable" : null);
    };
  }
});

// js/nostr/article.js
var article_exports = {};
__export(article_exports, {
  ARTICLE_KIND: () => ARTICLE_KIND,
  MAX_TOPICS: () => MAX_TOPICS,
  addressKey: () => addressKey,
  articleMeta: () => articleMeta,
  readMinutes: () => readMinutes
});
function httpsUrl(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && !u.username && !u.password ? u.href : "";
  } catch {
    return "";
  }
}
function articleMeta(ev) {
  const tags = Array.isArray(ev?.tags) ? ev.tags : [];
  const seen4 = /* @__PURE__ */ new Set();
  const topics = [];
  for (const x of tags) {
    if (x[0] !== "t" || typeof x[1] !== "string") continue;
    const v = clean(x[1], 40).toLowerCase();
    if (v && !seen4.has(v) && topics.length < MAX_TOPICS) {
      seen4.add(v);
      topics.push(v);
    }
  }
  return {
    id: clean(first(tags, "d") ?? "", 200),
    title: clean(first(tags, "title") ?? "", 200),
    summary: clean(first(tags, "summary") ?? "", 1e3),
    image: httpsUrl(first(tags, "image") ?? ""),
    tags: topics,
    published: Number(first(tags, "published_at")) || ev?.created_at || 0
  };
}
function readMinutes(text2) {
  const words = typeof text2 === "string" ? (text2.trim().match(/\S+/g) ?? []).length : 0;
  return Math.max(1, Math.ceil(words / 230));
}
var ARTICLE_KIND, clean, MAX_TOPICS, first, addressKey;
var init_article = __esm({
  "js/nostr/article.js"() {
    ARTICLE_KIND = 30023;
    clean = (v, max) => typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
    MAX_TOPICS = 50;
    first = (tags, name) => tags.find((x) => x[0] === name && typeof x[1] === "string")?.[1];
    addressKey = (ev) => `${ev.kind}:${ev.pubkey}:${articleMeta(ev).id}`;
  }
});

// js/nostr/mute.js
var mute_exports = {};
__export(mute_exports, {
  MAX_ENTRIES: () => MAX_ENTRIES,
  emptyMute: () => emptyMute,
  muteReason: () => muteReason,
  muteTemplate: () => muteTemplate,
  normalizeValue: () => normalizeValue,
  parseMute: () => parseMute
});
function parseMute(event) {
  const out = emptyMute();
  if (event?.kind !== 1e4 || !Array.isArray(event.tags)) return out;
  for (const t2 of event.tags) {
    const v = t2[1];
    if (typeof v !== "string") continue;
    if (t2[0] === "p" && HEX642.test(v)) out.pubkeys.push(v);
    else if (t2[0] === "e" && HEX642.test(v)) out.events.push(v);
    else if (t2[0] === "word" && v.trim()) out.words.push(v.trim().toLowerCase().slice(0, 100));
    else if (t2[0] === "t" && v.trim()) out.hashtags.push(v.trim().replace(/^#/, "").toLowerCase().slice(0, 100));
  }
  for (const k of Object.keys(out)) out[k] = [...new Set(out[k])].slice(0, MAX_ENTRIES);
  return out;
}
function normalizeValue(kind2, value) {
  const v = String(value ?? "").trim();
  if (kind2 === "pubkey" || kind2 === "event") {
    const h = v.toLowerCase();
    if (!HEX642.test(h)) throw new Error("INVALID_VALUE");
    return h;
  }
  if (kind2 === "word") {
    const w = v.toLowerCase();
    if (!w || w.length > 100) throw new Error("INVALID_VALUE");
    return w;
  }
  if (kind2 === "hashtag") {
    const h = v.replace(/^#/, "").toLowerCase();
    if (!h || h.length > 100 || /\s/.test(h)) throw new Error("INVALID_VALUE");
    return h;
  }
  throw new Error("INVALID_VALUE");
}
function muteTemplate(previous, ops, now2 = Math.floor(Date.now() / 1e3)) {
  const tags = (previous?.tags ?? []).map((t2) => [...t2]);
  const has = (name, v) => tags.some((t2) => t2[0] === name && (name === "word" || name === "t" ? String(t2[1]).trim().replace(/^#/, "").toLowerCase() === v : t2[1] === v));
  let changed = false;
  for (const op of ops) {
    const v = normalizeValue(op.kind, op.value);
    const name = TAG[op.kind];
    if (op.type === "add") {
      if (has(name, v)) continue;
      if (tags.filter((t2) => t2[0] === name).length >= MAX_ENTRIES) throw new Error("MAX");
      tags.push([name, v]);
      changed = true;
    } else if (op.type === "remove") {
      const before = tags.length;
      for (let i = tags.length - 1; i >= 0; i--) {
        const t2 = tags[i];
        if (t2[0] !== name) continue;
        const cur = name === "word" || name === "t" ? String(t2[1]).trim().replace(/^#/, "").toLowerCase() : t2[1];
        if (cur === v) tags.splice(i, 1);
      }
      if (tags.length !== before) changed = true;
    }
  }
  if (!changed) throw new Error("NO_CHANGE");
  return { kind: 1e4, created_at: Math.max(now2, (previous?.created_at ?? 0) + 1), tags, content: typeof previous?.content === "string" ? previous.content : "" };
}
function muteReason(ev, mute) {
  if (!ev || !mute) return null;
  if (mute.pubkeys.includes(ev.pubkey)) return "pubkey";
  const tags = Array.isArray(ev.tags) ? ev.tags : [];
  if (mute.events.includes(ev.id) || tags.some((t2) => t2[0] === "e" && mute.events.includes(t2[1]))) return "thread";
  if (mute.hashtags.length && tags.some((t2) => t2[0] === "t" && mute.hashtags.includes(String(t2[1]).toLowerCase()))) return "hashtag";
  if (mute.words.length && ev.kind === 1) {
    const text2 = String(ev.content ?? "").toLowerCase();
    if (mute.words.some((w) => text2.includes(w))) return "word";
  }
  return null;
}
var HEX642, MAX_ENTRIES, TAG, emptyMute;
var init_mute = __esm({
  "js/nostr/mute.js"() {
    HEX642 = /^[0-9a-f]{64}$/;
    MAX_ENTRIES = 500;
    TAG = { pubkey: "p", word: "word", event: "e", hashtag: "t" };
    emptyMute = () => ({ pubkeys: [], words: [], events: [], hashtags: [] });
  }
});

// js/nostr/backup.js
var backup_exports = {};
__export(backup_exports, {
  BACKUP_APP: () => BACKUP_APP,
  BackupError: () => BackupError,
  MAX_BACKUP_BYTES: () => MAX_BACKUP_BYTES,
  buildBackup: () => buildBackup,
  importPlan: () => importPlan,
  parseBackup: () => parseBackup
});
function buildBackup({ settings, lists, mute }, now2 = Math.floor(Date.now() / 1e3)) {
  return {
    app: BACKUP_APP,
    version: 1,
    exported_at: now2,
    settings: { lang: settings.lang, loadMedia: settings.loadMedia, browserNotify: !!settings.browserNotify, ...settings.dmHistory ? { dmHistory: settings.dmHistory } : {} },
    relays: { pub: relayRows(lists.pub, "pub"), search: relayRows(lists.search, "search"), dm: relayRows(lists.dm, "dm") },
    muted: { pubkeys: [...mute.pubkeys], words: [...mute.words], events: [...mute.events], hashtags: [...mute.hashtags] }
  };
}
function parseBackup(text2) {
  if (typeof text2 !== "string" || text2.length > MAX_BACKUP_BYTES) throw new BackupError("TOO_BIG");
  if (/nsec1[02-9ac-hj-np-z]{20,}/i.test(text2)) throw new BackupError("PRIVATE_KEY");
  let j;
  try {
    j = JSON.parse(text2);
  } catch {
    throw new BackupError("INVALID");
  }
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new BackupError("INVALID");
  if (j.app !== BACKUP_APP) throw new BackupError("WRONG_APP");
  if (j.version !== 1) throw new BackupError("INVALID");
  let skipped = 0;
  const s = j.settings && typeof j.settings === "object" ? j.settings : {};
  const settings = {};
  if (LANGS.includes(s.lang)) settings.lang = s.lang;
  if (typeof s.loadMedia === "boolean") settings.loadMedia = s.loadMedia;
  if (typeof s.browserNotify === "boolean") settings.browserNotify = s.browserNotify;
  if (["1w", "1m", "3m", "6m", "1y", "all"].includes(s.dmHistory)) settings.dmHistory = s.dmHistory;
  const relays = { pub: [], search: [], dm: [] };
  for (const key of Object.keys(relays)) {
    const rows = Array.isArray(j.relays?.[key]) ? j.relays[key] : [];
    const seen4 = /* @__PURE__ */ new Set();
    for (const r of rows.slice(0, 50)) {
      const url = normalizeRelayUrl(r?.url);
      if (!url || seen4.has(url) || seen4.size >= MAX_LIST_RELAYS) {
        skipped++;
        continue;
      }
      seen4.add(url);
      const read3 = r.read !== false, write2 = key === "pub" ? r.write !== false : void 0;
      if (key === "pub" && !read3 && !write2) {
        skipped++;
        seen4.delete(url);
        continue;
      }
      relays[key].push(key === "pub" ? { url, read: read3, write: write2 } : key === "search" ? { url, read: read3 } : { url });
    }
  }
  const muted = emptyMute();
  const kinds = { pubkeys: "pubkey", words: "word", events: "event", hashtags: "hashtag" };
  for (const [field, kind2] of Object.entries(kinds)) {
    const arr = Array.isArray(j.muted?.[field]) ? j.muted[field] : [];
    for (const v of arr.slice(0, MAX_ENTRIES)) {
      try {
        muted[field].push(normalizeValue(kind2, v));
      } catch {
        skipped++;
      }
    }
    muted[field] = [...new Set(muted[field])];
  }
  return { settings, relays, muted, skipped };
}
function importPlan(parsed, { lists, mute }) {
  const relayOps = [];
  for (const key of ["pub", "search", "dm"]) {
    const have = new Set((lists[key]?.relays ?? []).map((r) => r.url));
    for (const r of parsed.relays[key]) if (!have.has(r.url)) relayOps.push({ key, op: { type: "add", ...r } });
  }
  const muteOps = [];
  const kinds = { pubkeys: "pubkey", words: "word", events: "event", hashtags: "hashtag" };
  for (const [field, kind2] of Object.entries(kinds)) for (const v of parsed.muted[field]) if (!mute[field].includes(v)) muteOps.push({ type: "add", kind: kind2, value: v });
  return { relayOps, muteOps, settings: parsed.settings };
}
var BACKUP_APP, MAX_BACKUP_BYTES, LANGS, BackupError, relayRows;
var init_backup = __esm({
  "js/nostr/backup.js"() {
    init_relayurl();
    init_mute();
    init_relaylists();
    BACKUP_APP = "nostr-client";
    MAX_BACKUP_BYTES = 3e5;
    LANGS = ["fr", "en"];
    BackupError = class extends Error {
      constructor(code) {
        super(code);
        this.code = code;
      }
    };
    relayRows = (list, key) => (list?.relays ?? []).map((r) => key === "dm" ? { url: r.url } : key === "search" ? { url: r.url, read: r.read !== false } : { url: r.url, read: r.read !== false, write: r.write !== false });
  }
});

// js/nostr/blossom.js
var blossom_exports = {};
__export(blossom_exports, {
  DEFAULT_SERVERS: () => DEFAULT_SERVERS,
  MAX_IMAGE_BYTES: () => MAX_IMAGE_BYTES,
  MAX_SERVERS: () => MAX_SERVERS,
  MAX_VIDEO_BYTES: () => MAX_VIDEO_BYTES,
  authHeader: () => authHeader,
  authTemplate: () => authTemplate,
  base64url: () => base64url,
  imetaTag: () => imetaTag,
  mediaKind: () => mediaKind,
  mirrorAll: () => mirrorAll,
  mirrorBlob: () => mirrorBlob,
  normalizeServerUrl: () => normalizeServerUrl,
  parseServerList: () => parseServerList,
  putBlob: () => putBlob,
  serverListTemplate: () => serverListTemplate,
  sha256Hex: () => sha256Hex,
  uploadFirst: () => uploadFirst
});
function normalizeServerUrl(input) {
  let u;
  try {
    u = new URL(String(input).trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.hash || u.search) return null;
  const h = u.hostname.toLowerCase();
  if (h.startsWith("[") || !h.includes(".") || isPrivateIPv4(h)) return null;
  if (/\.(local|localhost|internal|lan|home|intranet)$/.test(h)) return null;
  const out = `https://${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, "")}`;
  return out.length <= 200 ? out : null;
}
function mediaKind({ type = "", name = "" } = {}) {
  let mime = String(type).toLowerCase().split(";")[0].trim();
  if (!mime || mime === "application/octet-stream") mime = EXT[(/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? "").toLowerCase()] ?? "";
  if (mime === "image/gif") return { kind: "gif", type: mime };
  if (IMAGE_TYPES.has(mime)) return { kind: "image", type: mime };
  if (VIDEO_TYPES.has(mime)) return { kind: "video", type: mime };
  return null;
}
async function sha256Hex(blob) {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function authTemplate(hash, now2 = Math.floor(Date.now() / 1e3)) {
  if (!HEX643.test(hash)) throw new Error("bad-hash");
  return { kind: 24242, created_at: now2, content: "Upload", tags: [["t", "upload"], ["x", hash], ["expiration", String(now2 + AUTH_TTL)]] };
}
function fail(code, extra = {}) {
  return Object.assign(new Error(code), extra);
}
async function putBlob(server, blob, { type, hash, event, fetchFn = fetch, signal, timeoutMs = 12e4 } = {}) {
  const ctl = new AbortController();
  const timer4 = setTimeout(() => ctl.abort("timeout"), timeoutMs);
  const onAbort = () => ctl.abort("cancel");
  signal?.addEventListener("abort", onAbort);
  let res;
  try {
    res = await fetchFn(`${server}/upload`, {
      method: "PUT",
      body: blob,
      signal: ctl.signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      headers: { Authorization: authHeader(event), "Content-Type": type }
    });
  } catch {
    if (signal?.aborted) throw fail("cancel");
    throw fail(ctl.signal.aborted ? "timeout" : "network");
  } finally {
    clearTimeout(timer4);
    signal?.removeEventListener("abort", onAbort);
  }
  if (!res.ok) throw fail("http", { status: res.status });
  let d;
  try {
    const text2 = await res.text();
    if (text2.length > 2e4) throw new Error("too-large");
    d = JSON.parse(text2);
  } catch {
    throw fail("bad-response");
  }
  let u = null;
  try {
    u = new URL(d?.url);
  } catch {
  }
  if (!u || u.protocol !== "https:" || String(d.sha256 ?? "").toLowerCase() !== hash) throw fail("bad-response");
  return { url: u.href, sha256: hash, size: blob.size, type, server };
}
async function uploadFirst(servers, blob, opts = {}) {
  const failures = [];
  for (const server of servers) {
    opts.onTry?.(server);
    try {
      return await putBlob(server, blob, opts);
    } catch (e) {
      if (e.message === "cancel") throw e;
      failures.push({ server, code: e.message, ...e.status ? { status: e.status } : {} });
    }
  }
  throw fail("ALL_FAILED", { failures });
}
function imetaTag({ url, type, sha256, size }, dim = null) {
  const tag = ["imeta", `url ${url}`, `m ${type}`, `x ${sha256}`, `size ${size}`];
  if (dim && dim.w > 0 && dim.h > 0) tag.push(`dim ${dim.w}x${dim.h}`);
  return tag;
}
async function mirrorBlob(server, url, { event, fetchFn = fetch, signal, timeoutMs = 12e4 } = {}) {
  const ctl = new AbortController();
  const timer4 = setTimeout(() => ctl.abort("timeout"), timeoutMs);
  const onAbort = () => ctl.abort("cancel");
  signal?.addEventListener("abort", onAbort);
  let res;
  try {
    res = await fetchFn(`${server}/mirror`, {
      method: "PUT",
      body: JSON.stringify({ url }),
      signal: ctl.signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      headers: { Authorization: authHeader(event), "Content-Type": "application/json" }
    });
  } catch {
    if (signal?.aborted) throw fail("cancel");
    throw fail(ctl.signal.aborted ? "timeout" : "network");
  } finally {
    clearTimeout(timer4);
    signal?.removeEventListener("abort", onAbort);
  }
  if (!res.ok) throw fail("http", { status: res.status });
  return true;
}
async function mirrorAll(servers, url, opts = {}) {
  return Promise.all(servers.map(async (server) => {
    try {
      await mirrorBlob(server, url, opts);
      return { server, ok: true };
    } catch (e) {
      return { server, ok: false, code: e.message, ...e.status ? { status: e.status } : {} };
    }
  }));
}
function serverListTemplate(servers, created_at = Math.floor(Date.now() / 1e3)) {
  const list = [...new Set(servers.map(normalizeServerUrl).filter(Boolean))].slice(0, MAX_SERVERS);
  if (!list.length) throw new Error("EMPTY");
  return { kind: 10063, created_at, content: "", tags: list.map((u) => ["server", u]) };
}
function parseServerList(event) {
  const out = [];
  if (event?.kind !== 10063) return out;
  for (const tag of Array.isArray(event.tags) ? event.tags : []) {
    if (tag?.[0] !== "server") continue;
    const u = normalizeServerUrl(tag[1]);
    if (u && !out.includes(u) && out.length < MAX_SERVERS) out.push(u);
  }
  return out;
}
var MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, MAX_SERVERS, DEFAULT_SERVERS, AUTH_TTL, HEX643, EXT, VIDEO_TYPES, IMAGE_TYPES, base64url, authHeader;
var init_blossom = __esm({
  "js/nostr/blossom.js"() {
    init_relayurl();
    MAX_IMAGE_BYTES = 10 * 1024 * 1024;
    MAX_VIDEO_BYTES = 50 * 1024 * 1024;
    MAX_SERVERS = 8;
    DEFAULT_SERVERS = ["https://blossom.primal.net"];
    AUTH_TTL = 300;
    HEX643 = /^[0-9a-f]{64}$/;
    EXT = {
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      webp: "image/webp",
      gif: "image/gif",
      heic: "image/heic",
      heif: "image/heif",
      avif: "image/avif",
      mp4: "video/mp4",
      m4v: "video/mp4",
      mov: "video/quicktime",
      webm: "video/webm"
    };
    VIDEO_TYPES = /* @__PURE__ */ new Set(["video/mp4", "video/x-m4v", "video/quicktime", "video/webm"]);
    IMAGE_TYPES = /* @__PURE__ */ new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif", "image/avif"]);
    base64url = (text2) => {
      const bytes = new TextEncoder().encode(text2);
      let bin = "";
      for (const b of bytes) bin += String.fromCharCode(b);
      return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    };
    authHeader = (event) => `Nostr ${base64url(JSON.stringify(event))}`;
  }
});

// js/nostr/bookmarks.js
var bookmarks_exports = {};
__export(bookmarks_exports, {
  MAX_BOOKMARKS: () => MAX_BOOKMARKS,
  bookmarksTemplate: () => bookmarksTemplate,
  parseBookmarks: () => parseBookmarks
});
function parseBookmarks(event) {
  if (event?.kind !== 10003 || !Array.isArray(event.tags)) return [];
  const ids = [];
  for (const t2 of event.tags) {
    const v = t2[1] ?? "";
    if (t2[0] === "e" && HEX644.test(v) && !ids.includes(v)) ids.push(v);
    else if (t2[0] === "a" && /^30023:[0-9a-f]{64}:.{0,200}$/s.test(v) && !ids.includes(v)) ids.push(v);
  }
  return ids.reverse().slice(0, MAX_BOOKMARKS);
}
function bookmarksTemplate(previous, op, now2 = Math.floor(Date.now() / 1e3)) {
  const id = String(op?.id ?? "").toLowerCase();
  if (!HEX644.test(id)) throw new Error("INVALID_VALUE");
  const tags = (previous?.tags ?? []).map((t2) => [...t2]);
  const has = tags.some((t2) => t2[0] === "e" && t2[1] === id);
  if (op.type === "add") {
    if (has) throw new Error("NO_CHANGE");
    if (tags.filter((t2) => t2[0] === "e").length >= MAX_BOOKMARKS) throw new Error("MAX");
    tags.push(["e", id]);
  } else if (op.type === "remove") {
    if (!has) throw new Error("NO_CHANGE");
    for (let i = tags.length - 1; i >= 0; i--) if (tags[i][0] === "e" && tags[i][1] === id) tags.splice(i, 1);
  } else throw new Error("INVALID_VALUE");
  return { kind: 10003, created_at: Math.max(now2, (previous?.created_at ?? 0) + 1), tags, content: typeof previous?.content === "string" ? previous.content : "" };
}
var HEX644, MAX_BOOKMARKS;
var init_bookmarks = __esm({
  "js/nostr/bookmarks.js"() {
    HEX644 = /^[0-9a-f]{64}$/;
    MAX_BOOKMARKS = 500;
  }
});

// js/nostr/cleanurl.js
var cleanurl_exports = {};
__export(cleanurl_exports, {
  cleanText: () => cleanText2,
  cleanUrl: () => cleanUrl
});
function isTracking(key, host, path) {
  const k = decode(key).toLowerCase();
  if (EXACT.has(k) || PREFIX.some((p) => k.startsWith(p))) return true;
  return SITE.some((s) => s.host.test(host) && s.keys.includes(k) && (!s.path || s.path.test(path)));
}
function cleanUrl(url) {
  const m = /^(https?:\/\/)([^/?#\s]+)([^?#\s]*)(\?[^#\s]*)?(#\S*)?$/i.exec(url);
  if (!m || !m[4]) return url;
  const [, scheme, authority, path, query, hash = ""] = m;
  const host = authority.replace(/^.*@/, "").replace(/:\d+$/, "");
  const kept = query.slice(1).split("&").filter((p) => p && !isTracking(p.split("=")[0], host, path));
  return `${scheme}${authority}${path}${kept.length ? `?${kept.join("&")}` : ""}${hash}`;
}
function cleanText2(text2) {
  return String(text2).replace(/https?:\/\/[^\s<>"]+/gi, (u) => {
    const tail = /[.,;:!?)\]}'»]+$/.exec(u)?.[0] ?? "";
    return cleanUrl(tail ? u.slice(0, -tail.length) : u) + tail;
  });
}
var EXACT, PREFIX, SITE, decode;
var init_cleanurl = __esm({
  "js/nostr/cleanurl.js"() {
    EXACT = /* @__PURE__ */ new Set(["fbclid", "gclid", "gclsrc", "dclid", "wbraid", "gbraid", "msclkid", "yclid", "twclid", "ttclid", "mc_eid", "mc_cid", "igshid", "igsh", "ref_src", "ref_url", "_ga", "_gl", "_hsenc", "_hsmi", "mkt_tok", "vero_id", "oly_enc_id", "oly_anon_id", "trk", "trkcampaign", "fb_action_ids", "fb_action_types", "fb_source", "s_cid"]);
    PREFIX = ["utm_", "mtm_", "pk_", "hsa_"];
    SITE = [
      { host: /(^|\.)(youtube\.com|youtu\.be|spotify\.com)$/i, keys: ["si"] },
      { host: /(^|\.)(x\.com|twitter\.com)$/i, keys: ["s", "t"], path: /\/status\//i }
    ];
    decode = (k) => {
      try {
        return decodeURIComponent(k.replace(/\+/g, " "));
      } catch {
        return k;
      }
    };
  }
});

// js/nostr/nip19.js
var nip19_exports = {};
__export(nip19_exports, {
  Nip19Error: () => Nip19Error,
  bytesToHex: () => bytesToHex,
  decode: () => decode2,
  hexToBytes: () => hexToBytes,
  lnurlDecode: () => lnurlDecode,
  lnurlEncode: () => lnurlEncode,
  naddrEncode: () => naddrEncode,
  neventEncode: () => neventEncode,
  noteEncode: () => noteEncode,
  nprofileEncode: () => nprofileEncode,
  npubEncode: () => npubEncode
});
function polymod(values) {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = (chk & 33554431) << 5 ^ v;
    for (let i = 0; i < 5; i++) if (top >> i & 1) chk ^= GEN[i];
  }
  return chk;
}
function convertBits(data, from, to, pad) {
  let acc = 0, bits = 0;
  const out = [], max = (1 << to) - 1;
  for (const v of data) {
    if (v < 0 || v >> from) throw new Nip19Error("invalid");
    acc = acc << from | v;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push(acc >> bits & max);
    }
    acc &= (1 << bits) - 1;
  }
  if (pad) {
    if (bits) out.push(acc << to - bits & max);
  } else if (bits >= from || acc << to - bits & max) throw new Nip19Error("invalid");
  return out;
}
function bech32Decode(str) {
  if (str.length < 8 || str.length > 5e3) throw new Nip19Error("invalid");
  if (str !== str.toLowerCase() && str !== str.toUpperCase()) throw new Nip19Error("invalid");
  const s = str.toLowerCase();
  const pos = s.lastIndexOf("1");
  if (pos < 1 || pos + 7 > s.length) throw new Nip19Error("invalid");
  const hrp = s.slice(0, pos);
  const data = [];
  for (const c of s.slice(pos + 1)) {
    const i = CHARSET.indexOf(c);
    if (i < 0) throw new Nip19Error("invalid");
    data.push(i);
  }
  if (polymod(hrpExpand(hrp).concat(data)) !== 1) throw new Nip19Error("invalid");
  return { hrp, bytes: Uint8Array.from(convertBits(data.slice(0, -6), 5, 8, false)) };
}
function bech32Encode(hrp, bytes) {
  const data = convertBits(bytes, 8, 5, true);
  const mod = polymod(hrpExpand(hrp).concat(data, [0, 0, 0, 0, 0, 0])) ^ 1;
  const check2 = [0, 1, 2, 3, 4, 5].map((i) => mod >> 5 * (5 - i) & 31);
  return `${hrp}1${data.concat(check2).map((i) => CHARSET[i]).join("")}`;
}
function hexToBytes(hex) {
  if (!/^([0-9a-f]{2})+$/.test(hex)) throw new Nip19Error("invalid");
  return Uint8Array.from(hex.match(/../g).map((h) => parseInt(h, 16)));
}
function parseTLV(bytes) {
  const out = {};
  for (let i = 0; i < bytes.length; ) {
    if (i + 2 > bytes.length) throw new Nip19Error("invalid");
    const type = bytes[i], len = bytes[i + 1];
    const value = bytes.slice(i + 2, i + 2 + len);
    if (value.length !== len) throw new Nip19Error("invalid");
    (out[type] ||= []).push(value);
    i += 2 + len;
  }
  return out;
}
function decode2(input) {
  const str = String(input).trim();
  if (PRIVATE.test(str)) throw new Nip19Error("private-key");
  const { hrp, bytes } = bech32Decode(str);
  try {
    switch (hrp) {
      case "npub":
        return { type: "npub", data: hex32(bytes) };
      case "note":
        return { type: "note", data: hex32(bytes) };
      case "nprofile": {
        const t2 = parseTLV(bytes);
        return { type: "nprofile", data: { pubkey: hex32(t2[0]?.[0]), relays: relayList(t2) } };
      }
      case "nevent": {
        const t2 = parseTLV(bytes);
        return { type: "nevent", data: {
          id: hex32(t2[0]?.[0]),
          relays: relayList(t2),
          author: t2[2] ? hex32(t2[2][0]) : void 0,
          kind: kind(t2)
        } };
      }
      case "naddr": {
        const t2 = parseTLV(bytes);
        const k = kind(t2);
        if (!t2[0] || !t2[2] || k === void 0) throw new Nip19Error("invalid");
        return { type: "naddr", data: { identifier: text(t2[0][0]), pubkey: hex32(t2[2][0]), kind: k, relays: relayList(t2) } };
      }
      default:
        throw new Nip19Error("invalid");
    }
  } catch (e) {
    throw e instanceof Nip19Error ? e : new Nip19Error("invalid");
  }
}
function nprofileEncode({ pubkey, relays = [] }) {
  const enc2 = new TextEncoder();
  const parts = [Uint8Array.of(0, 32, ...need(pubkey))];
  for (const r of relays) {
    const b = enc2.encode(r);
    parts.push(Uint8Array.of(1, b.length, ...b));
  }
  return bech32Encode("nprofile", Uint8Array.from(parts.flatMap((p) => [...p])));
}
function neventEncode({ id, relays = [], author, kind: k }) {
  const enc2 = new TextEncoder();
  const parts = [Uint8Array.of(0, 32, ...need(id))];
  for (const r of relays) {
    const b = enc2.encode(r);
    parts.push(Uint8Array.of(1, b.length, ...b));
  }
  if (author) parts.push(Uint8Array.of(2, 32, ...need(author)));
  if (Number.isInteger(k) && k >= 0) parts.push(Uint8Array.of(3, 4, k >>> 24 & 255, k >>> 16 & 255, k >>> 8 & 255, k & 255));
  return bech32Encode("nevent", Uint8Array.from(parts.flatMap((p) => [...p])));
}
function naddrEncode({ identifier, pubkey, kind: k, relays = [] }) {
  const enc2 = new TextEncoder();
  const id = enc2.encode(identifier);
  const kb = Uint8Array.of(k >>> 24 & 255, k >>> 16 & 255, k >>> 8 & 255, k & 255);
  const parts = [Uint8Array.of(0, id.length, ...id), Uint8Array.of(2, 32, ...need(pubkey)), Uint8Array.of(3, 4, ...kb)];
  for (const r of relays) {
    const b = enc2.encode(r);
    parts.push(Uint8Array.of(1, b.length, ...b));
  }
  return bech32Encode("naddr", Uint8Array.from(parts.flatMap((p) => [...p])));
}
function lnurlDecode(str) {
  const { hrp, bytes } = bech32Decode(String(str).trim());
  if (hrp !== "lnurl") throw new Nip19Error("invalid");
  return new TextDecoder().decode(bytes);
}
var Nip19Error, CHARSET, GEN, HEX645, PRIVATE, hrpExpand, bytesToHex, text, hex32, relayList, kind, need, npubEncode, noteEncode, lnurlEncode;
var init_nip19 = __esm({
  "js/nostr/nip19.js"() {
    Nip19Error = class extends Error {
      constructor(code) {
        super(code);
        this.code = code;
      }
      // 'private-key' | 'invalid'
    };
    CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
    GEN = [996825010, 642813549, 513874426, 1027748829, 705979059];
    HEX645 = /^[0-9a-f]{64}$/;
    PRIVATE = /^(nsec|ncryptsec)1/i;
    hrpExpand = (hrp) => [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));
    bytesToHex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    text = (b) => new TextDecoder("utf-8", { fatal: true }).decode(b);
    hex32 = (b) => {
      if (!b || b.length !== 32) throw new Nip19Error("invalid");
      return bytesToHex(b);
    };
    relayList = (tlv) => (tlv[1] || []).map(text).filter((r) => /^wss:\/\/[^\s]+$/.test(r));
    kind = (tlv) => {
      const b = tlv[3]?.[0];
      if (!b) return void 0;
      if (b.length !== 4) throw new Nip19Error("invalid");
      return new DataView(b.buffer, b.byteOffset, 4).getUint32(0);
    };
    need = (hex) => {
      if (!HEX645.test(hex)) throw new Nip19Error("invalid");
      return hexToBytes(hex);
    };
    npubEncode = (hex) => bech32Encode("npub", need(hex));
    noteEncode = (hex) => bech32Encode("note", need(hex));
    lnurlEncode = (url) => bech32Encode("lnurl", new TextEncoder().encode(url));
  }
});

// js/nostr/compose.js
var compose_exports = {};
__export(compose_exports, {
  CLIENT_NAME: () => CLIENT_NAME,
  MAX_NOTE_CHARS: () => MAX_NOTE_CHARS,
  REPORT_TYPES: () => REPORT_TYPES,
  buildDeletion: () => buildDeletion,
  buildNote: () => buildNote,
  buildReaction: () => buildReaction,
  buildReport: () => buildReport,
  buildRepost: () => buildRepost,
  parseNoteText: () => parseNoteText,
  rootOf: () => rootOf
});
function parseNoteText(text2) {
  const mentions = [];
  const content = text2.replace(REF, (all, before, _prefix, ref) => {
    let d;
    try {
      d = decode2(ref);
    } catch {
      return all;
    }
    if (d.type === "npub") mentions.push({ type: "p", pubkey: d.data });
    else if (d.type === "nprofile") mentions.push({ type: "p", pubkey: d.data.pubkey });
    else if (d.type === "note") mentions.push({ type: "q", id: d.data });
    else if (d.type === "nevent") mentions.push({ type: "q", id: d.data.id, author: d.data.author });
    else return all;
    return `${before}nostr:${ref}`;
  });
  const hashtags = [];
  for (const m of content.matchAll(HASHTAG)) {
    const tag = m[2].toLowerCase();
    if (!hashtags.includes(tag) && hashtags.length < MAX_HASHTAGS) hashtags.push(tag);
  }
  return { content, mentions, hashtags };
}
function rootOf(parent) {
  const es = (parent.tags ?? []).filter((t2) => t2[0] === "e" && HEX646.test(t2[1] ?? ""));
  const marked = es.find((t2) => t2[3] === "root");
  if (marked) return { id: marked[1], pubkey: HEX646.test(marked[4] ?? "") ? marked[4] : void 0 };
  if (es.length) return { id: es[0][1] };
  return null;
}
function buildNote(text2, { reply, client = null, media = [], created_at = now() } = {}) {
  const raw = String(text2 ?? "").trim();
  if (!raw) throw new Error("EMPTY");
  if (raw.length > MAX_NOTE_CHARS) throw new Error("TOO_LONG");
  if (PRIVATE_KEY.test(raw)) throw new Error("PRIVATE_KEY");
  const { content, mentions, hashtags } = parseNoteText(raw);
  const tags = [];
  const people = [];
  const addPerson = (pk) => {
    if (HEX646.test(pk ?? "") && !people.includes(pk) && people.length < MAX_MENTIONS) people.push(pk);
  };
  if (reply) {
    const root = rootOf(reply);
    if (root && root.id !== reply.id) {
      tags.push(["e", root.id, "", "root", ...root.pubkey ? [root.pubkey] : []]);
      tags.push(["e", reply.id, "", "reply", reply.pubkey]);
    } else tags.push(["e", reply.id, "", "root", reply.pubkey]);
    addPerson(reply.pubkey);
    for (const t2 of reply.tags ?? []) if (t2[0] === "p") addPerson(t2[1]);
  }
  for (const m of mentions) if (m.type === "p") addPerson(m.pubkey);
  for (const pk of people) tags.push(["p", pk]);
  const quoted = /* @__PURE__ */ new Set();
  for (const m of mentions) {
    if (m.type !== "q" || quoted.has(m.id)) continue;
    quoted.add(m.id);
    tags.push(["q", m.id, "", ...m.author ? [m.author] : []]);
  }
  for (const h of hashtags) tags.push(["t", h]);
  for (const m of media.slice(0, 10)) {
    const url = Array.isArray(m) && m[0] === "imeta" ? m.find((p) => typeof p === "string" && p.startsWith("url "))?.slice(4) : null;
    if (url && content.includes(url)) tags.push(m);
  }
  if (client) tags.push(["client", String(client).slice(0, 40)]);
  return { kind: 1, created_at, tags, content };
}
function buildReaction(target2, symbol = "+", created_at = now()) {
  return { kind: 7, created_at, content: symbol, tags: [["e", target2.id], ["p", target2.pubkey], ["k", String(target2.kind)]] };
}
function buildRepost(target2, created_at = now()) {
  const kind2 = target2.kind === 1 ? 6 : 16;
  return {
    kind: kind2,
    created_at,
    content: JSON.stringify(target2),
    tags: [["e", target2.id, ""], ["p", target2.pubkey], ...kind2 === 16 ? [["k", String(target2.kind)]] : []]
  };
}
function buildReport(target2, type, created_at = now(), { withAuthor = false } = {}) {
  if (!REPORT_TYPES.includes(type)) throw new Error("invalid-type");
  return { kind: 1984, created_at, tags: [["e", target2.id, type], withAuthor ? ["p", target2.pubkey, type] : ["p", target2.pubkey]], content: "" };
}
function buildDeletion(target2, pubkey, created_at = now()) {
  if (!pubkey || target2.pubkey !== pubkey) throw new Error("NOT_OWN");
  return { kind: 5, created_at, content: "", tags: [["e", target2.id], ["k", String(target2.kind)]] };
}
var MAX_NOTE_CHARS, MAX_HASHTAGS, MAX_MENTIONS, HEX646, REF, PRIVATE_KEY, HASHTAG, now, CLIENT_NAME, REPORT_TYPES;
var init_compose = __esm({
  "js/nostr/compose.js"() {
    init_nip19();
    MAX_NOTE_CHARS = 6e3;
    MAX_HASHTAGS = 10;
    MAX_MENTIONS = 20;
    HEX646 = /^[0-9a-f]{64}$/;
    REF = /(^|[^a-z0-9])(nostr:)?((?:npub|nprofile|nevent|note)1[02-9ac-hj-np-z]{20,})/g;
    PRIVATE_KEY = /nsec1[02-9ac-hj-np-z]{40,}/i;
    HASHTAG = /(^|[\s(])#([\p{L}\p{N}_]{1,60})/gu;
    now = () => Math.floor(Date.now() / 1e3);
    CLIENT_NAME = "Libestria Web";
    REPORT_TYPES = ["spam", "impersonation", "illegal", "nudity", "malware", "other"];
  }
});

// js/nostr/contacts.js
var contacts_exports = {};
__export(contacts_exports, {
  MAX_FOLLOWS: () => MAX_FOLLOWS,
  buildContactsTemplate: () => buildContactsTemplate,
  parseContacts: () => parseContacts
});
function parseContacts(event) {
  if (!event || event.kind !== 3 || !Array.isArray(event.tags)) return [];
  const out = [];
  const seen4 = /* @__PURE__ */ new Set();
  for (const tag of event.tags) {
    if (tag[0] !== "p" || !HEX647.test(tag[1] ?? "") || seen4.has(tag[1])) continue;
    seen4.add(tag[1]);
    out.push(tag[1]);
    if (out.length >= MAX_FOLLOWS) break;
  }
  return out;
}
function buildContactsTemplate(prev, action, target2, now2 = Math.floor(Date.now() / 1e3)) {
  if (!HEX647.test(target2)) throw new Error("invalid-target");
  const tags = Array.isArray(prev?.tags) ? prev.tags.map((t2) => [...t2]) : [];
  const has = tags.some((t2) => t2[0] === "p" && t2[1] === target2);
  let next;
  if (action === "follow") {
    if (has) return null;
    if (parseContacts({ kind: 3, tags }).length >= MAX_FOLLOWS) throw new Error("too-many");
    next = [...tags, ["p", target2]];
  } else if (action === "unfollow") {
    if (!has) return null;
    next = tags.filter((t2) => !(t2[0] === "p" && t2[1] === target2));
  } else throw new Error("invalid-action");
  return { kind: 3, created_at: Math.max(now2, (prev?.created_at ?? 0) + 1), tags: next, content: typeof prev?.content === "string" ? prev.content : "" };
}
var HEX647, MAX_FOLLOWS;
var init_contacts = __esm({
  "js/nostr/contacts.js"() {
    HEX647 = /^[0-9a-f]{64}$/;
    MAX_FOLLOWS = 5e3;
  }
});

// js/nostr/content.js
var content_exports = {};
__export(content_exports, {
  noteHref: () => noteHref,
  quoteRefs: () => quoteRefs,
  tokenizeContent: () => tokenizeContent
});
function safeHttps(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.username || u.password || !u.hostname.includes(".")) return null;
    return u.href;
  } catch {
    return null;
  }
}
function tokenizeContent(text2) {
  const out = [];
  const pushText = (s) => {
    if (s) out.push({ type: "text", text: s });
  };
  let last = 0;
  const src = String(text2 ?? "");
  for (const m of src.matchAll(TOKEN)) {
    const [all, before1, ref, url, before2, tag, before3, bare] = m;
    const lead = (before1 ?? "").length + (before2 ?? "").length + (before3 ?? "").length;
    const start2 = m.index + lead;
    let end = m.index + all.length;
    let token4 = null;
    if (ref) {
      try {
        const d = decode2(ref);
        if (d.type === "npub") token4 = { type: "mention", pubkey: d.data };
        else if (d.type === "nprofile") token4 = { type: "mention", pubkey: d.data.pubkey };
        else if (d.type === "note") token4 = { type: "note", id: d.data };
        else if (d.type === "nevent") token4 = { type: "note", id: d.data.id };
        else if (d.type === "naddr") token4 = { type: "addr", kind: d.data.kind, pubkey: d.data.pubkey, identifier: d.data.identifier };
      } catch {
      }
    } else if (url) {
      const trimmed = url.replace(TRAILING, "");
      end = m.index + trimmed.length;
      const href = safeHttps(trimmed);
      if (href) token4 = { type: "link", url: href, label: trimmed.replace(/^https:\/\//, ""), image: IMAGE.test(new URL(href).pathname), ...VIDEO.test(new URL(href).pathname) ? { video: true } : {} };
    } else if (bare) {
      const trimmed = bare.replace(TRAILING, "");
      end = m.index + lead + trimmed.length;
      const href = safeHttps(`https://${trimmed}`);
      if (href) token4 = { type: "link", url: href, label: trimmed, image: false };
    } else if (tag) token4 = { type: "hashtag", tag: tag.toLowerCase(), raw: tag };
    if (!token4) continue;
    pushText(src.slice(last, start2));
    out.push(token4);
    last = end;
  }
  pushText(src.slice(last));
  return out;
}
function quoteRefs(tokens, max = 3) {
  const seen4 = /* @__PURE__ */ new Set(), out = [];
  for (const tk of tokens) {
    const ref = tk.type === "note" ? { id: tk.id } : tk.type === "addr" ? { kind: tk.kind, pubkey: tk.pubkey, identifier: tk.identifier } : null;
    if (!ref) continue;
    const key = ref.id ?? `${ref.kind}:${ref.pubkey}:${ref.identifier}`;
    if (seen4.has(key) || out.length >= max) continue;
    seen4.add(key);
    out.push(ref);
  }
  return out;
}
var TLD, TOKEN, IMAGE, VIDEO, TRAILING, noteHref;
var init_content = __esm({
  "js/nostr/content.js"() {
    init_nip19();
    TLD = "com|org|net|io|fr|app|dev|co|me|xyz|info|eu|de|uk|ch|be|ca|us|tv|ai|gg|ly|cc|one|social|news|live|bit|btc|cash|money|tech|blog|site|online|wiki|cloud|page|link|chat|nl|es|it|pt|se|no|dk|fi|pl|jp|au|nz|br|in|ru|ro|at|lu|ie|is|ws|fm|so|pub|ink|art|zone|world|network|systems|digital|media|studio|store|shop|run|lol";
    TOKEN = new RegExp(String.raw`(^|[^a-z0-9])(?:nostr:)?((?:npub|nprofile|nevent|note|naddr)1[02-9ac-hj-np-z]{20,})|(https:\/\/[^\s<>"'\x60]+)|(^|[^\p{L}\p{N}_&#/])#([\p{L}\p{N}_]{1,60})|(^|[^\p{L}\p{N}_@.:/&#=%+~-])((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:${TLD})(?!\.?[\p{L}\p{N}_@-])(?:\/[^\s<>"'\x60]*)?)`, "giu");
    IMAGE = /\.(?:jpe?g|png|gif|webp|avif)$/i;
    VIDEO = /\.(?:mp4|webm|mov|m4v)$/i;
    TRAILING = /[.,;:!?)\]}»”’]+$/;
    noteHref = (id) => `#/note/${noteEncode(id)}`;
  }
});

// js/nostr/dm.js
var dm_exports = {};
__export(dm_exports, {
  DmError: () => DmError,
  buildRumor: () => buildRumor,
  convId: () => convId,
  cryptoFromLib: () => cryptoFromLib,
  legacyGroup: () => legacyGroup,
  participantsOf: () => participantsOf,
  partnersOf: () => partnersOf,
  toRecord: () => toRecord,
  unwrap: () => unwrap,
  wrapFor: () => wrapFor
});
function cryptoFromLib(lib2) {
  const n = lib2?.nip44;
  const getKey2 = n?.getConversationKey ?? n?.v2?.utils?.getConversationKey;
  const enc2 = n?.encrypt ?? n?.v2?.encrypt;
  const dec2 = n?.decrypt ?? n?.v2?.decrypt;
  const needed = [getKey2, enc2, dec2, lib2?.finalizeEvent, lib2?.generateSecretKey, lib2?.getPublicKey, lib2?.getEventHash, lib2?.verifyEvent];
  if (!needed.every((f) => typeof f === "function")) throw new DmError("unsupported");
  return {
    generateSecretKey: lib2.generateSecretKey,
    getPublicKey: lib2.getPublicKey,
    finalizeEvent: lib2.finalizeEvent,
    getEventHash: lib2.getEventHash,
    verifyEvent: lib2.verifyEvent,
    encryptWith: (sk, pk, text2) => enc2(text2, getKey2(sk, pk))
  };
}
function buildRumor({ content, pubkey, recipients, replyTo, subject }, crypto3, now2 = Math.floor(Date.now() / 1e3)) {
  const text2 = String(content ?? "").trim();
  const rcpts = [...new Set(recipients ?? [])].filter((p) => HEX648.test(p ?? ""));
  if (!text2 || text2.length > MAX_CONTENT || !rcpts.length || !HEX648.test(pubkey ?? "")) throw new DmError("invalid");
  const tags = rcpts.map((p) => ["p", p]);
  if (HEX648.test(replyTo ?? "")) tags.push(["e", replyTo, "", "reply"]);
  if (subject) tags.push(["subject", String(subject).slice(0, 200)]);
  const rumor = { kind: 14, pubkey, created_at: now2, tags, content: text2 };
  rumor.id = crypto3.getEventHash(rumor);
  return rumor;
}
async function wrapFor(rumor, recipientPubkey, signer, crypto3, now2 = Math.floor(Date.now() / 1e3)) {
  if (!signer?.nip44) throw new DmError("signer");
  let sealContent;
  try {
    sealContent = await signer.nip44.encrypt(recipientPubkey, JSON.stringify(rumor));
  } catch {
    throw new DmError("signer");
  }
  let seal2;
  try {
    seal2 = await signer.signEvent({ kind: 13, created_at: randomPast(now2), tags: [], content: sealContent });
  } catch {
    throw new DmError("signer");
  }
  const sk = crypto3.generateSecretKey();
  const content = crypto3.encryptWith(sk, recipientPubkey, JSON.stringify(seal2));
  return crypto3.finalizeEvent({ kind: 1059, created_at: randomPast(now2), tags: [["p", recipientPubkey]], content }, sk);
}
async function unwrap(wrap3, me3, signer, crypto3) {
  if (wrap3?.kind !== 1059 || !HEX648.test(wrap3.pubkey ?? "") || typeof wrap3.content !== "string") throw new DmError("kind");
  if (!signer?.nip44) throw new DmError("signer");
  let sealJson;
  try {
    sealJson = await signer.nip44.decrypt(wrap3.pubkey, wrap3.content);
  } catch (e) {
    const err = new DmError("signer");
    err.cause = e;
    throw err;
  }
  const seal2 = parse(sealJson);
  if (!seal2 || seal2.kind !== 13 || !HEX648.test(seal2.pubkey ?? "") || typeof seal2.content !== "string" || !crypto3.verifyEvent(seal2)) throw new DmError("seal");
  let rumorJson;
  try {
    rumorJson = await signer.nip44.decrypt(seal2.pubkey, seal2.content);
  } catch (e) {
    const err = new DmError("signer");
    err.cause = e;
    throw err;
  }
  const rumor = parse(rumorJson);
  if (!rumor || rumor.kind !== 14 || typeof rumor.content !== "string" || rumor.content.length > MAX_CONTENT || !isTags(rumor.tags) || !Number.isInteger(rumor.created_at)) throw new DmError("invalid");
  if (rumor.pubkey !== seal2.pubkey) throw new DmError("spoofed");
  const clean3 = { kind: 14, pubkey: rumor.pubkey, created_at: rumor.created_at, tags: rumor.tags, content: rumor.content };
  clean3.id = crypto3.getEventHash(clean3);
  const participants = participantsOf(clean3);
  if (!participants.includes(me3)) throw new DmError("not-for-me");
  return { rumor: clean3, participants, conv: convId(participants) };
}
function participantsOf(rumor) {
  const set2 = /* @__PURE__ */ new Set([rumor.pubkey]);
  for (const t2 of rumor.tags) if (t2[0] === "p" && HEX648.test(t2[1] ?? "")) set2.add(t2[1]);
  return [...set2].sort();
}
function toRecord(opened, me3, wrapId) {
  const { rumor, participants, conv } = opened;
  const subject = rumor.tags.find((t2) => t2[0] === "subject")?.[1];
  const replyTo = rumor.tags.find((t2) => t2[0] === "e" && HEX648.test(t2[1] ?? ""))?.[1];
  return {
    id: rumor.id,
    conv,
    participants,
    from: rumor.pubkey,
    mine: rumor.pubkey === me3,
    created_at: rumor.created_at,
    content: rumor.content,
    ...subject ? { subject: subject.slice(0, 200) } : {},
    ...replyTo ? { replyTo } : {},
    wrapId,
    me: me3
  };
}
function partnersOf(participants, me3) {
  const others = participants.filter((p) => p !== me3);
  return others.length ? others : [me3];
}
function legacyGroup(events, me3) {
  const out = /* @__PURE__ */ new Map();
  const seen4 = /* @__PURE__ */ new Set();
  for (const ev of events ?? []) {
    if (ev?.kind !== 4 || typeof ev.content !== "string" || !Array.isArray(ev.tags) || seen4.has(ev.id)) continue;
    const to = ev.tags.find((t2) => t2[0] === "p" && HEX648.test(t2[1] ?? ""))?.[1];
    if (!to) continue;
    const mine = ev.pubkey === me3;
    const partner = mine ? to : ev.pubkey;
    if (!mine && to !== me3) continue;
    seen4.add(ev.id);
    if (!out.has(partner)) out.set(partner, []);
    out.get(partner).push({ id: ev.id, mine, created_at: ev.created_at, content: ev.content });
  }
  for (const list of out.values()) list.sort((a, b) => a.created_at - b.created_at);
  return out;
}
var HEX648, MAX_CONTENT, MAX_TAGS, TWO_DAYS, DmError, randomPast, parse, isTags, convId;
var init_dm = __esm({
  "js/nostr/dm.js"() {
    HEX648 = /^[0-9a-f]{64}$/;
    MAX_CONTENT = 2e4;
    MAX_TAGS = 100;
    TWO_DAYS = 2 * 86400;
    DmError = class extends Error {
      constructor(code) {
        super(code);
        this.code = code;
      }
      // unsupported | signer | seal | spoofed | invalid | kind | not-for-me
    };
    randomPast = (now2) => {
      const a = new Uint32Array(1);
      globalThis.crypto.getRandomValues(a);
      return now2 - a[0] % TWO_DAYS;
    };
    parse = (text2) => {
      try {
        const v = JSON.parse(text2);
        return v && typeof v === "object" && !Array.isArray(v) ? v : null;
      } catch {
        return null;
      }
    };
    isTags = (t2) => Array.isArray(t2) && t2.length <= MAX_TAGS && t2.every((x) => Array.isArray(x) && x.every((s) => typeof s === "string"));
    convId = (participants) => [...participants].sort().join(",");
  }
});

// js/nostr/linkpreview.js
var linkpreview_exports = {};
__export(linkpreview_exports, {
  DEFAULT_SERVICE: () => DEFAULT_SERVICE,
  LEGACY_SERVICE: () => LEGACY_SERVICE,
  buildEndpoint: () => buildEndpoint,
  firstLinkUrl: () => firstLinkUrl,
  decodeEntities: () => decodeEntities,
  parsePreview: () => parsePreview,
  previewLinkUrls: () => previewLinkUrls,
  validTemplate: () => validTemplate
});
function validTemplate(tpl) {
  if (typeof tpl !== "string" || !tpl.includes("{url}") || tpl.length > 300) return false;
  try {
    const u = new URL(tpl.replace("{url}", "x"));
    return u.protocol === "https:" && !u.username && !u.password && u.hostname.includes(".");
  } catch {
    return false;
  }
}
function httpsUrl2(v) {
  const raw = typeof v === "string" ? v : v?.url;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && !u.username && !u.password ? u.href : "";
  } catch {
    return "";
  }
}
const NAMED_ENTITIES = (() => {
  const m = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", OElig: 'Œ', oelig: 'œ', Scaron: 'Š', scaron: 'š', Yuml: 'Ÿ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', dagger: '†', bull: '•', hellip: '…', permil: '‰', euro: '€', trade: '™', larr: '←', rarr: '→' };
  const latin1 = 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'.split(' ');
  latin1.forEach((name, i) => { m[name] = String.fromCharCode(160 + i); });
  return m;
})();
// Décode les entités HTML d'un texte (une seule passe, sans analyse HTML ni innerHTML) : &egrave; &quot; &#039; &#x27;…
// Une entité inconnue ou invalide reste telle quelle.
function decodeEntities(text) {
  if (typeof text !== 'string' || !text.includes('&')) return text;
  return text.replace(/&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{1,9});/g, (whole, body) => {
    if (body[0] === '#') {
      const cp = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : whole;
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, body) ? NAMED_ENTITIES[body] : whole;
  });
}

function parsePreview(json, pageUrl) {
  if (!json || typeof json !== "object") return null;
  if (json.status && json.status !== "success") return null;
  const d = json.data && typeof json.data === "object" ? json.data : json;
  const title = clean2(decodeEntities(d.title), 160), description = clean2(decodeEntities(d.description), 300), image = httpsUrl2(d.image);
  if (!title && !image) return null;
  let host = "";
  try {
    host = new URL(pageUrl).hostname.replace(/^www\./, "");
  } catch {
  }
  return { title, description, image, host };
}
var DEFAULT_SERVICE, LEGACY_SERVICE, buildEndpoint, clean2, firstLinkUrl, previewLinkUrls;
var init_linkpreview = __esm({
  "js/nostr/linkpreview.js"() {
    DEFAULT_SERVICE = "https://apercu-libestria.libestria.workers.dev/?url={url}";
    LEGACY_SERVICE = "https://api.microlink.io/?url={url}";
    buildEndpoint = (tpl, pageUrl) => tpl.replace("{url}", encodeURIComponent(pageUrl));
    clean2 = (v, max) => typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
    firstLinkUrl = (tokens) => tokens.find((tk) => tk.type === "link" && !tk.image && !tk.video)?.url ?? null;
    previewLinkUrls = (tokens, max = 10) => [...new Set(tokens.filter((tk) => tk.type === "link" && !tk.image && !tk.video).map((tk) => tk.url))].slice(0, max);
  }
});

// js/nostr/mentions.js
var mentions_exports = {};
__export(mentions_exports, {
  expandMentions: () => expandMentions,
  fold: () => fold,
  mentionLabel: () => mentionLabel,
  mentionQuery: () => mentionQuery,
  profileName: () => profileName,
  profileSub: () => profileSub,
  rankProfiles: () => rankProfiles
});
function mentionQuery(text2, caret) {
  const m = /(^|[\s(])@([^\s@]{1,40})$/.exec(String(text2).slice(0, caret));
  return m ? { start: caret - m[2].length - 1, query: m[2] } : null;
}
function rankProfiles(entries, query, follows2 = /* @__PURE__ */ new Set(), limit = 6) {
  const q = fold(query);
  if (!q) return [];
  const out = [];
  for (const { pk, profile: p } of entries) {
    if (!p) continue;
    const names = [fold(p.displayName), fold(p.name)].filter(Boolean);
    const id = fold(p.nip05).split("@")[0];
    let score = null;
    if (names.some((n) => n.startsWith(q))) score = 0;
    else if (names.some((n) => n.split(/[\s._-]+/).some((w) => w.startsWith(q)))) score = 1;
    else if (names.some((n) => n.includes(q))) score = 2;
    else if (id && id.startsWith(q)) score = 3;
    else if (id && id.includes(q)) score = 4;
    if (score === null) continue;
    out.push({ pk, profile: p, score: score + (follows2.has(pk) ? 0 : 0.5) });
  }
  out.sort((a, b) => a.score - b.score || profileName(a.profile, a.pk).localeCompare(profileName(b.profile, b.pk)));
  return out.slice(0, limit);
}
function mentionLabel(profile, pk, taken = /* @__PURE__ */ new Map()) {
  const base = `@${profileName(profile, pk).replace(/\s+/g, " ")}`;
  if (!taken.has(base) || taken.get(base) === pk) return base;
  return `${base}\xB7${pk.slice(0, 4)}`;
}
function expandMentions(text2, labels) {
  let out = String(text2);
  const sorted = [...labels].sort((a, b) => b[0].length - a[0].length);
  for (const [label2, pk] of sorted) {
    const re = new RegExp(`(^|[\\s(])${escapeRe(label2)}(?=$|[\\s.,;:!?)\\]])`, "g");
    out = out.replace(re, (_, pre) => `${pre}nostr:${npubEncode(pk)}`);
  }
  return out;
}
var fold, shortId, profileName, profileSub, escapeRe;
var init_mentions = __esm({
  "js/nostr/mentions.js"() {
    init_nip19();
    fold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    shortId = (pk) => {
      const n = npubEncode(pk);
      return `${n.slice(0, 9)}\u2026${n.slice(-4)}`;
    };
    profileName = (p, pk) => p?.displayName || p?.name || shortId(pk);
    profileSub = (p, pk) => p?.nip05 || shortId(pk);
    escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
});

// js/nostr/nip46.js
var nip46_exports = {};
__export(nip46_exports, {
  Nip46Error: () => Nip46Error,
  PERMS: () => PERMS,
  cleanRelays: () => cleanRelays,
  connectBunker: () => connectBunker,
  resilientCaller: () => resilientCaller,
  restoreBunker: () => restoreBunker,
  startNostrConnect: () => startNostrConnect
});
function cleanRelays(list) {
  const out = [];
  for (const r of Array.isArray(list) ? list : []) {
    const u = normalizeRelayUrl(r);
    if (u && !out.includes(u)) out.push(u);
  }
  return out.slice(0, 4);
}
function need2(lib2) {
  const n = lib2?.nip46;
  if (!n?.BunkerSigner || typeof lib2.generateSecretKey !== "function") throw new Nip46Error("unsupported");
  return n;
}
async function closeQuietly(signer) {
  try {
    await signer?.close?.();
  } catch {
  }
}
function resilientCaller({ get: get2, refresh, env = globalThis, retryDelay = 3e3, timeout = 9e4 }) {
  return function call(run2) {
    const doc = env.document;
    return new Promise((resolve, reject) => {
      let settled = false, pending6 = 0, wasHidden = false, timer4 = null;
      const errors = [];
      const cleanup2 = () => {
        doc?.removeEventListener?.("visibilitychange", onVis);
        clearTimeout(timer4);
      };
      const done3 = (fn, v) => {
        if (settled) return;
        settled = true;
        cleanup2();
        fn(v);
      };
      const track = (promise) => {
        pending6++;
        withTimeout(promise, timeout).then((v) => done3(resolve, v), (e) => {
          errors.push(e);
          if (--pending6 === 0) done3(reject, errors[0]);
        });
      };
      async function onVis() {
        if (doc.visibilityState === "hidden") {
          wasHidden = true;
          return;
        }
        if (!wasHidden) return;
        wasHidden = false;
        clearTimeout(timer4);
        timer4 = setTimeout(async () => {
          if (settled) return;
          try {
            await refresh();
          } catch {
            return;
          }
          if (!settled) track(run2(get2()));
        }, retryDelay);
      }
      doc?.addEventListener?.("visibilitychange", onVis);
      let first2;
      try {
        first2 = run2(get2());
      } catch (e) {
        return done3(reject, e);
      }
      track(first2);
    });
  };
}
function wrap(signer0, { pubkey, clientKey, bunkerPubkey, relays, rebuild }) {
  let signer = signer0;
  const call = resilientCaller({
    get: () => signer,
    refresh: async () => {
      if (!rebuild) throw new Nip46Error("failed");
      const old = signer;
      signer = rebuild();
      await closeQuietly(old);
    }
  });
  const has = (name) => typeof signer0?.[name] === "function";
  const crypto44 = has("nip44Encrypt") && has("nip44Decrypt");
  const crypto04 = has("nip04Encrypt") && has("nip04Decrypt");
  const text2 = (v) => {
    if (typeof v !== "string") throw new Nip46Error("failed");
    return v;
  };
  return {
    pubkey,
    saved: { pubkey, clientKey: bytesToHex(clientKey), bunker: { pubkey: bunkerPubkey, relays } },
    async signEvent(tpl) {
      const ev = await call((sg) => sg.signEvent(tpl));
      if (!matchesTemplate(ev, tpl, pubkey)) throw new Nip46Error("failed");
      return ev;
    },
    // null si la bibliothèque ne sait pas faire ; sinon le signeur peut encore refuser (permission) : l'erreur remonte.
    nip44: crypto44 ? {
      encrypt: async (pk, plain) => text2(await call((sg) => sg.nip44Encrypt(pk, plain))),
      decrypt: async (pk, cipher) => text2(await call((sg) => sg.nip44Decrypt(pk, cipher)))
    } : null,
    nip04: crypto04 ? {
      encrypt: async (pk, plain) => text2(await call((sg) => sg.nip04Encrypt(pk, plain))),
      decrypt: async (pk, cipher) => text2(await call((sg) => sg.nip04Decrypt(pk, cipher)))
    } : null,
    close: () => closeQuietly(signer)
  };
}
async function finish(signer, meta, timeout) {
  const pubkey = await withTimeout(signer.getPublicKey(), timeout);
  if (typeof pubkey !== "string" || !HEX649.test(pubkey)) throw new Nip46Error("failed");
  return wrap(signer, { ...meta, pubkey });
}
async function connectBunker(input, { lib: lib2, timeout = 12e4 } = {}) {
  lib2 ||= await loadLib();
  const n = need2(lib2);
  const text2 = String(input ?? "").trim();
  if (!text2 || text2.length > 2e3 || /^(nsec|ncryptsec)1/i.test(text2) || !/^bunker:\/\//i.test(text2)) throw new Nip46Error("invalid");
  let bp;
  try {
    bp = await withTimeout(n.parseBunkerInput(text2), 15e3);
  } catch (e) {
    throw e instanceof Nip46Error ? e : new Nip46Error("invalid");
  }
  if (!bp || !HEX649.test(bp.pubkey ?? "")) throw new Nip46Error("invalid");
  const relays = cleanRelays(bp.relays);
  if (!relays.length) throw new Nip46Error("no-relays");
  const clientKey = lib2.generateSecretKey();
  const signer = n.BunkerSigner.fromBunker(clientKey, { pubkey: bp.pubkey, relays, secret: bp.secret ?? null }, {});
  const rebuild = () => n.BunkerSigner.fromBunker(clientKey, { pubkey: bp.pubkey, relays, secret: null }, {});
  try {
    await withTimeout(signer.connect(), timeout);
    return await finish(signer, { clientKey, bunkerPubkey: bp.pubkey, relays, rebuild }, 6e4);
  } catch (e) {
    await closeQuietly(signer);
    throw e instanceof Nip46Error ? e : new Nip46Error("failed");
  }
}
async function startNostrConnect({ relays, name = "Client Nostr", url, lib: lib2, maxWait = 3e5 } = {}) {
  lib2 ||= await loadLib();
  const n = need2(lib2);
  if (typeof n.createNostrConnectURI !== "function" || typeof n.BunkerSigner.fromURI !== "function" || typeof lib2.getPublicKey !== "function") throw new Nip46Error("unsupported");
  const list = cleanRelays(relays).slice(0, 3);
  if (!list.length) throw new Nip46Error("no-relays");
  const clientKey = lib2.generateSecretKey();
  const secret = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  const uri = n.createNostrConnectURI({ clientPubkey: lib2.getPublicKey(clientKey), relays: list, secret, perms: PERMS, name, url });
  let cancelled = false;
  const promise = (async () => {
    let signer;
    try {
      signer = await n.BunkerSigner.fromURI(clientKey, uri, {}, maxWait);
      if (cancelled) throw new Nip46Error("cancelled");
      const bunkerPubkey = signer.bp?.pubkey;
      const known = HEX649.test(bunkerPubkey ?? "");
      const rebuild = known ? () => n.BunkerSigner.fromBunker(clientKey, { pubkey: bunkerPubkey, relays: list, secret: null }, {}) : void 0;
      return await finish(signer, { clientKey, bunkerPubkey: known ? bunkerPubkey : "0".repeat(64), relays: list, rebuild }, 6e4);
    } catch (e) {
      await closeQuietly(signer);
      throw e instanceof Nip46Error ? e : new Nip46Error("failed");
    }
  })();
  promise.catch(() => {
  });
  return { uri, wait: () => promise, cancel: () => {
    cancelled = true;
  } };
}
async function restoreBunker(saved, { lib: lib2 } = {}) {
  lib2 ||= await loadLib();
  const n = need2(lib2);
  const relays = cleanRelays(saved?.bunker?.relays);
  if (!HEX649.test(saved?.clientKey ?? "") || !HEX649.test(saved?.bunker?.pubkey ?? "") || !HEX649.test(saved?.pubkey ?? "") || !relays.length) throw new Nip46Error("invalid");
  const clientKey = hexToBytes(saved.clientKey);
  const signer = n.BunkerSigner.fromBunker(clientKey, { pubkey: saved.bunker.pubkey, relays, secret: null }, {});
  const rebuild = () => n.BunkerSigner.fromBunker(clientKey, { pubkey: saved.bunker.pubkey, relays, secret: null }, {});
  return wrap(signer, { pubkey: saved.pubkey, clientKey, bunkerPubkey: saved.bunker.pubkey, relays, rebuild });
}
var HEX649, PERMS, Nip46Error, libPromise, loadLib, withTimeout;
var init_nip46 = __esm({
  "js/nostr/nip46.js"() {
    init_relayurl();
    init_nip19();
    init_events();
    HEX649 = /^[0-9a-f]{64}$/;
    PERMS = [
      "sign_event:0",
      "sign_event:1",
      "sign_event:3",
      "sign_event:5",
      "sign_event:6",
      "sign_event:7",
      "sign_event:13",
      "sign_event:9734",
      "sign_event:10002",
      "sign_event:10007",
      "sign_event:10050",
      "sign_event:22242",
      "nip44_encrypt",
      "nip44_decrypt",
      "nip04_encrypt",
      "nip04_decrypt"
    ];
    Nip46Error = class extends Error {
      constructor(code) {
        super(code);
        this.code = code;
      }
      // invalid | no-relays | timeout | unsupported | failed
    };
    libPromise = null;
    loadLib = () => libPromise ||= import("./vendor/nostr-tools-2.26.0.bundle.js");
    withTimeout = (p, ms) => new Promise((resolve, reject) => {
      const timer4 = setTimeout(() => reject(new Nip46Error("timeout")), ms);
      Promise.resolve(p).then((v) => {
        clearTimeout(timer4);
        resolve(v);
      }, (e) => {
        clearTimeout(timer4);
        reject(e);
      });
    });
  }
});

// js/nostr/nip47.js
var nip47_exports = {};
__export(nip47_exports, {
  NwcError: () => NwcError,
  checkInfo: () => checkInfo,
  parseBalance: () => parseBalance,
  parseBudget: () => parseBudget,
  parseConnection: () => parseConnection,
  parseInfo: () => parseInfo,
  parseResponse: () => parseResponse,
  parseWalletInfo: () => parseWalletInfo,
  payRequestPlain: () => payRequestPlain,
  requestPlain: () => requestPlain,
  payRequestTemplate: () => payRequestTemplate,
  responseMatches: () => responseMatches
});
function parseConnection(input) {
  const raw = String(input ?? "").trim();
  const m = /^nostr\+walletconnect:(?:\/\/)?([0-9a-f]{64})\?(.+)$/i.exec(raw);
  if (!m) throw new NwcError("INVALID_URI");
  const params = new URLSearchParams(m[2]);
  const relays = params.getAll("relay").map(normalizeRelayUrl).filter(Boolean);
  if (!relays.length) throw new NwcError("NO_RELAY");
  const secret = (params.get("secret") ?? "").toLowerCase();
  if (!HEX6410.test(secret)) throw new NwcError("NO_SECRET");
  const lud16 = (params.get("lud16") ?? "").slice(0, 120);
  return { walletPubkey: m[1].toLowerCase(), relays: relays.slice(0, 3), secret, lud16 };
}
function payRequestPlain(invoice) {
  return JSON.stringify({ method: "pay_invoice", params: { invoice } });
}
function payRequestTemplate(walletPubkey, ciphertext, created_at = Math.floor(Date.now() / 1e3)) {
  return { kind: 23194, created_at, content: ciphertext, tags: [["p", walletPubkey], ["encryption", "nip44_v2"], ["expiration", String(created_at + 120)]] };
}
function parseInfo(event) {
  if (event?.kind !== 13194 || typeof event.content !== "string") return null;
  const methods = event.content.trim().split(/\s+/).filter(Boolean);
  const enc2 = event.tags?.find((t2) => t2[0] === "encryption")?.[1];
  return { methods, encryption: enc2 ? enc2.split(/\s+/) : ["nip04"] };
}
function checkInfo(info, method = "pay_invoice") {
  if (!info) return;
  if (!info.encryption.includes("nip44_v2")) throw new NwcError("NWC_ENCRYPTION");
  if (info.methods.length && !info.methods.includes(method)) throw new NwcError("NWC_UNSUPPORTED");
}
function requestPlain(method, params = {}) {
  return JSON.stringify({ method, params });
}
function parseResponse(plain, type = "pay_invoice") {
  let r;
  try {
    r = JSON.parse(plain);
  } catch {
    throw new NwcError("NWC_ERROR");
  }
  if (!r || typeof r !== "object") throw new NwcError("NWC_ERROR");
  if (r.error) {
    const code = String(r.error.code ?? "").slice(0, 40);
    const detail = `${code} ${String(r.error.message ?? "").slice(0, 160)}`.trim();
    throw new NwcError(ERROR_CODES[code] ?? "NWC_REFUSED", detail);
  }
  if (r.result_type !== type || !r.result || typeof r.result !== "object") throw new NwcError("NWC_ERROR");
  if (type === "pay_invoice") {
    if (typeof r.result.preimage !== "string") throw new NwcError("NWC_ERROR");
    return { preimage: r.result.preimage };
  }
  return r.result;
}
function wholeSats(msats) {
  const n = Number(msats);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n / 1e3) : null;
}
function cleanTime(v) {
  const n = Number(v);
  return Number.isInteger(n) && n > 1e9 && n < 4e9 ? n : null;
}
function parseWalletInfo(res) {
  const methods = Array.isArray(res?.methods) ? res.methods.filter((m) => typeof m === "string").map((m) => m.slice(0, 40)).slice(0, 40) : null;
  return { alias: typeof res?.alias === "string" ? res.alias.slice(0, 60) : "", methods, expiresAt: cleanTime(res?.expires_at ?? res?.expiry) };
}
function parseBalance(res) {
  const sats = wholeSats(res?.balance);
  if (sats === null) throw new NwcError("NWC_ERROR");
  return { sats };
}
function parseBudget(res) {
  const total = wholeSats(res?.total_budget);
  if (total === null || total === 0) return null;
  const used = wholeSats(res?.used_budget) ?? 0;
  const period = typeof res?.renewal_period === "string" ? res.renewal_period.slice(0, 12) : "";
  return { total, used, left: Math.max(0, total - used), period, renewsAt: cleanTime(res?.renews_at), expiresAt: cleanTime(res?.expires_at) };
}
function responseMatches(ev, { walletPubkey, clientPubkey, requestId }) {
  return ev?.kind === 23195 && ev.pubkey === walletPubkey && Array.isArray(ev.tags) && ev.tags.some((t2) => t2[0] === "e" && t2[1] === requestId) && ev.tags.some((t2) => t2[0] === "p" && t2[1] === clientPubkey);
}
var HEX6410, ERROR_CODES, NwcError;
var init_nip47 = __esm({
  "js/nostr/nip47.js"() {
    init_relayurl();
    HEX6410 = /^[0-9a-f]{64}$/;
    ERROR_CODES = {
      QUOTA_EXCEEDED: "NWC_QUOTA",
      INSUFFICIENT_BALANCE: "NWC_BALANCE",
      RESTRICTED: "NWC_RESTRICTED",
      UNAUTHORIZED: "NWC_UNAUTHORIZED",
      EXPIRED: "NWC_EXPIRED",
      RATE_LIMITED: "NWC_RATE",
      NOT_IMPLEMENTED: "NWC_UNSUPPORTED"
    };
    NwcError = class extends Error {
      constructor(code, detail) {
        super(code);
        this.code = code;
        this.detail = detail;
      }
      // INVALID_URI | NO_RELAY | NO_SECRET | NWC_ENCRYPTION | NWC_UNSUPPORTED | NWC_TIMEOUT | NWC_RELAY | NWC_REFUSED | NWC_ERROR | AMOUNT_LIMIT | LOCKED | BAD_PASSWORD
    };
  }
});

// js/nostr/nip57.js
var nip57_exports = {};
__export(nip57_exports, {
  MAX_SATS: () => MAX_SATS,
  ZapError: () => ZapError,
  bolt11Msats: () => bolt11Msats,
  buildZapRequest: () => buildZapRequest,
  callbackUrl: () => callbackUrl,
  checkInvoice: () => checkInvoice,
  checkReceipt: () => checkReceipt,
  formatSats: () => formatSats,
  lnurlpUrl: () => lnurlpUrl,
  parseLnurlPay: () => parseLnurlPay
});
function lnurlpUrl(lud16) {
  const addr = String(lud16 ?? "").trim();
  const m = LUD162.exec(addr);
  if (m) return `https://${m[2].toLowerCase()}/.well-known/lnurlp/${encodeURIComponent(m[1])}`;
  return /^lnurl1[0-9a-z]{8,1500}$/i.test(addr) ? lnurlLink(addr) : null;
}
function lnurlLink(lnurl) {
  try {
    const u = new URL(lnurlDecode(lnurl));
    if (u.protocol !== "https:" || u.username || u.password || u.port || u.hash || !/^[a-z0-9.-]{1,200}\.[a-z]{2,}$/i.test(u.hostname)) return null;
    return u.href;
  } catch {
    return null;
  }
}
function parseLnurlPay(json, lud16) {
  const url = lnurlpUrl(lud16);
  if (!url) throw new ZapError("NO_LNURL");
  if (!json || typeof json !== "object" || json.tag !== "payRequest") throw new ZapError("LNURL_INVALID");
  const cb = httpsUrl3(json.callback);
  const min = Number(json.minSendable), max = Number(json.maxSendable);
  if (!cb || !Number.isFinite(min) || !Number.isFinite(max) || min < 1 || max < min) throw new ZapError("LNURL_INVALID");
  if (json.allowsNostr !== true || !HEX6411.test(json.nostrPubkey ?? "")) throw new ZapError("NO_NOSTR");
  const commentAllowed = Number.isInteger(json.commentAllowed) && json.commentAllowed > 0 ? Math.min(json.commentAllowed, 500) : 0;
  return { callback: cb.href, min, max, nostrPubkey: json.nostrPubkey, commentAllowed, lnurl: lnurlEncode(url) };
}
function buildZapRequest({ recipient, eventId, amountSats, comment = "", relays, lnurl, kind: kind2 }, created_at = Math.floor(Date.now() / 1e3)) {
  if (!HEX6411.test(recipient ?? "") || eventId && !HEX6411.test(eventId)) throw new ZapError("INVALID");
  if (!Number.isInteger(amountSats) || amountSats < 1 || amountSats > MAX_SATS) throw new ZapError("AMOUNT_RANGE");
  const urls = [...new Set(relays ?? [])].filter((u) => /^wss:\/\//.test(u)).slice(0, 10);
  const tags = [["relays", ...urls], ["amount", String(amountSats * 1e3)], ["p", recipient]];
  if (lnurl) tags.push(["lnurl", lnurl]);
  if (eventId) {
    tags.push(["e", eventId]);
    if (Number.isInteger(kind2)) tags.push(["k", String(kind2)]);
  }
  return { kind: 9734, created_at, content: String(comment ?? ""), tags };
}
function callbackUrl(lnurlInfo2, amountSats, zapRequest, comment = "") {
  const msats = amountSats * 1e3;
  if (msats < lnurlInfo2.min || msats > lnurlInfo2.max) throw new ZapError("AMOUNT_RANGE");
  const text2 = String(comment ?? "");
  if (text2.length > lnurlInfo2.commentAllowed) throw new ZapError("COMMENT_TOO_LONG");
  const u = new URL(lnurlInfo2.callback);
  u.searchParams.set("amount", String(msats));
  u.searchParams.set("nostr", JSON.stringify(zapRequest));
  u.searchParams.set("lnurl", lnurlInfo2.lnurl);
  if (text2 && lnurlInfo2.commentAllowed) u.searchParams.set("comment", text2);
  return u.href;
}
function bolt11Msats(pr) {
  const m = /^ln(?:bc|tbs|tb|bcrt)(\d+)([munp])?1[02-9ac-hj-np-z]{20,}$/i.exec(String(pr ?? "").trim());
  if (!m) return null;
  const n = Number(m[1]);
  const msats = m[2] ? n * MULT[m[2].toLowerCase()] : n * 1e11;
  return Number.isSafeInteger(msats) && msats > 0 ? msats : null;
}
function checkInvoice(pr, amountSats) {
  const msats = bolt11Msats(pr);
  if (typeof pr !== "string" || msats == null) throw new ZapError("INVOICE_INVALID");
  if (msats !== amountSats * 1e3) throw new ZapError("INVOICE_AMOUNT");
  return pr.trim();
}
function checkReceipt(receipt, { recipient, nostrPubkey }) {
  if (receipt?.kind !== 9735 || receipt.pubkey !== nostrPubkey || !Array.isArray(receipt.tags)) return null;
  const tag = (n) => receipt.tags.find((t2) => t2[0] === n)?.[1];
  let req;
  try {
    req = JSON.parse(tag("description"));
  } catch {
    return null;
  }
  if (!req || req.kind !== 9734 || !Array.isArray(req.tags) || !HEX6411.test(req.pubkey ?? "")) return null;
  const p = req.tags.find((t2) => t2[0] === "p")?.[1];
  if (p !== recipient || tag("p") !== recipient) return null;
  const msats = bolt11Msats(tag("bolt11"));
  if (!msats) return null;
  const asked2 = Number(req.tags.find((t2) => t2[0] === "amount")?.[1]);
  if (Number.isFinite(asked2) && asked2 !== msats) return null;
  return { sats: Math.floor(msats / 1e3), from: req.pubkey, comment: String(req.content ?? "").slice(0, 500), eventId: tag("e") ?? null };
}
var HEX6411, LUD162, MAX_SATS, ZapError, httpsUrl3, MULT, formatSats;
var init_nip57 = __esm({
  "js/nostr/nip57.js"() {
    init_nip19();
    HEX6411 = /^[0-9a-f]{64}$/;
    LUD162 = /^([a-z0-9._+-]{1,64})@([a-z0-9.-]{1,200}\.[a-z]{2,})$/i;
    MAX_SATS = 1e7;
    ZapError = class extends Error {
      constructor(code) {
        super(code);
        this.code = code;
      }
      // NO_LNURL | LNURL_INVALID | NO_NOSTR | AMOUNT_RANGE | COMMENT_TOO_LONG | CALLBACK_INVALID | INVOICE_INVALID | INVOICE_AMOUNT | INVALID
    };
    httpsUrl3 = (s) => {
      try {
        const u = new URL(s);
        return u.protocol === "https:" && !u.username && !u.password ? u : null;
      } catch {
        return null;
      }
    };
    MULT = { m: 1e8, u: 1e5, n: 100, p: 0.1 };
    formatSats = (n) => new Intl.NumberFormat("fr-FR").format(n);
  }
});

// js/nostr/noteinfo.js
var noteinfo_exports = {};
__export(noteinfo_exports, {
  parseRepost: () => parseRepost,
  replyInfo: () => replyInfo
});
function parseRepost(ev) {
  if (ev?.kind !== 6 || typeof ev.content !== "string" || ev.content.length > 1e5 || !ev.content.startsWith("{")) return null;
  let inner;
  try {
    inner = JSON.parse(ev.content);
  } catch {
    return null;
  }
  if (!inner || inner.kind !== 1 || !HEX6412.test(inner.id ?? "") || !HEX6412.test(inner.pubkey ?? "") || typeof inner.content !== "string" || !Array.isArray(inner.tags) || !Number.isInteger(inner.created_at) || typeof inner.sig !== "string") return null;
  const target2 = ev.tags?.find((x) => x[0] === "e" && typeof x[1] === "string")?.[1];
  if (target2 && target2 !== inner.id) return null;
  return inner;
}
function replyInfo(ev) {
  const es = (ev?.tags ?? []).filter((x) => x[0] === "e" && HEX6412.test(x[1] ?? "") && x[3] !== "mention");
  if (!es.length) return null;
  const target2 = es.find((x) => x[3] === "reply") ?? es.find((x) => x[3] === "root" && es.length === 1) ?? es.at(-1);
  const ps = ev.tags.filter((x) => x[0] === "p" && HEX6412.test(x[1] ?? ""));
  const author = (HEX6412.test(target2[4] ?? "") ? target2[4] : null) ?? ps.at(-1)?.[1] ?? null;
  return { parentId: target2[1], parentAuthor: author };
}
var HEX6412;
var init_noteinfo = __esm({
  "js/nostr/noteinfo.js"() {
    HEX6412 = /^[0-9a-f]{64}$/;
  }
});

// js/nostr/notif.js
var notif_exports = {};
__export(notif_exports, {
  GROUPS: () => GROUPS,
  NOTIF_KINDS: () => NOTIF_KINDS,
  classify: () => classify,
  groupNotifs: () => groupNotifs,
  groupOf: () => groupOf
});
function classify(ev, me3) {
  if (!ev || ev.pubkey === me3 || !Array.isArray(ev.tags) || !ev.tags.some((t2) => t2[0] === "p" && t2[1] === me3)) return null;
  switch (ev.kind) {
    case 1: {
      const target2 = rootOrReply(ev.tags);
      return { type: target2 ? "reply" : "mention", actor: ev.pubkey, target: target2 };
    }
    case 6:
    case 16:
      return { type: "repost", actor: ev.pubkey, target: lastE(ev.tags) };
    case 7: {
      if (ev.content === "-") return null;
      const emoji = ev.content === "+" || ev.content === "" ? "\u2764\uFE0F" : String(ev.content).slice(0, 24);
      return { type: "reaction", actor: ev.pubkey, target: lastE(ev.tags), emoji };
    }
    case 9735:
      return { type: "zap", actor: ev.pubkey, target: lastE(ev.tags) };
    case 3:
      return { type: "follow", actor: ev.pubkey, target: null };
    // liste de suivis qui contient l'utilisateur
    default:
      return null;
  }
}
function groupNotifs(items2) {
  const out = [], byKey = /* @__PURE__ */ new Map();
  for (const n of items2) {
    let g = GROUPABLE.has(n.type) && n.target ? byKey.get(`${n.type}|${n.target}`) : null;
    if (!g) {
      g = { type: n.type, target: n.target ?? null, items: [], actors: [], created_at: n.created_at, sats: 0 };
      out.push(g);
      if (GROUPABLE.has(n.type) && n.target) byKey.set(`${n.type}|${n.target}`, g);
    }
    g.items.push(n);
    if (!g.actors.includes(n.actor)) g.actors.push(n.actor);
    g.created_at = Math.max(g.created_at, n.created_at);
    if (n.sats != null) g.sats += n.sats;
  }
  return out;
}
var HEX6413, lastE, rootOrReply, NOTIF_KINDS, GROUPS, GROUP_OF, groupOf, GROUPABLE;
var init_notif = __esm({
  "js/nostr/notif.js"() {
    HEX6413 = /^[0-9a-f]{64}$/;
    lastE = (tags) => [...tags].reverse().find((t2) => t2[0] === "e" && HEX6413.test(t2[1] ?? ""))?.[1] ?? null;
    rootOrReply = (tags) => {
      const e = tags.filter((t2) => t2[0] === "e" && HEX6413.test(t2[1] ?? ""));
      return (e.find((t2) => t2[3] === "reply") ?? e.at(-1))?.[1] ?? null;
    };
    NOTIF_KINDS = [1, 3, 6, 7, 16, 9735];
    GROUPS = ["mentions", "reposts", "reactions", "zaps", "follows"];
    GROUP_OF = { mention: "mentions", reply: "mentions", reaction: "reactions", repost: "reposts", zap: "zaps", follow: "follows" };
    groupOf = (type) => GROUP_OF[type] ?? "mentions";
    GROUPABLE = /* @__PURE__ */ new Set(["reaction", "repost", "zap"]);
  }
});

// js/nostr/outbox.js
var outbox_exports = {};
__export(outbox_exports, {
  OUTBOX_DEFAULTS: () => OUTBOX_DEFAULTS,
  chunkAuthors: () => chunkAuthors,
  planOutbox: () => planOutbox,
  writeRelaysOf: () => writeRelaysOf
});
function planOutbox(authors, writeRelays, { mine = [], perAuthor, maxRelays } = {}) {
  const opt = { ...OUTBOX_DEFAULTS, ...perAuthor ? { perAuthor } : {}, ...maxRelays ? { maxRelays } : {} };
  const mineSet = new Set(mine);
  const remaining = /* @__PURE__ */ new Map();
  const candidates = /* @__PURE__ */ new Map();
  const fallback = [];
  for (const pk of authors) {
    const urls = [...new Set(writeRelays.get(pk) ?? [])];
    if (!urls.length) {
      fallback.push(pk);
      continue;
    }
    remaining.set(pk, opt.perAuthor);
    for (const u of urls) {
      if (!candidates.has(u)) candidates.set(u, /* @__PURE__ */ new Set());
      candidates.get(u).add(pk);
    }
  }
  const byRelay = /* @__PURE__ */ new Map();
  const chosen = /* @__PURE__ */ new Set();
  while (candidates.size && chosen.size < opt.maxRelays) {
    let best = null, bestScore = 0;
    for (const [url, pks2] of candidates) {
      let score = 0;
      for (const pk of pks2) if ((remaining.get(pk) ?? 0) > 0) score++;
      if (score > bestScore || score === bestScore && score > 0 && best && mineSet.has(url) && !mineSet.has(best)) {
        best = url;
        bestScore = score;
      }
    }
    if (!best || bestScore === 0) break;
    const pks = [...candidates.get(best)].filter((pk) => (remaining.get(pk) ?? 0) > 0);
    byRelay.set(best, pks);
    chosen.add(best);
    for (const pk of pks) remaining.set(pk, remaining.get(pk) - 1);
    candidates.delete(best);
  }
  for (const [pk, left] of remaining) if (left === opt.perAuthor) fallback.push(pk);
  return { byRelay, fallback };
}
function writeRelaysOf(event) {
  return relaysFromEvent(event, "pub").filter((r) => r.write).map((r) => r.url);
}
function chunkAuthors(authors, size = OUTBOX_DEFAULTS.maxAuthorsPerFilter) {
  const out = [];
  for (let i = 0; i < authors.length; i += size) out.push(authors.slice(i, i + size));
  return out;
}
var OUTBOX_DEFAULTS;
var init_outbox = __esm({
  "js/nostr/outbox.js"() {
    init_relaylists();
    OUTBOX_DEFAULTS = Object.freeze({ perAuthor: 2, maxRelays: 20, maxAuthorsPerFilter: 100 });
  }
});

// js/nostr/search.js
var search_exports = {};
__export(search_exports, {
  MAX_QUERY: () => MAX_QUERY,
  parseQuery: () => parseQuery
});
function parseQuery(input) {
  const q = String(input ?? "").trim().replace(/^nostr:/i, "").slice(0, MAX_QUERY);
  if (!q) return { type: "empty" };
  if (HEX6414.test(q.toLowerCase())) return { type: "profile", pubkey: q.toLowerCase(), alsoNote: true };
  if (/^(npub|nprofile|note|nevent)1[023456789acdefghjklmnpqrstuvwxyz]+$/i.test(q)) {
    try {
      const d = decode2(q);
      if (d.type === "npub") return { type: "profile", pubkey: d.data };
      if (d.type === "nprofile") return { type: "profile", pubkey: d.data.pubkey };
      if (d.type === "note") return { type: "note", id: d.data };
      if (d.type === "nevent") return { type: "note", id: d.data.id };
    } catch {
    }
  }
  if (q.includes("@") && parseIdentifier(q)) return { type: "nip05", identifier: q };
  return { type: "text", text: q };
}
var HEX6414, MAX_QUERY;
var init_search = __esm({
  "js/nostr/search.js"() {
    init_nip19();
    init_nip05();
    HEX6414 = /^[0-9a-f]{64}$/;
    MAX_QUERY = 200;
  }
});

// js/nostr/searchfilter.js
var searchfilter_exports = {};
__export(searchfilter_exports, {
  FILTERS: () => FILTERS,
  classify: () => classify2,
  counts: () => counts,
  hasMedia: () => hasMedia,
  parseSearchParams: () => parseSearchParams,
  searchHash: () => searchHash
});
function parseSearchParams(params) {
  const list = [...params];
  let filter = DEFAULT_FILTER;
  const m = list.length > 1 ? MARK.exec(list[list.length - 1]) : null;
  if (m) {
    filter = m[1] === "all" ? DEFAULT_FILTER : m[1];
    list.pop();
  }
  return { query: list.join("/"), filter };
}
function classify2(events, parse2) {
  const profiles = [];
  const seen4 = /* @__PURE__ */ new Set();
  for (const e of [...events].sort(newest)) {
    if (e.kind !== 0 || seen4.has(e.pubkey)) continue;
    seen4.add(e.pubkey);
    const p = parse2(e);
    if (p) profiles.push({ e, p });
  }
  const notes = events.filter((e) => e.kind === 1).sort(newest);
  const latest2 = /* @__PURE__ */ new Map();
  for (const e of events) {
    if (e.kind !== ARTICLE_KIND) continue;
    const k = addressKey(e);
    if (!latest2.has(k) || latest2.get(k).created_at < e.created_at) latest2.set(k, e);
  }
  const articles = [...latest2.values()].sort(newest);
  return { profiles, notes, articles, media: notes.filter(hasMedia) };
}
var FILTERS, DEFAULT_FILTER, MARK, searchHash, hasMedia, newest, counts;
var init_searchfilter = __esm({
  "js/nostr/searchfilter.js"() {
    init_content();
    init_article();
    FILTERS = ["profiles", "notes", "articles", "media"];
    DEFAULT_FILTER = "profiles";
    MARK = /^f=(all|profiles|notes|articles|media)$/;
    searchHash = (query, filter = DEFAULT_FILTER) => `#/search/${encodeURIComponent(query)}${filter !== DEFAULT_FILTER && FILTERS.includes(filter) ? `/f=${filter}` : ""}`;
    hasMedia = (ev) => tokenizeContent(ev.content).some((tk) => tk.type === "link" && (tk.image || tk.video));
    newest = (a, b) => b.created_at - a.created_at;
    counts = (c) => ({ all: c.profiles.length + c.notes.length + c.articles.length, profiles: c.profiles.length, notes: c.notes.length, articles: c.articles.length, media: c.media.length });
  }
});

// js/nostr/thread.js
var thread_exports = {};
__export(thread_exports, {
  MAX_DEPTH: () => MAX_DEPTH,
  buildThread: () => buildThread,
  flatThread: () => flatThread,
  parentId: () => parentId,
  rootId: () => rootId
});
function parentId(ev) {
  const es = eTags(ev);
  if (!es.length) return null;
  const marked = es.find((t2) => t2[3] === "reply") ?? es.find((t2) => t2[3] === "root");
  return (marked ?? es[es.length - 1])[1];
}
function rootId(ev) {
  const es = eTags(ev);
  if (!es.length) return null;
  return (es.find((t2) => t2[3] === "root") ?? es[0])[1];
}
function buildThread(events, focusId) {
  const byId = /* @__PURE__ */ new Map();
  for (const ev of events) if (ev.kind === 1 && !byId.has(ev.id)) byId.set(ev.id, { event: ev, children: [], depth: 0 });
  const focus = byId.get(focusId);
  const top = focus ? rootId(focus.event) ?? focusId : focusId;
  const roots = [];
  const rootNode = byId.get(top) ?? null;
  const order = (a, b) => a.event.created_at - b.event.created_at || (a.event.id < b.event.id ? -1 : 1);
  for (const node of [...byId.values()].sort(order)) {
    if (node === rootNode) continue;
    const pid = parentId(node.event);
    const parent = pid && pid !== node.event.id ? byId.get(pid) : null;
    if (parent) parent.children.push(node);
    else if (rootNode && (rootId(node.event) === top || pid === top)) rootNode.children.push(node);
    else roots.push(node);
  }
  const list = rootNode ? [rootNode, ...roots] : roots;
  const mark = (node, depth, seen5) => {
    if (seen5.has(node)) return;
    seen5.add(node);
    node.depth = Math.min(depth, MAX_DEPTH);
    node.children.sort(order);
    node.children.forEach((c) => mark(c, depth + 1, seen5));
  };
  const seen4 = /* @__PURE__ */ new Set();
  list.forEach((n) => mark(n, 0, seen4));
  return { roots: list, byId };
}
function flatThread(events) {
  const seen4 = /* @__PURE__ */ new Set();
  const list = events.filter((ev) => ev.kind === 1 && !seen4.has(ev.id) && seen4.add(ev.id)).sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1));
  return list.map((event, i) => ({
    event,
    linkedPrev: i > 0 && parentId(event) === list[i - 1].id,
    linkedNext: i < list.length - 1 && parentId(list[i + 1]) === event.id
  }));
}
var HEX6415, MAX_DEPTH, eTags;
var init_thread = __esm({
  "js/nostr/thread.js"() {
    HEX6415 = /^[0-9a-f]{64}$/;
    MAX_DEPTH = 6;
    eTags = (ev) => (ev.tags ?? []).filter((t2) => t2[0] === "e" && HEX6415.test(t2[1] ?? ""));
  }
});

// js/nostr/stats.js
var stats_exports = {};
__export(stats_exports, {
  addInteraction: () => addInteraction,
  removeInteraction: () => removeInteraction,
  compact: () => compact,
  emptyStats: () => emptyStats,
  snapshot: () => snapshot,
  targetsOf: () => targetsOf
});
function addInteraction(stats3, ev, targetId, me3 = null) {
  if (!ev || stats3.seen.has(ev.id) || ev.pubkey === void 0) return false;
  const mine = !!me3 && ev.pubkey === me3;
  let changed = true;
  if (ev.kind === 7) {
    if (!refs(ev, "e").includes(targetId) || ev.content === "-") return false;
    stats3.reactions++;
    if (mine) stats3.reacted = true;
    if (stats3.reactors.length < MAX_LIST) stats3.reactors.push({ from: ev.pubkey, emoji: String(ev.content ?? "").slice(0, 20) || "+", at: ev.created_at, id: ev.id, kind: 7 });
  } else if (ev.kind === 6 || ev.kind === 16) {
    if (!refs(ev, "e").includes(targetId)) return false;
    stats3.reposts++;
    if (mine) stats3.reposted = true;
    if (stats3.reposters.length < MAX_LIST) stats3.reposters.push({ from: ev.pubkey, at: ev.created_at, id: ev.id, kind: ev.kind });
  } else if (ev.kind === 1) {
    if (ev.id === targetId) return false;
    if (parentId(ev) === targetId) {
      stats3.replies++;
      if (stats3.repliers.length < MAX_LIST) stats3.repliers.push({ from: ev.pubkey, at: ev.created_at });
    } else if (refs(ev, "q").includes(targetId)) {
      stats3.quotes++;
      if (stats3.quoted.length < MAX_LIST) stats3.quoted.push(ev);
    } else changed = false;
  } else return false;
  if (changed) stats3.seen.add(ev.id);
  return changed;
}
function removeInteraction(stats3, id, me3 = null) {
  stats3.seen.add(id);
  let i = stats3.reactors.findIndex((r) => r.id === id);
  if (i >= 0) {
    stats3.reactors.splice(i, 1);
    stats3.reactions = Math.max(0, stats3.reactions - 1);
    stats3.reacted = !!me3 && stats3.reactors.some((r) => r.from === me3);
    return true;
  }
  i = stats3.reposters.findIndex((r) => r.id === id);
  if (i >= 0) {
    stats3.reposters.splice(i, 1);
    stats3.reposts = Math.max(0, stats3.reposts - 1);
    stats3.reposted = !!me3 && stats3.reposters.some((r) => r.from === me3);
    return true;
  }
  return false;
}
function compact(n, lang2 = "fr") {
  if (!Number.isFinite(n) || n <= 0) return "";
  return new Intl.NumberFormat(lang2, { notation: "compact", maximumFractionDigits: 1 }).format(n);
}
var HEX6416, MAX_LIST, emptyStats, refs, targetsOf, byDate, snapshot;
var init_stats = __esm({
  "js/nostr/stats.js"() {
    init_thread();
    HEX6416 = /^[0-9a-f]{64}$/;
    MAX_LIST = 500;
    emptyStats = () => ({ replies: 0, reposts: 0, reactions: 0, quotes: 0, reacted: false, reposted: false, seen: /* @__PURE__ */ new Set(), reactors: [], reposters: [], quoted: [], repliers: [] });
    refs = (ev, name) => (ev.tags ?? []).filter((t2) => t2[0] === name && HEX6416.test(t2[1] ?? "")).map((t2) => t2[1]);
    targetsOf = (ev) => [.../* @__PURE__ */ new Set([...refs(ev, "e"), ...refs(ev, "q")])];
    byDate = (a, b) => (b.at ?? b.created_at) - (a.at ?? a.created_at);
    snapshot = (s) => ({
      replies: s.replies,
      reposts: s.reposts,
      reactions: s.reactions,
      quotes: s.quotes,
      reacted: s.reacted,
      reposted: s.reposted,
      reactors: [...s.reactors].sort(byDate),
      reposters: [...s.reposters].sort(byDate),
      quoted: [...s.quoted].sort(byDate),
      repliers: [...s.repliers].sort(byDate)
    });
  }
});

// js/relays/nwc.js
var nwc_exports = {};
__export(nwc_exports, {
  nwcExchange: () => nwcExchange
});
function nwcExchange({ relay, walletPubkey, clientPubkey, signRequest, onResponse, WS = globalThis.WebSocket, timeout = 6e4, infoWait = 4e3, method = "pay_invoice" }) {
  return new Promise((resolve, reject) => {
    let ws, done3 = false, request = null, phase = "info";
    const timers = [];
    const finish2 = (err, value) => {
      if (done3) return;
      done3 = true;
      timers.forEach(clearTimeout);
      try {
        ws?.close();
      } catch {
      }
      err ? reject(err) : resolve(value);
    };
    const send = (m) => {
      try {
        ws.send(JSON.stringify(m));
      } catch {
        finish2(new NwcError("NWC_RELAY"));
      }
    };
    const go = async () => {
      if (phase !== "info") return;
      phase = "sent";
      try {
        request = await signRequest();
      } catch (e) {
        return finish2(e instanceof NwcError ? e : new NwcError("NWC_ERROR"));
      }
      send(["REQ", "resp", { kinds: [23195], authors: [walletPubkey], "#e": [request.id], since: Math.floor(Date.now() / 1e3) - 5 }]);
      send(["EVENT", request]);
      timers.push(setTimeout(() => finish2(new NwcError("NWC_TIMEOUT")), timeout));
    };
    try {
      ws = new WS(relay);
    } catch {
      return finish2(new NwcError("NWC_RELAY"));
    }
    timers.push(setTimeout(() => {
      if (phase === "info" && !ws.readyState) finish2(new NwcError("NWC_RELAY"));
    }, 1e4));
    ws.onopen = () => {
      send(["REQ", "info", { kinds: [13194], authors: [walletPubkey], limit: 1 }]);
      timers.push(setTimeout(go, infoWait));
    };
    ws.onerror = () => finish2(new NwcError("NWC_RELAY"));
    ws.onclose = () => finish2(new NwcError("NWC_RELAY"));
    ws.onmessage = async (msg) => {
      let m;
      try {
        m = JSON.parse(msg.data);
      } catch {
        return;
      }
      if (!Array.isArray(m)) return;
      if (m[0] === "EVENT" && m[1] === "info" && phase === "info") {
        try {
          checkInfo(parseInfo(m[2]), method);
        } catch (e) {
          return finish2(e);
        }
      } else if (m[0] === "EOSE" && m[1] === "info") go();
      else if (m[0] === "OK" && request && m[1] === request.id && m[2] === false) finish2(new NwcError("NWC_REFUSED", String(m[3] ?? "").slice(0, 160)));
      else if (m[0] === "EVENT" && m[1] === "resp" && request) {
        try {
          finish2(null, await onResponse(m[2], request));
        } catch (e) {
          if (e instanceof NwcError) finish2(e);
        }
      }
    };
  });
}
var init_nwc = __esm({
  "js/relays/nwc.js"() {
    init_nip47();
  }
});

// js/relays/probe.js
var probe_exports = {};
__export(probe_exports, {
  createProbe: () => createProbe,
  probeRelay: () => probeRelay
});
function createProbe({ WS = globalThis.WebSocket, timeout = 5e3, ttl = 12e4, concurrency = 8, now: now2 = () => Date.now() } = {}) {
  const memo = /* @__PURE__ */ new Map();
  const waiting2 = [];
  let running3 = 0;
  const run2 = (url) => new Promise((resolve) => {
    let ws, done3 = false, timer4;
    const finish2 = (ok) => {
      if (done3) return;
      done3 = true;
      clearTimeout(timer4);
      try {
        ws?.close();
      } catch {
      }
      resolve(ok);
    };
    timer4 = setTimeout(() => finish2(false), timeout);
    try {
      ws = new WS(url);
    } catch {
      finish2(false);
      return;
    }
    ws.onopen = () => finish2(true);
    ws.onerror = () => finish2(false);
    ws.onclose = () => finish2(false);
  });
  const next = () => {
    while (running3 < concurrency && waiting2.length) {
      const job = waiting2.shift();
      running3 += 1;
      run2(job.url).then((ok) => {
        running3 -= 1;
        job.resolve(ok);
        next();
      });
    }
  };
  return function probe(raw) {
    const url = normalizeRelayUrl(raw);
    if (!url) return Promise.resolve(false);
    const hit = memo.get(url);
    if (hit && now2() - hit.at < ttl) return hit.promise;
    const promise = new Promise((resolve) => {
      waiting2.push({ url, resolve });
      next();
    });
    memo.set(url, { at: now2(), promise });
    return promise;
  };
}
var probeRelay;
var init_probe = __esm({
  "js/relays/probe.js"() {
    init_relayurl();
    probeRelay = createProbe();
  }
});

// js/relays/search.js
var search_exports2 = {};
__export(search_exports2, {
  searchRelays: () => searchRelays
});
function queryRelay(url, filters, { WS, timeout, sign, max }) {
  return new Promise((resolve) => {
    const sid = `q${Math.random().toString(36).slice(2, 8)}`;
    const events = [];
    let ws, done3 = false, challenge = null, authId = null, authTried = false, t1, t2;
    const finish2 = (ok) => {
      if (done3) return;
      done3 = true;
      clearTimeout(t1);
      clearTimeout(t2);
      try {
        ws?.close();
      } catch {
      }
      resolve({ ok, events });
    };
    const send = (m) => {
      try {
        ws.send(JSON.stringify(m));
      } catch {
        finish2(false);
      }
    };
    const req = () => send(["REQ", sid, ...filters]);
    t1 = setTimeout(() => finish2(false), timeout);
    try {
      ws = new WS(url);
    } catch {
      return finish2(false);
    }
    ws.onopen = () => {
      clearTimeout(t1);
      t2 = setTimeout(() => finish2(true), timeout);
      req();
    };
    ws.onerror = () => finish2(false);
    ws.onclose = () => finish2(events.length > 0);
    ws.onmessage = async (msg) => {
      let m;
      try {
        m = JSON.parse(msg.data);
      } catch {
        return;
      }
      if (!Array.isArray(m)) return;
      if (m[0] === "AUTH" && typeof m[1] === "string") challenge = m[1];
      else if (m[0] === "EVENT" && m[1] === sid) {
        if (events.length < max && isValidShape(m[2])) events.push(m[2]);
      } else if (m[0] === "EOSE" && m[1] === sid) finish2(true);
      else if (m[0] === "OK" && m[1] === authId) {
        if (m[2] === true) req();
        else finish2(false);
      } else if (m[0] === "CLOSED" && m[1] === sid) {
        if (/^auth-required/i.test(String(m[2] ?? "")) && sign && challenge && !authTried) {
          authTried = true;
          try {
            const a = await sign({ kind: 22242, created_at: Math.floor(Date.now() / 1e3), tags: [["relay", url], ["challenge", challenge]], content: "" });
            if (!a?.id) return finish2(false);
            authId = a.id;
            send(["AUTH", a]);
          } catch {
            finish2(false);
          }
        } else finish2(false);
      }
    };
  });
}
async function searchRelays(urls, filters, { WS = globalThis.WebSocket, timeout = 8e3, sign = null, max = 100, verify = verifyEvent } = {}) {
  const list = [...new Set(urls)].slice(0, 6);
  const results = await Promise.all(list.map((u) => queryRelay(u, filters, { WS, timeout, sign, max })));
  const byId = /* @__PURE__ */ new Map();
  for (const r of results) for (const e of r.events) if (!byId.has(e.id)) byId.set(e.id, e);
  const checked = [];
  await Promise.all([...byId.values()].map(async (e) => {
    try {
      if (await verify(e)) checked.push(e);
    } catch {
    }
  }));
  return { events: checked, responded: results.filter((r) => r.ok).length, total: list.length };
}
var init_search2 = __esm({
  "js/relays/search.js"() {
    init_events();
    init_verifier();
  }
});

// js/storage/settings.js
var settings_exports = {};
__export(settings_exports, {
  defaults: () => defaults,
  loadSettings: () => loadSettings,
  mediaServers: () => mediaServers,
  updateSettings: () => updateSettings
});
function cleanServers(v) {
  if (!Array.isArray(v)) return null;
  const out = [];
  for (const x of v) {
    const u = normalizeServerUrl(x);
    if (u && !out.includes(u) && out.length < MAX_SERVERS) out.push(u);
  }
  return out.length ? out : null;
}
function normalize(raw) {
  const d = defaults();
  const s = raw && typeof raw === "object" ? raw : {};
  return {
    version: VERSION,
    lang: LANGS2.includes(s.lang) ? s.lang : d.lang,
    loadMedia: typeof s.loadMedia === "boolean" ? s.loadMedia : d.loadMedia,
    dmHistory: DM_HISTORY.includes(s.dmHistory) ? s.dmHistory : d.dmHistory,
    shareClient: typeof s.shareClient === "boolean" ? s.shareClient : d.shareClient,
    threadMode: s.threadMode === "nested" ? "nested" : "flat",
    linkPreviews: typeof s.linkPreviews === "boolean" ? s.linkPreviews : d.linkPreviews,
    previewService: validTemplate(s.previewService) && s.previewService !== LEGACY_SERVICE ? s.previewService : d.previewService,
    browserNotify: typeof s.browserNotify === "boolean" ? s.browserNotify : d.browserNotify,
    mediaServers: cleanServers(s.mediaServers) ?? d.mediaServers,
    mediaServersSet: s.mediaServersSet === true,
    mirrorMedia: s.mirrorMedia === true,
    muted: {
      pubkeys: Array.isArray(s.muted?.pubkeys) ? s.muted.pubkeys : [],
      words: Array.isArray(s.muted?.words) ? s.muted.words : [],
      events: Array.isArray(s.muted?.events) ? s.muted.events : []
    }
  };
}
function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    return normalize(raw ? JSON.parse(raw) : null);
  } catch {
    return defaults();
  }
}
function updateSettings(patch) {
  const next = normalize({ ...loadSettings(), ...patch });
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
  }
  return next;
}
var KEY, VERSION, LANGS2, DM_HISTORY, defaults, mediaServers;
var init_settings = __esm({
  "js/storage/settings.js"() {
    init_blossom();
    init_linkpreview();
    KEY = "nostr-client:settings";
    VERSION = 1;
    LANGS2 = ["fr", "en"];
    DM_HISTORY = ["1w", "1m", "3m", "6m", "1y", "all"];
    defaults = () => ({
      version: VERSION,
      lang: (navigator.language || "").startsWith("fr") ? "fr" : "en",
      loadMedia: true,
      dmHistory: "1m",
      linkPreviews: true,
      shareClient: true,
      threadMode: "flat",
      previewService: DEFAULT_SERVICE,
      browserNotify: false,
      mediaServers: [...DEFAULT_SERVERS],
      mediaServersSet: false,
      // vrai dès que l'utilisateur a modifié ou importé la liste (sinon elle peut être reprise de sa liste Nostr)
      mirrorMedia: false,
      muted: { pubkeys: [], words: [], events: [] }
    });
    mediaServers = (s) => cleanServers(s?.mediaServers) ?? [...DEFAULT_SERVERS];
  }
});

// js/storage/vault.js
var vault_exports = {};
__export(vault_exports, {
  open: () => open2,
  seal: () => seal
});
async function keyFrom(password, salt, iter) {
  const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function seal(password, plaintext, iter = ITER) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFrom(password, salt, iter);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(plaintext)));
  return { v: 1, iter, salt: b64(salt), iv: b64(iv), data: b64(data) };
}
async function open2(password, blob) {
  try {
    if (blob?.v !== 1 || !Number.isInteger(blob.iter) || blob.iter < 1e3 || blob.iter > 5e6) throw new Error("bad");
    const key = await keyFrom(password, unb64(blob.salt), blob.iter);
    return dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(blob.iv) }, key, unb64(blob.data)));
  } catch {
    throw Object.assign(new Error("BAD_PASSWORD"), { code: "BAD_PASSWORD" });
  }
}
var ITER, enc, dec, b64, unb64;
var init_vault = __esm({
  "js/storage/vault.js"() {
    ITER = 6e5;
    enc = new TextEncoder();
    dec = new TextDecoder();
    b64 = (u8) => btoa(String.fromCharCode(...u8));
    unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  }
});

// js/i18n.js
var i18n_exports = {};
__export(i18n_exports, {
  SUPPORTED: () => SUPPORTED,
  applyI18n: () => applyI18n,
  setLang: () => setLang,
  t: () => t
});
async function setLang(lang2) {
  const code = SUPPORTED.includes(lang2) ? lang2 : "en";
  const url = new URL(`data/i18n/${code}.json`, import.meta.url);
  const ver = new URL(import.meta.url).searchParams.get("v");
  if (ver) url.searchParams.set("v", ver);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`i18n ${code}: HTTP ${res.status}`);
  dict = await res.json();
  document.documentElement.lang = code;
}
function t(key, vars = {}) {
  let s = dict[key] ?? key;
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}
function applyI18n(root = document) {
  root.querySelectorAll("[data-i18n]").forEach((n) => {
    n.textContent = t(n.dataset.i18n);
  });
}
var dict, SUPPORTED;
var init_i18n = __esm({
  "js/i18n.js"() {
    dict = {};
    SUPPORTED = ["fr", "en"];
  }
});

// js/ui/icons.js
function icon(name, size = 16.5) {
  const svg = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", "stroke-width": name === "more" ? 4.5 : name === "close" ? 2.2 : 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false", class: `icon icon-${name}` })) svg.setAttribute(k, String(v));
  for (const d of PATHS[name] ?? []) {
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    svg.append(p);
  }
  return svg;
}
var NS, PATHS;
var init_icons = __esm({
  "js/ui/icons.js"() {
    NS = "http://www.w3.org/2000/svg";
    PATHS = {
      reply: ["M21 11.5a8.4 8.4 0 0 1-9 8.3 9 9 0 0 1-3.4-.7L3 21l1.9-5A8.2 8.2 0 0 1 3 11.5 8.5 8.5 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5z"],
      repost: ["M17 2l4 4-4 4", "M3 11V9a3 3 0 0 1 3-3h15", "M7 22l-4-4 4-4", "M21 13v2a3 3 0 0 1-3 3H3"],
      like: ["M20.8 5.6a5.2 5.2 0 0 0-7.4 0L12 7l-1.4-1.4a5.2 5.2 0 0 0-7.4 7.4L12 21.8l8.8-8.8a5.2 5.2 0 0 0 0-7.4z"],
      zap: ["M13 2L4 14h7l-1 8 9-12h-7z"],
      mute: ["M17.9 17.9A10.1 10.1 0 0 1 12 20c-6.5 0-10-8-10-8a17.7 17.7 0 0 1 4.1-5.4", "M9.9 4.2A9.7 9.7 0 0 1 12 4c6.5 0 10 8 10 8a17.9 17.9 0 0 1-2.2 3.2", "M14.1 14.1a3 3 0 1 1-4.2-4.2", "M1 1l22 22"],
      bookmark: ["M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"],
      home: ["M3 10.5L12 3l9 7.5", "M5 9.5V21h14V9.5", "M10 21v-6h4v6"],
      search: ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "M21 21l-4.3-4.3"],
      bell: ["M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9", "M13.7 21a2 2 0 0 1-3.4 0"],
      mail: ["M3 5h18v14H3z", "M3 7l9 6 9-6"],
      plus: ["M12 5v14", "M5 12h14"],
      article: ["M5 3h14v18H5z", "M9 8h6", "M9 12h6", "M9 16h4"],
      play: ["M7 4v16l13-8z"],
      image: ["M3 5h18v14H3z", "M3 16l5-5 4 4 3-3 6 6", "M15.5 9.5h.01"],
      user: ["M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2", "M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"],
      wallet: ["M3 7a2 2 0 0 1 2-2h14v4", "M3 7v11a2 2 0 0 0 2 2h16V9H5a2 2 0 0 1-2-2z", "M16 14.5h.01"],
      settings: ["M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"],
      logout: ["M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4", "M16 17l5-5-5-5", "M21 12H9"],
      copy: ["M9 9h11v11H9z", "M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"],
      users: ["M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2", "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M23 21v-2a4 4 0 0 0-3-3.9", "M16 3.1a4 4 0 0 1 0 7.8"],
      more: ["M5 12h.01", "M12 12h.01", "M19 12h.01"],
      quote: ["M4 19c2.5-.5 6-2 6-6V5c0-1.25-.76-2.02-2-2H4c-1.25 0-2 .75-2 1.97V11c0 1.25.75 2 2 2h3c0 1.5-.5 3-1.8 4.3z", "M16 19c2.5-.5 6-2 6-6V5c0-1.25-.76-2.02-2-2h-4c-1.25 0-2 .75-2 1.97V11c0 1.25.75 2 2 2h3c0 1.5-.5 3-1.8 4.3z"],
      broadcast: ["M12 13.3a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6z", "M8.5 15.5a5 5 0 0 1 0-7", "M15.5 8.5a5 5 0 0 1 0 7", "M5.6 18.4a9 9 0 0 1 0-12.8", "M18.4 5.6a9 9 0 0 1 0 12.8"],
      info: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 11v5", "M12 7.5h.01"],
      userban: ["M10 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z", "M2.5 21v-1a4.5 4.5 0 0 1 4.5-4.5h2.5", "M18 21.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z", "M14.8 18.7l6.4-3.4"],
      bubbleoff: ["M21 11.5a8.4 8.4 0 0 1-9 8.3 9 9 0 0 1-3.4-.7L3 21l1.9-5A8.2 8.2 0 0 1 3 11.5 8.5 8.5 0 0 1 12 3a8.5 8.5 0 0 1 9 8.5z", "M2 2l20 20"],
      page: ["M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z", "M14 3v5h5", "M9 13h6", "M9 17h4"],
      json: ["M8 3H7a2 2 0 0 0-2 2v4a2 2 0 0 1-2 2 2 2 0 0 1 2 2v4a2 2 0 0 0 2 2h1", "M16 3h1a2 2 0 0 1 2 2v4a2 2 0 0 0 2 2 2 2 0 0 0-2 2v4a2 2 0 0 1-2 2h-1", "M10 12h.01", "M12 12h.01", "M14 12h.01"],
      flag: ["M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z", "M4 22v-7"],
      userplus: ["M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M19 8v6", "M16 11h6"],
      userminus: ["M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M16 11h6"],
      imageplus: ["M14 4H3v14h11", "M3 15l4-4 3 3 2-2 2 2", "M8.5 8.5h.01", "M19 13v8", "M15 17h8"],
      chevron: ["M9 6l6 6-6 6"],
      back: ["M15 6l-6 6 6 6"],
      eye: ["M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"],
      puzzle: ["M20.5 11H19V7a2 2 0 0 0-2-2h-4V3.5a2.5 2.5 0 0 0-5 0V5H4a2 2 0 0 0-2 2v3.8h1.5a2.7 2.7 0 0 1 0 5.4H2V20a2 2 0 0 0 2 2h3.8v-1.5a2.7 2.7 0 0 1 5.4 0V22H17a2 2 0 0 0 2-2v-4h1.5a2.5 2.5 0 0 0 0-5z"],
      lock: ["M5 11h14v10H5z", "M8 11V7a4 4 0 0 1 8 0v4"],
      unlock: ["M5 11h14v10H5z", "M8 11V7a4 4 0 0 1 7.5-1.4"],
      link: ["M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7", "M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"],
      down: ["M6 9l6 6 6-6"],
      check: ["M5 12.5l4.5 4.5L19 7"],
      globe: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M3 12h18", "M12 3a14 14 0 0 1 0 18", "M12 3a14 14 0 0 0 0 18"],
      send: ["M22 2L11 13", "M22 2l-7 20-4-9-9-4z"],
      thread: ["M5 3.2a1.8 1.8 0 1 1 0 3.6a1.8 1.8 0 1 1 0-3.6z", "M5 10.2a1.8 1.8 0 1 1 0 3.6a1.8 1.8 0 1 1 0-3.6z", "M5 17.2a1.8 1.8 0 1 1 0 3.6a1.8 1.8 0 1 1 0-3.6z", "M5 6.8v3.4", "M5 13.8v3.4", "M10 5h10", "M10 12h10", "M10 19h10"],
      close: ["M6 6l12 12", "M18 6L6 18"],
      expand: ["M15 3h6v6", "M9 21H3v-6", "M21 3l-7 7", "M3 21l7-7"],
      external: ["M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6", "M15 3h6v6", "M10 14L21 3"],
      download: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "M7 10l5 5 5-5", "M12 15V3"],
      clock: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 7v5l3 2"],
      qr: ["M3 3h7v7H3z", "M14 3h7v7h-7z", "M3 14h7v7H3z", "M14 14h3v3h-3z", "M21 14v3", "M14 21h3", "M20 21h1"],
      at: ["M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z", "M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"],
      ghost: ["M5 11a7 7 0 0 1 14 0v8.5l-2.4-1.9-2.3 1.9-2.3-1.9-2.3 1.9-2.3-1.9L5 19.5z", "M9.5 10.5h.01", "M14.5 10.5h.01"],
      pencil: ["M13 20h8", "M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"],
      trash: ["M3 6h18", "M8 6V4h8v2", "M19 6l-1 14H6L5 6", "M10 11v6", "M14 11v6"]
    };
  }
});

// js/ui/common.js
var common_exports = {};
__export(common_exports, {
  clientName: () => clientName,
  closeButton: () => closeButton,
  el: () => el,
  fullAgo: () => fullAgo,
  keyboardActive: () => keyboardActive,
  nearImg: () => nearImg,
  pageTitle: () => pageTitle,
  publishKind: () => publishKind,
  reconcile: () => reconcile,
  returnFocus: () => returnFocus,
  scrollToTop: () => scrollToTop,
  scrollTopNow: () => scrollTopNow,
  scroller: () => scroller,
  setStatus: () => setStatus,
  shortNpub: () => shortNpub,
  stateBlock: () => stateBlock
});
function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false || k.startsWith("on") || k === "innerHTML") continue;
    node.setAttribute(k, v === true ? "" : String(v));
  }
  node.append(...kids.flat().filter((c) => c != null).map((c) => c instanceof Node ? c : document.createTextNode(String(c))));
  return node;
}
function loadingScreen(label2 = "state.loading", vars) {
  return el("div", { class: "loading-screen" }, el("span", { class: "spinner spinner-lg", role: "progressbar", "aria-label": t(label2, vars) }));
}
function screenBlock(kind2, key, vars) {
  return kind2 === "loading" ? loadingScreen(key, vars) : stateBlock(kind2, key, vars);
}
function stateBlock(kind2, key, vars) {
  const children = [];
  if (kind2 === "loading") children.push(el("span", { class: "spinner", "aria-hidden": "true" }));
  children.push(el("p", {}, t(key, vars)));
  return el("div", { class: `state state-${kind2}`, role: kind2 === "error" ? "alert" : "status" }, ...children);
}
function nearImg(img) {
  if (typeof IntersectionObserver !== "function") return img;
  nearIO ??= new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) {
      e.target.loading = "eager";
      nearIO.unobserve(e.target);
    }
  }), { root: scroller(), rootMargin: "150% 0px" });
  nearIO.observe(img);
  return img;
}
function scrollToTop(smooth = true) {
  const s = scroller(), opts = { top: 0, behavior: smooth ? "smooth" : "auto" };
  if (s) s.scrollTo(opts);
  else window.scrollTo(opts);
}
function setStatus(node, text2, kind2 = "info") {
  node.classList.remove("status-error", "status-ok", "status-warn");
  if (kind2 !== "info") node.classList.add(`status-${kind2}`);
  node.textContent = text2;
}
function closeButton(label2, { cls = "", title = null } = {}) {
  return el("button", { type: "button", class: `sheet-x ${cls}`.trim(), "aria-label": label2, ...title ? { title } : {} }, icon("close", 16));
}
function pageTitle(key) {
  const text2 = t(key);
  const bar = document.querySelector(".topbar-title");
  if (bar) {
    bar.textContent = text2;
    bar.classList.remove("interactive");
    bar.setAttribute("aria-hidden", "true");
  }
  document.title = APP_TITLE;
  return el("h1", { class: "page-title" }, text2);
}
function shortNpub(hex) {
  const n = npubEncode(hex);
  return `${n.slice(0, 12)}\u2026${n.slice(-4)}`;
}
function clientName(ev) {
  const tag = ev.tags?.find((x) => x[0] === "client" && typeof x[1] === "string");
  const name = tag?.[1].replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 40);
  return name || null;
}
function fullAgo(ts, lang2 = document.documentElement.lang || "fr", nowLabel = "\xE0 l'instant") {
  const s = Math.max(0, Math.floor(Date.now() / 1e3) - ts);
  if (s < 5) return nowLabel;
  const [n, unit] = s < 60 ? [s, "second"] : s < 3600 ? [Math.floor(s / 60), "minute"] : s < 86400 ? [Math.floor(s / 3600), "hour"] : s < 2592e3 ? [Math.floor(s / 86400), "day"] : s < 31536e3 ? [Math.floor(s / 2592e3), "month"] : [Math.floor(s / 31536e3), "year"];
  return new Intl.NumberFormat(lang2, { style: "unit", unit, unitDisplay: "long" }).format(n);
}
function reconcile(parent, nodes) {
  let cur = parent.firstChild;
  for (const node of nodes) {
    if (cur === node) cur = cur.nextSibling;
    else parent.insertBefore(node, cur);
  }
  while (cur) {
    const next = cur.nextSibling;
    cur.remove();
    cur = next;
  }
}
var scroller, nearIO, scrollTopNow, keyboardUsed, returnFocus, keyboardActive, publishKind;
var init_common = __esm({
  "js/ui/common.js"() {
    init_i18n();
    init_nip19();
    init_icons();
    scroller = () => typeof document !== "undefined" ? document.querySelector(".app") : null;
    nearIO = null;
    scrollTopNow = () => scroller()?.scrollTop ?? window.scrollY;
    keyboardUsed = false;
    if (typeof addEventListener === "function") {
      const root = document.documentElement;
      addEventListener("keydown", (e) => {
        keyboardUsed = true;
        if (e.key === "Tab") root.setAttribute("data-kbd", "");
      }, true);
      addEventListener("pointerdown", () => {
        keyboardUsed = false;
        root.removeAttribute("data-kbd");
      }, true);
    }
    returnFocus = (node) => {
      if (keyboardUsed) node?.focus?.();
    };
    keyboardActive = () => keyboardUsed;
    publishKind = (res) => !res.ok ? "error" : res.ok < res.total ? "warn" : "ok";
  }
});

// js/ui/feedmenu.js
function feedNeighbor(dir) {
  if (!current || !document.querySelector(".feed-switch")) return null;
  const i = current.feeds.findIndex((f) => f.id === current.activeId);
  return current.feeds[i + dir]?.href ?? null;
}
function mountFeedSwitcher(feeds, activeId) {
  const bar = document.querySelector(".topbar-title");
  if (!bar) return;
  const active = feeds.find((f) => f.id === activeId) ?? feeds[0];
  current = { feeds, activeId: active.id };
  const btn2 = el(
    "button",
    { type: "button", class: "feed-switch", "aria-haspopup": "dialog", "aria-label": `${t("feed.switch")} : ${active.label}` },
    el("span", {}, active.label),
    el("span", { class: "feed-chevron", "aria-hidden": "true" }, icon("down", 16))
  );
  bar.replaceChildren(btn2);
  bar.classList.add("interactive");
  bar.removeAttribute("aria-hidden");
  btn2.addEventListener("click", () => openFeedMenu(feeds, active.id, btn2));
}
function openFeedMenu(feeds, activeId, opener) {
  const dlg = el("dialog", { class: "note-menu feed-menu", "aria-label": t("feed.menu"), tabindex: "-1", autofocus: "" });
  const close = closeButton(t("shell.menu.close"));
  close.addEventListener("click", () => dlg.close());
  const list = el("ul", { class: "drawer-list nm-list" });
  for (const f of feeds) {
    const on = f.id === activeId;
    const a = el("a", { href: f.href, "aria-current": on ? "true" : false }, icon(f.icon, 20), el("span", {}, f.label), on ? el("span", { class: "nm-check" }, icon("check", 20)) : null);
    a.addEventListener("click", () => dlg.close());
    list.append(el("li", {}, a));
  }
  dlg.append(el("div", { class: "sd-head" }, el("h2", {}, t("feed.menu")), close), list);
  dlg.addEventListener("close", () => {
    dlg.remove();
    returnFocus(opener);
  });
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) dlg.close();
  });
  document.body.append(dlg);
  dlg.showModal?.() ?? dlg.setAttribute("open", "");
}
var current;
var init_feedmenu = __esm({
  "js/ui/feedmenu.js"() {
    init_i18n();
    init_common();
    init_icons();
    current = null;
  }
});

// js/storage/kept.js
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function getKey(create) {
  let key = await run("readonly", (s) => s.get(KEY_ID));
  if (!key && create) {
    key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await run("readwrite", (s) => s.put(key, KEY_ID));
  }
  return key ?? null;
}
function keptMeta() {
  try {
    const m = JSON.parse(localStorage.getItem(META));
    if (m && HEX6417.test(m.pubkey) && typeof m.iv === "string" && typeof m.ct === "string") return { pubkey: m.pubkey };
  } catch {
  }
  return null;
}
async function keepNip46(saved) {
  if (!crypto?.subtle || !globalThis.indexedDB) throw new Error("unsupported");
  const key = await getKey(true);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(saved))));
  localStorage.setItem(META, JSON.stringify({ pubkey: saved.pubkey, iv: b642(iv), ct: b642(ct) }));
}
async function loadKept() {
  let m;
  try {
    m = JSON.parse(localStorage.getItem(META));
  } catch {
    m = null;
  }
  if (!m) return { error: "missing" };
  let key = null;
  for (let i = 0; i < 3; i++) {
    try {
      key = await getKey(false);
      break;
    } catch {
      if (i < 2) await wait(400);
      else return { error: "storage" };
    }
  }
  if (!key) return { error: "key" };
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb642(m.iv) }, key, unb642(m.ct));
    const saved = JSON.parse(new TextDecoder().decode(plain));
    return saved?.pubkey === m.pubkey ? { saved } : { error: "data" };
  } catch {
    return { error: "data" };
  }
}
async function forgetNip46() {
  try {
    localStorage.removeItem(META);
  } catch {
  }
  try {
    await run("readwrite", (s) => s.delete(KEY_ID));
  } catch {
  }
}
var META, DB, STORE, KEY_ID, HEX6417, b642, unb642, run, wait;
var init_kept = __esm({
  "js/storage/kept.js"() {
    META = "nostr-client:nip46-kept";
    DB = "nostr-client-vault";
    STORE = "keys";
    KEY_ID = "nip46";
    HEX6417 = /^[0-9a-f]{64}$/;
    b642 = (bytes) => btoa(String.fromCharCode(...bytes));
    unb642 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    run = async (mode2, fn) => {
      const db = await openDb();
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(STORE, mode2);
          const req = fn(tx.objectStore(STORE));
          tx.oncomplete = () => resolve(req?.result);
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    };
    wait = (ms) => new Promise((r) => setTimeout(r, ms));
  }
});

// js/storage/session.js
function loadNip46() {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY46));
    if (s && HEX6418.test(s.pubkey) && HEX6418.test(s.clientKey) && HEX6418.test(s.bunker?.pubkey) && Array.isArray(s.bunker.relays)) {
      return { pubkey: s.pubkey, clientKey: s.clientKey, bunker: { pubkey: s.bunker.pubkey, relays: s.bunker.relays.filter((r) => typeof r === "string").slice(0, 4) } };
    }
  } catch {
  }
  return null;
}
function saveNip46(data) {
  try {
    if (data) sessionStorage.setItem(KEY46, JSON.stringify(data));
    else sessionStorage.removeItem(KEY46);
  } catch {
  }
}
function loadSession() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY2));
    if (s && METHODS.includes(s.method) && HEX6418.test(s.pubkey)) return { method: s.method, pubkey: s.pubkey };
  } catch {
  }
  const n = loadNip46() ?? keptMeta();
  return n ? { method: "nip46", pubkey: n.pubkey } : null;
}
function saveSession(session) {
  try {
    if (session && METHODS.includes(session.method)) localStorage.setItem(KEY2, JSON.stringify({ method: session.method, pubkey: session.pubkey }));
    else localStorage.removeItem(KEY2);
  } catch {
  }
}
var KEY2, KEY46, METHODS, HEX6418;
var init_session = __esm({
  "js/storage/session.js"() {
    init_kept();
    KEY2 = "nostr-client:session";
    KEY46 = "nostr-client:nip46";
    METHODS = ["nip07"];
    HEX6418 = /^[0-9a-f]{64}$/;
  }
});

// js/ui/toast.js
var toast_exports = {};
__export(toast_exports, {
  hide: () => hide,
  initToast: () => initToast,
  toast: () => toast
});
function ensureBox() {
  if (box) return box;
  box = document.createElement("div");
  box.id = "toast";
  box.className = "toast";
  box.setAttribute("aria-hidden", "true");
  if (canPopover()) box.setAttribute("popover", "manual");
  box.hidden = true;
  box.addEventListener("click", () => hide());
  document.body.append(box);
  return box;
}
function hide() {
  clearTimeout(timer);
  timer = null;
  owner = null;
  if (!box || box.hidden) return;
  box.dataset.state = "out";
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    if (box.dataset.state !== "out") return;
    try {
      if (canPopover() && box.matches(":popover-open")) box.hidePopover();
    } catch {
    }
    box.hidden = true;
    box.dataset.state = "";
  }, HIDE_MS);
}
function toast(text2, { error = false, kind: kind2 = error ? "error" : "info", from = null } = {}) {
  const b = ensureBox();
  clearTimeout(timer);
  clearTimeout(hideTimer);
  owner = from;
  error = kind2 === "error";
  const busy2 = kind2 === "info" && /…|\.\.\./.test(text2);
  const label2 = document.createElement("span");
  label2.textContent = text2;
  b.replaceChildren(...busy2 ? [Object.assign(document.createElement("span"), { className: "spinner" })] : [], label2);
  b.dataset.kind = kind2;
  b.classList.toggle("toast-error", error);
  b.hidden = false;
  try {
    if (canPopover() && !b.matches(":popover-open")) b.showPopover();
  } catch {
  }
  b.dataset.state = "in";
  if (busy2) return;
  timer = setTimeout(hide, error || kind2 === "warn" ? ERROR_MS : NORMAL_MS);
}
function check(elm) {
  if (!(elm instanceof Element) || elm.closest(SKIP)) return;
  if (!elm.classList.contains("toasted")) elm.classList.add("toasted");
  const text2 = (elm.textContent || "").replace(/\s+/g, " ").trim();
  const kind2 = elm.classList.contains("status-error") || elm.querySelector(".status-error") || elm.getAttribute("role") === "alert" ? "error" : elm.classList.contains("status-warn") || elm.querySelector(".status-warn") ? "warn" : elm.classList.contains("status-ok") || elm.querySelector(".status-ok") ? "ok" : "info";
  const prev = seen2.get(elm);
  if (prev && prev.text === text2 && prev.kind === kind2) return;
  seen2.set(elm, { text: text2, kind: kind2 });
  if (text2) toast(text2, { kind: kind2, from: elm });
  else if (owner === elm) hide();
}
function scan(node) {
  if (!(node instanceof Element)) return;
  if (node.matches(SELECTOR)) check(node);
  node.querySelectorAll?.(SELECTOR).forEach(check);
}
function initToast() {
  if (typeof MutationObserver === "undefined") return;
  const mo = new MutationObserver((records) => {
    const todo = /* @__PURE__ */ new Set();
    for (const r of records) {
      if (r.type === "childList") r.addedNodes.forEach((n) => scan(n));
      const target2 = r.target instanceof Element ? r.target : r.target.parentElement;
      const host = target2?.closest?.(SELECTOR);
      if (host) todo.add(host);
    }
    todo.forEach(check);
    if (owner && !owner.isConnected) hide();
  });
  mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class"] });
  scan(document.body);
}
var SELECTOR, SKIP, ERROR_MS, NORMAL_MS, HIDE_MS, box, timer, owner, hideTimer, seen2, canPopover;
var init_toast = __esm({
  "js/ui/toast.js"() {
    SELECTOR = '[role="status"], [role="alert"]';
    SKIP = "[data-inline], .state:not(.state-loading), #offline, #toast";
    ERROR_MS = 8e3;
    NORMAL_MS = 5e3;
    HIDE_MS = 220;
    box = null;
    timer = null;
    owner = null;
    hideTimer = null;
    seen2 = /* @__PURE__ */ new WeakMap();
    canPopover = () => typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.showPopover === "function";
  }
});

// js/auth.js
function signerCapabilities(session = state.get("session")) {
  if (!session) return { nip44: "no", nip04: "no" };
  if (session.method === "nip07") return { nip44: ext("nip44") ? "yes" : "no", nip04: ext("nip04") ? "yes" : "no" };
  const s = getSigner();
  return { nip44: s?.nip44 ? "unknown" : "no", nip04: s?.nip04 ? "unknown" : "no" };
}
function setSession(session) {
  remote?.close?.();
  remote = null;
  saveNip46(null);
  forgetNip46();
  saveSession(session);
  state.set("session", session);
}
async function connectExtension() {
  if (!hasExtension()) throw new Error("no-extension");
  const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 3e4));
  const pubkey = await Promise.race([window.nostr.getPublicKey(), timeout]);
  if (typeof pubkey !== "string" || !HEX6419.test(pubkey)) throw new Error("bad-pubkey");
  return { method: "nip07", pubkey };
}
function setRemoteSession(info) {
  setSession(null);
  remote = info;
  saveNip46(info.saved);
  state.set("session", { method: "nip46", pubkey: info.pubkey });
}
async function notice(key) {
  try {
    const { toast: toast2 } = await Promise.resolve().then(() => (init_toast(), toast_exports));
    const { t: t2 } = await Promise.resolve().then(() => (init_i18n(), i18n_exports));
    toast2(t2(key), { error: true });
  } catch {
  }
}
function restoreRemoteSession() {
  restoring = restoreRemote().finally(() => state.set("signerReady", true));
  return restoring;
}
function signerReady(ms = 4e3) {
  if (!restoring) return Promise.resolve();
  return Promise.race([restoring, new Promise((r) => setTimeout(r, ms))]);
}
async function restoreRemote() {
  if (state.get("session")?.method !== "nip46") return;
  let saved = loadNip46(), fromKept = false;
  if (!saved) {
    const k = await loadKept();
    if (k.error === "storage") {
      notice("restore.storage");
      return;
    }
    if (k.error) {
      forgetNip46();
      state.set("session", null);
      notice(k.error === "missing" ? "restore.missing" : "restore.key");
      return;
    }
    saved = k.saved;
    fromKept = true;
  }
  try {
    remote = await restoreBunker(saved);
    if (fromKept) saveNip46(saved);
  } catch {
    saveNip46(null);
    forgetNip46();
    state.set("session", null);
    notice("restore.invalid");
  }
}
async function setRemoteKept(on) {
  if (!on) {
    await forgetNip46();
    return;
  }
  if (!remote?.saved) throw new Error("no-remote");
  await keepNip46(remote.saved);
}
async function verified(ev, tpl, pubkey) {
  if (!matchesTemplate(ev, tpl, pubkey)) throw new Error("signer-mismatch");
  const lib2 = await import("./vendor/nostr-tools-2.26.0.bundle.js");
  if (lib2.verifyEvent(ev) !== true) throw new Error("bad-signature");
  return ev;
}
function getSigner() {
  const s = state.get("session");
  if (!s) return null;
  if (s.method === "nip07") {
    return {
      pubkey: s.pubkey,
      async signEvent(tpl) {
        if (!hasExtension()) throw new Error("no-extension");
        return verified(await window.nostr.signEvent(tpl), tpl, s.pubkey);
      },
      get nip44() {
        return ext("nip44");
      },
      // évalués à l'usage : une extension peut s'injecter après le chargement
      get nip04() {
        return ext("nip04");
      }
    };
  }
  if (s.method === "nip46" && remote) {
    return { pubkey: s.pubkey, signEvent: async (tpl) => verified(await remote.signEvent(tpl), tpl, s.pubkey), nip44: remote.nip44, nip04: remote.nip04 };
  }
  return null;
}
function rememberReturnTo(hash) {
  if (typeof hash !== "string" || !/^#\/[^\s]{0,500}$/.test(hash) || /^#\/login/.test(hash)) return;
  try {
    sessionStorage.setItem(RETURN_KEY, hash);
  } catch {
  }
}
function takeReturnTo() {
  let h = null;
  try {
    h = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
  } catch {
  }
  return typeof h === "string" && /^#\/[^\s]{0,500}$/.test(h) && !/^#\/login/.test(h) ? h : "#/feed";
}
var HEX6419, hasExtension, ext, remote, logout, restoring, isRemoteKept, RETURN_KEY;
var init_auth = __esm({
  "js/auth.js"() {
    init_state();
    init_session();
    init_events();
    init_nip46();
    init_kept();
    HEX6419 = /^[0-9a-f]{64}$/;
    hasExtension = () => typeof window.nostr?.getPublicKey === "function";
    ext = (kind2) => {
      const api = window.nostr?.[kind2];
      return typeof api?.encrypt === "function" && typeof api?.decrypt === "function" ? { encrypt: (pk, text2) => api.encrypt(pk, text2), decrypt: (pk, text2) => api.decrypt(pk, text2) } : null;
    };
    remote = null;
    logout = () => setSession(null);
    restoring = null;
    isRemoteKept = () => !!keptMeta();
    RETURN_KEY = "nostr-client:return";
  }
});

// js/embed.js
function fetchRef(ref, timeout = 6e3) {
  const key = ref.id ?? `${ref.kind}:${ref.pubkey}:${ref.identifier}`;
  if (memory.has(key)) return Promise.resolve(memory.get(key));
  if (pending3.has(key)) return pending3.get(key);
  const p = (async () => {
    const cached = ref.id ? await getEvent(ref.id) : await getReplaceable(ref.kind, ref.pubkey, ref.identifier);
    if (cached) return cached;
    await acquire();
    return new Promise((resolve) => {
      let best = null, sub5 = null;
      let done3 = false;
      const finish2 = () => {
        if (done3) return;
        done3 = true;
        clearTimeout(timer4);
        sub5?.close();
        release();
        resolve(best);
      };
      const timer4 = setTimeout(finish2, timeout);
      const filter = ref.id ? { ids: [ref.id], limit: 1 } : { kinds: [ref.kind], authors: [ref.pubkey], "#d": [ref.identifier], limit: 1 };
      sub5 = pool.subscribe([filter], { closeOnEose: true, oneose: finish2, onevent: (ev) => {
        if (ref.id ? ev.id !== ref.id : ev.kind !== ref.kind || ev.pubkey !== ref.pubkey) return;
        if (!best || ev.created_at > best.created_at) best = ev;
      } });
    }).then((found) => found || !ref.id || !(ref.hints?.length || ref.author || ref.via) ? found : fetchElsewhere(ref));
  })().then((ev) => {
    if (ev) {
      memory.set(key, ev);
      putEvent(ev);
    }
    pending3.delete(key);
    return ev;
  });
  pending3.set(key, p);
  return p;
}
function parentHint(ev, parentId) {
  const tag = (ev?.tags ?? []).find((x) => x[0] === "e" && x[1] === parentId && typeof x[2] === "string" && x[2]);
  const url = tag ? normalizeRelayUrl(tag[2]) : null;
  return url ? [url] : [];
}
async function authorWriteRelays(pubkey) {
  if (!pubkey) return [];
  let ev = await getReplaceable(10002, pubkey);
  if (!ev) {
    ev = await new Promise((resolve) => {
      let best = null, sub5 = null, done3 = false;
      const finish2 = () => {
        if (done3) return;
        done3 = true;
        clearTimeout(timer4);
        sub5?.close();
        resolve(best);
      };
      const timer4 = setTimeout(finish2, ELSE_LIST_MS);
      indexLookup.lookupLatest(10002, pubkey).then((e) => {
        if (!e) return;
        if (!best || e.created_at > best.created_at) best = e;
        finish2();
      }).catch(() => {
      });
      sub5 = pool.subscribe([{ kinds: [10002], authors: [pubkey], limit: 2 }], { closeOnEose: true, oneose: finish2, onevent: (e) => {
        if (e.kind === 10002 && e.pubkey === pubkey && (!best || e.created_at > best.created_at)) best = e;
      } });
    });
    if (ev) putEvent(ev);
  }
  return ev ? writeRelaysOf(ev) : [];
}
function fetchElsewhere(ref) {
  const last = missedElsewhere.get(ref.id);
  if (!ref.force && last && Date.now() - last < ELSE_RETRY_MS) return Promise.resolve(null);
  return (async () => {
    const known = new Set([...pool.relays.values()].filter((r) => r.scope === "account").map((r) => r.url));
    const urls = [];
    const add = (list) => {
      for (const raw of list ?? []) {
        const u = normalizeRelayUrl(raw);
        if (u && !known.has(u) && !urls.includes(u) && !pool.isMuted(u)) urls.push(u);
      }
    };
    add(ref.hints);
    add(ref.via ? seenOn(ref.via) : []);
    add(await authorWriteRelays(ref.author));
    if (ref.replier) add(await authorWriteRelays(ref.replier));
    const targets3 = urls.slice(0, ref.force ? ELSE_MAX_RELAYS * 2 : ELSE_MAX_RELAYS);
    if (!targets3.length) return null;
    return new Promise((resolve) => {
      let best = null, sub5 = null, done3 = false;
      const finish2 = () => {
        if (done3) return;
        done3 = true;
        clearTimeout(timer4);
        sub5?.close();
        if (!best) missedElsewhere.set(ref.id, Date.now());
        resolve(best);
      };
      const timer4 = setTimeout(finish2, ELSE_MS);
      const filters = targets3.map((u) => [u, [{ ids: [ref.id], limit: 1 }]]);
      sub5 = pool.subscribe([{ ids: [ref.id], limit: 1 }], { closeOnEose: true, relayFilters: new Map(filters), oneose: finish2, onevent: (ev) => {
        if (ev.id === ref.id) best = ev;
      } });
    });
  })().catch(() => null);
}
function fetchRefs(ids, timeout = 6e3) {
  const out = /* @__PURE__ */ new Map();
  const todo = [];
  return Promise.all(ids.map(async (id) => {
    if (memory.has(id)) {
      out.set(id, memory.get(id));
      return;
    }
    const cached = await getEvent(id);
    if (cached) {
      memory.set(id, cached);
      out.set(id, cached);
      return;
    }
    todo.push(id);
  })).then(() => todo.length ? new Promise((resolve) => {
    const found = /* @__PURE__ */ new Map();
    let done3 = false, sub5 = null;
    const finish2 = () => {
      if (done3) return;
      done3 = true;
      clearTimeout(timer4);
      sub5?.close();
      for (const id of todo) {
        const ev = found.get(id) ?? null;
        if (ev) {
          memory.set(id, ev);
          putEvent(ev);
        }
        out.set(id, ev);
      }
      resolve(out);
    };
    const timer4 = setTimeout(finish2, timeout);
    sub5 = pool.subscribe([{ ids: todo, limit: todo.length }], { closeOnEose: true, oneose: finish2, onevent: (ev) => {
      if (todo.includes(ev.id)) found.set(ev.id, ev);
    } });
  }) : out);
}
var MAX_PARALLEL2, busy, waiting, acquire, release, memory, pending3, ELSE_MS, ELSE_LIST_MS, ELSE_MAX_RELAYS, ELSE_RETRY_MS, missedElsewhere;
var init_embed = __esm({
  "js/embed.js"() {
    init_pool();
    init_db();
    MAX_PARALLEL2 = 4;
    ELSE_MS = 4e3;
    ELSE_LIST_MS = 3e3;
    ELSE_MAX_RELAYS = 4;
    ELSE_RETRY_MS = 5 * 60 * 1e3;
    missedElsewhere = /* @__PURE__ */ new Map();
    busy = 0;
    waiting = [];
    acquire = () => busy < MAX_PARALLEL2 ? (busy++, Promise.resolve()) : new Promise((r) => waiting.push(r));
    release = () => {
      const next = waiting.shift();
      if (next) next();
      else busy--;
    };
    memory = /* @__PURE__ */ new Map();
    pending3 = /* @__PURE__ */ new Map();
  }
});

// js/queue.js
function enqueue(signed) {
  const list = read().filter((e) => e.id !== signed.id);
  list.push(signed);
  write(list.slice(-MAX3));
}
async function flushQueue() {
  if (flushing || !navigator.onLine) return;
  flushing = true;
  try {
    for (const ev of read()) {
      const res = await republishEvent(ev, { noQueue: true });
      if (res.ok) write(read().filter((e) => e.id !== ev.id));
    }
  } finally {
    flushing = false;
  }
}
function initQueue() {
  state.set("queue", read().length);
  window.addEventListener("online", () => setTimeout(flushQueue, 2e3));
  setTimeout(flushQueue, 8e3);
}
var KEY3, MAX3, flushing, read, write;
var init_queue = __esm({
  "js/queue.js"() {
    init_state();
    init_publish();
    KEY3 = "nostr-client:queue";
    MAX3 = 30;
    flushing = false;
    read = () => {
      try {
        const v = JSON.parse(localStorage.getItem(KEY3));
        return Array.isArray(v) ? v : [];
      } catch {
        return [];
      }
    };
    write = (list) => {
      try {
        localStorage.setItem(KEY3, JSON.stringify(list));
      } catch {
      }
      state.set("queue", list.length);
    };
    state.set("queue", 0);
  }
});

// js/publish.js
async function publishEvent(template, opts) {
  const signer = getSigner();
  if (!signer) throw new Error("NO_SIGNER");
  let signed;
  try {
    signed = await signer.signEvent(template);
  } catch {
    throw new Error("SIGN_FAILED");
  }
  return republishEvent(signed, opts);
}
async function republishEvent(signed, { noQueue = false } = {}) {
  if (!noQueue && typeof navigator !== "undefined" && navigator.onLine === false) {
    enqueue(signed);
    return { event: signed, results: [], ok: 0, total: 0, queued: true };
  }
  const results = await pool.publish(signed);
  if (isIndexKind(signed.kind) && !results.some((r) => r.url === indexRelay())) results.push(...await publishToMany([indexRelay()], signed));
  const res = summarize(signed, results);
  if (res.ok) {
    putEvent(signed);
    state.set("published", signed);
  }
  return res;
}
var summarize;
var init_publish = __esm({
  "js/publish.js"() {
    init_state();
    init_auth();
    init_pool();
    init_db();
    init_account();
    init_oneshot();
    init_queue();
    summarize = (event, results) => ({ event, results, ok: results.filter((r) => r.ok).length, total: results.length });
  }
});

// js/ui/pill.js
function profilePill(pk, href = null) {
  requestProfile(pk);
  const av = el("span", { class: "avatar avatar-xs", "aria-hidden": "true", "data-av": pk });
  const who = el("span", { class: "who", "data-pk": pk }, nameOf(pk));
  const fill = () => {
    const p = getCached(pk);
    if (p?.picture && state.get("settings")?.loadMedia && !av.firstChild) {
      const img = el("img", { src: p.picture, alt: "", width: 44, height: 44, loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" });
      img.addEventListener("error", () => img.remove());
      av.append(img);
    }
    who.textContent = nameOf(pk);
  };
  fill();
  const pill2 = href ? el("a", { class: "ctx-pill", href }, av, who) : el("span", { class: "ctx-pill" }, av, who);
  const off = onProfiles(() => {
    if (!who.isConnected) off();
    else fill();
  });
  return pill2;
}
function withPill(key, pk) {
  const [before, after = ""] = t(key, { name: "\0" }).split("\0");
  return [before, profilePill(pk), after].filter((x) => x !== "");
}
var nameOf;
var init_pill = __esm({
  "js/ui/pill.js"() {
    init_i18n();
    init_state();
    init_profiles();
    init_common();
    nameOf = (pk) => {
      const p = getCached(pk);
      return p?.displayName || p?.name || shortNpub(pk);
    };
  }
});

// js/ui/upload.js
async function reencode(file, kind2) {
  let bmp;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    throw new Error("DECODE");
  }
  try {
    if (bmp.width * bmp.height > MAX_PIXELS) throw new Error("TOO_BIG_IMAGE");
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("DECODE");
    ctx.drawImage(bmp, 0, 0);
    const want = kind2.type === "image/png" ? "image/png" : kind2.type === "image/webp" ? "image/webp" : "image/jpeg";
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, want, 0.92));
    if (!blob) throw new Error("DECODE");
    return { blob, type: blob.type || want, dim: { w: bmp.width, h: bmp.height } };
  } finally {
    bmp.close?.();
  }
}
async function uploadMedia(file, { signer, onStatus = () => {
}, signal } = {}) {
  const kind2 = mediaKind(file);
  if (!kind2) throw new Error("UNSUPPORTED");
  if (!signer) throw new Error("NO_SIGNER");
  let blob = file, type = kind2.type, dim = null;
  if (kind2.kind === "video" && file.size > MAX_VIDEO_BYTES) throw new Error("TOO_BIG_VIDEO");
  if (kind2.kind !== "video" && file.size > MAX_SOURCE_BYTES) throw new Error("TOO_BIG_IMAGE");
  if (kind2.kind === "image") {
    onStatus("media.status.prepare");
    ({ blob, type, dim } = await reencode(file, kind2));
  }
  if (kind2.kind !== "video" && blob.size > MAX_IMAGE_BYTES) throw new Error("TOO_BIG_IMAGE");
  onStatus("media.status.hash");
  const hash = await sha256Hex(blob);
  onStatus("media.status.sign");
  let event;
  try {
    event = await signer.signEvent(authTemplate(hash));
  } catch {
    throw new Error("SIGN_FAILED");
  }
  const timeoutMs = 6e4 + Math.ceil(blob.size / 1e5) * 1e3;
  const servers = mediaServers(state.get("settings"));
  const res = await uploadFirst(servers, blob, {
    type,
    hash,
    event,
    signal,
    timeoutMs,
    onTry: (server) => onStatus("media.status.send", { server: new URL(server).host })
  });
  let mirrors = null;
  const others = servers.filter((x) => x !== res.server);
  if (state.get("settings")?.mirrorMedia && others.length) {
    onStatus("media.status.mirror", { n: others.length });
    const r = await mirrorAll(others, res.url, { event, signal, timeoutMs });
    mirrors = { ok: r.filter((x) => x.ok).length, total: r.length };
  }
  return { url: res.url, tag: imetaTag(res, dim), server: res.server, mirrors };
}
function uploadErrorText(err) {
  const keys = {
    UNSUPPORTED: "media.err.unsupported",
    TOO_BIG_IMAGE: "media.err.bigImage",
    TOO_BIG_VIDEO: "media.err.bigVideo",
    DECODE: "media.err.decode",
    NO_SIGNER: "lists.err.signer",
    SIGN_FAILED: "lists.err.sign"
  };
  if (err?.message === "ALL_FAILED") return t("media.err.all", { detail: err.failures.map((f) => `${new URL(f.server).host} : ${reason(f)}`).join(" ; ") });
  return t(keys[err?.message] ?? "media.err.generic");
}
var MAX_SOURCE_BYTES, MAX_PIXELS, STATUS_KEY, CODE_KEY, reason;
var init_upload = __esm({
  "js/ui/upload.js"() {
    init_i18n();
    init_state();
    init_blossom();
    init_settings();
    MAX_SOURCE_BYTES = 60 * 1024 * 1024;
    MAX_PIXELS = 6e7;
    STATUS_KEY = { 401: "media.reason.refused", 403: "media.reason.refused", 402: "media.reason.payment", 413: "media.reason.big", 415: "media.reason.type", 429: "media.reason.limit" };
    CODE_KEY = { network: "media.reason.network", timeout: "media.reason.timeout", "bad-response": "media.reason.bad" };
    reason = (f) => f.status ? STATUS_KEY[f.status] ? t(STATUS_KEY[f.status]) : t("media.reason.http", { n: f.status }) : t(CODE_KEY[f.code] ?? "media.reason.network");
  }
});

// js/ui/mentionlist.js
async function loadFollows(me3) {
  if (followsFor === me3) return;
  followsFor = me3;
  try {
    const list = parseContacts(await getReplaceable(3, me3));
    follows = new Set(list);
    list.slice(0, 300).forEach((pk) => requestProfile(pk));
  } catch {
    follows = /* @__PURE__ */ new Set();
  }
}
function rowAvatar(pk, profile) {
  const av = el("span", { class: "avatar", "aria-hidden": "true", "data-av": pk });
  if (profile?.picture && state.get("settings")?.loadMedia) {
    const img = el("img", { src: profile.picture, alt: "", width: 32, height: 32, loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" });
    img.addEventListener("error", () => img.remove());
    av.append(img);
  }
  return av;
}
function attachMentions(area) {
  const labels = /* @__PURE__ */ new Map();
  const list = el("ul", { class: "mention-list", role: "listbox", id: `${area.id}-mentions` });
  const word = el("span", { class: "mention-word", "aria-hidden": "true" });
  const closeBtn = closeButton(t("mention.close"), { cls: "mention-close" });
  const box2 = el("div", { class: "mention-box", hidden: "" }, el("div", { class: "mention-head" }, el("span", { class: "mention-pen", "aria-hidden": "true" }, icon("pencil", 20)), word, closeBtn), list);
  let items2 = [], active = 0, token4 = null, stopProfiles = null, dismissed = null;
  area.setAttribute("aria-controls", list.id);
  area.setAttribute("aria-autocomplete", "list");
  area.setAttribute("aria-expanded", "false");
  const hide2 = () => {
    box2.hidden = true;
    area.setAttribute("aria-expanded", "false");
    area.removeAttribute("aria-activedescendant");
  };
  const stop = () => {
    stopProfiles?.();
    stopProfiles = null;
    token4 = null;
    items2 = [];
    hide2();
  };
  const paint = () => {
    [...list.children].forEach((li, i) => li.setAttribute("aria-selected", i === active ? "true" : "false"));
    const cur = list.children[active];
    if (cur) {
      area.setAttribute("aria-activedescendant", cur.id);
      cur.scrollIntoView?.({ block: "nearest" });
    }
  };
  const render2 = () => {
    list.setAttribute("aria-label", `${t("mention.list")} (${items2.length})`);
    list.replaceChildren(...items2.map((it, i) => {
      const li = el(
        "li",
        { role: "option", class: "mention-opt", id: `${list.id}-${i}`, "aria-selected": "false" },
        rowAvatar(it.pk, it.profile),
        el("span", { class: "mo-text" }, el("span", { class: "mo-name" }, profileName(it.profile, it.pk)), el("span", { class: "mo-sub" }, profileSub(it.profile, it.pk)))
      );
      li.addEventListener("mousedown", (e) => e.preventDefault());
      li.addEventListener("click", () => pick(i));
      return li;
    }));
    word.textContent = `@${token4.query}`;
    box2.hidden = false;
    area.setAttribute("aria-expanded", "true");
    paint();
    requestAnimationFrame(keepCaretVisible);
  };
  function keepCaretVisible() {
    const sc = area.closest(".sheet-scroll");
    if (!sc || box2.hidden) return;
    const mirror = document.createElement("div"), cs = getComputedStyle(area);
    for (const k of ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderLeftWidth", "borderRightWidth", "boxSizing", "tabSize"]) mirror.style[k] = cs[k];
    Object.assign(mirror.style, { position: "absolute", visibility: "hidden", top: "0", left: "-9999px", width: `${area.offsetWidth}px`, whiteSpace: "pre-wrap", overflowWrap: "break-word" });
    const mark = document.createElement("span");
    mark.textContent = "\u200B";
    mirror.append(document.createTextNode(area.value.slice(0, area.selectionStart)), mark);
    document.body.append(mirror);
    const lineBottom = area.getBoundingClientRect().top + mark.offsetTop + mark.offsetHeight - area.scrollTop;
    mirror.remove();
    const dock = box2.closest(".compose-dock") || box2;
    const over = lineBottom - (dock.getBoundingClientRect().top - 8);
    if (over > 0) sc.scrollTop += over;
  }
  function update() {
    const caret = area.selectionStart;
    const q = area.selectionEnd === caret ? mentionQuery(area.value, caret) : null;
    if (!q) {
      dismissed = null;
      stop();
      return;
    }
    const me3 = state.get("session")?.pubkey;
    if (me3 && followsFor !== me3) loadFollows(me3).then(() => {
      if (token4) update();
    });
    if (!token4 || token4.start !== q.start || token4.query !== q.query) active = 0;
    token4 = q;
    stopProfiles ||= onProfiles(update);
    items2 = rankProfiles(cachedProfiles(), q.query, follows ?? /* @__PURE__ */ new Set(), 30);
    if (!items2.length || dismissed && dismissed.start === q.start && dismissed.query === q.query) {
      hide2();
      return;
    }
    active = Math.min(active, items2.length - 1);
    render2();
  }
  function pick(i) {
    const it = items2[i];
    if (!it || !token4) return;
    const label2 = mentionLabel(it.profile, it.pk, labels);
    const v = area.value, caret = area.selectionStart;
    const before = v.slice(0, token4.start), after = v.slice(caret);
    const ins = label2 + (/^\s/.test(after) ? "" : " ");
    if ([...before + ins + after].length > MAX_NOTE_CHARS) {
      stop();
      return;
    }
    labels.set(label2, it.pk);
    area.value = before + ins + after;
    const pos = before.length + ins.length;
    area.setSelectionRange(pos, pos);
    stop();
    area.dispatchEvent(new Event("input"));
    area.focus();
  }
  closeBtn.addEventListener("mousedown", (e) => e.preventDefault());
  closeBtn.addEventListener("click", () => {
    dismissed = token4 ? { start: token4.start, query: token4.query } : null;
    hide2();
    area.focus();
  });
  area.addEventListener("input", update);
  area.addEventListener("click", update);
  area.addEventListener("keyup", (e) => {
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) update();
  });
  area.addEventListener("blur", () => {
    setTimeout(stop, 120);
  });
  area.addEventListener("keydown", (e) => {
    if (box2.hidden || e.isComposing) return;
    const n = items2.length;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      active = (active + 1) % n;
      paint();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      active = (active - 1 + n) % n;
      paint();
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      pick(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      hide2();
    }
  });
  return { list: box2, expand: (text2) => expandMentions(text2, labels), clear: () => {
    labels.clear();
    dismissed = null;
    stop();
  } };
}
var follows, followsFor;
var init_mentionlist = __esm({
  "js/ui/mentionlist.js"() {
    init_i18n();
    init_state();
    init_common();
    init_icons();
    init_profiles();
    init_db();
    init_contacts();
    init_compose();
    init_mentions();
    follows = null;
    followsFor = null;
  }
});

// js/ui/composer.js
function showResult(box2, res, retry, onDone = null) {
  if (res.queued) {
    box2.replaceChildren(el("span", { class: "status" }, t("compose.queued")));
    return;
  }
  const failed = !res.ok;
  const nodes = [el(
    "span",
    { class: `status status-${publishKind(res)}` },
    res.total === 0 ? t("compose.norelay") : t(failed ? "lists.publish.failed" : "lists.published", { ok: res.ok, total: res.total })
  )];
  if (res.total && (failed || res.ok < res.total)) {
    nodes.push(el("details", {}, el("summary", {}, t("lists.details")), el("ul", { class: "relays" }, ...res.results.map((x) => el(
      "li",
      { class: "relay" },
      el("span", { class: `dot dot-${x.ok ? "open" : "closed"}`, "aria-hidden": "true" }),
      el(
        "div",
        { class: "relay-body" },
        el("span", { class: "ident" }, x.url.replace(/^wss:\/\//, "")),
        el("span", { class: "relay-meta" }, x.ok ? t("lists.accepted") : `${t("lists.refused")}${x.message ? ` : ${x.message}` : ""}`)
      )
    )))));
  }
  if (failed && retry) {
    const again = el("button", { type: "button", class: "btn" }, t("lists.retry"));
    again.addEventListener("click", async () => {
      again.disabled = true;
      const r = await retry();
      if (r.ok && onDone) onDone(r);
      else showResult(box2, r, retry, onDone);
    });
    nodes.push(again);
  }
  box2.replaceChildren(...nodes);
}
function composer({ reply = null, onPublished, onSent, quote = null } = {}) {
  const id = reply ? `reply-${reply.id}` : quote ? `quote-${quote.id}` : "new";
  const area = el("textarea", {
    id: `compose-${id}`,
    name: "text",
    rows: reply ? 3 : 4,
    maxlength: MAX_NOTE_CHARS,
    autocomplete: "off",
    placeholder: t(reply ? "compose.reply.placeholder" : "compose.placeholder")
  });
  area.value = loadDraft(id) || quote?.text || "";
  area.addEventListener("input", () => saveDraft(id, area.value));
  if (quote) setTimeout(() => {
    area.focus();
    area.setSelectionRange(0, 0);
  }, 0);
  const send = el("button", { type: "submit", class: "btn" }, t(reply ? "compose.reply.send" : "compose.send"));
  const out = el("div", { class: "compose-result", role: "status" });
  const count = el("span", { class: "compose-count", "aria-hidden": "true" });
  const paintCount = () => {
    const n = [...area.value].length;
    count.textContent = `${n} / ${MAX_NOTE_CHARS}`;
    count.classList.toggle("count-warn", n >= MAX_NOTE_CHARS * 0.9 && n < MAX_NOTE_CHARS);
    count.classList.toggle("count-max", n >= MAX_NOTE_CHARS);
  };
  area.addEventListener("input", paintCount);
  paintCount();
  const form = el(
    "form",
    { class: "composer", id: `composer-form-${id}` },
    el("label", { for: area.id, class: "sr-only" }, t(reply ? "compose.reply.label" : "compose.label")),
    area,
    el("div", { class: "row" }, send, count),
    out
  );
  let busy2 = false;
  const mentions = attachMentions(area);
  const attachments = /* @__PURE__ */ new Map();
  let uploading = false;
  function finish2(res) {
    if (res.ok || res.queued) {
      area.value = "";
      attachments.clear();
      mentions.clear();
      saveDraft(id, "");
      paintCount();
      out.replaceChildren();
      toast(res.queued ? t("compose.queued") : t("lists.published", { ok: res.ok, total: res.total }), { kind: res.queued ? "info" : res.ok === res.total ? "ok" : "warn" });
      if (res.ok) onPublished?.(res);
      onSent?.(res);
      return;
    }
    showResult(out, res, () => republishEvent(res.event), finish2);
  }
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy2 || !getSigner()) return;
    if (uploading) {
      toast(t("media.busy"), { kind: "info" });
      return;
    }
    let tpl;
    try {
      tpl = buildNote(mentions.expand(area.value), { reply, media: [...attachments.values()], client: state.get("settings")?.shareClient === false ? null : CLIENT_NAME });
    } catch (err) {
      showError(err);
      return;
    }
    busy2 = true;
    send.disabled = true;
    out.replaceChildren(t("lists.publishing"));
    try {
      finish2(await publishEvent(tpl));
    } catch (err) {
      showError(err);
    } finally {
      busy2 = false;
      send.disabled = false;
    }
  });
  function showError(err) {
    out.replaceChildren(el("span", { class: "status status-error" }, t(errorKey(err))));
  }
  form.buildPreview = () => buildNote(mentions.expand(area.value), { reply, media: [...attachments.values()], client: state.get("settings")?.shareClient === false ? null : CLIENT_NAME });
  const picker = el("input", { type: "file", accept: "image/*,video/*", multiple: true, class: "sr-only", tabindex: "-1", "aria-hidden": "true" });
  const insertUrl = (url) => {
    const v = area.value, a = area.selectionStart ?? v.length, b = area.selectionEnd ?? v.length;
    const before = v.slice(0, a), after = v.slice(b);
    const text2 = `${before && !/\s$/.test(before) ? "\n" : ""}${url}${after && !/^\s/.test(after) ? "\n" : ""}`;
    if ([...before + text2 + after].length > MAX_NOTE_CHARS) throw new Error("TOO_LONG");
    area.value = before + text2 + after;
    const pos = (before + text2).length;
    area.setSelectionRange(pos, pos);
    area.dispatchEvent(new Event("input"));
  };
  async function attach(list) {
    const files = [...list].filter((f) => f && /^(image|video)\//.test(f.type) || /\.(jpe?g|png|webp|gif|heic|heif|avif|mp4|m4v|mov|webm)$/i.test(f?.name ?? ""));
    if (!files.length || uploading) return;
    if (!getSigner()) {
      toast(t("lists.err.signer"), { kind: "error" });
      return;
    }
    uploading = true;
    form.onBusy?.(true);
    try {
      for (const f of files) {
        try {
          const r = await uploadMedia(f, { signer: getSigner(), onStatus: (k, v) => out.replaceChildren(t(k, v)) });
          insertUrl(r.url);
          attachments.set(r.url, r.tag);
          const m = r.mirrors;
          toast(m ? t("media.added.mirror", { server: new URL(r.server).host, ok: m.ok, total: m.total }) : t("media.added", { server: new URL(r.server).host }), { kind: m && m.ok < m.total ? "warn" : "ok" });
        } catch (err) {
          toast(err?.message === "TOO_LONG" ? t("compose.err.long") : uploadErrorText(err), { kind: "error" });
        }
      }
    } finally {
      out.replaceChildren();
      uploading = false;
      form.onBusy?.(false);
    }
  }
  picker.addEventListener("change", () => {
    const f = [...picker.files];
    picker.value = "";
    attach(f);
  });
  area.addEventListener("paste", (e) => {
    const files = [...e.clipboardData?.files ?? []];
    if (files.some((f) => /^(image|video)\//.test(f.type))) {
      e.preventDefault();
      attach(files);
      return;
    }
    const text2 = e.clipboardData?.getData("text/plain") ?? "";
    const clean3 = text2 ? cleanText2(text2) : text2;
    if (clean3 === text2) return;
    e.preventDefault();
    if (!document.execCommand?.("insertText", false, clean3)) {
      const a = area.selectionStart ?? area.value.length, b = area.selectionEnd ?? a;
      area.setRangeText(clean3, a, b, "end");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
  form.addEventListener("dragover", (e) => {
    if ([...e.dataTransfer?.types ?? []].includes("Files")) e.preventDefault();
  });
  form.addEventListener("drop", (e) => {
    if (e.dataTransfer?.files?.length) {
      e.preventDefault();
      attach(e.dataTransfer.files);
    }
  });
  form.append(picker);
  form.openPicker = () => {
    if (!getSigner()) {
      toast(t("lists.err.signer"), { kind: "error" });
      return;
    }
    picker.click();
  };
  form.onBusy = null;
  form.append(mentions.list);
  form.mentionList = mentions.list;
  form.countNode = count;
  return form;
}
var ERR, errorKey, draftKey, loadDraft, saveDraft;
var init_composer = __esm({
  "js/ui/composer.js"() {
    init_cleanurl();
    init_i18n();
    init_auth();
    init_state();
    init_compose();
    init_publish();
    init_common();
    init_toast();
    init_upload();
    init_mentionlist();
    ERR = {
      EMPTY: "compose.err.empty",
      TOO_LONG: "compose.err.long",
      PRIVATE_KEY: "compose.err.private",
      NO_SIGNER: "lists.err.signer",
      SIGN_FAILED: "lists.err.sign",
      NOT_OWN: "compose.err.notown"
    };
    errorKey = (e) => ERR[e?.message] ?? "compose.err.generic";
    draftKey = (id) => `nostr-client:draft:${id}`;
    loadDraft = (id) => {
      try {
        return localStorage.getItem(draftKey(id)) ?? "";
      } catch {
        return "";
      }
    };
    saveDraft = (id, v) => {
      try {
        v ? localStorage.setItem(draftKey(id), v) : localStorage.removeItem(draftKey(id));
      } catch {
      }
    };
  }
});

// js/zap.js
async function getJson(url) {
  const ctl = new AbortController();
  const timer4 = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { signal: ctl.signal, credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", headers: { accept: "application/json" } });
    if (!res.ok) throw new ZapError("LNURL_UNREACHABLE");
    const text2 = await res.text();
    if (text2.length > MAX_BODY) throw new ZapError("LNURL_INVALID");
    try {
      return JSON.parse(text2);
    } catch {
      throw new ZapError("LNURL_INVALID");
    }
  } catch (e) {
    throw e instanceof ZapError ? e : new ZapError("LNURL_UNREACHABLE");
  } finally {
    clearTimeout(timer4);
  }
}
async function lnurlInfo(lud16) {
  const url = lnurlpUrl(lud16);
  if (!url) throw new ZapError("NO_LNURL");
  const hit = infoCache.get(lud16);
  if (hit && Date.now() - hit.at < TTL) {
    if (hit.error) throw hit.error;
    return hit.info;
  }
  let p = infoPending.get(lud16);
  if (!p) {
    p = (async () => {
      try {
        const info = parseLnurlPay(await getJson(url), lud16);
        infoCache.set(lud16, { at: Date.now(), info });
        return info;
      } catch (e) {
        if (e instanceof ZapError && e.code !== "LNURL_UNREACHABLE") infoCache.set(lud16, { at: Date.now(), error: e });
        throw e;
      } finally {
        infoPending.delete(lud16);
      }
    })();
    infoPending.set(lud16, p);
  }
  return p;
}
async function createInvoice({ recipient, lud16, event, amountSats, comment = "" }) {
  const signer = getSigner();
  if (!signer) throw new Error("NO_SIGNER");
  const info = await lnurlInfo(lud16);
  const tpl = buildZapRequest({ recipient, eventId: event?.id, kind: event?.kind, amountSats, comment: info.commentAllowed ? comment : "", relays: readRelays(), lnurl: info.lnurl });
  callbackUrl(info, amountSats, tpl, tpl.content);
  let request;
  try {
    request = await signer.signEvent(tpl);
  } catch {
    throw new Error("SIGN_FAILED");
  }
  if (!request || request.kind !== 9734 || request.pubkey !== signer.pubkey) throw new Error("SIGN_FAILED");
  const res = await getJson(callbackUrl(info, amountSats, request, tpl.content));
  if (res?.status === "ERROR") {
    const e = new ZapError("PROVIDER_ERROR");
    e.reason = String(res.reason ?? "").slice(0, 200);
    throw e;
  }
  return { pr: checkInvoice(res?.pr, amountSats), request };
}
async function payWebln(pr) {
  if (!hasWebln()) throw new Error("NO_WEBLN");
  try {
    await window.webln.enable();
    return await window.webln.sendPayment(pr);
  } catch {
    throw new Error("PAY_FAILED");
  }
}
var ZAP_WAIT_MS = 3e3;
function payAddressOf(p) {
  if (!p) return "";
  if (p.lud16) return p.lud16;
  return p.lud06 && lnurlpUrl(p.lud06) ? p.lud06 : "";
}
function zapStateOf(pubkey) {
  const p = getCached(pubkey);
  return !p ? "unknown" : payAddressOf(p) ? "yes" : "no";
}
function waitZapState(pubkey, ms = ZAP_WAIT_MS) {
  return new Promise((resolve) => {
    const fin = () => {
      stop();
      clearTimeout(to);
      resolve(zapStateOf(pubkey));
    };
    const stop = onProfiles(() => {
      if (zapStateOf(pubkey) !== "unknown") fin();
    });
    const to = setTimeout(fin, ms);
  });
}
function zapWho(pubkey) {
  const p = getCached(pubkey);
  return p?.displayName || p?.name || shortNpub(pubkey);
}
async function zapGate(pubkey, node) {
  if (node.dataset.zapWait) return false;
  let st = zapStateOf(pubkey);
  if (st === "unknown") {
    node.dataset.zapWait = "1";
    node.setAttribute("aria-busy", "true");
    node.classList.add("act-wait");
    requestProfile(pubkey);
    st = await waitZapState(pubkey);
    delete node.dataset.zapWait;
    node.removeAttribute("aria-busy");
    node.classList.remove("act-wait");
  }
  if (st === "no") {
    toast(t("zap.none", { n: zapWho(pubkey) }), { kind: "warn" });
    return false;
  }
  return true;
}
function bindZapState(node, pubkey) {
  const orig = node.getAttribute("aria-label") ?? "";
  let stop = null, to = 0;
  const paint = () => {
    const st = zapStateOf(pubkey);
    const off = st === "no";
    node.classList.toggle("act-off", off);
    if (off) node.setAttribute("aria-disabled", "true");
    else node.removeAttribute("aria-disabled");
    const label2 = off ? `${orig}, ${t("zap.none", { n: zapWho(pubkey) })}` : orig;
    node.setAttribute("aria-label", label2);
    node.title = label2;
    if (st !== "unknown") {
      stop?.();
      clearTimeout(to);
    }
  };
  paint();
  if (zapStateOf(pubkey) === "unknown") {
    stop = onProfiles(paint);
    to = setTimeout(() => stop?.(), 6e4);
    requestProfile(pubkey);
  }
}
async function nostrPubkeyOf(pubkey) {
  let lud16 = payAddressOf(getCached(pubkey));
  if (!lud16) {
    requestProfile(pubkey);
    lud16 = await new Promise((resolve) => {
      const done3 = (v) => {
        stop();
        clearTimeout(to);
        resolve(v);
      };
      const stop = onProfiles(() => {
        const v = payAddressOf(getCached(pubkey));
        if (v) done3(v);
      });
      const to = setTimeout(() => done3(null), 6e3);
    });
  }
  if (!lud16) return null;
  try {
    return (await lnurlInfo(lud16)).nostrPubkey;
  } catch {
    return null;
  }
}
async function flush2() {
  timer2 = null;
  const ids = [...targets.keys()].filter((id) => !totals.get(id)?.loaded);
  if (!ids.length) return;
  const batch = ids.slice(0, 80);
  const receipts = [];
  await new Promise((resolve) => {
    const sub5 = pool.subscribe([{ kinds: [9735], "#e": batch, limit: 500 }], {
      closeOnEose: true,
      maxEvents: 500,
      onevent: (ev) => receipts.push(ev),
      oneose: resolve
    });
    setTimeout(() => {
      sub5?.close?.();
      resolve();
    }, 8e3);
  });
  const providers = /* @__PURE__ */ new Map();
  for (const id of batch) {
    const recipient = targets.get(id);
    if (!providers.has(recipient)) providers.set(recipient, await nostrPubkeyOf(recipient));
    const np = providers.get(recipient);
    const total = totals.get(id) ?? { sats: 0, count: 0, receipts: /* @__PURE__ */ new Set(), list: [] };
    if (np) for (const r of receipts) {
      if (total.receipts.has(r.id) || !r.tags.some((t2) => t2[0] === "e" && t2[1] === id)) continue;
      const ok = checkReceipt(r, { recipient, nostrPubkey: np });
      if (ok && ok.eventId === id) {
        total.receipts.add(r.id);
        total.sats += ok.sats;
        total.count++;
        total.list.push({ id: r.id, sats: ok.sats, from: ok.from, comment: ok.comment, at: r.created_at });
        total.list.sort((a, b) => b.sats - a.sats || b.at - a.at);
      }
    }
    total.loaded = true;
    totals.set(id, total);
    emit(id);
  }
  if ([...targets.keys()].some((id) => !totals.get(id)?.loaded)) timer2 ||= setTimeout(flush2, 100);
}
function watchZaps(event, cb) {
  if (!event?.id) return;
  targets.set(event.id, event.pubkey);
  if (!watchers.has(event.id)) watchers.set(event.id, /* @__PURE__ */ new Set());
  watchers.get(event.id).add(cb);
  if (totals.get(event.id)?.loaded) {
    emit(event.id);
    return;
  }
  timer2 ||= setTimeout(flush2, 500);
}
function refreshZaps(eventId) {
  const t2 = totals.get(eventId);
  if (t2) t2.loaded = false;
  timer2 ||= setTimeout(flush2, 4e3);
}
var TIMEOUT, MAX_BODY, infoCache, infoPending, TTL, readRelays, hasWebln, totals, watchers, targets, timer2, emit;
var init_zap = __esm({
  "js/zap.js"() {
    init_state();
    init_pool();
    init_auth();
    init_profiles();
    init_nip57();
    TIMEOUT = 1e4;
    MAX_BODY = 5e4;
    infoCache = /* @__PURE__ */ new Map();
    infoPending = /* @__PURE__ */ new Map();
    TTL = 10 * 60 * 1e3;
    readRelays = () => (state.get("lists")?.pub?.relays ?? []).filter((r) => r.read !== false).map((r) => r.url).slice(0, 5);
    hasWebln = () => typeof window !== "undefined" && !!window.webln;
    totals = /* @__PURE__ */ new Map();
    watchers = /* @__PURE__ */ new Map();
    targets = /* @__PURE__ */ new Map();
    timer2 = null;
    emit = (id) => {
      const t2 = totals.get(id);
      if (t2) for (const cb of watchers.get(id) ?? []) cb({ sats: t2.sats, count: t2.count, list: t2.list });
    };
  }
});

// js/wallet.js
function cleanLimit(n) {
  return Number.isInteger(n) && n > 0 ? Math.min(n, 1e6) : DEFAULT_MAX_SATS;
}
function cleanWallet(w) {
  if (!w || typeof w !== "object" || !/^[\w-]{1,24}$/.test(w.id ?? "") || !w.blob || typeof w.blob !== "object" || !HEX_WALLET.test(w.walletPubkey ?? "")) return null;
  const relays = (Array.isArray(w.relays) ? w.relays : []).map(normalizeRelayUrl).filter(Boolean).slice(0, 3);
  if (!relays.length) return null;
  return { id: w.id, name: String(w.name ?? "").slice(0, 40) || DEFAULT_NAME, walletPubkey: w.walletPubkey, relays, lud16: String(w.lud16 ?? "").slice(0, 120), maxSats: cleanLimit(w.maxSats), blob: w.blob };
}
function writeWallets(s) {
  localStorage.setItem(KEY_NWC2, JSON.stringify({ v: 2, def: s.def, wallets: s.wallets }));
}
function readWallets() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY_NWC2));
    if (v?.v === 2 && Array.isArray(v.wallets)) {
      const wallets = v.wallets.map(cleanWallet).filter(Boolean).slice(0, MAX_WALLETS);
      if (wallets.length) return { v: 2, def: wallets.some((w) => w.id === v.def) ? v.def : wallets[0].id, wallets };
    }
  } catch {
  }
  let old = null;
  try {
    const v = JSON.parse(localStorage.getItem(KEY4));
    old = v?.v === 1 ? cleanWallet({ ...v, id: "w1", name: v.lud16 || DEFAULT_NAME }) : null;
  } catch {
  }
  if (!old) return null;
  const store = { v: 2, def: old.id, wallets: [old] };
  try {
    writeWallets(store);
    localStorage.removeItem(KEY4);
  } catch {
  }
  return store;
}
function publicOf(w, def) {
  return { id: w.id, name: w.name, walletPubkey: w.walletPubkey, relays: w.relays, lud16: w.lud16, maxSats: w.maxSats, isDefault: w.id === def };
}
function walletList() {
  const s = readWallets();
  return s ? s.wallets.map((w) => publicOf(w, s.def)) : [];
}
function walletInfo(id = null) {
  const s = readWallets();
  const w = s?.wallets.find((x) => x.id === (id ?? s.def));
  return w ? publicOf(w, s.def) : null;
}
async function checkPassword(store, password) {
  const pw = String(password ?? "");
  if (store) {
    await open2(pw, store.wallets[0].blob);
    return;
  }
  if (pw.length < MIN_PASSWORD) throw new NwcError("WEAK_PASSWORD");
}
function pushWallet(store, f) {
  const s = store ?? { v: 2, def: null, wallets: [] };
  if (s.wallets.length >= MAX_WALLETS) throw new NwcError("TOO_MANY");
  const w = cleanWallet({ id: `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: String(f.name ?? "").trim(), walletPubkey: f.walletPubkey, relays: f.relays, lud16: f.lud16, maxSats: f.maxSats, blob: f.blob });
  if (!w) throw new NwcError("INVALID_URI");
  s.wallets.push(w);
  s.def ||= w.id;
  writeWallets(s);
  return w;
}
async function saveWallet(uri, password, { name = "", maxSats = DEFAULT_MAX_SATS } = {}) {
  const conn = parseConnection(uri);
  const store = readWallets();
  if (store && store.wallets.length >= MAX_WALLETS) throw new NwcError("TOO_MANY");
  await checkPassword(store, password);
  const blob = await seal(password, conn.secret);
  const w = pushWallet(store, { name: name || conn.lud16, walletPubkey: conn.walletPubkey, relays: conn.relays, lud16: conn.lud16, maxSats: cleanLimit(maxSats), blob });
  unlocked.set(w.id, conn.secret);
  return w.id;
}
function updateWallet(id, change) {
  const s = readWallets();
  const w = s?.wallets.find((x) => x.id === id);
  if (!w) return;
  change(w, s);
  writeWallets(s);
}
function setMaxSats(id, n) {
  if (!Number.isInteger(n) || n < 1) return;
  updateWallet(id, (w) => {
    w.maxSats = Math.min(n, 1e6);
  });
}
function renameWallet(id, name) {
  updateWallet(id, (w) => {
    w.name = String(name ?? "").trim().slice(0, 40) || DEFAULT_NAME;
  });
}
function setDefaultWallet(id) {
  updateWallet(id, (w, s) => {
    s.def = w.id;
  });
}
function removeWallet(id) {
  unlocked.delete(id);
  const s = readWallets();
  if (!s) return;
  s.wallets = s.wallets.filter((w) => w.id !== id);
  try {
    if (!s.wallets.length) localStorage.removeItem(KEY_NWC2);
    else {
      if (!s.wallets.some((w) => w.id === s.def)) s.def = s.wallets[0].id;
      writeWallets(s);
    }
  } catch {
  }
}
function clearWallets() {
  unlocked.clear();
  try {
    localStorage.removeItem(KEY_NWC2);
    localStorage.removeItem(KEY4);
    localStorage.removeItem(KEY_PENDING);
  } catch {
  }
}
async function unlock(password) {
  const s = readWallets();
  if (!s) throw new NwcError("NO_WALLET");
  const first = s.wallets.find((w) => w.id === s.def) ?? s.wallets[0];
  unlocked.set(first.id, await open2(password, first.blob));
  await Promise.allSettled(s.wallets.filter((w) => w !== first).map(async (w) => {
    unlocked.set(w.id, await open2(password, w.blob));
  }));
}
async function callWallet(c, method, params, type, { lib: lib2, WS, timeout } = {}) {
  const secretHex = unlocked.get(c.id);
  if (!secretHex) throw new NwcError("LOCKED");
  lib2 ||= await import("./vendor/nostr-tools-2.26.0.bundle.js");
  const sk = hexToBytes(secretHex);
  const clientPubkey = lib2.getPublicKey(sk);
  const key = lib2.nip44.getConversationKey(sk, c.walletPubkey);
  let last = new NwcError("NWC_RELAY");
  for (const relay of c.relays) {
    try {
      return await nwcExchange({
        relay,
        walletPubkey: c.walletPubkey,
        clientPubkey,
        WS,
        method,
        ...timeout ? { timeout } : {},
        signRequest: async () => lib2.finalizeEvent(payRequestTemplate(c.walletPubkey, lib2.nip44.encrypt(requestPlain(method, params), key)), sk),
        onResponse: async (ev, request) => {
          if (!responseMatches(ev, { walletPubkey: c.walletPubkey, clientPubkey, requestId: request.id }) || !lib2.verifyEvent(ev)) throw new Error("ignore");
          return parseResponse(lib2.nip44.decrypt(ev.content, key), type);
        }
      });
    } catch (e) {
      last = e instanceof NwcError ? e : new NwcError("NWC_ERROR");
      if (last.code !== "NWC_RELAY" && last.code !== "NWC_TIMEOUT") throw last;
    }
  }
  throw last;
}
async function payWithWallet(pr, amountSats, { id = null, lib: lib2, WS } = {}) {
  const c = walletInfo(id);
  if (!c) throw new NwcError("NO_WALLET");
  if (!unlocked.has(c.id)) throw new NwcError("LOCKED");
  if (!Number.isInteger(amountSats) || amountSats > c.maxSats) throw new NwcError("AMOUNT_LIMIT", String(c.maxSats));
  return callWallet(c, "pay_invoice", { invoice: pr }, "pay_invoice", { lib: lib2, WS });
}
async function walletStatus(id, { lib: lib2, WS } = {}) {
  const c = walletInfo(id);
  if (!c) throw new NwcError("NO_WALLET");
  if (!unlocked.has(c.id)) throw new NwcError("LOCKED");
  const one = (method, parse) => callWallet(c, method, {}, method, { lib: lib2, WS, timeout: STATUS_MS }).then((r) => ({ ok: true, value: parse(r) }), (error) => ({ ok: false, error }));
  const [info, balance, budget] = await Promise.all([one("get_info", parseWalletInfo), one("get_balance", parseBalance), one("get_budget", parseBudget)]);
  return { info, balance, budget };
}
async function walletBalance(id, { lib: lib2, WS } = {}) {
  const c = walletInfo(id);
  if (!c) throw new NwcError("NO_WALLET");
  if (!unlocked.has(c.id)) throw new NwcError("LOCKED");
  return parseBalance(await callWallet(c, "get_balance", {}, "get_balance", { lib: lib2, WS, timeout: STATUS_MS })).sats;
}
function authBase(base) {
  let u;
  try {
    u = new URL(String(base ?? "").trim());
  } catch {
    throw new NwcError("BAD_AUTH_URL");
  }
  if (u.protocol !== "https:" || u.username || u.password || !u.hostname.includes(".") || u.hash) throw new NwcError("BAD_AUTH_URL");
  return u;
}
async function beginAuthorization({ base, name = "", password, maxSats = DEFAULT_MAX_SATS, lib: lib2 }) {
  const u = authBase(base);
  const store = readWallets();
  if (store && store.wallets.length >= MAX_WALLETS) throw new NwcError("TOO_MANY");
  await checkPassword(store, password);
  lib2 ||= await import("./vendor/nostr-tools-2.26.0.bundle.js");
  const sk = lib2.generateSecretKey();
  const secret = bytesToHex(sk);
  const blob = await seal(password, secret);
  localStorage.setItem(KEY_PENDING, JSON.stringify({ v: 1, pub: lib2.getPublicKey(sk), blob, name: String(name).trim().slice(0, 40), maxSats: cleanLimit(maxSats), ts: Date.now() }));
  u.searchParams.set("name", APP_NAME);
  u.searchParams.set("pubkey", lib2.getPublicKey(sk));
  u.searchParams.set("return_to", `${location.origin}${location.pathname}`);
  u.searchParams.set("request_methods", "pay_invoice get_info get_balance get_budget");
  return u.href;
}
function finishAuthorization(search, { now = Date.now() } = {}) {
  let p = null;
  try {
    p = JSON.parse(localStorage.getItem(KEY_PENDING));
  } catch {
  }
  if (!p) return null;
  if (p.v !== 1 || !p.blob || !(now - p.ts < PENDING_MS)) {
    try {
      localStorage.removeItem(KEY_PENDING);
    } catch {
    }
    return null;
  }
  const q = new URLSearchParams(search);
  const walletPubkey = (q.get("pubkey") ?? "").toLowerCase();
  const relays = q.getAll("relay").map(normalizeRelayUrl).filter(Boolean).slice(0, 3);
  if (!HEX_WALLET.test(walletPubkey) || !relays.length) return null;
  localStorage.removeItem(KEY_PENDING);
  const w = pushWallet(readWallets(), { name: p.name, walletPubkey, relays, lud16: (q.get("lud16") ?? "").slice(0, 120), maxSats: p.maxSats, blob: p.blob });
  return { id: w.id, name: w.name };
}
function initWallet() {
  state.on("session", (s) => {
    if (!s) clearWallets();
  });
}
var KEY4, KEY_NWC2, KEY_PENDING, MIN_PASSWORD, DEFAULT_MAX_SATS, MAX_WALLETS, STATUS_MS, PENDING_MS, APP_NAME, DEFAULT_NAME, HEX_WALLET, unlocked, isUnlocked, lock;
var init_wallet = __esm({
  "js/wallet.js"() {
    init_state();
    init_nip47();
    init_vault();
    init_nwc();
    init_nip19();
    init_relayurl();
    KEY4 = "nostr-client:nwc";
    KEY_NWC2 = "nostr-client:nwc2";
    KEY_PENDING = "nostr-client:nwc-pending";
    MIN_PASSWORD = 8;
    DEFAULT_MAX_SATS = 5e3;
    MAX_WALLETS = 5;
    STATUS_MS = 15e3;
    PENDING_MS = 60 * 60 * 1e3;
    APP_NAME = "Libestria Nostr";
    DEFAULT_NAME = "Portefeuille";
    HEX_WALLET = /^[0-9a-f]{64}$/;
    unlocked = /* @__PURE__ */ new Map();
    isUnlocked = (id = null) => id ? unlocked.has(id) : unlocked.size > 0;
    lock = () => {
      unlocked.clear();
    };
  }
});

// js/ui/zap.js
function zapQuote(ev) {
  const raw = String(ev.content ?? "").slice(0, 5e3);
  const text2 = raw.replace(/nostr:\S+/g, "").replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim().slice(0, 280);
  const media = !!state.get("settings")?.loadMedia && !saveData();
  const url = media ? tokenizeContent(raw).find((tk) => tk.type === "link" && tk.image && /^https:/i.test(tk.url))?.url : null;
  if (!text2 && !url) return null;
  const kids = [];
  if (text2) kids.push(el("span", { class: "zap-quote-text" }, text2));
  if (url) {
    const img = el("img", { class: "zap-thumb", src: url, alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" });
    img.addEventListener("error", () => img.remove());
    kids.push(img);
  }
  return el("div", { class: "zap-quote" }, ...kids);
}
function openZap({ recipient, event, opener = null, onClose = null }) {
  requestProfile(recipient);
  let dlg = null;
  const box2 = el("form", { class: "form nc-body zap-form", "aria-label": t("zap.title") });
  const status = el("p", { class: "compose-result", role: "status" });
  let info = null, amount = 21, busy2 = false, lud16 = null;
  let walletId = walletInfo()?.id ?? null;
  const amountInput = el("input", { type: "number", min: 1, max: MAX_SATS, step: 1, value: "21", inputmode: "numeric", id: `zap-amt-${Math.random().toString(36).slice(2, 7)}` });
  const commentId = `zap-msg-${Math.random().toString(36).slice(2, 7)}`;
  const comment = el("textarea", { rows: 2, maxlength: 200, autocomplete: "off", id: commentId });
  const count = el("span", { class: "zap-count", "aria-hidden": "true" });
  const paintCount = () => {
    const n = comment.value.length, max = comment.maxLength;
    count.textContent = `${n} / ${max}`;
    count.classList.toggle("zap-count-warn", n >= max * 0.9 && n < max);
    count.classList.toggle("zap-count-max", n >= max);
  };
  comment.addEventListener("input", paintCount);
  const commentBlock = el("div", { class: "zap-block", hidden: true }, el("label", { for: commentId, class: "zap-label" }, t("zap.comment")), comment, count);
  const markChips = () => chips.forEach((b, i) => {
    const on = amountInput.value !== "" && Number(amountInput.value) === PRESETS[i];
    b.classList.toggle("zap-chip-on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  const chips = PRESETS.map((n) => {
    const b = el("button", { type: "button", class: "btn btn-small", "aria-pressed": "false" }, formatSats(n));
    b.addEventListener("click", () => {
      amountInput.value = String(n);
      amount = n;
      markChips();
      paintLimit();
    });
    return b;
  });
  const send = el("button", { type: "submit", class: "btn btn-primary zap-send" }, icon("zap", 16), t("zap.send"));
  const invoiceBox = el("div", { class: "zap-invoice" });
  const walletBlock = el("div", { class: "zap-block zap-wallet", hidden: true });
  const limitNote = el("p", { class: "zap-limit hint", "aria-live": "polite", hidden: true });
  const paintLimit = () => {
    const w = walletId ? walletInfo(walletId) : null;
    const over = !!w && Number.isFinite(amount) && amount > w.maxSats;
    limitNote.hidden = !over;
    limitNote.textContent = over ? t("zap.wallet.limit", { n: formatSats(w.maxSats) }) : "";
  };
  const walletLine = (w, many2) => {
    const v = walletBalances?.get(w.id);
    return [
      el("span", { class: "zap-wallet-name" }, w.name, w.isDefault && many2 ? el("span", { class: "wallet-badge" }, t("nwc.default")) : null),
      isUnlocked(w.id) && v ? el("span", { class: "wallet-bal" }, t("nwc.row.bal", { n: formatSats(v.sats) })) : null
    ];
  };
  const paintWallet = () => {
    const list = walletList();
    if (list.length < 2) {
      walletBlock.hidden = true;
      return;
    }
    if (!list.some((w) => w.id === walletId)) walletId = walletInfo()?.id ?? list[0].id;
    const cur = list.find((w) => w.id === walletId);
    const btn2 = el(
      "button",
      { type: "button", class: "choice-btn zap-wallet-btn", "aria-haspopup": "dialog", "aria-label": t("zap.wallet.label") },
      el("span", { class: "choice-text zap-wallet-text" }, ...walletLine(cur, true)),
      el("span", { class: "choice-chev", "aria-hidden": "true" }, icon("chevron", 18))
    );
    btn2.addEventListener("click", () => {
      if (!dlg || busy2) return;
      const ul = el("ul", { class: "drawer-list nm-list choice-list", role: "listbox" });
      for (const w of list) {
        const on = w.id === walletId;
        const o = el(
          "button",
          { type: "button", role: "option", "aria-selected": String(on), ...on ? { "aria-current": "true" } : {} },
          el("span", { class: "zap-wallet-text" }, ...walletLine(w, true)),
          on ? el("span", { class: "nm-check", "aria-hidden": "true" }, icon("check", 18)) : null
        );
        o.addEventListener("click", () => {
          walletId = w.id;
          invoiceBox.replaceChildren();
          popPage(dlg);
          paintWallet();
          paintLimit();
        });
        ul.append(el("li", {}, o));
      }
      pushPage(dlg, { title: t("zap.wallet.title"), body: ul, opener: btn2 });
    });
    walletBlock.replaceChildren(el("span", { class: "zap-label" }, t("zap.wallet.label")), btn2, limitNote);
    walletBlock.hidden = false;
  };
  amountInput.addEventListener("input", () => {
    amount = Number(amountInput.value);
    markChips();
    paintLimit();
  });
  markChips();
  paintWallet();
  paintLimit();
  const cancel = el("button", { type: "button", class: "btn btn-small" }, t("zap.cancel"));
  cancel.addEventListener("click", () => dlg?.close());
  const load = async () => {
    lud16 = payAddressOf(getCached(recipient));
    if (!lud16) {
      setStatus(status, t("zap.error.NO_LNURL"), "error");
      send.disabled = true;
      return;
    }
    setStatus(status, t("zap.checking"), "info");
    try {
      info = await lnurlInfo(lud16);
      setStatus(status, "", "info");
      amountInput.min = Math.ceil(info.min / 1e3);
      amountInput.max = Math.min(MAX_SATS, Math.floor(info.max / 1e3));
      commentBlock.hidden = !info.commentAllowed;
      comment.maxLength = info.commentAllowed || 0;
      paintCount();
      send.disabled = false;
    } catch (e) {
      setStatus(status, errMsg(e), "error");
      send.disabled = true;
    }
  };
  const nameNode = el("strong", { class: "zap-name" }, shortNpub(recipient));
  const lnText = el("span", {});
  const lnNode = el("div", { class: "zap-ln", hidden: true }, icon("zap", 16), lnText);
  const avNode = avatarNode(recipient);
  const paintWho = () => {
    const p = getCached(recipient);
    nameNode.textContent = p?.displayName || p?.name || shortNpub(recipient);
    fillAvatar(avNode);
    const addr = payAddressOf(p);
    lnText.textContent = addr.length > 40 ? `${addr.slice(0, 14)}\u2026${addr.slice(-8)}` : addr;
    lnNode.hidden = !addr;
  };
  paintWho();
  const stop = onProfiles(() => {
    paintWho();
    if (!info && payAddressOf(getCached(recipient)) && !busy2) load();
  });
  send.disabled = true;
  setTimeout(load, 300);
  const showInvoice = (pr) => {
    const nodes = [];
    if (BOLT11.test(pr)) {
      const open3 = el("a", { class: "btn btn-primary", href: `lightning:${pr}` }, t("zap.openwallet"));
      const copy3 = el("button", { type: "button", class: "btn btn-small" }, t("zap.copy"));
      copy3.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(pr);
          copy3.textContent = t("zap.copied");
        } catch {
        }
      });
      nodes.push(el("p", {}, t("zap.pay.manual")), el("p", {}, open3, " ", copy3), el("code", { class: "zap-pr" }, pr));
    }
    invoiceBox.replaceChildren(...nodes);
  };
  const payNwc = (pr, sats) => new Promise((resolve) => {
    const w = walletInfo(walletId);
    if (sats > w.maxSats) {
      setStatus(status, nwcErrMsg(new NwcError("AMOUNT_LIMIT", String(w.maxSats))), "error");
      showInvoice(pr);
      return resolve();
    }
    const needPw = !isUnlocked(w.id);
    const pw = needPw ? el("input", { type: "password", autocomplete: "current-password", id: `zap-pw-${Math.random().toString(36).slice(2, 7)}` }) : null;
    const ok = el("button", { type: "button", class: "btn btn-primary zap-send" }, icon("zap", 16), t("nwc.confirm.pay"));
    const no = el("button", { type: "button", class: "btn btn-small" }, t("nwc.confirm.cancel"));
    const panel = el(
      "div",
      { class: "zap-confirm", role: "group", "aria-label": t("nwc.confirm.title") },
      el("p", { class: "zap-confirm-text" }, t("nwc.confirm.text", { n: formatSats(sats), who: nameNode.textContent, wallet: w.name })),
      pw ? el("div", { class: "zap-unlock" }, el("label", { for: pw.id }, t("nwc.password")), pw) : null,
      el("div", { class: "zap-actions" }, no, ok)
    );
    invoiceBox.replaceChildren(panel);
    setStatus(status, "", "info");
    (pw ?? ok).focus({ preventScroll: true });
    panel.scrollIntoView?.({ block: "nearest" });
    no.addEventListener("click", () => {
      invoiceBox.replaceChildren();
      setStatus(status, t("nwc.confirm.cancelled"), "info");
      resolve();
    });
    pw?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        ok.click();
      }
    });
    ok.addEventListener("click", async () => {
      ok.disabled = no.disabled = true;
      if (pw) pw.disabled = true;
      try {
        if (needPw) await unlock(pw.value);
      } catch (err) {
        setStatus(status, nwcErrMsg(err), "error");
        ok.disabled = no.disabled = false;
        pw.disabled = false;
        pw.focus();
        return;
      }
      invoiceBox.replaceChildren();
      setStatus(status, t("nwc.paying"), "info");
      try {
        await payWithWallet(pr, sats, { id: w.id });
        setStatus(status, t("zap.paid", { n: formatSats(sats) }), "ok");
        if (event) refreshZaps(event.id);
      } catch (err) {
        setStatus(status, nwcErrMsg(err), "error");
        showInvoice(pr);
      }
      resolve();
    });
  });
  box2.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy2 || !info) return;
    if (!Number.isInteger(amount) || amount < 1) {
      setStatus(status, t("zap.error.AMOUNT_RANGE"), "error");
      return;
    }
    busy2 = true;
    send.disabled = true;
    invoiceBox.replaceChildren();
    setStatus(status, t("zap.invoice"), "info");
    try {
      const { pr } = await createInvoice({ recipient, lud16, event, amountSats: amount, comment: comment.value.replace(/[\r\n]+/g, " ") });
      if (walletInfo()) {
        await payNwc(pr, amount);
        busy2 = false;
        send.disabled = false;
        return;
      }
      if (hasWebln()) {
        setStatus(status, t("zap.paying"), "info");
        try {
          await payWebln(pr);
          setStatus(status, t("zap.paid", { n: formatSats(amount) }), "ok");
          if (event) refreshZaps(event.id);
          busy2 = false;
          send.disabled = false;
          return;
        } catch {
          setStatus(status, t("zap.error.PAY_FAILED"), "error");
        }
      } else setStatus(status, t("zap.ready"), "info");
      showInvoice(pr);
      if (event) refreshZaps(event.id);
    } catch (err) {
      setStatus(status, errMsg(err), "error");
    }
    busy2 = false;
    send.disabled = false;
  });
  box2.append(
    el("div", { class: "zap-who" }, avNode, el("div", { class: "zap-id" }, nameNode, lnNode)),
    ...event ? [zapQuote(event)].filter(Boolean) : [],
    el("div", { class: "zap-block" }, el("label", { for: amountInput.id, class: "zap-label" }, t("zap.amount")), el("div", { class: "zap-chips" }, ...chips), amountInput),
    commentBlock,
    walletBlock,
    el("div", { class: "zap-actions" }, cancel, send),
    status,
    invoiceBox
  );
  dlg = openSheet({ title: t("zap.title"), body: box2, opener, cls: "zap-window", onClose: () => {
    stop();
    onClose?.();
  } });
  return dlg;
}
var PRESETS, BOLT11, nwcErrMsg, errMsg;
var init_zap2 = __esm({
  "js/ui/zap.js"() {
    init_i18n();
    init_profiles();
    init_zap();
    init_nip57();
    init_wallet();
    init_common();
    PRESETS = [5, 10, 21, 42, 50, 100, 210, 420, 500, 1e3, 2100, 4200];
    BOLT11 = /^ln(?:bc|tbs|tb|bcrt)[0-9a-z]+$/i;
    nwcErrMsg = (e) => {
      const code = e?.code;
      const known = ["INVALID_URI", "NO_RELAY", "NO_SECRET", "WEAK_PASSWORD", "BAD_PASSWORD", "LOCKED", "AMOUNT_LIMIT", "NWC_ENCRYPTION", "NWC_UNSUPPORTED", "NWC_TIMEOUT", "NWC_RELAY", "NWC_REFUSED", "NWC_ERROR", "NO_WALLET", "NWC_QUOTA", "NWC_BALANCE", "NWC_RESTRICTED", "NWC_UNAUTHORIZED", "NWC_EXPIRED", "NWC_RATE", "TOO_MANY", "BAD_AUTH_URL"];
      const base = t(`nwc.error.${known.includes(code) ? code : "GENERIC"}`, { n: e?.detail ?? "" });
      return ["NWC_REFUSED", "NWC_RESTRICTED"].includes(code) && e.detail ? `${base} (${e.detail})` : base;
    };
    errMsg = (e) => {
      const code = e?.code ?? e?.message;
      const known = ["NO_LNURL", "LNURL_INVALID", "LNURL_UNREACHABLE", "NO_NOSTR", "AMOUNT_RANGE", "COMMENT_TOO_LONG", "INVOICE_INVALID", "INVOICE_AMOUNT", "PROVIDER_ERROR", "NO_SIGNER", "SIGN_FAILED", "NO_WEBLN", "PAY_FAILED"];
      const base = t(`zap.error.${known.includes(code) ? code : "GENERIC"}`);
      return e?.reason ? `${base} (${e.reason})` : base;
    };
  }
});

// js/stats.js
async function flush3() {
  timer3 = null;
  const batch = [...pending4].slice(0, BATCH);
  batch.forEach((id) => pending4.delete(id));
  if (batch.length) {
    const me3 = getSigner()?.pubkey ?? null;
    const apply3 = (ev) => {
      for (const id of targetsOf(ev)) if (batch.includes(id) && addInteraction(get(id), ev, id, me3)) emit2(id);
    };
    await new Promise((resolve) => {
      const sub5 = pool.subscribe([{ kinds: [1, 6, 7, 16], "#e": batch, limit: 500 }, { kinds: [1], "#q": batch, limit: 100 }], {
        closeOnEose: true,
        maxEvents: 600,
        onevent: apply3,
        oneose: resolve
      });
      setTimeout(() => {
        sub5?.close?.();
        resolve();
      }, 8e3);
    });
    batch.forEach((id) => {
      get(id).loaded = true;
      emit2(id);
    });
  }
  if (pending4.size) timer3 ||= setTimeout(flush3, 100);
}
function watchStats(eventId, cb) {
  if (!eventId) return;
  if (!watchers2.has(eventId)) watchers2.set(eventId, /* @__PURE__ */ new Set());
  watchers2.get(eventId).add(cb);
  if (stats.get(eventId)?.loaded) {
    emit2(eventId);
    return;
  }
  pending4.add(eventId);
  timer3 ||= setTimeout(flush3, 120);
}
function dropStat(eventId, id) {
  const s = get(eventId);
  if (removeInteraction(s, id, getSigner()?.pubkey)) emit2(eventId);
}
function bumpStat(eventId, field, ev = null) {
  const s = get(eventId);
  const me3 = getSigner()?.pubkey;
  const at = ev?.created_at ?? Math.floor(Date.now() / 1e3);
  if (ev?.id) {
    if (s.seen.has(ev.id)) return;
    s.seen.add(ev.id);
  }
  if (field === "reactions") {
    s.reactions++;
    s.reacted = true;
    if (me3) s.reactors.unshift({ from: me3, emoji: String(ev?.content || "+").slice(0, 20), at, id: ev?.id, kind: 7 });
  }
  if (field === "reposts") {
    s.reposts++;
    s.reposted = true;
    if (me3) s.reposters.unshift({ from: me3, at, id: ev?.id, kind: ev?.kind ?? 6 });
  }
  if (field === "replies") {
    s.replies++;
    if (me3) s.repliers.unshift({ from: me3, at });
  }
  emit2(eventId);
}
var BATCH, stats, watchers2, pending4, timer3, emit2, get;
var init_stats2 = __esm({
  "js/stats.js"() {
    init_pool();
    init_auth();
    init_stats();
    BATCH = 40;
    stats = /* @__PURE__ */ new Map();
    watchers2 = /* @__PURE__ */ new Map();
    pending4 = /* @__PURE__ */ new Set();
    timer3 = null;
    emit2 = (id) => {
      const s = stats.get(id);
      if (s) for (const cb of watchers2.get(id) ?? []) cb(snapshot(s));
    };
    get = (id) => {
      if (!stats.has(id)) stats.set(id, emptyStats());
      return stats.get(id);
    };
  }
});

// js/bookmarks.js
async function loadBookmarks(pubkey) {
  const my = ++token2;
  sub?.close();
  sub = null;
  const cached = await getReplaceable(10003, pubkey);
  if (my !== token2) return;
  if (cached) apply(cached);
  const found = [];
  sub = pool.subscribe([{ kinds: [10003], authors: [pubkey], limit: 5 }], {
    scope: "write",
    closeOnEose: true,
    onevent: (ev) => {
      if (ev.kind === 10003 && ev.pubkey === pubkey) found.push(ev);
    },
    oneose: async () => {
      try {
        const b = await lookupLatestIdx(10003, pubkey);
        if (b) found.push(b);
      } catch {
      }
      if (my !== token2) return;
      const best = latestEvent([cached, ...found].filter(Boolean), 10003);
      if (best && best !== state.get("bookmarks").event) {
        apply(best);
        putEvent(best);
      } else state.set("bookmarks", { ...state.get("bookmarks"), loaded: true });
    }
  });
}
async function setBookmark(id, on) {
  if (!getSigner()) throw new Error("NO_SIGNER");
  if (!state.get("bookmarks").loaded) throw new Error("NOT_LOADED");
  const tpl = bookmarksTemplate(state.get("bookmarks").event, { type: on ? "add" : "remove", id });
  const res = await publishEvent(tpl);
  if (res.ok) apply(res.event);
  return res;
}
function initBookmarks() {
  let owner2 = null, lastStatus = "";
  const refresh = () => {
    const s = state.get("session");
    if (!s) {
      token2++;
      sub?.close();
      sub = null;
      owner2 = null;
      state.set("bookmarks", blank());
      return;
    }
    if (owner2 !== s.pubkey) {
      owner2 = s.pubkey;
      state.set("bookmarks", blank());
    }
    if (state.get("lists").status === "ready") loadBookmarks(s.pubkey);
  };
  state.on("session", refresh);
  state.on("mute", () => publish());
  state.on("lists", (l) => {
    if (l.status !== lastStatus) {
      lastStatus = l.status;
      refresh();
    }
  });
  refresh();
}
var blank, bookmarkIds, isBookmarked, apply, token2, sub;
var init_bookmarks2 = __esm({
  "js/bookmarks.js"() {
    init_state();
    init_pool();
    init_auth();
    init_db();
    init_lookup();
    init_relaylists();
    init_bookmarks();
    init_publish();
    blank = () => ({ ids: [], event: null, loaded: false });
    state.set("bookmarks", blank());
    bookmarkIds = () => state.get("bookmarks").ids;
    isBookmarked = (id) => state.get("bookmarks").ids.includes(id);
    apply = (event) => state.set("bookmarks", { ids: parseBookmarks(event), event, loaded: true });
    token2 = 0;
    sub = null;
  }
});

// js/ui/statsdialog.js
function openStatsDialog(key, getData, opener, { me: me3 = null, undo = null } = {}) {
  const list = el("ul", { class: "sd-list" });
  const hint = el("p", { class: "hint sd-hint", hidden: true }, t("stats.undo.hint"));
  let menu = null;
  const closeMenu = () => {
    menu?.remove();
    menu = null;
  };
  const title = el("h2", { id: `sd-title-${key}` }, t(`note.stat.${key}`));
  const close = closeButton(t("zap.close"));
  const dlg = el("dialog", { class: "stats-dialog", "aria-labelledby": title.id, tabindex: "-1", autofocus: "" }, el("div", { class: "sd-bar" }, title, close), list, hint);
  const fill = () => {
    closeMenu();
    mineOf = undo ? me3 : null;
    const items2 = BUILDERS[key](getData()).slice(0, MAX_SHOWN);
    list.replaceChildren(...items2.length ? items2 : [el("li", { class: "hint" }, t("stats.empty"))]);
    hint.hidden = !list.querySelector(".sd-mine");
    updateAuthors(list);
  };
  if (undo) {
    let timer4 = 0, swallow = false, x0 = 0, y0 = 0;
    const openMenu = (li) => {
      closeMenu();
      const kind2 = Number(li.dataset.kind);
      const b = el("button", { type: "button", role: "menuitem", class: "sd-menu-item" }, t(kind2 === 7 ? "stats.undo.react" : "stats.undo.repost"));
      menu = el("div", { class: "sd-menu", role: "menu" }, b);
      li.append(menu);
      b.focus?.({ preventScroll: true });
      b.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const r = { id: li.dataset.id, kind: kind2, emoji: li.dataset.emoji ?? "" };
        closeMenu();
        undo(r);
      });
    };
    const cancel = () => clearTimeout(timer4);
    list.addEventListener("pointerdown", (e) => {
      swallow = false;
      const li = e.target.closest?.(".sd-mine");
      if (!li || e.target.closest(".sd-menu")) return;
      x0 = e.clientX;
      y0 = e.clientY;
      clearTimeout(timer4);
      timer4 = setTimeout(() => {
        swallow = true;
        openMenu(li);
      }, 500);
    });
    list.addEventListener("pointermove", (e) => {
      if (Math.abs(e.clientX - x0) > 8 || Math.abs(e.clientY - y0) > 8) cancel();
    });
    for (const ev of ["pointerup", "pointercancel", "pointerleave"]) list.addEventListener(ev, cancel);
    list.addEventListener("click", (e) => {
      if (!swallow) return;
      swallow = false;
      e.preventDefault();
      e.stopPropagation();
    }, true);
    list.addEventListener("contextmenu", (e) => {
      const li = e.target.closest?.(".sd-mine");
      if (!li) return;
      e.preventDefault();
      openMenu(li);
    });
    list.addEventListener("keydown", (e) => {
      const li = e.target.closest?.(".sd-mine");
      if (li && (e.key === "ContextMenu" || e.shiftKey && e.key === "F10")) {
        e.preventDefault();
        openMenu(li);
      } else if (e.key === "Escape" && menu) {
        e.stopPropagation();
        e.preventDefault();
        closeMenu();
      }
    });
    dlg.addEventListener("pointerdown", (e) => {
      if (menu && !menu.contains(e.target)) closeMenu();
    }, true);
  }
  const stop = onProfiles(() => {
    if (dlg.isConnected) updateAuthors(list);
  });
  const done3 = () => {
    stop();
    dlg.remove();
    returnFocus(opener);
  };
  close.addEventListener("click", () => dlg.close());
  dlg.addEventListener("close", done3);
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) dlg.close();
  });
  document.body.append(dlg);
  fill();
  if (typeof dlg.showModal === "function") dlg.showModal();
  else dlg.setAttribute("open", "");
  dlg.focus();
  return { update: () => {
    if (dlg.isConnected) fill();
  } };
}
var MAX_SHOWN, lang, linkRow, twoRow, reactRow, zapRow, recent, BUILDERS, mineOf, markMine;
var init_statsdialog = __esm({
  "js/ui/statsdialog.js"() {
    init_i18n();
    init_profiles();
    init_common();
    init_note();
    init_stats();
    MAX_SHOWN = 200;
    lang = () => document.documentElement.lang || "fr";
    linkRow = (from, at) => el(
      "li",
      { class: "sd-item sd-link sd-react" },
      el("div", { class: "sd-who" }, authorLink(from), at ? el("span", { class: "sd-age" }, icon("clock", 12), agoLabel(at)) : null)
    );
    twoRow = (from, at, right, msg) => el(
      "li",
      { class: "sd-item sd-link sd-two" },
      authorLink(from),
      el("span", { class: "sd-right" }, right),
      el("span", { class: "sd-age" }, at ? icon("clock", 12) : null, at ? agoLabel(at) : ""),
      msg ? el("p", { class: "sd-msg" }, msg) : el("span")
    );
    mineOf = null;
    markMine = (li, r) => {
      if (mineOf && r.from === mineOf && r.id) {
        li.classList.add("sd-mine");
        li.dataset.id = r.id;
        li.dataset.kind = String(r.kind ?? 7);
        li.dataset.emoji = r.emoji ?? "";
        li.tabIndex = 0;
      }
      return li;
    };
    reactRow = (r) => markMine(twoRow(r.from, r.at, r.emoji === "+" ? "\u2764\uFE0F" : r.emoji), r);
    zapRow = (z) => twoRow(z.from, z.at, `\u26A1 ${compact(z.sats, lang()) || z.sats} sats`, z.comment);
    recent = (list, at) => [...list].sort((a, b) => (at(b) || 0) - (at(a) || 0));
    BUILDERS = {
      replies: (d) => recent(d.repliers, (r) => r.at).map((r) => linkRow(r.from, r.at)),
      reactions: (d) => recent(d.reactors, (r) => r.at).map(reactRow),
      reposts: (d) => recent(d.reposters, (r) => r.at).map((r) => markMine(linkRow(r.from, r.at), r)),
      quotes: (d) => recent(d.quoted, (e) => e.created_at).map((e) => linkRow(e.pubkey, e.created_at)),
      zaps: (d) => recent(d.zaps, (z) => z.at).map(zapRow)
    };
  }
});

// js/replaceable.js
function loadReplaceable(kind2, pubkey, onChange, onDone) {
  let cur = null, alive = true, poolDone = false, bootDone = false, open3 = 0;
  const take2 = (ev) => {
    if (!alive || ev?.kind !== kind2 || ev.pubkey !== pubkey || cur && ev.created_at <= cur.created_at) return;
    cur = ev;
    onChange(ev);
  };
  const settle = () => {
    if (alive && poolDone && bootDone) onDone?.(cur, open3);
  };
  getReplaceable(kind2, pubkey).then(take2);
  const sub5 = pool.subscribe([{ kinds: [kind2], authors: [pubkey], limit: 1 }], {
    scope: state.get("session")?.pubkey === pubkey ? "write" : "general",
    closeOnEose: true,
    onevent: take2,
    oneose: () => {
      poolDone = true;
      open3 = pool.status().filter((r) => r.state === "open").length;
      settle();
    }
  });
  lookupLatestIdx(kind2, pubkey).then((ev) => {
    if (ev) {
      take2(ev);
      putEvent(ev);
    }
  }).catch(() => {
  }).finally(() => {
    bootDone = true;
    settle();
  });
  return { close() {
    alive = false;
    sub5.close();
  } };
}
var init_replaceable = __esm({
  "js/replaceable.js"() {
    init_pool();
    init_db();
    init_lookup();
  }
});

// js/mute.js
function isMuted(ev) {
  const me3 = state.get("session")?.pubkey;
  return me3 && ev?.pubkey === me3 ? null : muteReason(ev, state.get("mute"));
}
async function loadMute(pubkey) {
  const my = ++token3;
  sub2?.close();
  sub2 = null;
  const cached = await getReplaceable(1e4, pubkey);
  if (my !== token3) return;
  if (cached) apply2(cached);
  const found = [];
  sub2 = pool.subscribe([{ kinds: [1e4], authors: [pubkey], limit: 5 }], {
    scope: "write",
    closeOnEose: true,
    onevent: (ev) => {
      if (ev.kind === 1e4 && ev.pubkey === pubkey) found.push(ev);
    },
    oneose: async () => {
      try {
        const b = await lookupLatestIdx(1e4, pubkey);
        if (b) found.push(b);
      } catch {
      }
      if (my !== token3) return;
      const best = latestEvent([cached, ...found].filter(Boolean), 1e4);
      if (best && best !== state.get("mute").event) {
        apply2(best);
        putEvent(best);
      }
    }
  });
}
async function editMute(ops) {
  if (!getSigner()) throw new Error("NO_SIGNER");
  const tpl = muteTemplate(state.get("mute").event, ops);
  const res = await publishEvent(tpl);
  if (res.ok) apply2(res.event);
  return res;
}
function initMute() {
  let owner2 = null, lastStatus = "";
  const refresh = () => {
    const s = state.get("session");
    if (!s) {
      token3++;
      sub2?.close();
      sub2 = null;
      owner2 = null;
      state.set("mute", blank2());
      return;
    }
    if (owner2 !== s.pubkey) {
      owner2 = s.pubkey;
      state.set("mute", blank2());
    }
    if (state.get("lists").status === "ready") loadMute(s.pubkey);
  };
  state.on("session", refresh);
  state.on("lists", (l) => {
    if (l.status !== lastStatus) {
      lastStatus = l.status;
      refresh();
    }
  });
  refresh();
}
var blank2, muteList, apply2, token3, sub2;
var init_mute2 = __esm({
  "js/mute.js"() {
    init_state();
    init_pool();
    init_auth();
    init_db();
    init_lookup();
    init_relaylists();
    init_mute();
    init_publish();
    blank2 = () => ({ ...emptyMute(), event: null });
    state.set("mute", blank2());
    muteList = () => state.get("mute");
    apply2 = (event) => state.set("mute", { ...parseMute(event), event });
    token3 = 0;
    sub2 = null;
  }
});

// js/ui/sheetanim.js
function play(dlg, cls, ms) {
  return new Promise((resolve) => {
    dlg.classList.remove("sheet-in", "sheet-out");
    if (reduced() || !dlg.isConnected) {
      resolve();
      return;
    }
    void dlg.offsetWidth;
    dlg.classList.add(cls);
    let done3 = false;
    const end = () => {
      if (done3) return;
      done3 = true;
      if (cls === "sheet-in") dlg.classList.remove(cls);
      resolve();
    };
    dlg.addEventListener("animationend", (e) => {
      if (e.target === dlg) end();
    });
    setTimeout(end, ms + 80);
  });
}
function wrapScroll(box2) {
  if (box2.matches?.(".people-window") || box2.querySelector(":scope > .sheet-scroll")) return;
  const head = box2.querySelector(":scope > .sd-head");
  if (!head || !head.nextSibling) return;
  const scroll = document.createElement("div");
  scroll.className = "sheet-scroll";
  while (head.nextSibling) scroll.append(head.nextSibling);
  head.after(scroll);
}
function initSheetAnim() {
  if (typeof HTMLDialogElement === "undefined" || HTMLDialogElement.prototype.__sheetAnim) return;
  const proto = HTMLDialogElement.prototype;
  const nativeShow = proto.showModal;
  const nativeClose = proto.close;
  proto.__sheetAnim = true;
  proto.showModal = function showModal(...args) {
    if (this.matches(".note-menu")) wrapScroll(this);
    nativeShow.apply(this, args);
    if (this.matches(SHEET)) playIn(this);
  };
  proto.close = function close(...args) {
    if (!this.open || !this.matches(SHEET) || reduced()) return nativeClose.apply(this, args);
    if (this._closing) return void 0;
    this._closing = true;
    playOut(this).then(() => {
      this._closing = false;
      this.classList.remove("sheet-out");
      nativeClose.apply(this, args);
    });
    return void 0;
  };
  document.addEventListener("cancel", (e) => {
    const dlg = e.target;
    if (!(dlg instanceof HTMLDialogElement) || !dlg.matches(SHEET) || reduced() || dlg.querySelector(".sheet-sub")) return;
    e.preventDefault();
    dlg.close();
  }, true);
}
var SHEET, T_IN, T_OUT, reduced, playIn, playOut;
var init_sheetanim = __esm({
  "js/ui/sheetanim.js"() {
    SHEET = ".note-menu, .stats-dialog";
    T_IN = 380;
    T_OUT = 160;
    reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    playIn = (dlg) => play(dlg, "sheet-in", T_IN);
    playOut = (dlg) => play(dlg, "sheet-out", T_OUT);
  }
});

// js/ui/sheetnav.js
function stackOf(dlg) {
  let stack = dlg.querySelector(":scope > .sheet-pages");
  if (stack) return stack;
  stack = el("div", { class: "sheet-pages" });
  wrapScroll(dlg);
  const root = el("div", { class: "sheet-page sheet-root" });
  root.append(...dlg.childNodes);
  stack.append(root);
  dlg.append(stack);
  dlg.addEventListener("cancel", (e) => {
    if (!dlg._direct && stack.querySelectorAll(".sheet-sub").length) {
      e.preventDefault();
      popPage(dlg);
    }
  });
  return stack;
}
function subMenuRow(ic, label2, open3) {
  const b = el("button", { type: "button", class: "nm-sub", "aria-haspopup": "true" }, ic ? icon(ic, 20) : null, el("span", {}, label2), el("span", { class: "nm-chev", "aria-hidden": "true" }, icon("chevron", 18)));
  b.addEventListener("click", () => open3(b));
  return b;
}
function pushPage(dlg, { title, body, opener = null, instant = false, noBack = false }) {
  const stack = stackOf(dlg);
  const back = noBack ? el("span", { class: "sheet-back-gap", "aria-hidden": "true" }) : el("button", { type: "button", class: "sheet-x sheet-back", "aria-label": t("menu.back") }, icon("back", 18));
  if (noBack) dlg._direct = true;
  const close = closeButton(t("shell.menu.close"));
  const page = el("div", { class: "sheet-page sheet-sub", role: "group", "aria-label": title });
  page.append(el("div", { class: "sd-head sheet-subhead" }, back, el("h2", {}, title), close), el("div", { class: "sheet-scroll" }, ...Array.isArray(body) ? body : [body]));
  page._opener = opener;
  if (!noBack) back.addEventListener("click", () => popPage(dlg));
  close.addEventListener("click", () => dlg.close());
  const below = stack.lastElementChild;
  if (dlg._navBusy) return { page, pop: () => popPage(dlg) };
  const show = () => {
    stack.append(page);
    below.setAttribute("inert", "");
    below.hidden = true;
    if (keyboardActive() && !noBack) back.focus({ preventScroll: true });
    else {
      page.tabIndex = -1;
      page.focus({ preventScroll: true });
    }
  };
  if (reduced() || instant) show();
  else {
    dlg._navBusy = true;
    playOut(dlg).then(() => {
      show();
      return playIn(dlg);
    }).finally(() => {
      dlg._navBusy = false;
    });
  }
  return { page, pop: () => popPage(dlg) };
}
function popPage(dlg) {
  const stack = dlg.querySelector(":scope > .sheet-pages");
  const subs = stack ? stack.querySelectorAll(".sheet-sub") : [];
  const page = [...subs].pop();
  if (!page || dlg._navBusy) return !!page;
  const below = page.previousElementSibling;
  const show = () => {
    page.remove();
    below.hidden = false;
    below.removeAttribute("inert");
    if (page._opener?.isConnected && keyboardActive()) page._opener.focus({ preventScroll: true });
  };
  if (reduced()) show();
  else {
    dlg._navBusy = true;
    playOut(dlg).then(() => {
      show();
      return playIn(dlg);
    }).finally(() => {
      dlg._navBusy = false;
    });
  }
  return true;
}
var init_sheetnav = __esm({
  "js/ui/sheetnav.js"() {
    init_i18n();
    init_common();
    init_icons();
    init_sheetanim();
  }
});

// js/ui/choice.js
function choiceList(choices, current2, onPick) {
  const list = el("ul", { class: "drawer-list nm-list choice-list", role: "listbox" });
  for (const [value, textKey] of choices) {
    const on = value === current2;
    const o = el(
      "button",
      { type: "button", role: "option", "aria-selected": String(on), ...on ? { "aria-current": "true" } : {} },
      el("span", {}, t(textKey)),
      on ? el("span", { class: "nm-check", "aria-hidden": "true" }, icon("check", 18)) : null
    );
    o.addEventListener("click", () => onPick(value));
    list.append(el("li", {}, o));
  }
  return list;
}
function choice({ id = null, choices, value = "", placeholderKey = null, label: label2 = "", title = null, cls = "" }) {
  let current2 = value;
  const text2 = el("span", { class: "choice-text" });
  const btn2 = el(
    "button",
    { type: "button", class: `choice-btn ${cls}`.trim(), "aria-haspopup": "dialog", ...id ? { id } : {}, ...label2 ? { "aria-label": label2 } : {} },
    text2,
    el("span", { class: "choice-chev", "aria-hidden": "true" }, icon("chevron", 18))
  );
  const paint = () => {
    const hit = choices.find((c) => c[0] === current2);
    text2.textContent = hit ? t(hit[1]) : placeholderKey ? t(placeholderKey) : "";
    text2.classList.toggle("is-placeholder", !hit);
  };
  paint();
  Object.defineProperty(btn2, "value", { get: () => current2, set: (v) => {
    current2 = v;
    paint();
  }, configurable: true });
  btn2.addEventListener("click", () => {
    const dlg = btn2.closest("dialog");
    if (!dlg || btn2.disabled) return;
    const body = choiceList(choices, current2, (v) => {
      const changed = v !== current2;
      current2 = v;
      paint();
      popPage(dlg);
      if (changed) btn2.dispatchEvent(new Event("change", { bubbles: true }));
    });
    pushPage(dlg, { title: title || btn2.getAttribute("aria-label") || text2.textContent, body, opener: btn2 });
  });
  return btn2;
}
var init_choice = __esm({
  "js/ui/choice.js"() {
    init_i18n();
    init_common();
    init_icons();
    init_sheetnav();
  }
});

// js/ui/composedialog.js
var composedialog_exports = {};
__export(composedialog_exports, {
  openCompose: () => openCompose
});
function openCompose({ quote = null, reply = null, opener = null, onPublished = null } = {}) {
  const dlg = el("dialog", { class: "compose-dialog compose-sheet", "aria-label": t(reply ? "note.reply" : "shell.newPost") });
  const closeX = closeButton(t("zap.close"));
  closeX.addEventListener("click", () => dlg.close());
  const backBtn = el("button", { type: "button", class: "sheet-x sheet-back", "aria-label": t("compose.edit"), hidden: "" }, icon("back", 18));
  const form = composer({ quote, reply, onPublished, onSent: () => dlg.close() });
  const publish2 = el("button", { type: "submit", class: "btn btn-primary", form: form.id }, icon(reply ? "reply" : "broadcast", 16), el("span", {}, t(reply ? "compose.reply.send" : "compose.send")));
  const me3 = state.get("session")?.pubkey;
  const previewBtn = el("button", { type: "button", class: "btn" }, icon("eye", 16), el("span", {}, t("compose.preview")));
  const mediaBtn = el("button", { type: "button", class: "btn btn-primary compose-media", "aria-label": t("media.add") }, icon("imageplus", 18), el("span", {}, t("media.add.short")));
  mediaBtn.addEventListener("click", () => form.openPicker());
  form.onBusy = (b) => {
    mediaBtn.disabled = b;
    publish2.disabled = b;
    previewBtn.disabled = b;
  };
  const row = el("div", { class: "compose-row" }, me3 ? avatarNode(me3) : null, form);
  let parentBox = null, replyLine = null;
  if (reply) {
    requestProfile(reply.pubkey);
    const body = el("div", { class: "compose-parent-body", inert: "" });
    const parentRow = noteCard(reply, { nested: { row: true }, force: true });
    parentRow.classList.add("link-next");
    body.append(parentRow);
    parentBox = el("div", { class: "compose-parent" }, body);
    row.classList.add("link-prev");
    const who = el("span", { class: "mention", "data-pk": reply.pubkey }, "@");
    replyLine = el("p", { class: "reply-to" }, `${t("compose.reply.to")} `, who);
    const stop = onProfiles(() => updateAuthors(dlg));
    dlg.addEventListener("close", stop, { once: true });
    updateAuthors(row);
    updateAuthors(body);
    updateAuthors(replyLine);
  }
  const view = el("div", { class: "compose-preview", hidden: "", inert: "" });
  const spacer = reply ? el("div", { class: "compose-spacer", "aria-hidden": "true" }) : null;
  const area = form.querySelector("textarea");
  const grow = () => {
    area.style.height = "auto";
    area.style.height = `${area.scrollHeight}px`;
  };
  const heading = el("h2", { class: "cs-title", hidden: "" }, t("compose.preview"));
  const bar = el("div", { class: "compose-bar" }, el("div", { class: "cs-left" }, closeX, backBtn), heading, el("div", { class: "cs-right" }, previewBtn, publish2));
  const foot = el("div", { class: "compose-foot" }, mediaBtn, form.countNode);
  const dock = el("div", { class: "compose-dock" }, form.mentionList, foot);
  const scroll = el("div", { class: "sheet-scroll compose-scroll" }, bar, el("div", { class: "compose-content" }, parentBox, replyLine, row, view, spacer), dock);
  const paintStuck = () => bar.classList.toggle("is-stuck", scroll.scrollTop > 1);
  let mirror = null;
  const caretBox = () => {
    const cs = getComputedStyle(area);
    mirror ??= el("div", { "aria-hidden": "true" });
    mirror.style.cssText = "position:fixed;left:-9999px;top:0;visibility:hidden;white-space:pre-wrap;overflow-wrap:anywhere;word-break:normal;box-sizing:border-box;";
    for (const p of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing", "wordSpacing", "textIndent", "textTransform", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "tabSize"]) mirror.style[p] = cs[p];
    mirror.style.width = `${area.clientWidth + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)}px`;
    const mark = el("span", {}, "\u200B");
    mirror.replaceChildren(area.value.slice(0, area.selectionEnd ?? area.value.length), mark);
    document.body.append(mirror);
    const top = mark.offsetTop, lh = parseFloat(cs.lineHeight) || mark.offsetHeight || 24;
    mirror.remove();
    return { top, bottom: top + lh };
  };
  const keepCaret = () => {
    if (previewing || document.activeElement !== area || !dlg.open) return;
    const c = caretBox(), a = area.getBoundingClientRect();
    const caretTop = a.top + c.top - area.scrollTop, caretBottom = a.top + c.bottom - area.scrollTop;
    const topLimit = bar.getBoundingClientRect().bottom + 8;
    const bottomLimit = (dock.hidden ? scroll.getBoundingClientRect().bottom : dock.getBoundingClientRect().top) - 12;
    if (caretBottom > bottomLimit) scroll.scrollTop += caretBottom - bottomLimit;
    else if (caretTop < topLimit) scroll.scrollTop -= topLimit - caretTop;
  };
  const later = () => requestAnimationFrame(keepCaret);
  const refit = () => {
    grow();
    paintStuck();
    later();
  };
  let auto = !!reply;
  const place = () => {
    if (!auto || !dlg.open || !replyLine) return;
    const gap = 8;
    const avail = scroll.clientHeight - bar.offsetHeight - dock.offsetHeight - gap;
    const used = row.getBoundingClientRect().bottom - replyLine.getBoundingClientRect().top;
    spacer.style.height = `${Math.max(0, Math.ceil(avail - used))}px`;
    const need3 = replyLine.getBoundingClientRect().top - bar.getBoundingClientRect().bottom - gap;
    if (need3 > 1) scroll.scrollTop += need3;
  };
  const vv = window.visualViewport;
  const fit = () => {
    if (!vv) return;
    dlg.style.setProperty("--vv-h", `${Math.round(vv.height)}px`);
    dlg.style.setProperty("--vv-top", `${Math.round(vv.offsetTop)}px`);
  };
  const onView = () => {
    fit();
    refit();
    if (auto) requestAnimationFrame(place);
  };
  area.addEventListener("input", () => {
    auto = false;
    refit();
  });
  for (const ev of ["touchstart", "wheel", "pointerdown"]) scroll.addEventListener(ev, () => {
    auto = false;
  }, { passive: true });
  for (const ev of ["keyup", "click", "focus"]) area.addEventListener(ev, later);
  const onSel = () => {
    if (document.activeElement === area) later();
  };
  document.addEventListener("selectionchange", onSel);
  const watchDock = typeof ResizeObserver === "function" ? new ResizeObserver(later) : null;
  watchDock?.observe(dock);
  const setBarH = () => scroll.style.setProperty("--cbar-h", `${bar.offsetHeight}px`);
  const watchBar = typeof ResizeObserver === "function" ? new ResizeObserver(setBarH) : null;
  watchBar?.observe(bar);
  setBarH();
  scroll.addEventListener("scroll", paintStuck, { passive: true });
  window.addEventListener("resize", refit);
  vv?.addEventListener("resize", onView);
  vv?.addEventListener("scroll", onView);
  let previewing = false;
  const setPreview = (on) => {
    previewing = on;
    row.hidden = on;
    view.hidden = !on;
    dock.hidden = on;
    if (parentBox) parentBox.hidden = false;
    closeX.hidden = on;
    backBtn.hidden = !on;
    heading.hidden = !on;
    previewBtn.hidden = on;
    if (spacer) spacer.hidden = on;
    if (on) auto = false;
  };
  const edit = () => {
    setPreview(false);
    refit();
    area.focus();
  };
  backBtn.addEventListener("click", edit);
  previewBtn.addEventListener("click", () => {
    if (previewing) {
      edit();
      return;
    }
    let tpl;
    try {
      tpl = form.buildPreview();
    } catch (err) {
      toast(t(errorKey(err)), { kind: "error" });
      return;
    }
    view.replaceChildren(noteCard({ ...tpl, pubkey: me3 ?? "0".repeat(64), id: "0".repeat(64), sig: "" }, { preview: true, force: true }));
    setPreview(true);
    scroll.scrollTop = 0;
    paintStuck();
  });
  dlg.append(scroll);
  dlg.addEventListener("close", () => {
    document.removeEventListener("selectionchange", onSel);
    watchDock?.disconnect();
    watchBar?.disconnect();
    window.removeEventListener("resize", refit);
    vv?.removeEventListener("resize", onView);
    vv?.removeEventListener("scroll", onView);
    dlg.remove();
    returnFocus(opener);
  });
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) dlg.close();
  });
  document.body.append(dlg);
  fit();
  dlg.showModal?.() ?? dlg.setAttribute("open", "");
  refit();
  area.focus({ preventScroll: true });
  if (reply) {
    requestAnimationFrame(place);
    setTimeout(place, 350);
    setTimeout(place, 700);
  }
}
var init_composedialog = __esm({
  "js/ui/composedialog.js"() {
    init_i18n();
    init_state();
    init_common();
    init_composer();
    init_toast();
    init_note();
    init_profiles();
    init_nip19();
    init_icons();
  }
});

// js/ui/notemenu.js
async function copy(text2) {
  try {
    await navigator.clipboard.writeText(text2);
    return true;
  } catch {
    return false;
  }
}
function quoteNote(ev, via, opener) {
  const hints = relaysOf(ev, via).filter((r) => /^wss:\/\//.test(r)).slice(0, 2);
  const nevent = neventEncode({ id: ev.id, relays: hints, author: ev.pubkey, kind: ev.kind });
  openCompose({ quote: { id: ev.id, text: `

nostr:${nevent}` }, opener });
}
function watchLastActivity(pubkey, { onTs, onDone } = {}) {
  let closed = false, finished = false, sub = null, timer = null, best = null;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    sub?.close();
    onDone?.(best);
  };
  (async () => {
    const mine = pool.status().filter((r) => r.read && r.scope === "account").map((r) => r.url);
    let urls = [];
    try {
      urls = [...(await planFor([pubkey], { mine })).byRelay.keys()];
    } catch {
    }
    if (closed) return;
    const filter = [{ authors: [pubkey], limit: 1 }];
    const byRelay = new Map([...new Set([...urls, ...mine])].map((u) => [u, filter]));
    timer = setTimeout(finish, 8e3);
    sub = pool.subscribe(filter, {
      closeOnEose: true,
      maxEvents: 20,
      ...byRelay.size ? { relayFilters: byRelay } : {},
      onevent: (ev) => {
        if (ev.pubkey !== pubkey || ev.created_at > Math.floor(Date.now() / 1e3) + 600) return;
        if (!best || ev.created_at > best) {
          best = ev.created_at;
          onTs?.(best);
        }
      },
      oneose: finish
    });
  })();
  return () => {
    closed = true;
    clearTimeout(timer);
    sub?.close();
  };
}
function openAuthorMenu(pubkey, { opener = null } = {}) {
  openNoteMenu({ id: "", pubkey, kind: 0, tags: [], content: "", created_at: 0 }, { opener, authorOnly: true });
}
function openNoteMenu(ev, { via = null, opener = null, onHidden, onDeleted, authorOnly = false } = {}) {
  const signer = getSigner();
  const mine = !!signer && signer.pubkey === ev.pubkey;
  const dlg = el("dialog", { class: "note-menu", "aria-label": authorOnly ? profileName(getCached(ev.pubkey), ev.pubkey) : t("menu.note"), tabindex: "-1", autofocus: "" });
  const close = closeButton(t("shell.menu.close"));
  close.addEventListener("click", () => dlg.close());
  const author = ev.pubkey;
  const stops = [];
  let stopAct = null, stopProf = null;
  stops.push(() => stopAct?.(), () => stopProf?.());
  const titleText = () => authorOnly ? profileName(getCached(author), author) : t("menu.note");
  const titleEl = el("h2", { class: authorOnly ? "nm-title" : "" }, titleText());
  requestProfile(author);
  const msgs = [];
  const newMsg = () => {
    const m = el("div", { class: "note-msg", role: "status" });
    msgs.push(m);
    return m;
  };
  const live2 = () => [...msgs].reverse().find((m) => m.isConnected) ?? msgs[0];
  const say = (key, kind2 = "info") => setStatus(live2(), t(key), kind2);
  const sayText = (text2, kind2 = "info") => setStatus(live2(), text2, kind2);
  const done3 = (text2, kind2 = "ok") => {
    toast(text2, { kind: kind2 });
    dlg.close();
  };
  const copied = async (text2) => {
    if (await copy(text2)) done3(t("note.copied"));
    else say("compose.err.generic", "error");
  };
  const hints = relaysOf(ev, via).filter((r) => /^wss:\/\//.test(r)).slice(0, 2);
  const nevent = () => neventEncode({ id: ev.id, relays: hints, author: ev.pubkey, kind: ev.kind });
  const linkOf = () => `https://njump.me/${nevent()}`;
  const makeList = () => {
    const list = el("ul", { class: "drawer-list nm-list" });
    let lastGroup = null;
    const sep = (group) => {
      if (lastGroup !== null && group !== lastGroup) list.append(el("li", { class: "nm-gap", role: "presentation" }));
      lastGroup = group;
    };
    const add = (ic, label2, run2, { href = null, warn = false, group = 0, sub: sub5 = false } = {}) => {
      sep(group);
      const chev = sub5 ? el("span", { class: "nm-chev", "aria-hidden": "true" }, icon("chevron", 18)) : null;
      const node = href ? el("a", { href }, icon(ic, 20), el("span", {}, ...[].concat(label2))) : el("button", { type: "button", class: warn ? "nm-warn" : "", ...sub5 ? { "aria-haspopup": "true" } : {} }, icon(ic, 20), el("span", {}, ...[].concat(label2)), chev);
      if (!href) node.addEventListener("click", () => run2(node));
      else node.addEventListener("click", () => dlg.close());
      list.append(el("li", {}, node));
      return node;
    };
    const valueRow = (label2, value) => {
      const b = el("button", { type: "button", class: "nm-value", "aria-label": `${t("note.copyOne")} : ${label2}` }, el("span", { class: "nm-vtext" }, value), icon("copy", 18));
      b.addEventListener("click", () => copied(value));
      return el("li", { class: "nm-valuerow" }, el("span", { class: "nm-vlabel" }, label2), b);
    };
    const addValue = (label2, value, group) => {
      sep(group);
      list.append(valueRow(label2, value));
    };
    return { list, add, addValue, valueRow, sep };
  };
  const openPage = (title, body, op) => pushPage(dlg, { title, body, opener: op });
  const buildAuthor = () => {
    const { list, add, addValue, valueRow, sep } = makeList();
    const actVal = el("span", {}, "\u2026");
    let actTs = null;
    list.append(el("li", { class: "nm-act" }, icon("clock", 22), el("span", {}, t("profile.id.act"), " ", actVal)), el("li", { class: "nm-gap", role: "presentation" }));
    stopAct?.();
    stopAct = watchLastActivity(author, {
      onTs: (ts) => {
        actTs = ts;
        actVal.textContent = agoLabel(ts);
        actVal.title = new Date(ts * 1e3).toLocaleString(document.documentElement.lang || "fr");
      },
      onDone: () => {
        if (!actTs) actVal.textContent = t("profile.act.none");
      }
    });
    if (!authorOnly) add("user", withPill("note.viewProfile", author), null, { href: `#/profile/${npubEncode(author)}`, group: 1 });
    if (signer && !mine) {
      let paint = function() {
        follow.disabled = busy2 || !contacts;
        follow.querySelector("svg").replaceWith(icon(isFollowing() ? "userminus" : "userplus", 20));
        follow.querySelector("span").replaceChildren(...followReady && !contacts ? [t("profile.follow.unavailable")] : withPill(isFollowing() ? "note.unfollow" : "note.follow", author));
      };
      const follow = add("userplus", "", async () => {
        if (busy2 || !contacts) return;
        busy2 = true;
        paint();
        say("lists.publishing");
        try {
          const tpl = buildContactsTemplate(contacts, isFollowing() ? "unfollow" : "follow", author);
          if (!tpl) {
            say("profile.follow.nochange");
            return;
          }
          const signed = await signer.signEvent(tpl);
          const results = await pool.publish(signed);
          const ok = results.filter((r) => r.ok).length;
          if (!ok) {
            sayText(t("profile.follow.failed", { reason: results[0]?.message || t("compose.norelay") }), "error");
            return;
          }
          contacts = signed;
          putEvent(signed);
          done3(t("profile.follow.done", { ok, total: results.length }), ok < results.length ? "warn" : "ok");
        } catch {
          say("profile.follow.signFail", "error");
        } finally {
          busy2 = false;
          paint();
        }
      }, { group: 1 });
      paintFollow = paint;
      paint();
    }
    if (signer && !mine) {
      const muted = () => muteList().pubkeys.includes(author);
      add(muted() ? "eye" : "userban", withPill(muted() ? "mute.unmuteNamed" : "mute.accountNamed", author), async (b) => {
        b.disabled = true;
        say("lists.publishing");
        const wasMuted = muted();
        try {
          const res = await editMute([{ type: wasMuted ? "remove" : "add", kind: "pubkey", value: author }]);
          if (res.ok) {
            if (wasMuted) done3(t("mute.unmuted"));
            else {
              dlg.close();
              onHidden?.("mute.done");
            }
          } else {
            b.disabled = false;
            sayText(t("lists.publish.failed", { ok: res.ok, total: res.total }), "error");
          }
        } catch {
          b.disabled = false;
          say("compose.err.generic", "error");
        }
      }, { group: 1 });
    }
    sep(2);
    const aNip = document.createComment(""), aLn = document.createComment("");
    list.append(aNip, aLn);
    let nipRow = null, lnRow = null;
    const lightningRow = (ln) => {
      const row = valueRow(t("note.author.ln"), ln);
      const copyBtn = row.querySelector("button.nm-value");
      const qr = el("button", { type: "button", class: "nm-qr", title: t("profile.ln.title"), "aria-label": t("profile.ln.title"), "aria-haspopup": "dialog" }, icon("qr", 18));
      qr.addEventListener("click", () => openLightning(qr, ln));
      const copyIcon = copyBtn.querySelector("svg");
      const copyOnly = el("button", { type: "button", class: "nm-qr", title: t("note.copyOne"), "aria-label": `${t("note.copyOne")} : ${t("note.author.ln")}` }, copyIcon);
      copyOnly.addEventListener("click", () => copied(ln));
      const line = el("div", { class: "nm-vline" });
      copyBtn.replaceWith(line);
      line.append(copyBtn, qr, copyOnly);
      return row;
    };
    const refresh = () => {
      nipRow?.remove();
      lnRow?.remove();
      const nip05 = nip05Of(author);
      nipRow = nip05 ? valueRow(t("note.author.nip05"), nip05) : el("li", { class: "nm-valuerow" }, el("span", { class: "nm-vlabel" }, t("note.author.nip05")), el("p", { class: "nm-none" }, t("nip05.none")));
      aNip.after(nipRow);
      const ln = getCached(author)?.lud16;
      lnRow = ln ? lightningRow(ln) : el("li", { class: "nm-valuerow" }, el("span", { class: "nm-vlabel" }, t("note.author.ln")), el("p", { class: "nm-none" }, t("profile.ln.none")));
      aLn.after(lnRow);
      if (authorOnly) titleEl.textContent = titleText();
    };
    refresh();
    stopProf?.();
    stopProf = onProfiles(refresh);
    addValue(t("note.author.npub"), npubEncode(author), 2);
    addValue(t("note.author.hex"), author, 2);
    return list;
  };
  const authorPage = (node) => openPage(profileName(getCached(author), author), [buildAuthor(), newMsg()], node);
  let contacts = null, followReady = false, busy2 = false, paintFollow = null;
  const isFollowing = () => !!contacts && parseContacts(contacts).includes(author);
  if (signer && !mine) {
    const sub5 = loadReplaceable(3, signer.pubkey, (e) => {
      contacts = e;
      paintFollow?.();
    }, () => {
      followReady = true;
      paintFollow?.();
    });
    stops.push(() => sub5.close());
  }
  const notePage = (node) => {
    const { list, add } = makeList();
    add("info", t("note.details"), (b) => detailsPage(b), { group: 1, sub: true });
    add("thread", t("note.thread"), null, { href: noteHref(ev.id), group: 1 });
    add("copy", t("note.copyText"), () => copied(ev.content), { group: 1 });
    add("json", t("note.json.view"), (b) => {
      const copyBtn = el("button", { type: "button", class: "btn btn-primary" }, t("note.copyOne"));
      copyBtn.addEventListener("click", () => copied(JSON.stringify(ev)));
      openPage(t("note.json.title"), [el("pre", { class: "nm-json" }, JSON.stringify(ev, null, 2)), el("div", { class: "nm-json-actions" }, copyBtn)], b);
    }, { group: 1, sub: true });
    if (typeof navigator.share === "function") add("send", t("note.share"), async () => {
      try {
        await navigator.share({ url: linkOf() });
        done3(t("media.urlShared"));
      } catch (e) {
        if (e?.name !== "AbortError") say("compose.err.generic", "error");
      }
    }, { group: 1 });
    if (signer && !mine) {
      add("bubbleoff", t("note.muteThread"), async (b) => {
        b.disabled = true;
        say("lists.publishing");
        try {
          const res = await editMute([{ type: "add", kind: "event", value: ev.id }]);
          if (res.ok) {
            dlg.close();
            onHidden?.("mute.threadDone");
          } else {
            b.disabled = false;
            sayText(t("lists.publish.failed", { ok: res.ok, total: res.total }), "error");
          }
        } catch {
          b.disabled = false;
          say("compose.err.generic", "error");
        }
      }, { group: 1 });
    }
    openPage(t("note.sec.note"), [list, newMsg()], node);
  };
  const detailsPage = (node) => {
    const { list, valueRow, add } = makeList();
    const row = (k, v) => [el("dt", {}, t(k)), el("dd", {}, v)];
    const seen4 = relaysOf(ev, via);
    const dl = el(
      "dl",
      { class: "nm-details" },
      ...row("note.d.date", new Date(ev.created_at * 1e3).toLocaleString(document.documentElement.lang || "fr")),
      ...row("note.d.kind", String(ev.kind)),
      ...seen4.length ? [el("dt", {}, t("note.d.seen")), el("dd", {}, ...seen4.map((r) => el("div", {}, r.replace(/^wss:\/\//, ""))))] : []
    );
    list.append(el("li", { class: "nm-gap", role: "presentation" }), valueRow(t("note.d.nevent"), nevent()), valueRow(t("note.d.note1"), noteEncode(ev.id)), valueRow(t("note.d.hex"), ev.id), valueRow(t("note.share.link"), linkOf()));
    if (mine) add("broadcast", t("note.republish"), (b) => republishPage(b), { group: 1, sub: true });
    const body = [dl, list];
    body.push(newMsg());
    openPage(t("note.details"), body, node);
  };
  const republishPage = (node) => {
    const { list } = makeList();
    const relays = (state.get("lists")?.pub?.relays ?? []).filter((r) => r.write).map((r) => r.url);
    const run2 = async (job) => {
      say("lists.publishing");
      try {
        const res = await job();
        if (res.queued) {
          done3(t("compose.queued"), "info");
          return;
        }
        const kind2 = res.ok < res.total ? "warn" : "ok";
        if (res.ok) done3(t("note.republish.done", { ok: res.ok, total: res.total }), kind2);
        else sayText(t("lists.publish.failed", { ok: res.ok, total: res.total }), "error");
      } catch {
        say("compose.err.generic", "error");
      }
    };
    if (!relays.length) list.append(el("li", {}, el("p", { class: "hint nm-hint" }, t("note.republish.none"))));
    else {
      const all = el("button", { type: "button" }, icon("send", 20), el("span", {}, t("note.republish.all")));
      all.addEventListener("click", () => run2(() => republishEvent(ev)));
      list.append(el("li", {}, all), el("li", { class: "nm-gap", role: "presentation" }));
      for (const url of relays) {
        const b = el("button", { type: "button" }, icon("globe", 20), el("span", {}, url.replace(/^wss:\/\//, "")));
        b.addEventListener("click", () => run2(async () => {
          const results = await publishToMany([url], ev);
          return { ok: results.filter((r) => r.ok).length, total: results.length };
        }));
        list.append(el("li", {}, b));
      }
    }
    openPage(t("note.republish.title"), [list, newMsg()], node);
  };
  const reportPage = (node) => {
    const radio = (id, key, checked) => {
      const input = el("input", { type: "radio", name: "report-scope", id, checked });
      return [input, el("label", { class: "nm-check", for: id }, input, el("span", {}, t(key)))][1];
    };
    const scopeNote = radio("report-note", "note.report.scope.note", true);
    const scopeBoth = radio("report-both", "note.report.scope.both", false);
    const select2 = choice({
      cls: "nm-select",
      label: t("note.report.reason"),
      placeholderKey: "note.report.choose",
      title: t("note.report.reason"),
      choices: REPORT_TYPES.map((type) => [type, `note.report.${type}`]),
      value: ""
    });
    const send = el("button", { type: "button", class: "btn btn-primary nm-send", disabled: true }, t("note.report.send"));
    select2.addEventListener("change", () => {
      send.disabled = !select2.value;
    });
    send.addEventListener("click", async () => {
      send.disabled = true;
      say("lists.publishing");
      try {
        const withAuthor = scopeBoth.querySelector("input").checked;
        const res = await publishEvent(buildReport(ev, select2.value, void 0, { withAuthor }));
        if (res.ok) done3(t("note.report.done", { ok: res.ok, total: res.total }), res.ok < res.total ? "warn" : "ok");
        else {
          send.disabled = false;
          sayText(t("lists.publish.failed", { ok: res.ok, total: res.total }), "error");
        }
      } catch (e) {
        send.disabled = false;
        sayText(t(errorKey(e)), "error");
      }
    });
    const form = el("div", { class: "nm-form" }, el("div", { class: "nm-scope", role: "radiogroup", "aria-label": t("note.report.scope") }, scopeNote, scopeBoth), select2, send);
    openPage(t("note.report.title"), [el("p", { class: "hint nm-hint nm-hint-top" }, t("note.report.hint")), form, newMsg()], node);
  };
  const root = makeList();
  if (!authorOnly) {
    if (!mine) root.add("user", t("note.sec.author"), authorPage, { sub: true });
    root.add("page", t("note.sec.note"), notePage, { sub: true });
    if (signer && !mine) root.add("flag", t("note.report"), (b) => reportPage(b), { sub: true });
  }
  if (mine && !authorOnly) {
    let armed = false, deleting = false;
    root.add("trash", t("note.deleteMine"), async (b) => {
      const label2 = b.querySelector("span");
      if (!armed) {
        armed = true;
        label2.textContent = t("note.delete.confirm");
        say("note.delete.hint", "warn");
        return;
      }
      if (deleting) return;
      deleting = true;
      b.disabled = true;
      say("lists.publishing");
      const reset = () => {
        armed = false;
        b.disabled = false;
        label2.textContent = t("note.deleteMine");
      };
      try {
        const build = () => buildDeletion(ev, signer.pubkey);
        const res = await publishEvent(build());
        showResult(live2(), res, () => publishEvent(build()));
        if (res.ok) {
          deleteEvent(ev.id);
          dlg.close();
          onDeleted?.();
        } else reset();
      } catch (e) {
        sayText(t(errorKey(e)), "error");
        reset();
      } finally {
        deleting = false;
      }
    }, { warn: true, group: 1 });
  }
  dlg.append(el("div", { class: "sd-head" }, titleEl, close), authorOnly ? buildAuthor() : root.list, newMsg());
  dlg.addEventListener("close", () => {
    stops.forEach((s) => s());
    dlg.remove();
    returnFocus(opener);
  });
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) dlg.close();
  });
  document.body.append(dlg);
  dlg.showModal?.() ?? dlg.setAttribute("open", "");
}
var nip05Of, relaysOf;
var init_notemenu = __esm({
  "js/ui/notemenu.js"() {
    init_i18n();
    init_state();
    init_auth();
    init_pool();
    init_seen();
    init_oneshot();
    init_nip19();
    init_content();
    init_compose();
    init_contacts();
    init_publish();
    init_db();
    init_replaceable();
    init_profiles();
    init_mute2();
    init_choice();
    init_common();
    init_icons();
    init_sheetnav();
    init_pill();
    init_composer();
    init_composedialog();
    init_toast();
    nip05Of = (pk) => String(getCached(pk)?.nip05 ?? "").trim().replace(/^_@/, "");
    relaysOf = (ev, via) => {
      const seen4 = seenOn(ev.id);
      return seen4.length ? seen4 : via ? [via] : [];
    };
  }
});

// js/ui/zoom.js
function enableZoom(stage, media) {
  let s = 1, tx = 0, ty = 0;
  const ptrs = /* @__PURE__ */ new Map();
  let pinch = null, pan = null, lastTap = null, busyUntil = 0;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const center = () => {
    const r = stage.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const limit = () => ({
    x: Math.max(0, (media.offsetWidth * s - stage.clientWidth) / 2),
    y: Math.max(0, (media.offsetHeight * s - stage.clientHeight) / 2)
  });
  function apply3(animate = false) {
    const m = limit();
    tx = clamp(tx, -m.x, m.x);
    ty = clamp(ty, -m.y, m.y);
    media.classList.toggle("mv-anim", animate && !reduce);
    media.style.transform = s === 1 && tx === 0 && ty === 0 ? "" : `translate(${tx}px, ${ty}px) scale(${s})`;
    stage.classList.toggle("mv-zoomed", s > 1.001);
  }
  function zoomAt(a, s2, animate = false) {
    const c = center();
    const vx = (a.x - c.x - tx) / s, vy = (a.y - c.y - ty) / s;
    s = clamp(s2, MIN, MAX4);
    tx = a.x - c.x - s * vx;
    ty = a.y - c.y - s * vy;
    if (s === 1) {
      tx = 0;
      ty = 0;
    }
    apply3(animate);
  }
  const reset = (animate = false) => {
    s = 1;
    tx = 0;
    ty = 0;
    apply3(animate);
  };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  media.addEventListener("pointerdown", (e) => {
    try {
      media.setPointerCapture(e.pointerId);
    } catch {
    }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now() });
    media.classList.remove("mv-anim");
    if (ptrs.size === 2) {
      const [p, q] = [...ptrs.values()];
      const c = center(), m = mid(p, q);
      pinch = { d0: dist(p, q), s0: s, vx: (m.x - c.x - tx) / s, vy: (m.y - c.y - ty) / s };
      pan = null;
    } else if (ptrs.size === 1) {
      pan = { x: e.clientX, y: e.clientY, tx, ty };
    }
  });
  media.addEventListener("pointermove", (e) => {
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX;
    p.y = e.clientY;
    if (pinch && ptrs.size >= 2) {
      const [a, b] = [...ptrs.values()];
      const c = center(), m = mid(a, b);
      s = clamp(pinch.s0 * dist(a, b) / pinch.d0, MIN, MAX4);
      tx = m.x - c.x - s * pinch.vx;
      ty = m.y - c.y - s * pinch.vy;
      if (s === 1) {
        tx = 0;
        ty = 0;
      }
      apply3();
      busyUntil = performance.now() + 400;
    } else if (pan && s > 1.001) {
      tx = pan.tx + (e.clientX - pan.x);
      ty = pan.ty + (e.clientY - pan.y);
      apply3();
      if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > MOVE_PX) busyUntil = performance.now() + 400;
    }
  });
  const end = (e) => {
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    ptrs.delete(e.pointerId);
    const now2 = performance.now();
    const tap = e.type === "pointerup" && !pinch && Math.hypot(p.x - p.x0, p.y - p.y0) < MOVE_PX && now2 - p.t0 < TAP_MS;
    if (pinch && ptrs.size < 2) pinch = null;
    if (ptrs.size === 1) {
      const [q] = [...ptrs.values()];
      pan = { x: q.x, y: q.y, tx, ty };
    } else if (ptrs.size === 0) pan = null;
    if (tap) {
      if (lastTap && now2 - lastTap.t < TAP_MS && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < TAP_PX) {
        lastTap = null;
        busyUntil = now2 + 400;
        if (s > 1.001) reset(true);
        else zoomAt({ x: p.x, y: p.y }, DOUBLE, true);
      } else lastTap = { t: now2, x: p.x, y: p.y };
    }
  };
  media.addEventListener("pointerup", end);
  media.addEventListener("pointercancel", end);
  media.addEventListener("dblclick", (e) => e.preventDefault());
  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    zoomAt({ x: e.clientX, y: e.clientY }, s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 2e-3)));
  }, { passive: false });
  addEventListener("resize", () => apply3());
  return {
    reset,
    in: () => zoomAt(center(), s * 1.5, true),
    out: () => zoomAt(center(), s / 1.5, true),
    busy: () => performance.now() < busyUntil
    // un geste vient de se terminer : ne pas le prendre pour un appui sur le fond
  };
}
var MIN, MAX4, DOUBLE, TAP_MS, TAP_PX, MOVE_PX;
var init_zoom = __esm({
  "js/ui/zoom.js"() {
    MIN = 1;
    MAX4 = 6;
    DOUBLE = 2.5;
    TAP_MS = 300;
    TAP_PX = 30;
    MOVE_PX = 8;
  }
});

// js/ui/media.js
async function copy2(text2) {
  try {
    await navigator.clipboard.writeText(text2);
    return true;
  } catch {
    return false;
  }
}
function openViewer(url, kind2, opener = null) {
  const dlg = el("dialog", { class: "media-viewer", "aria-label": t("media.viewer.label"), tabindex: "-1", autofocus: "" });
  const close = closeButton(t("shell.menu.close"), { cls: "media-viewer-x" });
  close.addEventListener("click", () => dlg.close());
  const media = kind2 === "video" ? el("video", { class: "mv-media", src: url, controls: true, autoplay: true, playsinline: true }) : el("img", { class: "mv-media mv-zoomable", src: url, alt: "", decoding: "async", referrerpolicy: "no-referrer", draggable: "false" });
  const stage = el("div", { class: "mv-stage" }, media);
  const zoom = kind2 === "video" ? null : enableZoom(stage, media);
  media.addEventListener("error", () => stage.replaceChildren(el("a", { class: "mv-fail", href: url, target: "_blank", rel: "noopener noreferrer nofollow ugc" }, t("media.loadFailed"))));
  const more = el("button", { type: "button", class: "sheet-x media-viewer-x media-viewer-more", "aria-haspopup": "dialog", "aria-label": t("media.more"), title: t("media.more") }, icon("more", 18));
  more.addEventListener("click", () => openMediaMenu(url, kind2, more, { inViewer: true }));
  dlg.append(more, close, stage);
  dlg.addEventListener("click", (e) => {
    if ((e.target === dlg || e.target === stage) && !zoom?.busy()) dlg.close();
  });
  dlg.addEventListener("keydown", (e) => {
    if (!zoom || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      zoom.in();
    } else if (e.key === "-") {
      e.preventDefault();
      zoom.out();
    } else if (e.key === "0") {
      e.preventDefault();
      zoom.reset(true);
    }
  });
  dlg.addEventListener("close", () => {
    if (media instanceof HTMLVideoElement) media.pause();
    dlg.remove();
    returnFocus(opener);
  });
  document.body.append(dlg);
  dlg.showModal?.() ?? dlg.setAttribute("open", "");
}
async function saveMedia(url, say, done3) {
  const name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "media") || "media";
  say("media.saving");
  let blob;
  try {
    const res = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
    if (!res.ok) throw new Error("http");
    if (Number(res.headers.get("content-length")) > MAX_SAVE_BYTES) throw new Error("size");
    blob = await res.blob();
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
    say("media.saveFallback", "warn");
    return;
  }
  const file = new File([blob], name, { type: blob.type });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] });
      done3("media.shared");
      return;
    }
  } catch (e) {
    if (e?.name === "AbortError") {
      say(null);
      return;
    }
  }
  const href = URL.createObjectURL(blob);
  const a = el("a", { href, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 6e4);
  done3("media.downloaded");
}
function openMediaMenu(url, kind2, opener = null, { inViewer = false } = {}) {
  const dlg = el("dialog", { class: "note-menu media-menu", "aria-label": t("media.menu"), tabindex: "-1", autofocus: "" });
  const msg = el("div", { class: "note-msg", role: "status" });
  const close = closeButton(t("shell.menu.close"));
  close.addEventListener("click", () => dlg.close());
  const list = el("ul", { class: "drawer-list nm-list" });
  const say = (key, kind3 = "info") => setStatus(msg, key ? t(key) : "", kind3);
  const done3 = (key) => {
    toast(t(key), { kind: "ok" });
    dlg.close();
  };
  const row = (ic, label2, run2) => {
    const b = el("button", { type: "button" }, icon(ic, 20), el("span", {}, label2));
    b.addEventListener("click", () => run2(b));
    list.append(el("li", {}, b));
  };
  if (!inViewer) row("expand", t("media.viewer"), () => {
    dlg.close();
    openViewer(url, kind2, opener);
  });
  row("external", t("media.newTab"), () => {
    window.open(url, "_blank", "noopener,noreferrer");
    dlg.close();
  });
  if (getSigner()) row("imageplus", t("media.publish"), async () => {
    const { openCompose: openCompose2 } = await Promise.resolve().then(() => (init_composedialog(), composedialog_exports));
    dlg.close();
    openCompose2({ quote: { id: `media-${urlKey(url)}`, text: `

${url}` }, opener });
  });
  row("copy", t("media.copyUrl"), async () => await copy2(url) ? done3("note.copied") : say("compose.err.generic", "error"));
  if (typeof navigator.share === "function") row("send", t("media.shareUrl"), async () => {
    try {
      await navigator.share({ url });
      done3("media.urlShared");
    } catch (e) {
      if (e?.name !== "AbortError") say("compose.err.generic", "error");
    }
  });
  row("download", t("media.save"), async (b) => {
    b.disabled = true;
    try {
      await saveMedia(url, say, done3);
    } finally {
      b.disabled = false;
    }
  });
  dlg.append(el("div", { class: "sd-head" }, el("h2", {}, t("media.menu")), close), list, msg);
  dlg.addEventListener("close", () => {
    dlg.remove();
    returnFocus(opener);
  });
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) dlg.close();
  });
  document.body.append(dlg);
  dlg.showModal?.() ?? dlg.setAttribute("open", "");
}
function openLinkMenu(url, opener = null) {
  const dlg = el("dialog", { class: "note-menu media-menu", "aria-label": t("link.menu"), tabindex: "-1", autofocus: "" });
  const msg = el("div", { class: "note-msg", role: "status" });
  const close = closeButton(t("shell.menu.close"));
  close.addEventListener("click", () => dlg.close());
  const list = el("ul", { class: "drawer-list nm-list" });
  const say = (key, kind2 = "info") => setStatus(msg, key ? t(key) : "", kind2);
  const done3 = (key) => {
    toast(t(key), { kind: "ok" });
    dlg.close();
  };
  const row = (ic, label2, run2) => {
    const b = el("button", { type: "button" }, icon(ic, 20), el("span", {}, label2));
    b.addEventListener("click", () => run2(b));
    list.append(el("li", {}, b));
  };
  row("external", t("media.newTab"), () => {
    window.open(url, "_blank", "noopener,noreferrer");
    dlg.close();
  });
  if (getSigner()) row("imageplus", t("link.publish"), async () => {
    const { openCompose: openCompose2 } = await Promise.resolve().then(() => (init_composedialog(), composedialog_exports));
    dlg.close();
    openCompose2({ quote: { id: `link-${urlKey(url)}`, text: `

${url}` }, opener });
  });
  row("copy", t("link.copyUrl"), async () => await copy2(url) ? done3("note.copied") : say("compose.err.generic", "error"));
  if (typeof navigator.share === "function") row("send", t("link.shareUrl"), async () => {
    try {
      await navigator.share({ url });
      done3("media.urlShared");
    } catch (e) {
      if (e?.name !== "AbortError") say("compose.err.generic", "error");
    }
  });
  dlg.append(el("div", { class: "sd-head" }, el("h2", {}, t("link.menu")), close), list, msg);
  dlg.addEventListener("close", () => {
    dlg.remove();
    returnFocus(opener);
  });
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) dlg.close();
  });
  document.body.append(dlg);
  dlg.showModal?.() ?? dlg.setAttribute("open", "");
}
function mediaBox(url, kind2, fallback, dim = null) {
  const more = el("button", { type: "button", class: "note-more media-more", "aria-haspopup": "dialog", "aria-label": t("media.more"), title: t("media.more") }, icon("more", 18));
  let node;
  if (kind2 === "video") {
    node = el("video", { class: "note-video", src: `${url.split("#")[0]}#t=0.1`, controls: true, playsinline: true, preload: "metadata" });
    if (dim) node.style.aspectRatio = `${dim.w} / ${dim.h}`;
  } else {
    const img = nearImg(el("img", { class: "note-img", src: url, alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer", ...dim ? { width: dim.w, height: dim.h } : {} }));
    node = el("div", { class: "note-media" }, img);
    img.setAttribute("role", "button");
    img.tabIndex = 0;
    img.setAttribute("aria-label", t("media.viewer"));
    img.addEventListener("click", () => openViewer(url, "image", img));
    img.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openViewer(url, "image", img);
      }
    });
  }
  more.hidden = true;
  const loaded = () => {
    more.hidden = false;
  };
  const media = kind2 === "video" ? node : node.firstChild;
  if (kind2 === "video") media.addEventListener("loadeddata", loaded, { once: true });
  else if (media.complete && media.naturalWidth > 0) loaded();
  else media.addEventListener("load", loaded, { once: true });
  const box2 = el("div", { class: "media-box" }, node, more);
  node.addEventListener("error", () => box2.replaceWith(fallback), true);
  more.addEventListener("click", () => openMediaMenu(url, kind2, more));
  return box2;
}
var MAX_SAVE_BYTES, urlKey;
var init_media = __esm({
  "js/ui/media.js"() {
    init_i18n();
    init_common();
    init_toast();
    init_icons();
    init_zoom();
    init_auth();
    MAX_SAVE_BYTES = 200 * 1024 * 1024;
    urlKey = (u) => {
      let h = 5381;
      for (let i = 0; i < u.length; i++) h = (h * 33 ^ u.charCodeAt(i)) >>> 0;
      return h.toString(36);
    };
  }
});

// js/ui/listwindow.js
function openSheet({ title, body, opener = null, onClose = null, cls = "" }) {
  const close = closeButton(t("shell.menu.close"));
  const dlg = el("dialog", { class: `note-menu ${cls}`.trim(), "aria-label": title, tabindex: "-1", autofocus: "" });
  close.addEventListener("click", () => dlg.close());
  dlg.append(el("div", { class: "sd-head" }, el("h2", {}, title), close), body);
  dlg.addEventListener("close", () => {
    onClose?.();
    dlg.remove();
    returnFocus(opener);
  });
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) dlg.close();
  });
  document.body.append(dlg);
  dlg.showModal?.() ?? dlg.setAttribute("open", "");
  return dlg;
}
var init_listwindow = __esm({
  "js/ui/listwindow.js"() {
    init_common();
    init_i18n();
  }
});

// js/ui/reactpicker.js
function recentEmojis() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(list) ? list.filter((e) => typeof e === "string" && e.length <= 16).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}
function remember(e) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([e, ...recentEmojis().filter((x) => x !== e)].slice(0, RECENT_MAX)));
  } catch {
  }
}
async function loadCatalog() {
  if (catalog) return catalog;
  const res = await fetch(new URL("data/emoji.json", import.meta.url));
  if (!res.ok) throw new Error("emoji");
  const data = await res.json();
  catalog = { cats: data.cats.map((c) => ({ id: c.id, items: c.e.map((s) => {
    const i = s.indexOf(" ");
    return { e: s.slice(0, i), k: s.slice(i + 1) };
  }) })) };
  return catalog;
}
function openReactionPicker(opener, onPick) {
  let dlg = null;
  const search = el("input", { type: "search", class: "emoji-search", placeholder: t("react.search"), "aria-label": t("react.search"), autocomplete: "off", autocapitalize: "off", spellcheck: "false", enterkeyhint: "search" });
  const scroll = el("div", { class: "emoji-scroll" });
  const browse = el("div", { class: "emoji-browse" });
  const results = el("div", { class: "emoji-results", hidden: "" });
  scroll.append(browse, results);
  const recent2 = recentEmojis();
  if (recent2.length) browse.append(section(t("react.recent"), grid(recent2)));
  browse.append(section(t("react.common"), grid(REACTION_EMOJIS)));
  const loading2 = el("p", { class: "hint emoji-note", role: "status" }, t("react.loading"));
  browse.append(loading2);
  loadCatalog().then((cat) => {
    loading2.remove();
    for (const c of cat.cats) browse.append(section(t(`react.cat.${c.id}`), grid(c.items.map((i) => i.e))));
  }).catch(() => {
    loading2.textContent = t("react.error");
  });
  const runSearch = async () => {
    const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    browse.hidden = words.length > 0;
    results.hidden = words.length === 0;
    if (!words.length) {
      results.replaceChildren();
      return;
    }
    let cat;
    try {
      cat = await loadCatalog();
    } catch {
      results.replaceChildren(el("p", { class: "hint emoji-note" }, t("react.error")));
      return;
    }
    if (search.value.trim().toLowerCase().split(/\s+/).join(" ") !== words.join(" ")) return;
    const found = cat.cats.flatMap((c) => c.items).filter((i) => words.every((w) => i.k.includes(w))).slice(0, 120).map((i) => i.e);
    results.replaceChildren(found.length ? grid(found, t("react.results")) : el("p", { class: "hint emoji-note", role: "status" }, t("react.none")));
  };
  let timer4 = 0;
  search.addEventListener("input", () => {
    clearTimeout(timer4);
    timer4 = setTimeout(runSearch, 120);
  });
  scroll.addEventListener("click", (ev) => {
    const b = ev.target.closest?.(".emoji-btn");
    if (!b) return;
    const e = b.dataset.e;
    remember(e);
    dlg.close();
    onPick(isHeart(e) ? "+" : e);
  });
  dlg = openSheet({ title: t("react.title"), body: el("div", { class: "emoji-body" }, el("div", { class: "emoji-bar" }, search), scroll), opener, cls: "react-window", onClose: () => clearTimeout(timer4) });
  return dlg;
}
var REACTION_EMOJIS, RECENT_KEY, RECENT_MAX, isHeart, catalog, btn, grid, section;
var init_reactpicker = __esm({
  "js/ui/reactpicker.js"() {
    init_i18n();
    init_common();
    init_listwindow();
    REACTION_EMOJIS = [
      "\u2764\uFE0F",
      "\u{1F9E1}",
      "\u{1F49C}",
      "\u{1F49B}",
      "\u{1F499}",
      "\u{1FAF6}",
      "\u{1F64F}",
      "\u{1F91D}",
      "\u{1F44D}",
      "\u{1F919}",
      "\u{1F44F}",
      "\u{1F64C}",
      "\u{1F4AA}",
      "\u{1FAE1}",
      "\u{1FAC2}",
      "\u2705",
      "\u26A1",
      "\u{1F7E0}",
      "\u{1F680}",
      "\u{1F525}",
      "\u{1F4AF}",
      "\u{1F389}",
      "\u{1F37B}",
      "\u2615",
      "\u{1F602}",
      "\u{1F923}",
      "\u{1F606}",
      "\u{1F605}",
      "\u{1F60D}",
      "\u{1F970}",
      "\u{1F60E}",
      "\u{1F929}",
      "\u{1F62E}",
      "\u{1F92F}",
      "\u{1F914}",
      "\u{1F440}",
      "\u{1F622}",
      "\u{1F979}",
      "\u{1F917}",
      "\u{1FAE0}"
    ];
    RECENT_KEY = "nostr-recent-emojis";
    RECENT_MAX = 16;
    isHeart = (e) => e.replace(/️/g, "") === "\u2764";
    catalog = null;
    btn = (e, label2 = null) => el("button", { type: "button", class: "emoji-btn", "data-e": e, ...label2 ? { "aria-label": label2 } : {} }, e);
    grid = (list, label2) => el("div", { class: "emoji-grid", role: "group", ...label2 ? { "aria-label": label2 } : {} }, ...list.map((e) => btn(e)));
    section = (title, content) => el("section", { class: "emoji-sec" }, el("h3", { class: "emoji-title" }, title), content);
  }
});

// js/ui/tagfeed.js
function confirmTagFeed(tag, opener) {
  const name = String(tag).toLowerCase();
  const go = el("button", { type: "button", class: "btn btn-primary" }, t("feed.tag.go"));
  const cancel = el("button", { type: "button", class: "btn" }, t("feed.tag.cancel"));
  const body = el(
    "div",
    { class: "confirm-body" },
    el("p", {}, t("feed.tag.text")),
    el("p", {}, t("feed.tag.ip")),
    el("div", { class: "confirm-actions" }, cancel, go)
  );
  const dlg = openSheet({ title: t("feed.tag.confirm", { tag: name }), body, opener, cls: "confirm-window" });
  cancel.addEventListener("click", () => dlg.close());
  go.addEventListener("click", () => {
    dlg.close();
    document.querySelectorAll("dialog[open]").forEach((d) => d.close());
    location.hash = `#/feed/tag/${encodeURIComponent(name)}`;
  });
  return dlg;
}
var init_tagfeed = __esm({
  "js/ui/tagfeed.js"() {
    init_i18n();
    init_common();
    init_listwindow();
  }
});

// js/linkpreview.js
function previewsEnabled() {
  const s = state.get("settings");
  return s?.linkPreviews !== false && s?.loadMedia !== false;
}
function readStore() {
  try {
    return JSON.parse(localStorage.getItem(KEY5)) ?? {};
  } catch {
    return {};
  }
}
function writeStore(url, value) {
  try {
    const all = readStore();
    all[url] = { ...value, at: Date.now() };
    const keys = Object.keys(all);
    if (keys.length > MAX_ENTRIES2) keys.sort((a, b) => all[a].at - all[b].at).slice(0, keys.length - MAX_ENTRIES2).forEach((k) => delete all[k]);
    localStorage.setItem(KEY5, JSON.stringify(all));
  } catch {
  }
}
function pump2() {
  while (running2 < MAX_PARALLEL3 && queue4.length) {
    const job = queue4.shift();
    running2++;
    job().finally(() => {
      running2--;
      pump2();
    });
  }
}
async function fetchPreview(url, fetchFn) {
  const ctl = new AbortController();
  const timer4 = setTimeout(() => ctl.abort(), 8e3);
  try {
    const res = await fetchFn(buildEndpoint(previewService(), url), { credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", signal: ctl.signal });
    if (!res.ok) return null;
    return parsePreview(await readJsonLimited(res, 6e4), url);
  } catch {
    return null;
  } finally {
    clearTimeout(timer4);
  }
}
function getPreview(url, { fetchFn = fetch } = {}) {
  if (!previewsEnabled()) return Promise.resolve(null);
  if (memory2.has(url)) return Promise.resolve(memory2.get(url));
  const stored = readStore()[url];
  if (stored && Date.now() - stored.at < TTL2) {
    const { at, ...p2 } = stored;
    memory2.set(url, p2);
    return Promise.resolve(p2);
  }
  if (pending5.has(url)) return pending5.get(url);
  const p = new Promise((resolve) => {
    queue4.push(async () => {
      const r = await fetchPreview(url, fetchFn);
      memory2.set(url, r);
      if (r) writeStore(url, r);
      pending5.delete(url);
      resolve(r);
    });
    pump2();
  });
  pending5.set(url, p);
  return p;
}
var KEY5, TTL2, MAX_ENTRIES2, MAX_PARALLEL3, memory2, pending5, queue4, running2, previewService;
var init_linkpreview2 = __esm({
  "js/linkpreview.js"() {
    init_state();
    init_http();
    init_linkpreview();
    KEY5 = "nostr-client:linkpreviews-v2";
    try {
      localStorage.removeItem("nostr-client:linkpreviews");
    } catch {
    }
    TTL2 = 7 * 864e5;
    MAX_ENTRIES2 = 150;
    MAX_PARALLEL3 = 2;
    memory2 = /* @__PURE__ */ new Map();
    pending5 = /* @__PURE__ */ new Map();
    queue4 = [];
    running2 = 0;
    previewService = () => validTemplate(state.get("settings")?.previewService) ? state.get("settings").previewService : DEFAULT_SERVICE;
  }
});

// js/ui/note.js
function fillAuthor(node) {
  const pk = node.dataset.pk;
  const p = getCached(pk);
  node.querySelector(".author-name").textContent = p?.displayName || p?.name || shortNpub(pk);
  const flag = node.querySelector(".deleted-flag");
  if (flag) flag.hidden = !isDeletedAccount(p);
  const av = node.querySelector(".avatar");
  if (av && !av.hidden && p?.picture && state.get("settings")?.loadMedia && !av.firstChild) {
    const img = nearImg(el("img", { src: p.picture, alt: "", width: 32, height: 32, loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" }));
    img.addEventListener("error", () => img.remove());
    av.append(img);
  }
}
function fillAvatar(av) {
  const p = getCached(av.dataset.av);
  if (p?.picture && state.get("settings")?.loadMedia && !av.firstChild) {
    const img = nearImg(el("img", { src: p.picture, alt: "", width: 44, height: 44, loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" }));
    img.addEventListener("error", () => img.remove());
    av.append(img);
  }
}
function avatarNode(pk) {
  requestProfile(pk);
  const av = el("span", { class: "avatar avatar-md", "aria-hidden": "true", "data-av": pk });
  fillAvatar(av);
  return av;
}
function deletedFlag(hidden = false) {
  return el("span", { class: "deleted-flag", role: "img", title: t("profile.deleted"), "aria-label": t("profile.deleted"), ...hidden ? { hidden: true } : {} }, icon("ghost", 16));
}
function authorLink(pk) {
  requestProfile(pk);
  const a = el(
    "a",
    { class: "author", href: `#/profile/${npubEncode(pk)}`, "data-pk": pk },
    el("span", { class: "avatar", "aria-hidden": "true" }),
    el("span", { class: "author-name" }, shortNpub(pk)),
    deletedFlag(true)
  );
  fillAuthor(a);
  return a;
}
function nip05Line(pk, { verify = true } = {}) {
  const line = el("span", { class: "nip05-line", "data-pk": pk });
  const paint = () => {
    const p = getCached(pk);
    const id = p?.nip05;
    if (!p) {
      line.className = "nip05-line n05-wait";
      line.textContent = "\xA0";
      line.removeAttribute("title");
      return;
    }
    if (typeof id !== "string" || !id.trim()) {
      line.className = "nip05-line n05-none";
      line.textContent = t("nip05.none");
      line.removeAttribute("title");
      line.removeAttribute("data-id");
      return;
    }
    const shown = id.startsWith("_@") ? id.slice(2) : id;
    const st = verify ? cachedNip05(pk, id) : null;
    const kind2 = st === "ok" ? "ok" : st === "unreachable" ? "unreachable" : st ? "bad" : "checking";
    line.className = verify ? `nip05-line n05-${kind2}` : "nip05-line";
    line.textContent = shown.length > 40 ? `${shown.slice(0, 40)}\u2026` : shown;
    if (!verify) {
      line.removeAttribute("title");
      return;
    }
    line.title = t(`nip05.${st ?? "checking"}`);
    if (!st && state.get("settings")?.loadMedia !== false && line.dataset.id !== id) {
      line.dataset.id = id;
      checkNip05(pk, id).then(() => {
        if (line.isConnected) paint();
      });
    }
  };
  line._paint = paint;
  paint();
  return line;
}
function authorBlock(pk, meta) {
  requestProfile(pk);
  const href = `#/profile/${npubEncode(pk)}`;
  const av = el("span", { class: "avatar avatar-note", "aria-hidden": "true" });
  const name = el("span", { class: "author-name" });
  const block = el(
    "div",
    { class: "author author-block", "data-pk": pk },
    el("a", { href, tabindex: "-1", "aria-hidden": "true", "aria-label": t("nav.profile"), class: "author-av" }, av),
    el("div", { class: "author-text" }, el("a", { class: "author-link", href }, name), meta)
  );
  block._fill = () => {
    const p = getCached(pk);
    name.textContent = p?.displayName || p?.name || shortNpub(pk);
    if (p?.picture && state.get("settings")?.loadMedia && !av.firstChild) {
      const img = nearImg(el("img", { src: p.picture, alt: "", width: 56, height: 56, loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" }));
      img.addEventListener("error", () => img.remove());
      av.append(img);
    }
  };
  block._fill();
  return block;
}
function fillMention(node) {
  const p = getCached(node.dataset.pk);
  node.textContent = `@${p?.displayName || p?.name || shortNpub(node.dataset.pk)}`;
}
function renderContent(text2, opts = {}) {
  return renderTokens(tokenizeContent(text2), opts);
}
var MAX_ARTICLE_CHARS = 2e5;
function mdInline(text2, depth = 0) {
  if (text2.length > 4e3) {
    const parts = [];
    for (let k = 0; k < text2.length; ) {
      let end = Math.min(k + 4e3, text2.length);
      if (end < text2.length) {
        const sp = text2.lastIndexOf(" ", end);
        if (sp > k + 2e3) end = sp + 1;
      }
      parts.push(...mdInline(text2.slice(k, end), depth));
      k = end;
    }
    return parts;
  }
  const out = [];
  const plain = (str) => {
    if (str) out.push(...renderContent(str));
  };
  const sub = (str) => depth < 3 ? mdInline(str, depth + 1) : [str];
  const rules = [
    { re: /`([^`\n]{1,500})`/g, make: (m) => el("code", {}, m[1]) },
    { re: /!\[([^\]\n]{0,300})\]\(\s{0,20}([^)\s]{1,500})(?:\s+"[^"\n]{0,200}")?\s{0,20}\)/g, make: (m) => {
      const url = safeHttps(m[2]);
      return url ? el("span", { class: "md-img" }, ...renderTokens([{ type: "link", url, label: m[1] || url, image: true }], { dims: mdDims })) : m[1] || "";
    } },
    { re: /\[([^\]\n]{1,300})\]\(\s{0,20}([^)\s]{1,500})(?:\s+"[^"\n]{0,200}")?\s{0,20}\)/g, make: (m) => {
      if (/^nostr:/i.test(m[2])) return el("span", {}, ...renderContent(m[2]));
      const url = safeHttps(m[2]);
      if (!url) return m[1];
      return el("a", { href: url, target: "_blank", rel: "noopener noreferrer nofollow ugc", class: "ext" }, ...sub(m[1]));
    } },
    { re: /\*\*([^\n]{1,500}?)\*\*|__([^\n]{1,500}?)__/g, make: (m) => el("strong", {}, ...sub(m[1] ?? m[2])) },
    { re: /~~([^\n]{1,500}?)~~/g, make: (m) => el("del", {}, ...sub(m[1])) },
    { re: /\*([^*\s][^*\n]{0,500}?)\*|_([^_\s][^_\n]{0,500}?)_/g, word: true, make: (m) => el("em", {}, ...sub(m[1] ?? m[2])) }
  ];
  const find = (rule, from) => {
    rule.re.lastIndex = from;
    for (let m = rule.re.exec(text2); m; m = rule.re.exec(text2)) {
      if (rule.word && m[2] != null) {
        const before = text2[m.index - 1], after = text2[m.index + m[0].length];
        if (before && /\w/.test(before) || after && /\w/.test(after)) {
          rule.re.lastIndex = m.index + 1;
          continue;
        }
      }
      return m;
    }
    return null;
  };
  const hits = rules.map(() => void 0);
  let pos = 0;
  while (pos < text2.length) {
    let best = null, bestRule = -1;
    rules.forEach((rule, r) => {
      if (hits[r] === void 0 || hits[r] && hits[r].index < pos) hits[r] = find(rule, pos);
      const h = hits[r];
      if (h && (!best || h.index < best.index)) {
        best = h;
        bestRule = r;
      }
    });
    if (!best) break;
    plain(text2.slice(pos, best.index));
    out.push(rules[bestRule].make(best));
    pos = best.index + best[0].length;
  }
  plain(text2.slice(pos));
  return out;
}
function mdBlocks(text2, depth = 0) {
  const lines = text2.replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  const LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
  let i = 0;
  const isBlockStart = (l) => /^\s{0,3}(#{1,6}\s|>|```|~~~)/.test(l) || /^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(l) || LIST.test(l);
  const parseList = (indent) => {
    const m0 = LIST.exec(lines[i]);
    const ordered = /\d/.test(m0[2]);
    const list = el(ordered ? "ol" : "ul", {});
    while (i < lines.length) {
      if (!lines[i].trim()) {
        let j = i;
        while (j < lines.length && !lines[j].trim()) j++;
        const nx = j < lines.length ? LIST.exec(lines[j]) : null;
        if (!nx || nx[1].length < indent) break;
        i = j;
      }
      const m = LIST.exec(lines[i]);
      if (!m || m[1].length < indent) break;
      if (m[1].length > indent) {
        const last = list.lastElementChild;
        if (!last || depth > 6) { i++; continue; }
        last.append(parseList(m[1].length));
        continue;
      }
      if (/\d/.test(m[2]) !== ordered) break;
      const li = el("li", {}, ...mdInline(m[3], 0));
      i++;
      while (i < lines.length && lines[i].trim() && !LIST.test(lines[i]) && /^\s+\S/.test(lines[i])) {
        li.append(" ", ...mdInline(lines[i].trim(), 0));
        i++;
      }
      list.append(li);
    }
    return list;
  };
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const fence = /^\s{0,3}(```|~~~)/.exec(line);
    if (fence) {
      i++;
      const buf = [];
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) buf.push(lines[i++]);
      i++;
      out.push(el("pre", {}, el("code", {}, buf.join("\n"))));
      continue;
    }
    const h = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      out.push(el(`h${Math.min(h[1].length + 1, 6)}`, { class: `md-h md-l${h[1].length}` }, ...mdInline(h[2])));
      i++;
      continue;
    }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push(el("hr", {}));
      i++;
      continue;
    }
    if (/^\s{0,3}>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) buf.push(lines[i++].replace(/^\s{0,3}>\s?/, ""));
      out.push(el("blockquote", {}, ...depth < 3 ? mdBlocks(buf.join("\n"), depth + 1) : [buf.join(" ")]));
      continue;
    }
    if (LIST.test(line)) {
      out.push(parseList(LIST.exec(line)[1].length));
      continue;
    }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) buf.push(lines[i++].trim());
    if (!buf.length) { buf.push(lines[i++].trim()); }
    out.push(el("p", {}, ...mdInline(buf.join(" "))));
  }
  return out;
}
var mdDims = null;
function renderMarkdown(text2, tags = null) {
  mdDims = imetaDims(tags);
  const cut = text2.length > MAX_ARTICLE_CHARS;
  const nodes = mdBlocks(cut ? text2.slice(0, MAX_ARTICLE_CHARS) : text2);
  if (cut) nodes.push(el("p", { class: "md-cut" }, t("article.truncated")));
  return nodes;
}
function renderTokens(tokens, { hideRefs = false, dims = null } = {}) {
  const media = !!state.get("settings")?.loadMedia;
  const nodes = tokens.map((tk) => {
    switch (tk.type) {
      case "link": {
        const a = el("a", { href: tk.url, target: "_blank", rel: "noopener noreferrer nofollow ugc", class: "ext" }, tk.label.length > 40 ? `${tk.label.slice(0, 40)}\u2026` : tk.label);
        if (!media || !(tk.video || tk.image)) return a;
        const kind2 = tk.video ? "video" : "image";
        if (!saveData()) return mediaBox(tk.url, kind2, a, dims?.get(tk.url) ?? null);
        const ask = el("button", { type: "button", class: "media-ask" }, t("media.ask"));
        ask.addEventListener("click", () => ask.replaceWith(mediaBox(tk.url, kind2, a, dims?.get(tk.url) ?? null)));
        return el("span", { class: "media-ask-wrap" }, ask, " ", a);
      }
      case "mention": {
        requestProfile(tk.pubkey);
        const a = el("a", { class: "mention", href: `#/profile/${npubEncode(tk.pubkey)}`, "data-pk": tk.pubkey });
        fillMention(a);
        return a;
      }
      case "note":
        return hideRefs ? null : el("a", { class: "note-ref", href: noteHref(tk.id) }, t("note.ref"));
      case "addr":
        return hideRefs ? null : t("note.ref");
      case "hashtag": {
        const b = el("button", { type: "button", class: "hashtag" }, `#${tk.raw ?? tk.tag}`);
        b.addEventListener("click", (e) => {
          e.stopPropagation();
          confirmTagFeed(tk.tag, b);
        });
        return b;
      }
      default:
        return tk.text;
    }
  });
  return nodes;
}
var normEmoji = (e) => e === "+" || e === "" || e === "\u2764\uFE0F" || e === "\u2665\uFE0F" ? "+" : e;
async function undoOwn(eventId, r, beforeDrop) {
  const signer = getSigner();
  if (!signer || !r?.id) return false;
  try {
    const res = await publishEvent(buildDeletion({ id: r.id, kind: r.kind ?? 7, pubkey: signer.pubkey }, signer.pubkey));
    if (!res.ok) {
      toast(t("react.undo.failed"), { error: true });
      return false;
    }
    deleteEvent(r.id);
    beforeDrop?.();
    dropStat(eventId, r.id);
    toast(t(r.kind === 7 ? "react.undone" : "repost.undone"), { kind: "ok" });
    return true;
  } catch (e) {
    toast(t(errorKey(e)), { error: true });
    return false;
  }
}
function actionItem({ name, label: label2, interactive, onClick, why = "" }) {
  const text2 = el("span", { class: "act-label" });
  const kids = [icon(name, 20), text2];
  const base = !interactive && why ? `${label2}, ${why}` : label2;
  const node = interactive ? el("button", { type: "button", class: `act act-${name}`, "aria-label": label2, title: label2 }, ...kids) : el("span", { class: `act act-${name} act-static`, title: base, role: "img", "aria-label": base }, ...kids);
  if (interactive) node.addEventListener("click", () => onClick(node));
  const setCount = (txt, spoken) => {
    const full = txt ? `${base}, ${spoken ?? txt}` : base;
    node.setAttribute("aria-label", full);
    node.title = full;
  };
  return { node, setCount, text: text2 };
}
function countRow(onOpen) {
  const cell = (key, clickable) => {
    const n = el("span", { class: "cn-n cn-zero" }, "0");
    const node2 = clickable ? el("button", { type: "button", class: "cn", "aria-haspopup": "dialog" }, n) : el("span", { class: "cn" }, n);
    if (clickable) node2.addEventListener("click", () => onOpen(key, node2));
    return { key, n, node: node2 };
  };
  const c = { replies: cell("replies", true), reposts: cell("reposts", true), quotes: cell("quotes", true), reactions: cell("reactions", true), zaps: cell("zaps", true) };
  const show = (cl, value, text2, spoken, unit = null) => {
    cl.n.replaceChildren(text2, ...unit ? [el("span", { class: "cn-unit" }, ` ${unit}`)] : []);
    cl.n.classList.toggle("cn-zero", !(value > 0));
    cl.node.setAttribute("aria-label", spoken ?? `${value} ${t(`note.stat.${cl.key}${value === 1 ? ".one" : ""}`)}`);
  };
  const node = el("div", { class: "note-counts" }, c.replies.node, c.reposts.node, c.quotes.node, c.reactions.node, c.zaps.node, el("span", { class: "cn cn-empty", "aria-hidden": "true" }));
  return { node, c, show };
}
function noteActions(ev, article, detail, via) {
  const signer = getSigner();
  const live2 = !!signer;
  const needSigner = live2 ? "" : t("note.act.signin");
  const msg = el("div", { class: "note-msg", role: "status" });
  let busy2 = false;
  const act = async (b, build, mark, doneKey) => {
    if (busy2) return;
    busy2 = true;
    b.disabled = true;
    msg.replaceChildren(t("lists.publishing"));
    try {
      const res = await publishEvent(build());
      showResult(msg, res, () => publishEvent(build()));
      if (res.ok) {
        mark?.(res);
        b.disabled = false;
      } else b.disabled = false;
    } catch (e) {
      msg.replaceChildren(el("span", { class: "status status-error" }, t(errorKey(e))));
      b.disabled = false;
    } finally {
      busy2 = false;
    }
  };
  let repliedHere = false;
  const reply = actionItem({ name: "reply", label: t("note.reply"), interactive: live2, why: needSigner, onClick: (b) => {
    Promise.resolve().then(() => (init_composedialog(), composedialog_exports)).then(({ openCompose: openCompose2 }) => openCompose2({ reply: ev, opener: b, onPublished: () => {
      bumpStat(ev.id, "replies");
      repliedHere = true;
      tag(reply, true, "note.replied");
    } }));
  } });
  const quote = actionItem({ name: "quote", label: t("note.quote"), interactive: live2, why: needSigner, onClick: (b) => quoteNote(ev, via, b) });
  const repost = actionItem({ name: "repost", label: t("note.repost"), interactive: live2, why: needSigner, onClick: (b) => act(
    b,
    () => buildRepost(ev),
    (res) => {
      done2.reposted.add(ev.id);
      bumpStat(ev.id, "reposts", res?.event);
    }
  ) });
  const like = actionItem({ name: "like", label: t("note.like"), interactive: live2, why: needSigner, onClick: (b) => openReactionPicker(b, (sym) => {
    const sent = /* @__PURE__ */ new Set([...data.reactors.filter((r) => r.from === me3).map((r) => normEmoji(r.emoji)), ...done2.emojis.get(ev.id) ?? []]);
    if (sent.has(normEmoji(sym))) {
      toast(t("react.already"), { kind: "warn" });
      return;
    }
    act(
      b,
      () => buildReaction(ev, sym),
      (res) => {
        done2.reacted.add(ev.id);
        if (!done2.emojis.has(ev.id)) done2.emojis.set(ev.id, /* @__PURE__ */ new Set());
        done2.emojis.get(ev.id).add(normEmoji(sym));
        bumpStat(ev.id, "reactions", res?.event);
        toast(t("react.done"), { kind: "ok" });
      }
    );
  }) });
  const zap = actionItem({ name: "zap", label: t("note.zap"), interactive: live2 && ev.pubkey !== signer?.pubkey, why: live2 ? t("note.act.self") : needSigner, onClick: async (node) => {
    if (await zapGate(ev.pubkey, node)) openZap({ recipient: ev.pubkey, event: ev, opener: node });
  } });
  if (zap.node.tagName === "BUTTON") bindZapState(zap.node, ev.pubkey);
  const row = el("div", { class: "note-actions" }, reply.node, repost.node, quote.node, like.node, zap.node);
  const me3 = signer?.pubkey;
  const tag = (item, on, key) => {
    if (!on) return;
    item.node.classList.add("act-on");
    const base = item.node.getAttribute("aria-label") || "";
    if (base.endsWith(t(key))) return;
    item.node.setAttribute("aria-label", `${base}, ${t(key)}`);
    item.node.title = `${base}, ${t(key)}`;
  };
  const lang2 = document.documentElement.lang || "fr";
  const data = { reactors: [], reposters: [], quoted: [], repliers: [], zaps: [] };
  let open3 = null;
  const stats3 = countRow((key, opener) => {
    open3 = { key, ...openStatsDialog(key, () => data, opener, { me: me3, undo: (r) => undoOwn(ev.id, r, () => {
      if (r.kind === 7) {
        if (!data.reactors.some((x) => x.from === me3 && x.id !== r.id)) done2.reacted.delete(ev.id);
        done2.emojis.get(ev.id)?.delete(normEmoji(r.emoji));
      } else if (!data.reposters.some((x) => x.from === me3 && x.id !== r.id)) done2.reposted.delete(ev.id);
    }) }) };
  });
  const fmt = (n) => n > 0 ? compact(n, lang2) : "0";
  const markOn = (item, on, doneLabel) => {
    item.node.classList.toggle("act-on", on);
    if (on) item.node.title = doneLabel;
  };
  markOn(like, done2.reacted.has(ev.id), t("note.liked"));
  markOn(repost, done2.reposted.has(ev.id), t("note.reposted"));
  watchStats(ev.id, (s) => {
    reply.setCount(compact(s.replies, lang2), String(s.replies));
    repost.setCount(compact(s.reposts, lang2), String(s.reposts));
    like.setCount(compact(s.reactions, lang2), String(s.reactions));
    markOn(like, s.reacted || done2.reacted.has(ev.id), t("note.liked"));
    markOn(repost, s.reposted || done2.reposted.has(ev.id), t("note.reposted"));
    Object.assign(data, { reactors: s.reactors, reposters: s.reposters, quoted: s.quoted, repliers: s.repliers });
    tag(reply, repliedHere || !!me3 && s.repliers.some((r) => r.from === me3), "note.replied");
    tag(quote, !!me3 && s.quoted.some((e) => e.pubkey === me3), "note.quoted");
    if (open3 && open3.key !== "zaps") open3.update();
    stats3.show(stats3.c.replies, s.replies, fmt(s.replies));
    stats3.show(stats3.c.reposts, s.reposts, fmt(s.reposts));
    stats3.show(stats3.c.quotes, s.quotes, fmt(s.quotes));
    stats3.show(stats3.c.reactions, s.reactions, fmt(s.reactions));
  });
  watchZaps(ev, ({ sats, count, list }) => {
    data.zaps = list ?? [];
    if (open3?.key === "zaps") open3.update();
    zap.setCount(count ? `${compact(sats, lang2)} sats` : "", t("zap.count", { n: count }));
    tag(zap, !!me3 && (list ?? []).some((z) => z.from === me3), "note.zapped");
    stats3.show(stats3.c.zaps, sats, fmt(sats), `${sats} ${t("zap.unit")}`, t("zap.unit"));
  });
  if (signer) {
    const fav = actionItem({ name: "bookmark", label: t("bookmark.add"), interactive: true, onClick: async (b) => {
      if (busy2) return;
      busy2 = true;
      b.disabled = true;
      msg.replaceChildren(t("lists.publishing"));
      const target2 = !isBookmarked(ev.id);
      try {
        const res = await setBookmark(ev.id, target2);
        if (res.ok) msg.replaceChildren();
        else msg.replaceChildren(el("span", { class: "status status-error" }, t("lists.publish.failed", { ok: res.ok, total: res.total })));
      } catch (e) {
        msg.replaceChildren(el("span", { class: "status status-error" }, t(e?.message === "NOT_LOADED" ? "bookmark.notLoaded" : "compose.err.generic")));
      } finally {
        busy2 = false;
        b.disabled = false;
        paintFav();
      }
    } });
    const paintFav = () => {
      const on = isBookmarked(ev.id);
      fav.node.classList.toggle("act-on", on);
      fav.node.setAttribute("aria-pressed", on ? "true" : "false");
      const label2 = t(on ? "bookmark.remove" : "bookmark.add");
      fav.node.setAttribute("aria-label", label2);
      fav.node.title = label2;
    };
    paintFav();
    const stop = state.on("bookmarks", () => {
      if (fav.node.isConnected) paintFav();
      else stop();
    });
    row.append(fav.node);
  }
  return [stats3.node, row, msg];
}
function quoteThumb(first, extra) {
  const live = !!state.get("settings")?.loadMedia && !saveData();
  const box2 = el("span", { class: "quote-thumb", "aria-hidden": "true" });
  const ph = (name) => box2.replaceChildren(icon(name, 24));
  if (!live) ph("image");
  else if (first.video) {
    box2.classList.add("quote-thumb-video");
    ph("play");
  } else {
    const img = el("img", { src: first.url, alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" });
    img.addEventListener("error", () => ph("image"), { once: true });
    box2.append(img);
  }
  if (extra > 0) box2.append(el("span", { class: "quote-thumb-more" }, `+${extra}`));
  return box2;
}
function quoteCard(ev, { bare = false } = {}) {
  const tokens = tokenizeContent(String(ev.content ?? "").slice(0, 1500));
  const isMedia = (tk) => tk.type === "link" && (tk.image || tk.video);
  const medias = tokens.filter(isMedia);
  const text2 = el("span", { class: "quote-text" }, ...renderTokens(tokens.filter((tk) => !isMedia(tk)), { hideRefs: true }));
  return el(
    "a",
    { class: bare ? "quote-card quote-bare" : "quote-card", href: noteHref(ev.id) },
    bare ? null : authorBlockSmall(ev.pubkey, ev.created_at),
    medias.length ? el("span", { class: "quote-body" }, quoteThumb(medias[0], medias.length - 1), text2) : text2,
    bare ? el("time", { class: "quote-time quote-age", datetime: new Date(ev.created_at * 1e3).toISOString() }, icon("clock", 12), agoLabel(ev.created_at)) : null
  );
}
function quoteSlot(ref) {
  const slot = el("div", { class: "quote-slot" }, el("p", { class: "hint" }, t("note.quote.loading")));
  fetchRef(ref).then((ev) => {
    if (!slot.isConnected) return;
    if (!ev || isMuted(ev)) {
      slot.replaceChildren(el("a", { class: "note-ref", href: ref.id ? noteHref(ref.id) : "#/feed" }, t("note.ref")));
      return;
    }
    if (ev.kind === ARTICLE_KIND) {
      slot.replaceChildren(...articleCard(ev, false));
      updateAuthors(slot);
      return;
    }
    slot.replaceChildren(quoteCard(ev));
    updateAuthors(slot);
  });
  return el("div", { class: "quotes" }, slot);
}
function renderBody(text2, tags = null, { links = true } = {}) {
  const dims = imetaDims(tags);
  const tokens = tokenizeContent(text2);
  const cards = new Map(quoteRefs(tokens).map((r) => [r.id ?? `${r.kind}:${r.pubkey}:${r.identifier}`, r]));
  const keyOf = (tk) => tk.type === "note" ? tk.id : `${tk.kind}:${tk.pubkey}:${tk.identifier}`;
  const previewUrls = new Set(links && previewsEnabled() ? previewLinkUrls(tokens) : []);
  const out = [];
  let inline = [];
  const flush4 = () => {
    const paras = [[]];
    for (const n of inline) {
      if (typeof n !== "string") {
        paras[paras.length - 1].push(n);
        continue;
      }
      n.split(/\r?\n[ \t]*\r?\n\s*/).forEach((part, i) => {
        if (i > 0) paras.push([]);
        if (part) paras[paras.length - 1].push(part);
      });
    }
    for (const nodes of paras) {
      if (typeof nodes[0] === "string") nodes[0] = nodes[0].replace(/^\s+/, "");
      const last = nodes.length - 1;
      if (last >= 0 && typeof nodes[last] === "string") nodes[last] = nodes[last].replace(/\s+$/, "");
      if (nodes.some((n) => n !== "" && n != null)) out.push(el("p", { class: "note-text" }, ...nodes));
    }
    inline = [];
  };
  const media = !!state.get("settings")?.loadMedia;
  const shown = /* @__PURE__ */ new Set();
  for (const tk of tokens) {
    if ((tk.type === "note" || tk.type === "addr") && cards.has(keyOf(tk))) {
      const k = keyOf(tk);
      if (shown.has(k)) continue;
      shown.add(k);
      flush4();
      out.push(quoteSlot(cards.get(k)));
    } else if (tk.type === "link" && (tk.image || tk.video) && media) {
      flush4();
      out.push(...renderTokens([tk], { dims }));
    } else {
      inline.push(...renderTokens([tk], { hideRefs: false, dims }));
      if (tk.type === "link" && !tk.image && !tk.video && previewUrls.delete(tk.url)) {
        flush4();
        out.push(linkCard(tk.url));
      }
    }
  }
  flush4();
  return out.filter(Boolean);
}
function authorBlockSmall(pk, createdAt) {
  requestProfile(pk);
  const av = el("span", { class: "avatar avatar-quote", "aria-hidden": "true", "data-av": pk });
  fillAvatar(av);
  const time2 = el("time", { class: "quote-time", datetime: new Date(createdAt * 1e3).toISOString() }, icon("clock", 12), agoLabel(createdAt));
  return el("span", { class: "quote-head" }, av, el("span", { class: "quote-who" }, el("strong", { class: "who", "data-pk": pk }, shortNpub(pk)), time2));
}
function contextLine(ev, repostedBy, detail, repostedAt = null) {
  const line = (iconName, pk, label2, ts) => {
    const ago = ts ? agoLabel(ts) : "";
    return el(
      "p",
      { class: "note-context" },
      icon(iconName, 20),
      profilePill(pk, `#/profile/${npubEncode(pk)}`),
      el("span", { class: "sr-only" }, ago ? `${label2}, ${ago}` : label2),
      ago ? el("span", { class: "ctx-age", "aria-hidden": "true" }, icon("clock", 12), ago) : null
    );
  };
  if (repostedBy) return line("repost", repostedBy, t("note.reposted"), repostedAt);
  const r = !detail && replyInfo(ev);
  if (!r) return null;
  return line("reply", ev.pubkey, t("note.replyTo"), ev.created_at);
}
function searchSummary(results, responded, total) {
  const res = results === 0 ? t("search.res.none") : results === 1 ? t("search.res.one") : t("search.res.many", { n: results });
  const one = total === 1 ? "1" : "";
  const rel = responded === 0 ? t(`search.relays.none${one}`) : t(responded === 1 ? `search.relays.one${one}` : "search.relays.many", { ok: responded, total });
  return `${res} \u00b7 ${rel}`;
}
function linkCard(url) {
  const slot = el("div", { class: "link-card-slot" });
  getPreview(url).then((p) => {
    if (!p) return;   // sans test de connexion : une carte préparée hors de la page (favoris) garde son aperçu
    const body = el(
      "div",
      { class: "lc-body" },
      p.title ? el("strong", { class: "lc-title" }, p.title) : null,
      p.description ? el("span", { class: "lc-desc" }, p.description) : null,
      p.host ? el("span", { class: "lc-host" }, p.host) : null
    );
    const holder = () => el("div", { class: "lc-ph", "aria-hidden": "true" }, icon("link", 36));
    let img = holder();
    if (p.image) {
      img = nearImg(el("img", { class: "lc-img", src: p.image, alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" }));
      img.addEventListener("error", () => img.replaceWith(holder()));
    }
    const card = el("a", { class: "link-card", href: url, target: "_blank", rel: "noopener noreferrer nofollow ugc", "aria-label": `${t("link.preview")} : ${p.title || p.host}` }, img, body);
    const more = el("button", { type: "button", class: "note-more link-more", "aria-haspopup": "dialog", "aria-label": t("link.more"), title: t("link.more") }, icon("more", 18));
    more.addEventListener("click", () => openLinkMenu(url, more));
    const box2 = el("div", { class: "link-card-box" }, card, more);
    slot.append(box2);
  });
  return slot;
}
function topicTags(tags, plain = false) {
  const tag = (name) => {
    if (plain) return el("span", { class: "hashtag article-tag" }, `#${name}`);
    const b = el("button", { type: "button", class: "hashtag article-tag" }, `#${name}`);
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      confirmTagFeed(name, b);
    });
    return b;
  };
  const box2 = el("div", { class: "article-tags" });
  const add = (names) => names.forEach((n) => box2.append(tag(n), " "));
  add(tags.slice(0, TAGS_SHOWN));
  if (tags.length > TAGS_SHOWN) {
    const rest = tags.slice(TAGS_SHOWN);
    if (plain) {
      box2.append(el("span", { class: "article-tag article-tag-more" }, `+${rest.length}`));
      return box2;
    }
    const more = el("button", { type: "button", class: "article-tag article-tag-more" }, `+${rest.length}`);
    more.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      more.remove();
      add(rest);
    });
    box2.append(more);
  }
  return box2;
}
function articleCard(ev, detail, asNote = false) {
  const m = articleMeta(ev);
  const media = state.get("settings")?.loadMedia !== false;
  const ph = () => el("div", { class: "article-ph", "aria-hidden": "true" }, icon("article", 48));
  let img = null;
  if (m.image && media) {
    const dim = imetaDims(ev.tags).get(m.image);
    if (detail) img = mediaBox(m.image, "image", ph(), dim ?? null);
    else {
      img = el("img", { class: "note-img", src: m.image, alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer", ...dim ? { width: dim.w, height: dim.h } : {} });
      img.addEventListener("error", () => img.replaceWith(ph()));
    }
  }
  const lang2 = document.documentElement.lang || "fr";
  const date = new Intl.DateTimeFormat(lang2 === "en" ? "en-US" : "fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(m.published * 1e3));
  const n = readMinutes(ev.content);
  const byRow = asNote ? null : el("div", { class: "article-by" }, icon("article", 16), el("span", {}, t("article.by")), profilePill(ev.pubkey));
  const title = m.title ? el("strong", { class: "lc-title lc-title-big" }, m.title) : null;
  const metaLine = el("span", { class: "article-meta" }, icon("article", 16), t(n === 1 ? "article.meta_one" : "article.meta_other", { date, n }));
  const open2 = !!(detail && asNote);
  const main2 = el("div", { class: "article-main" }, byRow, title, metaLine, img ?? ph(), m.summary && !open2 ? el("span", { class: "article-sum" }, m.summary) : null);
  const card = el("div", { class: `link-card article-card ${asNote ? "article-note" : "article-quote"}${open2 ? " article-open" : ""}` }, main2, m.tags.length && !open2 ? topicTags(m.tags, !detail) : null);
  if (!detail) {
    const go = () => {
      location.hash = noteHref(ev.id);
    };
    card.setAttribute("role", "link");
    card.tabIndex = 0;
    if (m.title) card.setAttribute("aria-label", m.title);
    card.addEventListener("click", (e) => {
      if (e.defaultPrevented || e.button) return;
      e.preventDefault();
      go();
    });
    card.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      go();
    });
    return asNote ? [card] : [el("div", { class: "link-card-box" }, card)];
  }
  const parts = [];
  if (m.summary) parts.push(el("div", { class: "article-lead" }, el("p", {}, m.summary)), el("hr", {}));
  parts.push(...renderMarkdown(ev.content, ev.tags));
  if (m.tags.length) parts.push(el("hr", { class: "article-end" }), topicTags(m.tags));
  return [card, el("div", { class: "article-body" }, ...parts)];
}
function agoLabel(ts) {
  const now2 = t("time.now"), v = fullAgo(ts, void 0, now2);
  return v === now2 ? v : t("time.ago", { t: v });
}
function replyChain(ev, r, opts) {
  const slot = el("div", { class: "chain-slot" });
  const card = buildNoteCard(ev, { ...opts, context: false });
  const box2 = el("div", { class: "note-chain" }, contextLine(ev, null, false), slot, card);
  const show = (parent) => {
    const row = buildNoteCard(parent, { nested: { row: true } });
    row.classList.add("link-next");
    slot.replaceChildren(row);
    card.classList.add("link-prev");
    updateAuthors(box2);
  };
  const placeholder = (title, text2, action) => {
    const row = el(
      "article",
      { class: "note note-row link-next note-missing" },
      el("div", { class: "note-head" }, el("div", { class: "author author-block" }, el("span", { class: "author-av" }, el("span", { class: "avatar avatar-note", "aria-hidden": "true" })), el("div", { class: "author-text" }, el("span", { class: "author-link" }, el("span", { class: "author-name" }, title))))),
      el("div", { class: "note-content" }, el("div", { class: "note-body" }, text2, action ? el("p", {}, action) : null))
    );
    slot.replaceChildren(row);
    card.classList.add("link-prev");
  };
  const missing = () => {
    const text2 = el("p", {}, t("note.missing.text"));
    const retry = el("button", { type: "button", class: "btn btn-small missing-retry" }, t("note.missing.retry"));
    retry.addEventListener("click", () => {
      retry.disabled = true;
      retry.textContent = t("note.missing.busy");
      fetchRef({ id: r.parentId, hints: parentHint(ev, r.parentId), author: r.parentAuthor, via: ev.id, replier: ev.pubkey, force: true }).then((parent) => {
        if (parent && parent.kind === 1 && !isMuted(parent)) return show(parent);
        if (parent) return settle(parent);
        text2.textContent = t("note.missing.still");
        retry.disabled = false;
        retry.textContent = t("note.missing.retry");
      });
    });
    placeholder(t("note.missing.title"), text2, retry);
  };
  const settle = (parent) => {
    if (parent.kind !== 1) {
      const poll = parent.kind === 1068 || parent.kind === 6969;
      return placeholder(t(poll ? "note.unsupported.poll" : "note.unsupported.title"), el("p", {}, t("note.unsupported.text")));
    }
    const reason2 = isMuted(parent);
    if (reason2) {
      const reveal = el("button", { type: "button", class: "btn btn-small missing-retry" }, t("mute.show"));
      reveal.addEventListener("click", () => show(parent));
      return placeholder(t(reason2 === "pubkey" ? "note.muted.account" : "note.muted.note"), el("p", {}, t(`mute.hidden.${reason2}`)), reveal);
    }
    show(parent);
  };
  fetchRef({ id: r.parentId, hints: parentHint(ev, r.parentId), author: r.parentAuthor, via: ev.id }).then((parent) => {
    if (!parent) return missing();
    settle(parent);
  });
  return box2;
}
function noteCard(ev, opts = {}) {
  const reason2 = opts.force ? null : isMuted(ev);
  if (!reason2) {
    const r = opts.parent && !opts.repostedBy && !opts.detail && ev.kind === 1 ? replyInfo(ev) : null;
    return r ? replyChain(ev, r, opts) : buildNoteCard(ev, opts);
  }
  const box2 = el("article", { class: "note note-muted" });
  const show = el("button", { type: "button", class: "btn btn-small" }, t("mute.show"));
  show.addEventListener("click", () => box2.replaceWith(buildNoteCard(ev, opts)));
  box2.append(el("p", { class: "hint" }, t(`mute.hidden.${reason2}`), " ", show));
  return box2;
}
function previewActions() {
  const stats3 = countRow(() => {
  });
  for (const key of ["replies", "reposts", "quotes", "reactions"]) stats3.show(stats3.c[key], 0, "0");
  stats3.show(stats3.c.zaps, 0, "0", `0 ${t("zap.unit")}`, t("zap.unit"));
  const names = ["reply", "repost", "quote", "like", "zap"];
  if (getSigner()) names.push("bookmark");
  const bar = el("div", { class: "note-actions" }, ...names.map((name) => actionItem({ name, label: t(name === "bookmark" ? "bookmark.add" : `note.${name}`), interactive: true, onClick: () => {
  } }).node));
  return [stats3.node, bar];
}
function buildNoteCard(ev, { via, author = true, detail = false, repostedBy = null, repostedAt = null, nested, actions: withActions = true, context = true, preview: preview2 = false } = {}) {
  const row = !!nested?.row;
  const indent = row;
  const moreBtn = preview2 ? null : el("button", { type: "button", class: "note-more", "aria-haspopup": "dialog", "aria-label": t("menu.note.more"), title: t("menu.note.more") }, icon("more", 20));
  const text2 = ev.content;
  const client = clientName(ev);
  const meta = el(
    "p",
    { class: "note-meta" },
    el("time", { class: "note-time", datetime: new Date(ev.created_at * 1e3).toISOString() }, icon("clock", 13), agoLabel(ev.created_at)),
    client ? el("span", { class: "note-client" }, ` ${t("note.via", { client })}`) : null
  );
  const body = [el("div", { class: "note-body" }, ...ev.kind === ARTICLE_KIND ? articleCard(ev, detail, true) : renderBody(text2, ev.tags, { links: !preview2 }))];
  const article = el(
    "article",
    { class: ["note", detail ? "note-detail" : "", row ? "note-row" : ""].filter(Boolean).join(" ") },
    context && !preview2 ? contextLine(ev, repostedBy, detail || row, repostedAt) : null,
    el("div", { class: "note-head" }, author ? authorBlock(ev.pubkey, meta) : el("span"), moreBtn),
    author ? null : meta,
    ...indent ? [el("div", { class: "note-content" }, ...body)] : body
  );
  moreBtn?.addEventListener("click", () => openNoteMenu(ev, {
    via,
    opener: moreBtn,
    onHidden: (key) => article.replaceChildren(el("p", { class: "hint" }, t(key))),
    onDeleted: () => {
      article.classList.add("note-deleted");
      article.replaceChildren(el("p", { class: "hint" }, t("note.deleted")));
    }
  }));
  if (!preview2 && !detail) {
    article.classList.add("note-tap");
    article.addEventListener("click", (e) => {
      if (e.defaultPrevented || e.button) return;
      if (e.target.closest?.(TAP_IGNORE)) return;
      if (String(globalThis.getSelection?.() ?? "")) return;
      location.hash = noteHref(ev.id);
    });
  }
  if (withActions && !row) article.append(...(preview2 ? previewActions() : noteActions(ev, article, detail, via)).filter(Boolean));
  return article;
}
var updateAuthors, done2, TAGS_SHOWN, TAP_IGNORE;
var init_note = __esm({
  "js/ui/note.js"() {
    init_i18n();
    init_state();
    init_nip19();
    init_profiles();
    init_profile();
    init_auth();
    init_content();
    init_noteinfo();
    init_embed();
    init_compose();
    init_publish();
    init_common();
    init_pill();
    init_nip05check();
    init_composer();
    init_zap2();
    init_zap();
    init_stats2();
    init_bookmarks2();
    init_stats();
    init_icons();
    init_statsdialog();
    init_notemenu();
    init_media();
    init_netinfo();
    init_reactpicker();
    init_toast();
    init_tagfeed();
    init_mute2();
    init_linkpreview2();
    init_linkpreview();
    init_article();
    updateAuthors = (root) => {
      root.querySelectorAll(".author[data-pk]").forEach((n) => n._fill ? n._fill() : fillAuthor(n));
      root.querySelectorAll(".avatar[data-av]").forEach(fillAvatar);
      root.querySelectorAll(".mention[data-pk]").forEach(fillMention);
      root.querySelectorAll(".who[data-pk]").forEach((n) => {
        const p = getCached(n.dataset.pk);
        n.textContent = p?.displayName || p?.name || shortNpub(n.dataset.pk);
      });
    };
    done2 = { reacted: /* @__PURE__ */ new Set(), reposted: /* @__PURE__ */ new Set(), emojis: /* @__PURE__ */ new Map() };
    TAGS_SHOWN = 20;
    TAP_IGNORE = "a, button, input, textarea, select, label, summary, details, img, video, audio, iframe, [role=button], .note-actions, .quote-card, .link-card";
  }
});

// js/relays/outbox.js
async function planFor(authors, { mine = [] } = {}) {
  const writes = /* @__PURE__ */ new Map();
  const missing = [];
  await Promise.all(authors.map(async (pk) => {
    const ev = await getReplaceable(10002, pk);
    if (ev) writes.set(pk, writeRelaysOf(ev));
    else missing.push(pk);
  }));
  if (missing.length) {
    const best = /* @__PURE__ */ new Map();
    const subs = [];
    let allIn = null;
    const covered = new Promise((resolve) => {
      allIn = resolve;
    });
    const take2 = async (ev, viaIndex) => {
      if (ev.kind !== 10002 || !missing.includes(ev.pubkey)) return;
      const cur = best.get(ev.pubkey);
      if (cur && cur.created_at >= ev.created_at) return;
      if (viaIndex && !await verifyEvent(ev).catch(() => false)) return;
      best.set(ev.pubkey, ev);
      if (best.size >= missing.length) allIn();
    };
    let indexOk = false;
    const fromIndex = indexLookup.lookupEvents(chunkAuthors(missing.slice(0, MAX_FETCH), FETCH_CHUNK).map((c) => ({ kinds: [10002], authors: c, limit: c.length * 2 }))).then(async (evs) => {
      await Promise.all(evs.map((ev) => take2(ev, true)));
      indexOk = true;
    }).catch(() => {
    });
    const fromPool = Promise.all(chunkAuthors(missing.slice(0, MAX_FETCH), FETCH_CHUNK).map((authorsChunk) => new Promise((resolve) => {
      subs.push(pool.subscribe([{ kinds: [10002], authors: authorsChunk, limit: authorsChunk.length * 2 }], {
        closeOnEose: true,
        maxEvents: 600,
        oneose: resolve,
        onevent: (ev) => take2(ev, false)
      }));
    })));
    const wait2 = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    await Promise.race([covered, fromIndex, wait2(2500)]);
    if (!indexOk && best.size < missing.length) await Promise.race([covered, fromPool, wait2(1500)]);
    subs.forEach((sub5) => sub5.close());
    for (const [pk, ev] of best) {
      writes.set(pk, writeRelaysOf(ev));
      putEvent(ev);
    }
  }
  return planOutbox(authors, writes, { mine });
}
var FETCH_CHUNK, MAX_FETCH, FETCH_TIMEOUT_MS;
var init_outbox2 = __esm({
  "js/relays/outbox.js"() {
    init_pool();
    init_db();
    init_outbox();
    FETCH_CHUNK = 100;
    MAX_FETCH = 1e3;
    FETCH_TIMEOUT_MS = 6e3;
  }
});

// js/ui/autoload.js
function autoLoad(button, { load, count, margin = 1500 }) {
  const sentinel = el("div", { class: "auto-sentinel", "aria-hidden": "true" });
  const endNote = el("p", { class: "feed-end", hidden: true }, t("feed.end"));
  const supported = typeof IntersectionObserver === "function";
  let io = null, before = null, ended = false;
  let timer4 = null;
  const check2 = () => {
    clearTimeout(timer4);
    timer4 = setTimeout(() => {
      if (io) {
        io.unobserve(sentinel);
        io.observe(sentinel);
      }
    }, 350);
  };
  const fire = (entries) => {
    if (ended || button.disabled || document.hidden || count() === 0 || !entries.some((e) => e.isIntersecting)) return;
    before = count();
    load();
  };
  if (supported) {
    io = new IntersectionObserver(fire, { root: scroller(), rootMargin: `0px 0px ${margin}px 0px` });
    io.observe(sentinel);
  }
  const onVisible = () => {
    if (!document.hidden) check2();
  };
  document.addEventListener("visibilitychange", onVisible);
  return {
    sentinel,
    endNote,
    // des notes sont affichées : le bouton n'apparaît que sans observateur
    shown() {
      if (!supported && !ended) button.hidden = false;
    },
    // une page vient de répondre : aucune note de plus = fin du flux
    settled() {
      if (before !== null && count() === before) {
        ended = true;
        endNote.hidden = false;
        button.hidden = true;
      }
      before = null;
      check2();
    },
    cancel() {
      before = null;
    },
    // demande abandonnée (rien à interroger pour l'instant)
    reset() {
      ended = false;
      before = null;
      endNote.hidden = true;
      check2();
    },
    // rechargement complet
    destroy() {
      clearTimeout(timer4);
      io?.disconnect();
      document.removeEventListener("visibilitychange", onVisible);
    }
  };
}
var init_autoload = __esm({
  "js/ui/autoload.js"() {
    init_i18n();
    init_common();
  }
});

// js/ui/prefetch.js
function createPrefetch() {
  const stash = el("div", { class: "feed-stash", "aria-hidden": "true", inert: "" });
  const received = /* @__PURE__ */ new Map();
  const cardReady = (ev, card) => !!getCached(ev.pubkey) && [...card.querySelectorAll("img")].every((i) => i.complete);
  const warm = () => stash.querySelectorAll("img").forEach((i) => {
    if (i.loading !== "eager") {
      i.loading = "eager";
      i.decode?.().catch(() => {
      });
    }
  });
  return {
    stash,
    receive: (key) => received.set(key, Date.now()),
    // note reçue en direct
    drop: (key) => received.delete(key),
    // note écartée : rien à attendre
    live: (key) => received.has(key),
    // en attente d'être insérée
    get waiting() {
      return received.size;
    },
    // La note peut-elle s'insérer ? Oui quand elle est prête ou après SETTLE_MS ; elle cesse alors d'être suivie.
    ready(key, ev, card) {
      const t0 = received.get(key);
      if (t0 === void 0) return true;
      if (Date.now() - t0 < SETTLE_MS && !cardReady(ev, card)) return false;
      received.delete(key);
      return true;
    },
    stage(card) {
      if (!card.isConnected) stash.append(card);
    },
    // carte construite à l'avance, gardée hors écran
    release(card) {
      if (card.parentNode === stash) card.remove();
    },
    // carte devenue inutile
    refresh() {
      updateAuthors(stash);
      warm();
    }
    // noms, avatars et images de la réserve
  };
}
var SETTLE_MS;
var init_prefetch = __esm({
  "js/ui/prefetch.js"() {
    init_profiles();
    init_common();
    init_note();
    SETTLE_MS = 600;
  }
});

// js/nav.js
var moves, noteNavigation, hasInAppHistory;
var init_nav = __esm({
  "js/nav.js"() {
    moves = 0;
    noteNavigation = () => {
      moves += 1;
    };
    hasInAppHistory = () => moves > 0;
  }
});

// js/ui/backbutton.js
function backNodes(fallback) {
  const back = el("button", { type: "button", class: "page-back" }, icon("back", 16), el("span", {}, t("page.back")));
  back.addEventListener("click", () => {
    if (!hasInAppHistory()) {
      location.hash = fallback;
      return;
    }
    const before = location.hash;
    history.back();
    setTimeout(() => {
      if (location.hash === before) location.hash = fallback;
    }, 250);
  });
  return [back, el("div", { class: "page-gap", "aria-hidden": "true" })];
}
var init_backbutton = __esm({
  "js/ui/backbutton.js"() {
    init_i18n();
    init_common();
    init_icons();
    init_nav();
  }
});

// js/ui/feed.js
function renderFeed(main2, params = []) {
  const session = state.get("session");
  const relayMode = params[0] === "relay";
  const relayUrl = relayMode ? normalizeRelayUrl(params[1] ?? "") : null;
  const tagMode = params[0] === "tag";
  const tag = tagMode ? String(params[1] ?? "").toLowerCase() : "";
  const tagValid = tagMode && /^[\p{L}\p{N}_]{1,100}$/u.test(tag);
  const following = !!session && params[0] !== "global" && !relayMode && !tagMode;
  let tagUrls2 = [];
  const notes = /* @__PURE__ */ new Map();
  const via = /* @__PURE__ */ new Map();
  const pre = createPrefetch();
  const subs = [];
  let alive = true, got = false, drawTimer = null;
  let oldest = Infinity;
  let groups = [], cursor = [], authorSet = null, planToken = 0, mineUrls = /* @__PURE__ */ new Set();
  let contacts = null, followCount = 0, contactsDone = false, contactsSub = null;
  let ready = false, mark = Infinity, lastPoll = 0;
  let shownLimit = CHUNK, eligible = 0, gate = false, gateTimer = null;
  let firstPending = 0, planDone = false, netGot = false, gateExtended = false;
  const gateCap = () => {
    if (netGot || gateExtended || typeof navigator !== "undefined" && navigator.onLine === false) openGate();
    else {
      gateExtended = true;
      gateTimer = setTimeout(openGate, GATE_MS);
    }
  };
  const tryOpen = () => {
    if (planDone && firstPending <= 0) openGate();
  };
  const holder = el("div");
  const list = el("div", { class: "notes" });
  const reload = el("button", { type: "button", class: "btn", "data-refresh": "", hidden: true }, t("feed.refresh"));
  const pill2 = el("button", { type: "button", class: "new-notes", hidden: true });
  const more = el("button", { type: "button", class: "btn" }, t("feed.more"));
  more.hidden = true;
  const auto = autoLoad(more, { load: () => loadMore(), count: () => notes.size + reposts.size, margin: saveData() ? 0 : 1500 });
  const extra = [];
  const articles = /* @__PURE__ */ new Map();
  const reposts = /* @__PURE__ */ new Map();
  if (!session) extra.push(el("p", {}, el("a", { class: "btn", href: "#/login" }, t("login.cta"))));
  if (relayMode || tagMode) {
    const heading = pageTitle(tagMode ? "feed.tag.title" : "feed.relay.title");
    main2.replaceChildren(heading, ...backNodes("#/feed/global"), reload, pill2, holder, list, pre.stash, auto.sentinel, auto.endNote, more);
    if (tagMode ? !tagValid : !relayUrl) {
      holder.replaceChildren(stateBlock("error", tagMode ? "feed.tag.invalid" : "feed.relay.invalid"));
      return void 0;
    }
    const label2 = tagMode ? `#${tag}` : relayUrl.replace(/^wss:\/\//, "");
    const bar = document.querySelector(".topbar-title");
    if (bar) bar.textContent = label2;
    heading.textContent = label2;
    document.title = APP_TITLE;
  } else {
    main2.replaceChildren(
      pageTitle("nav.feed"),
      ...session ? [] : [el("p", {}, t("feed.global"))],
      reload,
      pill2,
      holder,
      list,
      pre.stash,
      auto.sentinel,
      auto.endNote,
      more,
      ...extra
    );
    if (session) {
      list.classList.add("notes-top");
      mountFeedSwitcher(FEEDS(), following ? "following" : "global");
    }
  }
  const globalSub = (filter, handlers) => {
    const f = tagMode ? { ...filter, "#t": [tag] } : filter;
    const targets3 = tagMode ? tagUrls2 : relayUrl ? [relayUrl] : null;
    return pool.subscribe([f], { closeOnEose: true, ...targets3 ? { relayFilters: new Map(targets3.map((u) => [u, [f]])) } : {}, ...handlers });
  };
  const setHolder = (kind2, key) => holder.replaceChildren(...kind2 ? [screenBlock(kind2, key)] : []);
  const cards = /* @__PURE__ */ new Map();
  const scheduleDraw = () => {
    drawTimer ||= setTimeout(draw, 150);
  };
  function openGate() {
    if (gate) return;
    gate = true;
    clearTimeout(gateTimer);
    clearTimeout(drawTimer);
    draw();
    markFirstPaint();
  }
  const unrevealed = () => eligible - Math.min(shownLimit, MAX_SHOWN2);
  function loadMore() {
    if (unrevealed() > 0 && shownLimit < MAX_SHOWN2) {
      shownLimit += CHUNK;
      clearTimeout(drawTimer);
      draw();
      if (unrevealed() < LOW_BUFFER) fetchPage(false);
      else auto.reset();
      return;
    }
    fetchPage(false);
  }
  function draw() {
    drawTimer = null;
    if (!alive || !gate) return;
    const all = [...notes.values()].map((ev) => ({ ev, at: ev.created_at, by: null, key: ev.id }));
    reposts.forEach((r, key) => {
      if (r) all.push({ ...r, key });
    });
    const build = (e) => {
      let card = cards.get(e.key);
      if (!card) {
        card = noteCard(e.ev, { via: via.get(e.ev.id), repostedBy: e.by, repostedAt: e.at, parent: true });
        cards.set(e.key, card);
      }
      return card;
    };
    const entries = [], held = [];
    let pending6 = 0;
    for (const e of all) {
      if (e.at > mark) {
        held.push(e);
        continue;
      }
      if (pre.live(e.key) && !pre.ready(e.key, e.ev, build(e))) {
        pending6++;
        continue;
      }
      entries.push(e);
    }
    pill2.hidden = held.length === 0;
    if (held.length) pill2.textContent = t(held.length === 1 ? "feed.newOne" : "feed.newMany", { n: held.length >= NEW_CAP ? `${NEW_CAP}+` : String(held.length) });
    entries.sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1));
    eligible = entries.length;
    const shown = entries.slice(0, Math.min(shownLimit, MAX_SHOWN2));
    if (shown.length) setHolder(null);
    const nodes = [];
    let budget = SLICE, leftover = false;
    for (const e of shown) {
      const have = cards.get(e.key);
      if (have) nodes.push(have);
      else if (budget > 0) {
        budget--;
        nodes.push(build(e));
      } else leftover = true;
    }
    const waiting2 = [...held, ...all.filter((e) => e.at <= mark && pre.live(e.key))];
    const keep = new Set(shown.map((e) => e.key));
    waiting2.forEach((e) => {
      keep.add(e.key);
      pre.stage(build(e));
    });
    for (const [k, card] of cards) if (!keep.has(k)) {
      cards.delete(k);
      pre.release(card);
    }
    reconcile(list, nodes);
    updateAuthors(list);
    pre.refresh();
    if (leftover) drawTimer ||= setTimeout(draw, 16);
    else if (pending6) scheduleDraw();
  }
  const addLive = (ev, relay) => {
    const fresh = !notes.has(ev.id) && !reposts.has(ev.id);
    if (fresh) pre.receive(ev.id);
    const r = add(ev, relay);
    if (fresh && !notes.has(ev.id) && !reposts.has(ev.id)) pre.drop(ev.id);
    return r;
  };
  function add(ev, relay) {
    if (!alive) return;
    if (ev.kind === 6) return addRepost(ev, relay);
    if (ev.kind !== 1 && ev.kind !== ARTICLE_KIND) return;
    if (following) {
      if (!authorSet?.has(ev.pubkey)) return;
      if (relay) groups.forEach((g, i) => {
        if (g.url === relay && g.authors.has(ev.pubkey)) cursor[i] = cursor[i] == null ? ev.created_at : Math.min(cursor[i], ev.created_at);
      });
    }
    if (relay) netGot = true;
    if (notes.has(ev.id)) return;
    if (ev.kind === ARTICLE_KIND) {
      const key = addressKey(ev), old = articles.get(key);
      if (old && old.created_at >= ev.created_at) return;
      if (old) notes.delete(old.id);
      articles.set(key, ev);
    }
    if (!following) oldest = Math.min(oldest, ev.created_at);
    notes.set(ev.id, ev);
    requestProfile(ev.pubkey);
    if (relay) via.set(ev.id, relay);
    got = true;
    auto.shown();
    scheduleDraw();
  }
  async function addRepost(ev, relay) {
    if (following && !authorSet?.has(ev.pubkey) || reposts.has(ev.id)) return;
    const inner = parseRepost(ev);
    if (!inner) return;
    if (relay) groups.forEach((g, i) => {
      if (g.url === relay && g.authors.has(ev.pubkey)) cursor[i] = cursor[i] == null ? ev.created_at : Math.min(cursor[i], ev.created_at);
    });
    reposts.set(ev.id, null);
    if (relay) netGot = true;
    const ok = await verifyEvent(inner).catch(() => false);
    if (!alive) return;
    if (!ok) {
      reposts.delete(ev.id);
      return;
    }
    reposts.set(ev.id, { ev: inner, by: ev.pubkey, at: ev.created_at });
    if (!following) oldest = Math.min(oldest, ev.created_at);
    got = true;
    auto.shown();
    scheduleDraw();
  }
  const newestAt = () => {
    let m = 0;
    notes.forEach((ev) => {
      if (ev.created_at > m) m = ev.created_at;
    });
    reposts.forEach((r) => {
      if (r && r.at > m) m = r.at;
    });
    return m;
  };
  const release2 = () => {
    if (mark !== Infinity) {
      mark = Infinity;
      scheduleDraw();
    }
  };
  const atTop = () => scrollTopNow() < 120;
  function pollNew() {
    if (!alive || !ready || document.hidden || following && !groups.length) return;
    lastPoll = Date.now();
    const since = newestAt();
    if (!since) return;
    if (mark === Infinity && !atTop()) mark = since;
    subs.splice(0, subs.length, ...subs.filter((x) => !x.closed));
    if (!following) {
      subs.push(globalSub({ kinds: [1, 6, ARTICLE_KIND], since, limit: 50 }, { onevent: addLive, oneose: () => {
        if (atTop()) release2();
      } }));
      return;
    }
    const byRelay = /* @__PURE__ */ new Map();
    groups.forEach((g) => {
      if (!byRelay.has(g.url)) byRelay.set(g.url, []);
      byRelay.get(g.url).push({ kinds: [1, 6, ARTICLE_KIND], authors: [...g.authors], since, limit: 50 });
    });
    subs.push(pool.subscribe([{ kinds: [1, 6, ARTICLE_KIND] }], { closeOnEose: true, relayFilters: byRelay, onevent: addLive, oneose: () => {
      if (atTop()) release2();
    } }));
  }
  const pollTimer = setInterval(pollNew, POLL_MS);
  const onVisible = () => {
    if (!document.hidden && Date.now() - lastPoll > 1e4) pollNew();
  };
  document.addEventListener("visibilitychange", onVisible);
  const box2 = scroller();
  const onScroll = () => {
    if (mark !== Infinity && scrollTopNow() < 20) release2();
  };
  box2?.addEventListener("scroll", onScroll, { passive: true });
  pill2.addEventListener("click", () => {
    release2();
    scrollToTop(false);
  });
  function pageRelaySet() {
    const weight = /* @__PURE__ */ new Map();
    groups.forEach((g) => weight.set(g.url, (weight.get(g.url) ?? 0) + g.authors.size));
    const ranked = [...weight].sort((a, b) => Number(mineUrls.has(b[0])) - Number(mineUrls.has(a[0])) || b[1] - a[1]).slice(0, PAGE_RELAYS);
    return new Set(ranked.map(([url]) => url));
  }
  function fetchPage(first2, only = null) {
    reload.disabled = more.disabled = true;
    if (first2) auto.reset();
    if (first2 && following) firstPending++;
    const done3 = () => {
      if (first2 && following) firstPending--;
      if (following) tryOpen();
      else openGate();
      if (!got) setHolder("empty", tagMode ? "feed.tag.empty" : relayMode ? "feed.relay.empty" : following ? "feed.followingEmpty" : "feed.empty");
      reload.disabled = more.disabled = false;
      if (got) ready = true;
      if (unrevealed() > 0) auto.reset();
      else auto.settled();
    };
    if (!following) {
      subs.push(globalSub({ kinds: [1, 6, ARTICLE_KIND], limit: PAGE, ...first2 || !Number.isFinite(oldest) ? {} : { until: oldest - 1 } }, { onevent: add, oneose: done3 }));
      return;
    }
    const byRelay = /* @__PURE__ */ new Map();
    const pageRelays = first2 || only ? null : pageRelaySet();
    groups.forEach((g, i) => {
      if (only && !only.includes(i)) return;
      if (pageRelays && !pageRelays.has(g.url)) return;
      const f = { kinds: [1, 6, ARTICLE_KIND], authors: [...g.authors], limit: PAGE, ...!first2 && cursor[i] != null ? { until: cursor[i] - 1 } : {} };
      if (!byRelay.has(g.url)) byRelay.set(g.url, []);
      byRelay.get(g.url).push(f);
    });
    if (!byRelay.size) {
      reload.disabled = more.disabled = false;
      auto.cancel();
      return;
    }
    subs.push(pool.subscribe([{ kinds: [1, 6, ARTICLE_KIND] }], { closeOnEose: true, relayFilters: byRelay, onevent: add, oneose: done3 }));
  }
  more.addEventListener("click", () => fetchPage(false));
  reload.addEventListener("click", () => {
    mark = Infinity;
    fetchPage(true);
  });
  const stopPublished = state.on("published", (ev) => {
    if (!relayMode && !tagMode && ev?.kind === 1 && ev.pubkey === session?.pubkey) {
      mark = Infinity;
      openGate();
      add(ev);
      auto.shown();
    }
  });
  const stopProfiles = onProfiles(() => {
    updateAuthors(list);
    pre.refresh();
    if (pre.waiting) scheduleDraw();
  });
  function startFeed() {
    gateTimer = setTimeout(gateCap, gateDelay());
    if (!following) {
      setHolder("loading", "state.loading");
      if (!relayMode && !tagMode) latest({ kinds: [1, 6, ARTICLE_KIND], limit: PAGE }).then((evs) => evs.forEach((ev) => add(ev)));
      if (tagMode) latest({ kinds: [1, ARTICLE_KIND], limit: 300 }).then((evs) => evs.filter((e) => e.tags.some((x) => x[0] === "t" && String(x[1]).toLowerCase() === tag)).slice(0, PAGE).forEach((ev) => add(ev)));
      if (tagMode) {
        const mine = pool.status().filter((r) => r.read && r.scope === "account").map((r) => r.url);
        Promise.resolve().then(() => (init_account(), account_exports)).then((m) => m.bootRelays()).catch(() => []).then((boot2) => {
          if (!alive) return;
          tagUrls2 = [...new Set([...mine, ...boot2].map(normalizeRelayUrl).filter(Boolean))];
          fetchPage(true);
        });
      } else fetchPage(true);
    } else {
      setHolder("loading", "state.loading");
      const me3 = session.pubkey;
      const apply3 = (ev) => {
        if (!alive || ev.kind !== 3 || ev.pubkey !== me3 || contacts && ev.created_at <= contacts.created_at) return;
        const follows2 = parseContacts(ev);
        const authors = [.../* @__PURE__ */ new Set([...follows2, me3])].slice(0, MAX_AUTHORS);
        const same = contacts && contacts.key === authors.join();
        contacts = { created_at: ev.created_at, key: authors.join() };
        followCount = follows2.length;
        contactsDone = true;
        if (same) return;
        subs.splice(0).forEach((s) => s.close());
        groups = [];
        cursor = [];
        authorSet = new Set(authors);
        latest({ kinds: [1, 6, ARTICLE_KIND], limit: 300 }).then((evs) => evs.filter((e) => authorSet.has(e.pubkey)).slice(0, PAGE).forEach((e) => add(e)));
        const mine = pool.status().filter((r) => r.read && r.scope === "account").map((r) => r.url);
        mineUrls = new Set(mine);
        for (const url of mine) chunkAuthors(authors).forEach((c) => groups.push({ url, authors: new Set(c) }));
        cursor = groups.map(() => null);
        firstPending = 0;
        planDone = false;
        fetchPage(true);
        const my = ++planToken;
        planFor(authors, { mine }).then((plan) => {
          if (!alive || my !== planToken) return;
          const added = [];
          for (const [url, pks] of plan.byRelay) {
            if (mine.includes(url)) continue;
            chunkAuthors(pks).forEach((c) => {
              groups.push({ url, authors: new Set(c) });
              cursor.push(null);
              added.push(groups.length - 1);
            });
          }
          if (added.length) fetchPage(true, added);
          planDone = true;
          tryOpen();
        }).catch(() => {
          if (my === planToken) {
            planDone = true;
            tryOpen();
          }
        });
      };
      getReplaceable(3, me3).then((ev) => ev && apply3(ev));
      contactsSub = pool.subscribe([{ kinds: [3], authors: [me3], limit: 1 }], {
        closeOnEose: true,
        onevent: apply3,
        oneose: async () => {
          if (contacts) return;
          try {
            const b = await lookupLatestIdx(3, me3);
            if (b) apply3(b);
          } catch {
          }
          if (!alive || contacts) return;
          apply3({ kind: 3, pubkey: me3, created_at: 1, tags: [] });
          setHolder("empty", "feed.noFollows");
        }
      });
    }
  }
  setHolder("loading", "state.loading");
  signerReady(4e3).then(() => {
    if (alive) startFeed();
  });
  const noRelays = setTimeout(() => {
    if (relayMode || tagMode) {
      if (!got) setHolder("empty", tagMode ? "feed.tag.empty" : "feed.relay.empty");
      return;
    }
    if (!got && pool.status().every((r) => r.state !== "open")) setHolder("error", "feed.noRelays");
  }, 1e4);
  return () => {
    alive = false;
    stopPublished();
    stopProfiles();
    clearTimeout(noRelays);
    clearTimeout(gateTimer);
    clearTimeout(drawTimer);
    clearInterval(pollTimer);
    document.removeEventListener("visibilitychange", onVisible);
    box2?.removeEventListener("scroll", onScroll);
    subs.forEach((s) => s.close());
    auto.destroy();
    contactsSub?.close();
  };
}
function gateDelay() {
  return typeof navigator !== "undefined" && navigator.onLine === false ? 300 : GATE_MS;
}
var PAGE, CHUNK, SLICE, LOW_BUFFER, GATE_MS, MAX_SHOWN2, POLL_MS, PAGE_RELAYS, NEW_CAP, MAX_AUTHORS, FEEDS;
var init_feed = __esm({
  "js/ui/feed.js"() {
    init_i18n();
    init_state();
    init_pool();
    init_db();
    init_contacts();
    init_profiles();
    init_netinfo();
    init_common();
    init_feedmenu();
    init_note();
    init_icons();
    init_article();
    init_noteinfo();
    init_verifier();
    init_lookup();
    init_outbox2();
    init_outbox();
    init_relayurl();
    init_autoload();
    init_prefetch();
    init_backbutton();
    init_auth();
    PAGE = 30;
    CHUNK = 20;
    SLICE = 5;
    LOW_BUFFER = 40;
    GATE_MS = 6e3;
    MAX_SHOWN2 = 300;
    POLL_MS = 3e4;
    PAGE_RELAYS = 8;
    NEW_CAP = 200;
    MAX_AUTHORS = 1e3;
    FEEDS = () => [{ id: "following", href: "#/feed", icon: "users", label: t("feed.following") }, { id: "global", href: "#/feed/global", icon: "globe", label: t("feed.globalTab") }];
  }
});

// js/ui/qr.js
function loadLib2() {
  if (globalThis.qrcode) return Promise.resolve(globalThis.qrcode);
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = new URL("vendor/qrcode.js", import.meta.url).href;
    s.onload = () => globalThis.qrcode ? resolve(globalThis.qrcode) : reject(new Error("qrcode"));
    s.onerror = () => {
      loading = null;
      reject(new Error("qrcode"));
    };
    document.head.append(s);
  });
  return loading;
}
async function qrSvg(text2, label2 = "") {
  const lib2 = await loadLib2();
  if (lib2.stringToBytesFuncs?.["UTF-8"]) lib2.stringToBytes = lib2.stringToBytesFuncs["UTF-8"];
  const qr = lib2(0, "L");
  qr.addData(text2);
  qr.make();
  const n = qr.getModuleCount(), quiet = 4, size = n + quiet * 2;
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + quiet},${r + quiet}h1v1h-1z`;
  const NS2 = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS2, "svg");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("class", "qr");
  svg.setAttribute("role", "img");
  if (label2) svg.setAttribute("aria-label", label2);
  svg.setAttribute("shape-rendering", "crispEdges");
  const bg = document.createElementNS(NS2, "rect");
  bg.setAttribute("width", size);
  bg.setAttribute("height", size);
  bg.setAttribute("fill", "#fff");
  const path = document.createElementNS(NS2, "path");
  path.setAttribute("d", d);
  path.setAttribute("fill", "#000");
  svg.append(bg, path);
  return svg;
}
var loading;
var init_qr = __esm({
  "js/ui/qr.js"() {
    loading = null;
  }
});

// js/ui/profile-edit.js
function profileEditor(pubkey, { onSaved } = {}) {
  const box2 = el("form", { class: "form profile-edit" });
  const out = el("div", { class: "compose-result", role: "status" });
  let current2 = null, ready = false, alive = true;
  box2.replaceChildren(el("p", {}, t("state.loading")));
  const draw = () => {
    if (!alive) return;
    let prev = {};
    try {
      prev = current2 ? JSON.parse(current2.content) : {};
    } catch {
      prev = {};
    }
    const inputs = {};
    const rows = FIELDS.map(([key, type]) => {
      const id = `pe-${key}`;
      const input = type === "textarea" ? el("textarea", { id, name: key, rows: 4, maxlength: 1e3 }) : el("input", { id, name: key, type: type === "url" ? "url" : "text", autocomplete: "off", autocapitalize: "none", spellcheck: "false", maxlength: 500 });
      input.value = typeof prev[key] === "string" ? prev[key] : "";
      inputs[key] = input;
      return el("div", { class: "field" }, el("label", { for: id }, t(`pe.${key}`)), input, el("p", { class: "hint" }, t(`pe.${key}.hint`)));
    });
    const save = el("button", { type: "submit", class: "btn btn-primary" }, t("pe.save"));
    box2.replaceChildren(el("p", { class: "hint" }, t(current2 ? "pe.intro" : "pe.intro.new")), ...rows, el("div", { class: "row" }, save), out);
    let busy2 = false;
    box2.onsubmit = async (e) => {
      e.preventDefault();
      if (busy2 || !getSigner()) return;
      let tpl;
      try {
        tpl = buildProfileTemplate(current2, Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value])));
      } catch (err) {
        const m = /^(INVALID|TOO_LONG)_(\w+)$/.exec(err.message);
        out.replaceChildren(el("span", { class: "status status-error" }, m ? t(m[1] === "INVALID" ? "pe.err.invalid" : "pe.err.long", { field: t(`pe.${m[2]}`) }) : t("compose.err.generic")));
        return;
      }
      busy2 = true;
      save.disabled = true;
      out.replaceChildren(t("lists.publishing"));
      try {
        const res = await publishEvent(tpl);
        showResult(out, res, () => republishEvent(res.event));
        if (res.ok) {
          current2 = res.event;
          acceptProfileEvent(res.event);
          onSaved?.(res.event);
        }
      } catch (err) {
        out.replaceChildren(el("span", { class: "status status-error" }, t(errorKey(err))));
      } finally {
        busy2 = false;
        save.disabled = false;
      }
    };
  };
  getReplaceable(0, pubkey).then((ev) => {
    if (ev && !current2) current2 = ev;
  });
  const sub5 = pool.subscribe([{ kinds: [0], authors: [pubkey], limit: 2 }], {
    closeOnEose: true,
    onevent: (ev) => {
      if (ev.kind === 0 && ev.pubkey === pubkey && (!current2 || ev.created_at > current2.created_at)) current2 = ev;
    },
    oneose: async () => {
      if (ready || !alive) return;
      ready = true;
      const open3 = pool.status().filter((r) => r.state === "open").length;
      try {
        const b = await lookupLatestIdx(0, pubkey);
        if (b && (!current2 || b.created_at > current2.created_at)) current2 = b;
      } catch {
      }
      if (!alive) return;
      if (!current2) current2 = await getReplaceable(0, pubkey);
      if (!current2 && !open3) {
        box2.replaceChildren(el("p", { class: "status status-error" }, t("pe.unavailable")));
        return;
      }
      draw();
    }
  });
  return { node: box2, stop: () => {
    alive = false;
    sub5.close();
  } };
}
var FIELDS;
var init_profile_edit = __esm({
  "js/ui/profile-edit.js"() {
    init_i18n();
    init_pool();
    init_db();
    init_lookup();
    init_auth();
    init_profile();
    init_publish();
    init_profiles();
    init_common();
    init_composer();
    FIELDS = [
      ["name", "text"],
      ["display_name", "text"],
      ["about", "textarea"],
      ["picture", "url"],
      ["banner", "url"],
      ["website", "url"],
      ["lud16", "text"],
      ["nip05", "text"]
    ];
  }
});

// js/ui/follow.js
function setAbtn(b, name, label2, { fill = false, title = label2 } = {}) {
  b.replaceChildren(icon(name, 15), el("span", {}, label2));
  b.classList.toggle("p-abtn-fill", fill);
  b.title = title;
  b.setAttribute("aria-label", title);
}
function followController(me3, say = () => {
}) {
  let mine = null, mineReady = false, mineRelays = 0, confirmEmpty = false, busy2 = false;
  const watchers3 = /* @__PURE__ */ new Set();
  const repaint = () => watchers3.forEach((fn) => fn());
  const sub5 = me3 ? loadReplaceable(3, me3, (ev) => {
    mine = ev;
    repaint();
  }, (ev, open3) => {
    mineReady = true;
    mineRelays = open3;
    repaint();
  }) : null;
  const isFollowing = (pk) => !!mine && parseContacts(mine).includes(pk);
  const view = (pk) => {
    const unavailable = mineReady && !mine && mineRelays === 0;
    const on = isFollowing(pk) && !confirmEmpty;
    return {
      disabled: busy2 || !mine && !mineReady || unavailable,
      on,
      short: busy2 ? "\u2026" : confirmEmpty ? t("people.confirm") : on ? t("people.remove") : t("profile.follow"),
      full: busy2 ? t("state.loading") : unavailable ? t("profile.follow.unavailable") : confirmEmpty ? t("profile.follow.confirm") : on ? t("profile.unfollow") : t("profile.follow")
    };
  };
  async function toggle(target2) {
    const signer = getSigner();
    if (!signer || busy2) return;
    if (!mine && !confirmEmpty) {
      confirmEmpty = true;
      say(t("profile.follow.empty"), true);
      repaint();
      return;
    }
    confirmEmpty = false;
    busy2 = true;
    repaint();
    say("");
    try {
      const tpl = buildContactsTemplate(mine, isFollowing(target2) ? "unfollow" : "follow", target2);
      if (!tpl) {
        say(t("profile.follow.nochange"));
        return;
      }
      const signed = await signer.signEvent(tpl);
      const results = await pool.publish(signed);
      const ok = results.filter((r) => r.ok).length;
      if (!ok) {
        say(t("profile.follow.failed", { reason: results[0]?.message || "aucun relais" }), true);
        return;
      }
      mine = signed;
      putEvent(signed);
      say(t("profile.follow.done", { ok, total: results.length }), "ok");
    } catch {
      say(t("profile.follow.signFail"), true);
    } finally {
      busy2 = false;
      repaint();
    }
  }
  const watch = (fn) => {
    watchers3.add(fn);
    return () => watchers3.delete(fn);
  };
  const rowAction = (pk, label2) => {
    if (!me3 || !getSigner()) return null;
    const b = el("button", { type: "button", class: "btn-row" });
    const paint = () => {
      const v = view(pk);
      b.disabled = v.disabled;
      b.textContent = v.short;
      b.classList.toggle("btn-row-fill", !v.on);
      b.setAttribute("aria-label", `${v.short} ${label2?.() ?? ""}`.trim());
    };
    paint();
    b.addEventListener("click", () => toggle(pk));
    return { node: b, dispose: watch(paint) };
  };
  const pillButton = (pk) => {
    if (!me3 || !getSigner()) return null;
    const b = el("button", { type: "button", class: "p-abtn" });
    const paint = () => {
      const v = view(pk);
      b.disabled = v.disabled;
      setAbtn(b, v.on ? "userminus" : "userplus", v.short, { fill: !v.on, title: v.full });
    };
    paint();
    b.addEventListener("click", () => toggle(pk));
    return { node: b, dispose: watch(paint) };
  };
  return { view, toggle, watch, rowAction, pillButton, isFollowing, close: () => {
    sub5?.close();
    watchers3.clear();
  } };
}
var init_follow = __esm({
  "js/ui/follow.js"() {
    init_i18n();
    init_pool();
    init_db();
    init_contacts();
    init_auth();
    init_replaceable();
    init_common();
    init_icons();
  }
});

// js/ui/profile.js
function pill(ico, label2) {
  const name = label2.replace(/\s*:\s*$/, "");
  return el("span", { class: "p-pill", role: "img", title: name, "aria-label": name }, icon(ico, 14));
}
function copyButton(text2, label2) {
  const b = el("button", { type: "button", class: "p-icon", title: label2, "aria-label": label2 }, icon("copy", 16));
  b.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text2);
      toast(t("profile.copied"), { kind: "ok" });
    } catch {
      toast(t("profile.copyFail"), { error: true });
    }
  });
  return b;
}
function relayRoles(ev) {
  const byUrl = /* @__PURE__ */ new Map();
  for (const tag of Array.isArray(ev?.tags) ? ev.tags : []) {
    if (!Array.isArray(tag) || tag[0] !== "r") continue;
    const url = normalizeRelayUrl(tag[1]);
    if (!url) continue;
    const read3 = tag[2] !== "write", write2 = tag[2] !== "read", cur = byUrl.get(url);
    if (cur) {
      cur.read ||= read3;
      cur.write ||= write2;
    } else byUrl.set(url, { url, read: read3, write: write2 });
  }
  return [...byUrl.values()];
}
function openPeople({ title, opener, source, emptyKey, makeAction = null }) {
  const body = el("div", { class: "sheet-body" });
  let shown = PEOPLE_PAGE, rendered = 0, pks = [], off = () => {
  }, stopProfiles = () => {
  }, io = null;
  let ul = null, noteEl = null;
  const disposers = [];
  const sentinel = el("div", { class: "sheet-sentinel", "aria-hidden": "true" });
  const fill = () => {
    if (!ul) return;
    const upto = Math.min(shown, pks.length);
    for (; rendered < upto; rendered++) {
      const act = makeAction?.(pks[rendered]);
      if (act) disposers.push(act.dispose);
      ul.append(el("li", { class: act ? "has-action" : "" }, authorLink(pks[rendered]), act?.node));
    }
    pks.slice(upto, upto + PEOPLE_AHEAD * PEOPLE_PAGE).forEach((pk) => requestProfile(pk));
    updateAuthors(ul);
  };
  const more = () => {
    if (rendered >= pks.length) return;
    shown += PEOPLE_PAGE;
    fill();
    io?.unobserve(sentinel);
    io?.observe(sentinel);
  };
  const paint = () => {
    const d = source.get();
    pks = d.pks;
    if (!pks.length) {
      ul = null;
      noteEl = null;
      rendered = 0;
      body.replaceChildren(d.loading ? stateBlock("loading", "state.loading") : el("p", { class: "sheet-note" }, t(emptyKey)));
      return;
    }
    if (!ul) {
      ul = el("ul", { class: "sheet-people" });
      noteEl = el("p", { class: "sheet-note" });
      rendered = 0;
      body.replaceChildren(noteEl, ul, sentinel);
    }
    noteEl.textContent = d.note ?? "";
    noteEl.hidden = !d.note;
    fill();
  };
  const dlg = openSheet({ title, opener, body, cls: "people-window", onClose: () => {
    off();
    stopProfiles();
    io?.disconnect();
    disposers.forEach((d) => d());
  } });
  body.addEventListener("click", (e) => {
    if (e.target.closest("a")) dlg.close();
  });
  if (typeof IntersectionObserver === "function") {
    io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) more();
    }, { root: body, rootMargin: "800px" });
    io.observe(sentinel);
  } else shown = Infinity;
  off = source.on(paint);
  stopProfiles = onProfiles(() => {
    if (dlg.isConnected && ul) updateAuthors(ul);
  });
  paint();
}
function dmRelays(ev) {
  const out = /* @__PURE__ */ new Set();
  for (const tag of Array.isArray(ev?.tags) ? ev.tags : []) {
    const u = Array.isArray(tag) && tag[0] === "relay" ? normalizeRelayUrl(tag[1]) : null;
    if (u) out.add(u);
  }
  return [...out];
}
function confirmRelayFeed(url, opener, win) {
  const go = el("button", { type: "button", class: "btn btn-primary" }, t("profile.relays.feed.go"));
  const cancel = el("button", { type: "button", class: "btn" }, t("profile.relays.feed.cancel"));
  const body = el(
    "div",
    { class: "confirm-body" },
    el("p", {}, t("profile.relays.feed.text", { url })),
    el("p", {}, t("profile.relays.feed.saved")),
    el("p", {}, t("profile.relays.feed.ip")),
    el("div", { class: "confirm-actions" }, cancel, go)
  );
  pushPage(win, { title: t("profile.relays.feed.title"), body, opener });
  cancel.addEventListener("click", () => popPage(win));
  go.addEventListener("click", () => {
    win.close();
    location.hash = `#/feed/relay/${encodeURIComponent(url)}`;
  });
}
function openRelays({ opener, pubkey, listOf }) {
  const body = el("div", { class: "sheet-body" });
  let win = null;
  let dm = null, dmDone = false, closed = false;
  const probed = /* @__PURE__ */ new Map();
  const probing = /* @__PURE__ */ new Set();
  const startProbes = (urls) => {
    for (const url of urls) {
      if (probing.has(url) || probing.size >= MAX_PROBES) continue;
      probing.add(url);
      probeRelay(url).then((ok) => {
        probed.set(url, ok);
        if (!closed) paint();
      });
    }
  };
  const paint = () => {
    const list = listOf();
    if (!list) {
      body.replaceChildren(stateBlock("loading", "state.loading"));
      return;
    }
    const open3 = new Set(pool.status().filter((r) => r.state === "open").map((r) => r.url));
    startProbes(list.filter((r) => r.read || r.write).map((r) => r.url).filter((u) => !open3.has(u)));
    const section2 = (titleKey, rows) => el(
      "section",
      { class: "sheet-rsec" },
      el("h3", { class: "sheet-label" }, t(titleKey)),
      rows.length ? el("ul", { class: "sheet-people sheet-relays" }, ...rows) : el("p", { class: "sheet-note" }, t(titleKey === "profile.relays.dm" && !dmDone ? "state.loading" : "profile.noRelays"))
    );
    const stateOf = (u) => open3.has(u) || probed.get(u) === true ? "on" : probed.get(u) === false ? "off" : probing.has(u) ? "wait" : "na";
    const row = (url, withState) => {
      const st = withState ? stateOf(url) : "na";
      const led = el("span", { class: `rl-led rl-${st}`, ...st === "na" ? {} : { role: "img", "aria-label": t(`profile.relay.${st}`) } });
      const kids = [led, el("span", { class: "rl-url", title: url }, url)];
      if (st === "on") {
        const b = el("button", { type: "button", class: "btn-row", title: t("profile.relays.feed.title"), "aria-label": `${t("profile.relays.feed.title")} ${url}` }, icon("globe", 14), el("span", {}, t("profile.relays.feed.btn")));
        b.addEventListener("click", () => confirmRelayFeed(url, b, win));
        kids.push(b);
      }
      return el("li", {}, ...kids);
    };
    body.replaceChildren(
      section2("profile.relays.write", list.filter((r) => r.write).map((r) => row(r.url, true))),
      section2("profile.relays.read", list.filter((r) => r.read).map((r) => row(r.url, true))),
      section2("profile.relays.dm", dmRelays(dm).map((u) => row(u, false)))
    );
  };
  const sub5 = loadReplaceable(10050, pubkey, (ev) => {
    dm = ev;
    paint();
  }, () => {
    dmDone = true;
    paint();
  });
  const off = pool.onChange(paint);
  win = openSheet({ title: t("profile.relays.title"), opener, body, cls: "people-window", onClose: () => {
    closed = true;
    off();
    sub5.close();
  } });
  paint();
}
function openLightning(opener, address) {
  const slot = el("div", { class: "nc-qr" });
  const copy3 = el("button", { type: "button", class: "btn btn-primary btn-center" }, t("profile.ln.copy"));
  copy3.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(address);
      toast(t("profile.copied"), { kind: "ok" });
    } catch {
      toast(t("profile.copyFail"), { error: true });
    }
  });
  const body = el("div", { class: "nc-body" }, slot, el("code", { class: "nc-link nc-center" }, address), copy3);
  openSheet({ title: t("profile.ln.title"), opener, body });
  qrSvg(`lightning:${address}`, t("profile.ln.qr")).then((svg) => slot.append(svg)).catch(() => {
  });
}
function renderProfile(main2, params) {
  const title = pageTitle("nav.profile");
  const session = state.get("session");
  let id = params[0];
  if (!id) {
    if (!session) {
      main2.replaceChildren(title, stateBlock("empty", "profile.none"), el("p", {}, el("a", { class: "btn", href: "#/login" }, t("login.cta"))));
      return void 0;
    }
    id = npubEncode(session.pubkey);
  }
  if (/^(nsec|ncryptsec)1/i.test(id)) {
    main2.replaceChildren(title, stateBlock("error", "profile.nsecRefused"));
    return void 0;
  }
  let alive = true;
  const stops = [];
  const body = el("div", { class: "p-page" });
  main2.replaceChildren(title, body);
  (async () => {
    let pubkey;
    try {
      if (/^(npub|nprofile)1/i.test(id)) {
        const d = decode2(id);
        pubkey = d.type === "npub" ? d.data : d.data.pubkey;
      } else {
        body.replaceChildren(stateBlock("loading", "profile.resolving"));
        ({ pubkey } = await resolveNip05(id));
      }
    } catch {
      if (alive) body.replaceChildren(stateBlock("error", "profile.invalid"));
      return;
    }
    if (alive && HEX6420.test(pubkey)) build(pubkey);
  })();
  function build(pubkey) {
    const me3 = session?.pubkey;
    const head = el("section", { class: "p-head" });
    const actions = el("div", { class: "p-actions" });
    const msg = el("p", { class: "status", role: "status" });
    const panel = el("div", { class: "p-notes" });
    body.replaceChildren(head, msg, panel);
    let shown = void 0, followsMe = false;
    let theirs = null, followsDone = false, theirRelays = null, relaysDone = false;
    const followers = { found: /* @__PURE__ */ new Map(), done: false, sub: null, listeners: /* @__PURE__ */ new Set(), draw: null };
    const fc = { count: null, tried: false };
    const notifyFollowers = () => {
      followers.draw ||= setTimeout(() => {
        followers.draw = null;
        followers.listeners.forEach((fn) => fn());
        paintStats();
      }, 200);
    };
    const startFollowers = () => {
      if (followers.sub || !alive) return;
      followers.sub = pool.subscribe([{ kinds: [3], "#p": [pubkey], limit: FOLLOWERS_LIMIT }], {
        closeOnEose: true,
        maxEvents: 300,
        onevent: (ev) => {
          if (ev.kind === 3 && !followers.found.has(ev.pubkey) && parseContacts(ev).includes(pubkey)) {
            followers.found.set(ev.pubkey, ev);
            notifyFollowers();
          }
        },
        oneose: () => {
          followers.done = true;
          notifyFollowers();
        }
      });
      paintStats();
    };
    stops.push(() => {
      followers.sub?.close();
      clearTimeout(followers.draw);
    });
    const followersText = () => {
      const seen4 = followers.found.size, c = fc.count ?? 0;
      if (c >= COUNT_CAP) return { n: COUNT_CAP, text: `${COUNT_CAP}+` };
      if (!fc.tried || !c && !seen4 && !(followers.sub && followers.done)) return { n: 2, text: "\u2026" };
      const n = Math.max(c, seen4);
      return { n, text: `${n}${seen4 >= FOLLOWERS_LIMIT && seen4 >= c ? "+" : ""}` };
    };
    const statBtn = (cls) => {
      const b = el("button", { type: "button", class: `p-stat ${cls}`, "aria-haspopup": "dialog" }, el("span", { class: "p-n" }), el("span", { class: "p-l" }));
      return b;
    };
    const setStat = (b, n, label2) => {
      b.firstChild.textContent = n;
      b.lastChild.textContent = label2;
      b.setAttribute("aria-label", `${n} ${label2}`);
    };
    const sFollows = statBtn("p-stat-follows"), sFollowers = statBtn("p-stat-followers"), sRelays = statBtn("p-stat-relays");
    const stats3 = el("div", { class: "p-stats" }, sFollows, sFollowers, sRelays);
    const relayList2 = () => relaysDone || theirRelays ? relayRoles(theirRelays) : null;
    function paintStats() {
      const nf = theirs ? parseContacts(theirs).length : followsDone ? 0 : null;
      setStat(sFollows, nf ?? "\u2026", t(nf != null && nf < 2 ? "profile.stat.follows.one" : "profile.stat.follows"));
      const f = followersText();
      setStat(sFollowers, f.text, t(f.n < 2 ? "profile.stat.followers.one" : "profile.stat.followers"));
      const list = relayList2();
      setStat(sRelays, list ? String(list.length) : "\u2026", t("profile.stat.relays"));
    }
    sFollows.addEventListener("click", () => openPeople({
      title: t("profile.tab.follows"),
      opener: sFollows,
      emptyKey: "profile.noFollows",
      makeAction: rowAction,
      source: { get: () => ({ pks: theirs ? parseContacts(theirs) : [], loading: !followsDone && !theirs }), on: (fn) => {
        followsListeners.add(fn);
        return () => followsListeners.delete(fn);
      } }
    }));
    sFollowers.addEventListener("click", () => {
      startFollowers();
      openPeople({
        title: t("profile.tab.followers"),
        opener: sFollowers,
        emptyKey: "profile.noFollowers",
        makeAction: rowAction,
        source: {
          get: () => {
            const pks = [...followers.found.keys()];
            return { pks, loading: !followers.done, note: pks.length ? t("profile.followers.note", { n: pks.length }) : null };
          },
          on: (fn) => {
            followers.listeners.add(fn);
            return () => followers.listeners.delete(fn);
          }
        }
      });
    });
    sRelays.addEventListener("click", () => openRelays({ opener: sRelays, pubkey, listOf: relayList2 }));
    const followsListeners = /* @__PURE__ */ new Set();
    const idRow = (titleKey, value, actions2, ico) => el("div", { class: "p-row" }, el("dt", {}, pill(ico, t(titleKey))), el("dd", {}, value, ...actions2));
    const act = { ts: null, done: false, node: el("span", { class: "p-actv" }, "\u2026") };
    const paintAct = () => {
      if (act.ts) {
        act.node.textContent = agoLabel(act.ts);
        act.node.title = new Date(act.ts * 1e3).toLocaleString(document.documentElement.lang || "fr");
      } else if (act.done) {
        act.node.textContent = t("profile.act.none");
        act.node.removeAttribute("title");
      }
    };
    const paintHead = () => {
      const p = getCached(pubkey);
      const media = state.get("settings")?.loadMedia;
      const name = p?.displayName || p?.name || shortNpub(pubkey);
      const av = media && p?.picture ? el("img", { class: "avatar avatar-lg", src: p.picture, alt: "", width: 72, height: 72, loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" }) : el("span", { class: "avatar avatar-lg", "aria-hidden": "true" });
      av.addEventListener?.("error", () => av.remove());
      const over = media && p?.banner;
      const rows = [];
      if (p) {
        const n05 = typeof p.nip05 === "string" ? p.nip05.trim() : "";
        rows.push(idRow("profile.id.nip05", nip05Line(pubkey), n05 ? [copyButton(n05.startsWith("_@") ? n05.slice(2) : n05, t("profile.copy.nip05"))] : [], "at"));
      }
      if (p?.lud16) {
        const qr = el("button", { type: "button", class: "p-icon", title: t("profile.ln.title"), "aria-label": t("profile.ln.title"), "aria-haspopup": "dialog" }, icon("qr", 16));
        qr.addEventListener("click", () => openLightning(qr, p.lud16));
        rows.push(idRow("profile.id.ln", el("span", { class: "p-val p-white", title: p.lud16 }, p.lud16), [qr, copyButton(p.lud16, t("profile.copy.ln"))], "zap"));
      } else if (p) {
        rows.push(idRow("profile.id.ln", el("span", { class: "p-val p-none" }, t("profile.ln.none")), [], "zap"));
      }
      head.replaceChildren(
        ...over ? [el("img", { class: "p-banner", src: p.banner, alt: "", loading: "lazy", decoding: "async", referrerpolicy: "no-referrer" })] : [],
        el("div", { class: `p-id${over ? " p-id-over" : ""}` }, el("div", { class: "p-ar" }, el("div", { class: "p-av" }, av), el("p", { class: "p-last" }, icon("clock", 14), t("profile.id.act"), " ", act.node)), el("div", { class: "p-who" }, el("h2", { class: "p-name" }, name, isDeletedAccount(p) ? deletedFlag() : null), followsMe ? el("p", { class: "follows-you" }, t("profile.followsYou")) : null)),
        actions,
        el("dl", { class: "p-ids" }, ...rows),
        stats3,
        p?.about ? el("div", { class: "p-about" }, ...renderContent(p.about)) : el("div", { class: "p-rule", "aria-hidden": "true" })
      );
    };
    const onProfile = () => {
      const p = getCached(pubkey);
      if (p !== shown) {
        shown = p;
        paintHead();
      }
      updateAuthors(panel);
    };
    stops.push(onProfiles(onProfile));
    requestProfile(pubkey, { force: true });
    onProfile();
    paintHead();
    paintStats();
    if (me3 && me3 === pubkey && getSigner()) {
      const bar = document.querySelector(".topbar");
      const gear = el("button", { type: "button", class: "topbar-btn topbar-gear", title: t("pe.open"), "aria-label": t("pe.open"), "aria-haspopup": "dialog" }, icon("settings", 22));
      gear.addEventListener("click", () => {
        const editor = profileEditor(pubkey, { onSaved: () => {
        } });
        openSheet({ title: t("pe.open"), opener: gear, body: el("div", { class: "nc-body" }, editor.node), onClose: () => editor.stop() });
      });
      bar?.append(gear);
      stops.push(() => gear.remove());
    }
    const say = (text2, kind2 = false) => {
      msg.textContent = text2;
      msg.classList.toggle("status-error", kind2 === true);
      msg.classList.toggle("status-ok", kind2 === "ok");
      msg.classList.toggle("status-warn", kind2 === "warn");
    };
    const ctrl = followController(me3, say);
    stops.push(() => ctrl.close());
    const follow = el("button", { type: "button", class: "p-abtn", disabled: true });
    setAbtn(follow, "userplus", t("profile.follow"), { fill: true });
    const paintFollow = () => {
      if (!getSigner()) {
        follow.disabled = true;
        setAbtn(follow, "userplus", t("profile.follow"), { fill: true });
        return;
      }
      const v = ctrl.view(pubkey);
      follow.disabled = v.disabled;
      setAbtn(follow, v.on ? "userminus" : "userplus", v.short, { fill: !v.on, title: v.full });
      if (me3 === pubkey) {
        const f = ctrl.isFollowing(pubkey);
        if (f !== followsMe) {
          followsMe = f;
          paintHead();
        }
      }
    };
    ctrl.watch(paintFollow);
    const toggleFollow = (target2) => ctrl.toggle(target2);
    const rowAction = (pk) => ctrl.rowAction(pk, () => {
      const p = getCached(pk);
      return p?.displayName || p?.name || shortNpub(pk);
    });
    if (me3) {
      const own = me3 === pubkey;
      actions.append(follow);
      if (getSigner()) {
        const roundBtn = (el0, name, label2) => {
          el0.append(icon(name, 16));
          el0.title = label2;
          el0.setAttribute("aria-label", label2);
          return el0;
        };
        const lock = (b2) => {
          b2.disabled = true;
          b2.title = t("profile.self.unavailable");
          b2.setAttribute("aria-label", `${b2.getAttribute("aria-label") || ""} : ${t("profile.self.unavailable")}`.replace(/^ : /, ""));
          return b2;
        };
        const zap = roundBtn(el("button", { type: "button", class: "p-rbtn" }), "zap", t("profile.zap"));
        const dm = roundBtn(own ? el("button", { type: "button", class: "p-rbtn" }) : el("a", { class: "p-rbtn", href: `#/messages/${npubEncode(pubkey)}` }), "mail", t("profile.message"));
        const hide2 = el("button", { type: "button", class: "p-abtn" });
        if (own) {
          setAbtn(hide2, "userban", t("profile.hide"), { title: t("profile.self.unavailable") });
          lock(hide2);
          lock(zap);
          lock(dm);
        } else {
          zap.addEventListener("click", async () => {
            if (await zapGate(pubkey, zap)) openZap({ recipient: pubkey, opener: zap });
          });
          bindZapState(zap, pubkey);
          const paintHide = () => {
            const m = muteList().pubkeys.includes(pubkey);
            setAbtn(hide2, m ? "eye" : "userban", t(m ? "profile.unhide" : "profile.hide"), { fill: m, title: t(m ? "mute.unmute" : "mute.account") });
          };
          paintHide();
          stops.push(state.on("mute", paintHide));
          hide2.addEventListener("click", async () => {
            hide2.disabled = true;
            try {
              const res = await editMute([{ type: muteList().pubkeys.includes(pubkey) ? "remove" : "add", kind: "pubkey", value: pubkey }]);
              say(res.ok ? t("lists.published", { ok: res.ok, total: res.total }) : t("lists.publish.failed", { ok: res.ok, total: res.total }), { ok: "ok", warn: "warn", error: true }[publishKind(res)]);
              if (res.ok) setTimeout(() => window.dispatchEvent(new HashChangeEvent("hashchange")), 400);
            } catch {
              say(t("compose.err.generic"), true);
            }
            hide2.disabled = false;
          });
        }
        const info = roundBtn(el("button", { type: "button", class: "p-rbtn" }), "info", t("profile.info"));
        info.setAttribute("aria-haspopup", "dialog");
        info.addEventListener("click", () => openAuthorMenu(pubkey, { opener: info }));
        actions.append(hide2, zap, dm, info);
      }
      if (!getSigner()) actions.append(el("a", { class: "btn", href: "#/login" }, t("profile.follow.needSigner")));
      follow.addEventListener("click", () => toggleFollow(pubkey));
    } else if (!me3) actions.append(el("a", { class: "btn", href: "#/login" }, t("login.cta")));
    paintFollow();
    const theirSub = loadReplaceable(
      3,
      pubkey,
      (ev) => {
        theirs = ev;
        if (me3 && me3 !== pubkey) {
          const f = parseContacts(ev).includes(me3);
          if (f !== followsMe) {
            followsMe = f;
            paintHead();
          }
        }
        paintStats();
        followsListeners.forEach((fn) => fn());
      },
      () => {
        followsDone = true;
        paintStats();
        followsListeners.forEach((fn) => fn());
      }
    );
    const relaySub = loadReplaceable(10002, pubkey, (ev) => {
      theirRelays = ev;
      paintStats();
    }, () => {
      relaysDone = true;
      paintStats();
    });
    stops.push(() => theirSub.close(), () => relaySub.close());
    stops.push(watchLastActivity(pubkey, {
      onTs: (ts) => {
        act.ts = ts;
        paintAct();
      },
      onDone: () => {
        act.done = true;
        paintAct();
      }
    }));
    const waitRelays = () => new Promise((resolve) => {
      const ready = () => pool.status().some((r) => r.state === "open" && r.read && r.scope === "account");
      if (ready()) return resolve();
      const off = pool.onChange(() => {
        if (ready()) {
          off();
          clearTimeout(tm);
          resolve();
        }
      });
      const tm = setTimeout(() => {
        off();
        resolve();
      }, 4e3);
    });
    (async () => {
      const filter = { kinds: [3], "#p": [pubkey] };
      const [a, b] = await Promise.all([waitRelays().then(() => pool.count([filter])).catch(() => null), lookupCount(filter).catch(() => null)]);
      if (!alive) return;
      const n = a == null && b == null ? null : Math.max(a ?? 0, b ?? 0);
      fc.count = n;
      fc.tried = true;
      if (!n) startFollowers();
      paintStats();
    })();
    lookupProfiles([pubkey]).then((evs) => {
      if (alive) evs.forEach((ev) => {
        acceptProfileEvent(ev);
        putEvent(ev);
      });
    }).catch(() => {
    });
    const panels = {
      notes() {
        const notes2 = /* @__PURE__ */ new Map(), articles = /* @__PURE__ */ new Map(), reposts = /* @__PURE__ */ new Map(), cards = /* @__PURE__ */ new Map();
        const subs = [];
        let oldest = Infinity, drawTimer = null, live2 = true, got = false;
        let shownLimit = CHUNK, eligible = 0, gate = false, gateTimer = null;
        const list = el("div", { class: "notes" });
        const holder = el("div", {}, loadingScreen());
        const more = el("button", { type: "button", class: "btn" }, t("feed.more"));
        more.hidden = true;
        const auto = autoLoad(more, { load: () => loadMore(), count: () => notes2.size + reposts.size, margin: saveData() ? 0 : 1500 });
        const draw = () => {
          drawTimer = null;
          if (!live2 || !gate) return;
          const all = [...notes2.values()].map((ev) => ({ ev, at: ev.created_at, by: null, key: ev.id }));
          reposts.forEach((r, key) => {
            if (r) all.push({ ...r, key });
          });
          all.sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1));
          eligible = all.length;
          const visible = all.slice(0, shownLimit);
          if (visible.length) holder.replaceChildren();
          const nodes = [];
          let budget = SLICE, leftover = false;
          for (const e of visible) {
            let card = cards.get(e.key);
            if (!card) {
              if (budget <= 0) {
                leftover = true;
                continue;
              }
              budget--;
              card = noteCard(e.ev, { repostedBy: e.by, repostedAt: e.at, parent: true });
              cards.set(e.key, card);
            }
            nodes.push(card);
          }
          const keep = new Set(visible.map((e) => e.key));
          for (const k of cards.keys()) if (!keep.has(k)) cards.delete(k);
          reconcile(list, nodes);
          updateAuthors(list);
          if (leftover) drawTimer ||= setTimeout(draw, 16);
        };
        const openGate = () => {
          if (gate || !live2) return;
          gate = true;
          clearTimeout(gateTimer);
          clearTimeout(drawTimer);
          draw();
        };
        const loadMore = () => {
          if (eligible > shownLimit) {
            shownLimit += CHUNK;
            clearTimeout(drawTimer);
            draw();
            if (eligible - shownLimit < LOW_BUFFER) page(false);
            else auto.reset();
            return;
          }
          page(false);
        };
        const shown2 = () => {
          got = true;
          auto.shown();
          drawTimer ||= setTimeout(draw, 150);
        };
        const add = (ev) => {
          if (!live2 || ev.pubkey !== pubkey) return;
          if (ev.kind === 6) {
            oldest = Math.min(oldest, ev.created_at);
            if (reposts.has(ev.id)) return;
            const inner = parseRepost(ev);
            if (!inner) return;
            reposts.set(ev.id, null);
            verifyEvent(inner).catch(() => false).then((ok) => {
              if (!live2) return;
              if (!ok) {
                reposts.delete(ev.id);
                return;
              }
              reposts.set(ev.id, { ev: inner, by: ev.pubkey, at: ev.created_at });
              shown2();
            });
            return;
          }
          if (ev.kind !== 1 && ev.kind !== ARTICLE_KIND || notes2.has(ev.id)) return;
          if (ev.kind === ARTICLE_KIND) {
            const key = addressKey(ev), old = articles.get(key);
            if (old && old.created_at >= ev.created_at) return;
            if (old) notes2.delete(old.id);
            articles.set(key, ev);
          }
          notes2.set(ev.id, ev);
          oldest = Math.min(oldest, ev.created_at);
          shown2();
        };
        const page = async (first2) => {
          more.disabled = true;
          if (first2) auto.reset();
          const mine = pool.status().filter((r) => r.read && r.scope === "account").map((r) => r.url);
          let urls = [];
          try {
            urls = [...(await planFor([pubkey], { mine })).byRelay.keys()];
          } catch {
          }
          if (!live2) return;
          const filter = [{ kinds: [1, 6, ARTICLE_KIND], authors: [pubkey], limit: PAGE2, ...first2 ? {} : { until: oldest - 1 } }];
          const byRelay = new Map([.../* @__PURE__ */ new Set([...urls, ...mine])].map((u) => [u, filter]));
          subs.push(pool.subscribe(filter, {
            closeOnEose: true,
            onevent: add,
            ...byRelay.size ? { relayFilters: byRelay } : {},
            oneose: () => {
              openGate();
              if (!got) holder.replaceChildren(stateBlock("empty", "profile.noNotes"));
              more.disabled = false;
              if (eligible > shownLimit) auto.reset();
              else auto.settled();
            }
          }));
        };
        more.addEventListener("click", loadMore);
        latest({ kinds: [1, ARTICLE_KIND], limit: 300 }).then((evs) => evs.filter((e) => e.pubkey === pubkey).slice(0, PAGE2).forEach(add));
        gateTimer = setTimeout(openGate, gateDelay());
        page(true);
        return { node: el("div", {}, holder, list, auto.sentinel, auto.endNote, more), stop: () => {
          live2 = false;
          auto.destroy();
          clearTimeout(drawTimer);
          clearTimeout(gateTimer);
          subs.forEach((s) => s.close());
        } };
      }
    };
    const notes = panels.notes();
    panel.replaceChildren(notes.node);
    updateAuthors(panel);
    stops.push(() => notes.stop());
  }
  return () => {
    alive = false;
    stops.forEach((s) => typeof s === "function" ? s() : s.close?.());
  };
}
var PAGE2, PEOPLE_PAGE, PEOPLE_AHEAD, HEX6420, FOLLOWERS_LIMIT, COUNT_CAP, MAX_PROBES;
var init_profile2 = __esm({
  "js/ui/profile.js"() {
    init_i18n();
    init_state();
    init_pool();
    init_db();
    init_nip19();
    init_nip05();
    init_relayurl();
    init_contacts();
    init_profiles();
    init_lookup();
    init_auth();
    init_common();
    init_article();
    init_noteinfo();
    init_verifier();
    init_note();
    init_profile();
    init_icons();
    init_toast();
    init_listwindow();
    init_sheetnav();
    init_autoload();
    init_netinfo();
    init_probe();
    init_qr();
    init_profile_edit();
    init_outbox2();
    init_zap2();
    init_mute2();
    init_replaceable();
    init_follow();
    init_notemenu();
    PAGE2 = 30;
    PEOPLE_PAGE = 20;
    PEOPLE_AHEAD = 2;
    HEX6420 = /^[0-9a-f]{64}$/;
    FOLLOWERS_LIMIT = 200;
    COUNT_CAP = 1e3;
    MAX_PROBES = 20;
  }
});

// js/ui/thread.js
function parseRef(ref) {
  if (HEX6421.test(ref)) return ref;
  try {
    const d = decode2(ref);
    if (d.type === "note") return d.data;
    if (d.type === "nevent") return d.data.id;
  } catch {
  }
  return null;
}
function renderThread(main2, params) {
  const title = pageTitle("nav.note");
  const focusId = parseRef(params[0] ?? "");
  if (!focusId) {
    main2.replaceChildren(title, stateBlock("error", "thread.invalid"));
    return void 0;
  }
  const events = /* @__PURE__ */ new Map();
  const subs = [];
  let alive = true, drawTimer = null, asked2 = null, scrolled = false;
  const holder = el("div");
  const tree = el("div", { class: "thread" });
  const flatBox = el("div", { class: "thread-flatlist" });
  const rows = /* @__PURE__ */ new Map();
  const status = el("p", { class: "status", role: "status", "data-inline": "" });
  main2.replaceChildren(title, ...backNodes("#/feed"), holder, tree, status);
  holder.replaceChildren(loadingScreen());
  const schedule = () => {
    drawTimer ||= setTimeout(draw, 150);
  };
  function draw() {
    drawTimer = null;
    if (!alive) return;
    const flat = state.get("settings")?.threadMode !== "nested";
    if (flat) return drawFlat();
    const { roots } = buildThread([...events.values()], focusId);
    if (!roots.length) return;
    holder.replaceChildren();
    const render2 = (node) => {
      const card = noteCard(node.event, { detail: node.event.id === focusId, nested: false });
      if (node.event.id === focusId) card.classList.add("note-focus");
      const li = el("li", { class: "thread-item", "data-depth": node.depth }, card);
      if (node.children.length) {
        li.append(el("ul", { class: node.depth >= 6 ? "thread-flat" : "thread-children" }, ...node.children.map(render2)));
      }
      return li;
    };
    tree.replaceChildren(el("ul", { class: "thread-root" }, ...roots.map(render2)));
    updateAuthors(tree);
    if (!events.has(focusId)) status.textContent = t("thread.missing");
    else status.textContent = "";
  }
  function drawFlat() {
    const focus = events.get(focusId);
    if (!focus) {
      if (events.size) status.textContent = t("thread.missing");
      return;
    }
    const chain = [focus];
    for (let p = events.get(parentId(chain[0])); p && !chain.includes(p) && chain.length < 50; p = events.get(parentId(p))) chain.unshift(p);
    const inChain = new Set(chain.map((e) => e.id));
    const kids = /* @__PURE__ */ new Map();
    for (const e of events.values()) {
      const pid = parentId(e);
      if (pid && e.kind === 1) (kids.get(pid) ?? kids.set(pid, []).get(pid)).push(e);
    }
    const desc = /* @__PURE__ */ new Set(), stack = [focusId];
    while (stack.length) for (const c of kids.get(stack.pop()) ?? []) if (!desc.has(c.id) && !inChain.has(c.id)) {
      desc.add(c.id);
      stack.push(c.id);
    }
    const replies = flatThread([...desc].map((id) => events.get(id)));
    holder.replaceChildren();
    const build = (ev, isFocus) => {
      let node = rows.get(ev.id);
      if (!node) {
        if (!isFocus) node = noteCard(ev, { nested: { row: true } });
        else {
          node = noteCard(ev, { detail: true });
          node.classList.add("note-focus");
        }
        rows.set(ev.id, node);
      }
      return node;
    };
    const heading = (text) => el("h2", { class: "thread-section" }, icon("reply", 20), el("span", {}, text));
    const nodes = [];
    if (chain.length > 1) nodes.push(heading(t("thread.before")));
    chain.forEach((ev, i) => {
      const node = build(ev, ev.id === focusId);
      node.classList.toggle("link-prev", i > 0);
      node.classList.toggle("link-next", ev.id !== focusId && i < chain.length - 1);
      nodes.push(node);
    });
    if (replies.length) nodes.push(heading(replies.length === 1 ? t("thread.replies.one") : t("thread.replies.many", { n: replies.length })));
    for (const it of replies) {
      const node = build(it.event, false);
      node.classList.toggle("link-prev", it.linkedPrev);
      node.classList.toggle("link-next", it.linkedNext);
      nodes.push(node);
    }
    if (tree.firstChild !== flatBox) tree.replaceChildren(flatBox);
    reconcile(flatBox, nodes);
    updateAuthors(tree);
    status.textContent = "";
    if (!scrolled && chain.length > 1) {
      scrolled = true;
      tree.querySelector(".note-focus")?.scrollIntoView({ block: "center" });
    }
  }
  function add(ev) {
    if (!alive || ev.kind !== 1 && !(ev.kind === 30023 && ev.id === focusId) || events.has(ev.id) || events.size >= MAX_EVENTS) return;
    events.set(ev.id, ev);
    if (ev.id === focusId) askThread(ev);
    schedule();
  }
  function askThread(focus) {
    const root = rootId(focus) ?? focus.id;
    if (asked2 === root) return;
    asked2 = root;
    const ids = [.../* @__PURE__ */ new Set([root, focus.id])];
    latest({ kinds: [1], limit: 500 }).then((evs) => evs.filter((e) => e.tags.some((tg) => tg[0] === "e" && ids.includes(tg[1]))).forEach(add));
    subs.push(pool.subscribe([
      ...root !== focus.id ? [{ ids: [root] }] : [],
      { kinds: [1], "#e": ids, limit: 200 }
    ], {
      closeOnEose: true,
      onevent: add,
      maxEvents: MAX_EVENTS,
      oneose: () => {
        if (!events.has(root)) status.textContent = t("thread.rootMissing");
      }
    }));
  }
  getEvent(focusId).then((ev) => ev && add(ev));
  subs.push(pool.subscribe([{ ids: [focusId] }], {
    closeOnEose: true,
    onevent: (ev) => {
      add(ev);
      if (ev.kind === 1) putEvent(ev);
    },
    oneose: () => {
      if (!events.has(focusId)) holder.replaceChildren(stateBlock("error", "thread.notFound"));
    }
  }));
  const stopProfiles = onProfiles(() => updateAuthors(tree));
  const stopPublished = state.on("published", (ev) => {
    if (ev?.kind === 1) add(ev);
  });
  return () => {
    alive = false;
    clearTimeout(drawTimer);
    stopProfiles();
    stopPublished();
    subs.forEach((s) => s.close());
  };
}
var HEX6421, MAX_EVENTS;
var init_thread2 = __esm({
  "js/ui/thread.js"() {
    init_backbutton();
    init_i18n();
    init_state();
    init_pool();
    init_db();
    init_nip19();
    init_thread();
    init_profiles();
    init_common();
    init_note();
    HEX6421 = /^[0-9a-f]{64}$/;
    MAX_EVENTS = 400;
  }
});

// js/ui/wallet.js
function walletSection() {
  const node = el("section", { class: "wallet" });
  const dlgOf = () => node.closest("dialog");
  const page = (...kids) => el("div", { class: "settings-body" }, ...kids);
  const open = (title, body, opener) => pushPage(dlgOf(), { title, body: page(...body), opener });
  const back = () => popPage(dlgOf());
  const statusLine = () => {
    const msg = el("p", { class: "status", role: "status" });
    return [msg, (text2, kind2 = "") => {
      msg.className = kind2 ? `status status-${kind2}` : "status";
      msg.textContent = text2;
    }];
  };
  const day = (ts) => new Date(ts * 1e3).toLocaleDateString(currentLang || void 0, { dateStyle: "medium" });
  const field = (id, label2, input) => el("div", { class: "field" }, el("label", { for: id }, label2), input);
  const statusNodes = (st) => {
    const out = [];
    const line = (text2, warn = false) => out.push(el("p", { class: warn ? "wallet-line status-warn" : "wallet-line" }, text2));
    if (!st.info.ok && !st.balance.ok && !st.budget.ok) {
      line(nwcErrMsg(st.info.error), true);
      return out;
    }
    const lost = [st.info, st.balance, st.budget].find((r) => !r.ok && ["NWC_UNAUTHORIZED", "NWC_EXPIRED"].includes(r.error?.code));
    if (lost) line(nwcErrMsg(lost.error), true);
    if (st.info.ok) {
      const { alias, methods, expiresAt } = st.info.value;
      if (alias) line(t("nwc.st.alias", { n: alias }));
      if (methods && !methods.includes("pay_invoice")) line(t("nwc.st.nopay"), true);
      if (expiresAt) line(t("nwc.st.expires", { d: day(expiresAt) }));
    }
    if (st.balance.ok) line(t("nwc.st.balance", { n: formatSats(st.balance.value.sats) }));
    if (st.budget.ok && st.budget.value) {
      const b = st.budget.value;
      const period = ["daily", "weekly", "monthly", "yearly"].includes(b.period) ? ` (${t(`nwc.period.${b.period}`)})` : "";
      line(t("nwc.st.budget", { left: formatSats(b.left), total: formatSats(b.total) }) + period + (b.renewsAt ? ` \xB7 ${t("nwc.st.renews", { d: day(b.renewsAt) })}` : ""));
      if (b.expiresAt && !(st.info.ok && st.info.value.expiresAt)) line(t("nwc.st.expires", { d: day(b.expiresAt) }));
    }
    if (!out.length) line(t("nwc.st.none"));
    return out;
  };
  const intro = (empty) => empty ? el(
    "div",
    { class: "wallet-intro" },
    el("p", { class: "wallet-intro-title" }, icon("zap", 18), el("span", {}, t("nwc.intro.title"))),
    el("p", { class: "wallet-intro-lead" }, t("nwc.intro.lead")),
    el("p", { class: "hint" }, t("nwc.intro.body")),
    el("p", { class: "hint" }, t("nwc.intro.where"))
  ) : el(
    "details",
    { class: "wallet-intro wallet-intro-compact" },
    el("summary", {}, el("span", { class: "wallet-intro-title" }, icon("zap", 18), el("span", {}, t("nwc.intro.title"))), el("span", { class: "wallet-intro-lead" }, t("nwc.intro.lead"))),
    el("p", { class: "hint" }, t("nwc.intro.body"))
  );
  let paints = /* @__PURE__ */ new Map();
  const lockBlock = () => {
    const [msg, say] = statusLine();
    if (isUnlocked()) {
      const lk = el("button", { type: "button", class: "btn btn-small" }, t("nwc.lock"));
      lk.addEventListener("click", () => {
        lock();
        draw();
      });
      return el("div", { class: "wallet-lock" }, el("p", { class: "ident" }, t("nwc.unlocked")), lk);
    }
    const pw = el("input", { type: "password", id: "nwc-unlock", autocomplete: "current-password" });
    const go = el("button", { type: "submit", class: "btn btn-primary btn-small" }, t("nwc.unlock"));
    const form = el("form", { class: "wallet-lock" }, el("p", { class: "ident" }, t("nwc.locked.state")), field("nwc-unlock", t("nwc.password"), pw), go, msg);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      go.disabled = true;
      try {
        await unlock(pw.value);
        draw();
      } catch (err) {
        say(nwcErrMsg(err), "error");
        go.disabled = false;
      }
    });
    return form;
  };
  const row = (w, many) => {
    const sub = w.lud16 && w.lud16 !== w.name ? w.lud16 : shortNpub(w.walletPubkey);
    const open2 = isUnlocked(w.id);
    const bal = el("span", { class: "wallet-bal" });
    paints.set(w.id, (pending = false) => {
      const v = walletBalances.get(w.id);
      bal.textContent = !open2 ? "" : v ? t("nwc.row.bal", { n: formatSats(v.sats) }) : pending ? "\u2026" : "";
    });
    paints.get(w.id)();
    const stateText = t(open2 ? "nwc.unlocked.short" : "nwc.locked.short");
    const b = el(
      "button",
      { type: "button", class: "wallet-row", "aria-haspopup": "true" },
      el("span", { class: "wallet-row-text" }, el("span", { class: "wallet-row-name" }, w.name, w.isDefault && many ? el("span", { class: "wallet-badge" }, t("nwc.default")) : null), el("span", { class: "wallet-row-sub" }, sub)),
      el("span", { class: "wallet-row-side" }, bal, el("span", { class: "wallet-state", role: "img", title: stateText, "aria-label": stateText }, icon(open2 ? "unlock" : "lock", 16)), el("span", { class: "nm-chev", "aria-hidden": "true" }, icon("chevron", 18)))
    );
    b.addEventListener("click", () => openDetail(w.id, b));
    return b;
  };
  const openDetail = (id, opener) => {
    const w = walletInfo(id);
    if (!w) return;
    const [msg, say] = statusLine();
    const box2 = el("div", { class: "wallet-status", "aria-live": "polite" });
    const refresh = el("button", { type: "button", class: "btn btn-small" }, t("nwc.refresh"));
    refresh.addEventListener("click", async () => {
      if (!isUnlocked(w.id)) {
        box2.replaceChildren(el("p", { class: "wallet-line status-warn" }, t("nwc.error.LOCKED")));
        return;
      }
      refresh.disabled = true;
      box2.replaceChildren(el("p", { class: "wallet-line" }, t("nwc.st.loading")));
      try {
        box2.replaceChildren(...statusNodes(await walletStatus(w.id)));
      } catch (err) {
        box2.replaceChildren(el("p", { class: "wallet-line status-warn" }, nwcErrMsg(err)));
      }
      refresh.disabled = false;
    });
    const nameId = `nwc-name-${w.id}`, limitId = `nwc-limit-${w.id}`;
    const name = el("input", { type: "text", id: nameId, maxlength: 40, value: w.name, autocomplete: "off" });
    name.addEventListener("change", () => {
      renameWallet(w.id, name.value);
      say(t("settings.saved"), "ok");
      draw();
    });
    const limit = el("input", { type: "number", id: limitId, min: 1, max: 1e6, value: String(w.maxSats), inputmode: "numeric" });
    limit.addEventListener("change", () => {
      setMaxSats(w.id, Number(limit.value));
      say(t("settings.saved"), "ok");
    });
    const actions = [];
    if (!w.isDefault) {
      const def = el("button", { type: "button", class: "btn btn-small" }, t("nwc.makedefault"));
      def.addEventListener("click", () => {
        setDefaultWallet(w.id);
        draw();
        back();
        toast(t("nwc.defaultset", { n: w.name }), { kind: "ok" });
      });
      actions.push(def);
    }
    const off = el("button", { type: "button", class: "btn btn-small btn-danger" }, t("nwc.remove"));
    off.addEventListener("click", () => {
      removeWallet(w.id);
      draw();
      back();
      toast(t("nwc.removed"), { kind: "ok" });
    });
    actions.push(off);
    open(w.name, [
      el("h3", { class: "wallet-sec" }, t("nwc.sec.info")),
      el("p", { class: "hint wallet-meta" }, `${shortNpub(w.walletPubkey)} \xB7 ${w.relays[0].replace(/^wss:\/\//, "")}${w.lud16 ? ` \xB7 ${w.lud16}` : ""}`),
      box2,
      el("div", { class: "wallet-actions" }, refresh),
      el("h3", { class: "wallet-sec" }, t("nwc.sec.settings")),
      field(nameId, t("nwc.name"), name),
      field(limitId, t("nwc.limit"), limit),
      el("h3", { class: "wallet-sec" }, t("nwc.sec.actions")),
      el("div", { class: "wallet-actions" }, ...actions),
      msg
    ], opener);
  };
  const openAdd = (opener) => {
    const existing = walletList().length > 0;
    const pwLabel = existing ? t("nwc.samepassword") : t("nwc.newpassword");
    const pwAuto = existing ? "current-password" : "new-password";
    const [pMsg, pSay] = statusLine();
    const [aMsg, aSay] = statusLine();
    const run = (go, say, fn) => async (e) => {
      e.preventDefault();
      go.disabled = true;
      say("");
      try {
        await fn();
      } catch (err) {
        say(nwcErrMsg(err), "error");
        go.disabled = false;
      }
    };
    const pName = el("input", { type: "text", id: "nwc-p-name", maxlength: 40, autocomplete: "off" });
    const pUri = el("input", { type: "password", id: "nwc-uri", autocomplete: "off", autocapitalize: "off", spellcheck: "false", placeholder: "nostr+walletconnect://…" });
    const pPw = el("input", { type: "password", id: "nwc-pw", autocomplete: pwAuto });
    const pLimit = el("input", { type: "number", id: "nwc-limit", min: 1, max: 1e6, value: String(DEFAULT_MAX_SATS), inputmode: "numeric" });
    const pGo = el("button", { type: "submit", class: "btn btn-primary" }, t("nwc.save"));
    const pForm = el("form", { class: "form" }, el("p", { class: "hint" }, t("nwc.intro.where")), field("nwc-p-name", t("nwc.name"), pName), field("nwc-uri", t("nwc.uri"), pUri), field("nwc-pw", pwLabel, pPw), field("nwc-limit", t("nwc.limit"), pLimit), pGo, pMsg);
    pForm.addEventListener("submit", run(pGo, pSay, async () => {
      await saveWallet(pUri.value, pPw.value, { name: pName.value, maxSats: Number(pLimit.value) });
      draw();
      back();
      toast(t("nwc.saved"), { kind: "ok" });
    }));
    const aName = el("input", { type: "text", id: "nwc-a-name", maxlength: 40, autocomplete: "off" });
    const aBase = el("input", { type: "url", id: "nwc-a-base", value: "https://nwc.getalby.com/apps/new", autocapitalize: "off", spellcheck: "false" });
    const aPw = el("input", { type: "password", id: "nwc-a-pw", autocomplete: pwAuto });
    const aLimit = el("input", { type: "number", id: "nwc-a-limit", min: 1, max: 1e6, value: String(DEFAULT_MAX_SATS), inputmode: "numeric" });
    const aGo = el("button", { type: "submit", class: "btn btn-small" }, t("nwc.authorize"));
    const aForm = el("form", { class: "form" }, el("p", { class: "hint" }, t("nwc.authorize.hint")), field("nwc-a-name", t("nwc.name"), aName), field("nwc-a-base", t("nwc.authurl"), aBase), field("nwc-a-pw", pwLabel, aPw), field("nwc-a-limit", t("nwc.limit"), aLimit), aGo, aMsg);
    aForm.addEventListener("submit", run(aGo, aSay, async () => {
      const url = await beginAuthorization({ base: aBase.value, name: aName.value, password: aPw.value, maxSats: Number(aLimit.value) });
      location.assign(url);
    }));
    open(t("nwc.add.title"), [
      el("h3", { class: "wallet-sec" }, t("nwc.add.paste")),
      pForm,
      el("details", { class: "wallet-more" }, el("summary", {}, t("nwc.add.authorize")), aForm)
    ], opener);
  };
  const refreshBalances = (list) => {
    const now2 = Date.now();
    for (const w of list) {
      const cached = walletBalances.get(w.id);
      if (!isUnlocked(w.id) || walletBalBusy.has(w.id) || cached && now2 - cached.at < BAL_TTL) continue;
      walletBalBusy.add(w.id);
      paints.get(w.id)?.(true);
      walletBalance(w.id).then((sats) => {
        walletBalances.set(w.id, { sats, at: Date.now() });
      }, () => {
        walletBalances.delete(w.id);
      }).finally(() => {
        walletBalBusy.delete(w.id);
        if (node.isConnected) paints.get(w.id)?.();
      });
    }
  };
  const draw = () => {
    const list = walletList();
    if (!isUnlocked()) walletBalances.clear();
    paints = /* @__PURE__ */ new Map();
    const kids = [];
    const rows = list.map((w) => row(w, list.length > 1));
    if (rows.length) kids.push(el("div", { class: "wallet-rows" }, ...rows));
    else kids.push(intro(true));
    if (list.length >= MAX_WALLETS) kids.push(el("p", { class: "hint" }, t("nwc.max", { n: MAX_WALLETS })));
    else {
      const add = el("button", { type: "button", class: "btn btn-primary wallet-add-btn" }, icon("plus", 16), t("nwc.add.btn"));
      add.addEventListener("click", () => openAdd(add));
      kids.push(add);
    }
    if (list.length) kids.push(intro(false), lockBlock());
    node.replaceChildren(...kids);
    refreshBalances(list);
  };
  draw();
  return node;
}
var walletBalances, walletBalBusy, BAL_TTL;
var init_wallet2 = __esm({
  "js/ui/wallet.js"() {
    walletBalances = /* @__PURE__ */ new Map();
    walletBalBusy = /* @__PURE__ */ new Set();
    BAL_TTL = 6e4;
    init_i18n();
    init_wallet();
    init_zap2();
    init_common();
    init_sheetnav();
  }
});

// js/ui/mute.js
function muteSection(only) {
  const node = el("section", { class: `mute mute-${only}` });
  const msg = el("p", { class: "status", role: "status" });
  const say = (text2, kind2 = "") => {
    msg.className = kind2 ? `status status-${kind2}` : "status";
    msg.textContent = text2;
  };
  const run2 = async (ops) => {
    say(t("lists.publishing"));
    try {
      const res = await editMute(ops);
      say(res.ok ? t("lists.published", { ok: res.ok, total: res.total }) : t("lists.publish.failed", { ok: res.ok, total: res.total }), publishKind(res));
    } catch (e) {
      say(t(e.message === "NO_CHANGE" ? "mute.nochange" : e.message === "INVALID_VALUE" ? "mute.invalid" : "compose.err.generic"), e.message === "NO_CHANGE" ? "" : "error");
    }
  };
  const KINDS2 = {
    accounts: { op: "pubkey", current: (m) => m.pubkeys, label: (pk) => authorLink(pk) },
    threads: { op: "event", current: (m) => m.events, label: (id) => el("span", { class: "mute-label" }, `${id.slice(0, 12)}\u2026`) },
    words: { op: "word", current: (m) => m.words, label: (w) => el("span", { class: "mute-label" }, w) },
    hashtags: { op: "hashtag", current: (m) => m.hashtags, label: (h) => el("span", { class: "mute-label" }, `#${h}`) }
  };
  const kind = KINDS2[only];
  const shown = [];
  const isTag = only === "hashtags";
  const draw = () => {
    const m = muteList();
    kind.current(m).forEach((v) => {
      if (!shown.includes(v)) shown.push(v);
    });
    if (only === "accounts") shown.forEach(requestProfile);
    const rows = shown.map((v) => {
      const masked = kind.current(muteList()).includes(v);
      const b = el("button", { type: "button", class: masked ? "btn-row btn-row-fill" : "btn-row" }, t(masked ? "profile.unhide" : "profile.hide"));
      if (only === "accounts") b.title = t(masked ? "mute.unmute" : "mute.account");
      b.addEventListener("click", () => {
        b.disabled = true;
        run2([{ type: masked ? "remove" : "add", kind: kind.op, value: v }]);
      });
      return el("li", { class: "has-action" }, kind.label(v), b);
    });
    const parts = [el("p", { class: "hint" }, t(`mute.desc.${only}`))];
    if (getSigner() && (only === "words" || isTag)) {
      const input = el("input", { type: "text", maxlength: 100, autocomplete: "off", autocapitalize: "off", "aria-label": t(isTag ? "mute.add.hashtag" : "mute.add.word"), value: isTag ? "#" : "" });
      const add = el("button", { type: "submit", class: "btn btn-primary" }, t("mute.add"));
      const form = el("form", { class: "form" }, el("label", {}, t(isTag ? "mute.add.hashtag" : "mute.add.word"), input), add);
      if (isTag) {
        input.addEventListener("input", () => {
          const v = `#${input.value.replace(/#/g, "")}`;
          if (v !== input.value) input.value = v;
        });
      }
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const v = isTag ? input.value.replace(/#/g, "").trim() : input.value;
        input.value = isTag ? "#" : "";
        run2([{ type: "add", kind: kind.op, value: v }]);
      });
      parts.push(form);
    }
    parts.push(rows.length ? el("ul", { class: "sheet-people" }, ...rows) : el("p", { class: "hint" }, t(`mute.none.${only}`)), msg);
    node.replaceChildren(...parts);
  };
  draw();
  const offMute = state.on("mute", () => {
    if (!node.contains(document.activeElement) || document.activeElement.tagName === "BUTTON") draw();
  });
  const offProfiles = onProfiles(() => updateAuthors(node));
  const stop = () => {
    offMute();
    offProfiles();
  };
  return { node, stop };
}
var nameOf2;
var init_mute3 = __esm({
  "js/ui/mute.js"() {
    init_i18n();
    init_state();
    init_mute2();
    init_profiles();
    init_auth();
    init_nip19();
    init_choice();
    init_common();
    nameOf2 = (pk) => {
      const p = getCached(pk);
      return p?.displayName || p?.name || shortNpub(pk);
    };
  }
});

// js/ui/backup.js
function backupSection() {
  const msg = el("p", { class: "status", role: "status" });
  const say = (text2, kind2 = "") => {
    msg.className = kind2 ? `status status-${kind2}` : "status";
    msg.textContent = text2;
  };
  const exp = el("button", { type: "button", class: "btn btn-primary" }, t("backup.export"));
  exp.addEventListener("click", () => {
    const data = buildBackup({ settings: state.get("settings"), lists: state.get("lists"), mute: muteList() });
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = el("a", { href: URL.createObjectURL(blob), download: `nostr-client-${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
    say(t("backup.exported"), "ok");
  });
  const file = el("input", { type: "file", accept: "application/json,.json", id: "backup-file" });
  const preview2 = el("div", {});
  file.addEventListener("change", async () => {
    preview2.replaceChildren();
    msg.textContent = "";
    const f = file.files?.[0];
    if (!f) return;
    if (f.size > MAX_BACKUP_BYTES) {
      say(t("backup.error.TOO_BIG"), "error");
      return;
    }
    let parsed;
    try {
      parsed = parseBackup(await f.text());
    } catch (e) {
      say(t(`backup.error.${["TOO_BIG", "PRIVATE_KEY", "WRONG_APP"].includes(e.code) ? e.code : "INVALID"}`), "error");
      return;
    }
    const plan = importPlan(parsed, { lists: state.get("lists"), mute: muteList() });
    const canSign = !!getSigner();
    const apply3 = el("button", { type: "button", class: "btn btn-primary" }, t("backup.apply"));
    apply3.addEventListener("click", async () => {
      apply3.disabled = true;
      const log = [];
      let bad = false;
      if (Object.keys(plan.settings).length) {
        state.set("settings", updateSettings(plan.settings));
        log.push(t("backup.done.settings"));
      }
      if (canSign) {
        let ok = 0, fail2 = 0;
        for (const { key, op } of plan.relayOps) {
          say(t("lists.publishing"));
          try {
            const r = await editList(key, op, { signer: getSigner() });
            r.ok ? ok++ : fail2++;
          } catch {
            fail2++;
          }
        }
        if (fail2) bad = true;
        if (plan.relayOps.length) log.push(t("backup.done.relays", { ok, fail: fail2 }));
        if (plan.muteOps.length) {
          try {
            const r = await editMute(plan.muteOps);
            if (!r.ok) bad = true;
            log.push(t(r.ok ? "backup.done.mute" : "backup.done.mutefail", { n: plan.muteOps.length }));
          } catch {
            bad = true;
            log.push(t("backup.done.mutefail", { n: plan.muteOps.length }));
          }
        }
      }
      say(log.join(" "), bad ? "warn" : "ok");
      preview2.replaceChildren();
    });
    preview2.replaceChildren(
      el("p", {}, t("backup.preview", { relays: plan.relayOps.length, mute: plan.muteOps.length, skipped: parsed.skipped })),
      ...canSign ? [] : [el("p", { class: "status warn" }, t("backup.nosigner"))],
      apply3
    );
  });
  return el(
    "section",
    { class: "backup" },
    el("h2", {}, t("backup.title")),
    el("p", { class: "hint" }, t("backup.hint")),
    el("p", {}, exp),
    el("label", { for: "backup-file" }, t("backup.import")),
    file,
    preview2,
    msg
  );
}
var init_backup2 = __esm({
  "js/ui/backup.js"() {
    init_i18n();
    init_state();
    init_auth();
    init_settings();
    init_account();
    init_mute2();
    init_backup();
    init_common();
  }
});

// js/ui/mediaservers.js
function mediaServersSection() {
  const status = el("p", { class: "status", role: "status" });
  const ul = el("ul", { class: "relays" });
  const say = (kind2, text2) => {
    status.className = kind2 ? `status status-${kind2}` : "status";
    status.textContent = text2;
  };
  const save = (list) => {
    state.set("settings", updateSettings({ mediaServers: list, mediaServersSet: true }));
    draw();
    say("ok", t("settings.saved"));
  };
  const host = (u) => u.replace(/^https:\/\//, "");
  function draw() {
    const list = mediaServers(state.get("settings"));
    ul.replaceChildren(...list.map((url, i) => {
      const meta = t(i === 0 ? "media.srv.default" : "media.srv.fallback", { n: i });
      const body = el("div", { class: "relay-body" }, el("span", { class: "ident" }, host(url)), el("span", { class: "relay-meta" }, meta));
      const li = el("li", { class: "relay" }, body);
      if (i > 0) {
        const top = el("button", { type: "button", class: "btn-row", "aria-label": t("media.srv.makeDefault.of", { server: host(url) }) }, t("media.srv.makeDefault"));
        top.addEventListener("click", () => save([url, ...list.filter((x) => x !== url)]));
        li.append(top);
      }
      const del = el("button", { type: "button", class: "btn-row", "aria-label": t("lists.remove.of", { relay: host(url) }) }, t("lists.remove"));
      del.addEventListener("click", () => {
        if (list.length === 1) {
          say("error", t("media.err.last"));
          return;
        }
        save(list.filter((x) => x !== url));
      });
      li.append(del);
      return li;
    }));
  }
  const input = el("input", { type: "text", id: "add-media-server", name: "add-media-server", placeholder: "https://blossom.exemple.com", inputmode: "url", autocapitalize: "none", autocomplete: "off", spellcheck: "false" });
  const form = el("form", { class: "add-relay" }, el("label", { for: input.id }, t("media.srv.add.label")), input, el("button", { type: "submit", class: "btn btn-primary" }, t("lists.add")));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (!v) return;
    const url = normalizeServerUrl(v);
    const list = mediaServers(state.get("settings"));
    if (!url) {
      say("error", t("media.err.url"));
      return;
    }
    if (list.includes(url)) {
      say("error", t("media.err.dup"));
      return;
    }
    if (list.length >= MAX_SERVERS) {
      say("error", t("media.err.max", { n: MAX_SERVERS }));
      return;
    }
    input.value = "";
    save([...list, url]);
  });
  draw();
  const mirror = el("input", { type: "checkbox", id: "mirrorMedia", name: "mirrorMedia", checked: state.get("settings")?.mirrorMedia === true, "aria-describedby": "mirrorMedia-hint" });
  mirror.addEventListener("change", () => {
    state.set("settings", updateSettings({ mirrorMedia: mirror.checked }));
    say("ok", t("settings.saved"));
  });
  const mirrorField = el("div", { class: "field check" }, mirror, el("label", { for: "mirrorMedia" }, t("media.srv.mirror")), el("p", { class: "hint", id: "mirrorMedia-hint" }, t("media.srv.mirror.hint")));
  const session = state.get("session");
  const confirmBox = el("div", { class: "media-confirm", role: "group", hidden: "" });
  const askConfirm = (text2, onYes) => {
    const yes = el("button", { type: "button", class: "btn btn-primary" }, t("media.srv.confirm"));
    const no = el("button", { type: "button", class: "btn" }, t("media.srv.cancel"));
    const close = () => {
      confirmBox.hidden = true;
      confirmBox.replaceChildren();
    };
    yes.addEventListener("click", () => {
      close();
      onYes();
    });
    no.addEventListener("click", close);
    confirmBox.replaceChildren(el("p", {}, text2), el("div", { class: "row" }, yes, no));
    confirmBox.hidden = false;
  };
  const PUB_ERRORS = { NO_SIGNER: "lists.err.signer", SIGN_FAILED: "lists.err.sign" };
  const publishBtn = el("button", { type: "button", class: "btn" }, t("media.srv.publish"));
  publishBtn.addEventListener("click", () => askConfirm(t("media.srv.publish.confirm"), async () => {
    say("", t("lists.publishing"));
    publishBtn.disabled = true;
    try {
      const res = await publishEvent(serverListTemplate(mediaServers(state.get("settings"))));
      if (res.queued) say("", t("compose.queued"));
      else say(publishKind(res), t(res.ok ? "lists.published" : "lists.publish.failed", { ok: res.ok, total: res.total }));
    } catch (e) {
      say("error", t(PUB_ERRORS[e.message] ?? "lists.err.generic"));
    } finally {
      publishBtn.disabled = false;
    }
  }));
  const fetchBtn = el("button", { type: "button", class: "btn" }, t("media.srv.fetch"));
  fetchBtn.addEventListener("click", () => {
    say("", t("media.srv.fetching"));
    fetchBtn.disabled = true;
    let latest2 = null;
    loadReplaceable(10063, session.pubkey, (ev) => {
      latest2 = ev;
    }, () => {
      fetchBtn.disabled = false;
      const list = parseServerList(latest2);
      if (!list.length) {
        say("warn", t("media.srv.fetch.none"));
        return;
      }
      say("", "");
      askConfirm(t("media.srv.fetch.confirm", { servers: list.map(host).join(", ") }), () => save(list));
    });
  });
  const sync = session ? el(
    "div",
    { class: "media-sync" },
    el("h3", { class: "list-title" }, t("media.srv.sync")),
    el("p", { class: "hint" }, t(getSigner() ? "media.srv.sync.hint" : "media.srv.sync.hint.ro")),
    el("div", { class: "row" }, ...getSigner() ? [publishBtn] : [], fetchBtn),
    confirmBox
  ) : null;
  return el("section", { class: "relay-list" }, el("p", { class: "hint" }, t("media.srv.hint")), ul, form, mirrorField, sync, status);
}
var init_mediaservers = __esm({
  "js/ui/mediaservers.js"() {
    init_i18n();
    init_state();
    init_settings();
    init_blossom();
    init_auth();
    init_publish();
    init_replaceable();
    init_common();
  }
});

// js/ui/settings.js
function select(id, labelKey, options, value, onChange) {
  const sel = choice({ id, choices: options, value, title: t(labelKey) });
  sel.addEventListener("change", () => onChange(sel.value));
  return el("div", { class: "field" }, el("label", { for: id }, t(labelKey)), sel);
}
function checkbox(id, labelKey, hintKey, checked, onChange) {
  const box2 = el("input", { type: "checkbox", id, name: id, checked, "aria-describedby": `${id}-hint` });
  box2.addEventListener("change", () => onChange(box2.checked));
  return el(
    "div",
    { class: "field check" },
    box2,
    el("label", { for: id }, t(labelKey)),
    el("p", { class: "hint", id: `${id}-hint` }, t(hintKey))
  );
}
function previewServiceField(s, save, status) {
  const input = el("input", { type: "url", id: "previewService", name: "previewService", value: s.previewService, autocomplete: "off", spellcheck: "false", "aria-describedby": "previewService-hint" });
  input.addEventListener("change", () => {
    const v = input.value.trim();
    if (!validTemplate(v)) {
      status.className = "status status-error";
      status.textContent = t("settings.previewService.invalid");
      input.value = s.previewService;
      return;
    }
    s = { ...s, previewService: v };
    save({ previewService: v });
  });
  return el(
    "div",
    { class: "field" },
    el("label", { for: "previewService" }, t("settings.previewService")),
    input,
    el("p", { class: "hint", id: "previewService-hint" }, t("settings.previewService.hint"))
  );
}
function listsSection() {
  const refresh = el("button", { type: "button", class: "btn" }, t("lists.refresh"));
  refresh.addEventListener("click", () => {
    const s = state.get("session");
    if (s) loadAccountLists(s.pubkey);
  });
  const status = el("p", { class: "status", role: "status" });
  let busy2 = false;
  const boxes = /* @__PURE__ */ new Map();
  const roleSelect = (id, read3, write2) => choice({ id, cls: "choice-inline", choices: [["rw", "role.rw"], ["r", "role.r"], ["w", "role.w"]], value: read3 && write2 ? "rw" : read3 ? "r" : "w", title: t("lists.role") });
  const roleOf = (v) => ({ read: v !== "w", write: v !== "r" });
  const run2 = async (key, op, box2) => {
    if (busy2) return;
    busy2 = true;
    box2.msg.className = "status";
    box2.msg.replaceChildren(t("lists.publishing"));
    drawAll();
    try {
      const res = await editList(key, op, {
        signer: getSigner(),
        onProgress: (p) => box2.msg.replaceChildren(t("lists.progress.pub", { done: p.done, total: p.total }))
      });
      showResult2(box2, key, res, null);
    } catch (e) {
      box2.msg.className = "status status-error";
      box2.msg.replaceChildren(t(EDIT_ERRORS[e.message] ?? "lists.err.generic"));
    } finally {
      busy2 = false;
      drawAll(true);
    }
  };
  const showResult2 = (box2, key, res) => {
    box2.msg.className = `status status-${publishKind(res)}`;
    const detail = el(
      "details",
      {},
      el("summary", {}, t("lists.details")),
      el("ul", { class: "relays" }, ...res.results.map((r) => el(
        "li",
        { class: "relay" },
        el("span", { class: `dot dot-${r.ok ? "open" : "closed"}`, "aria-hidden": "true" }),
        el(
          "div",
          { class: "relay-body" },
          el("span", { class: "ident" }, r.url.replace(/^wss:\/\//, "")),
          el("span", { class: "relay-meta" }, r.ok ? t("lists.accepted") : `${t("lists.refused")}${r.message ? ` : ${r.message}` : ""}`)
        )
      )))
    );
    const nodes = [el("span", {}, t(res.ok ? "lists.published" : "lists.publish.failed", { ok: res.ok, total: res.total })), detail];
    if (!res.ok) {
      const again = el("button", { type: "button", class: "btn" }, t("lists.retry"));
      again.addEventListener("click", async () => {
        if (busy2) return;
        busy2 = true;
        again.disabled = true;
        try {
          showResult2(box2, key, await publishListEvent(key, res.event, null));
        } finally {
          busy2 = false;
          drawAll(true);
        }
      });
      nodes.push(again);
    }
    box2.msg.replaceChildren(...nodes);
  };
  const row = (key, box2, r, live2, editable) => {
    const meta = [];
    if (live2) {
      meta.push(t(`relay.${live2.state}`));
      if (live2.state === "open" && live2.latency != null) meta.push(`${live2.latency} ms`);
      if (live2.authenticated) meta.push(t("relay.auth"));
    }
    const body = el("div", { class: "relay-body" }, el("span", { class: "ident" }, r.url.replace(/^wss:\/\//, "")));
    if (key === "pub" && !editable) meta.unshift(t(r.read && r.write ? "role.rw" : r.read ? "role.r" : "role.w"));
    if (meta.length) body.append(el("span", { class: "relay-meta" }, meta.join(" \xB7 ")));
    const li = el("li", { class: "relay" }, live2 ? el("span", { class: `dot dot-${live2.state}`, "aria-hidden": "true" }) : null, body);
    if (editable) {
      if (key === "pub") {
        const sel = roleSelect(`role-${key}-${r.url}`, r.read, r.write);
        sel.setAttribute("aria-label", t("lists.role.of", { relay: r.url.replace(/^wss:\/\//, "") }));
        sel.disabled = busy2;
        sel.addEventListener("change", () => run2(key, { type: "role", url: r.url, ...roleOf(sel.value) }, box2));
        li.append(sel);
      }
      const del = el("button", { type: "button", class: "btn-row", "aria-label": t("lists.remove.of", { relay: r.url.replace(/^wss:\/\//, "") }) }, t("lists.remove"));
      del.disabled = busy2;
      del.addEventListener("click", () => run2(key, { type: "remove", url: r.url }, box2));
      li.append(del);
    }
    return li;
  };
  const makeBox = (key) => {
    const box2 = { key, date: el("p", { class: "hint" }), ul: el("ul", { class: "relays" }), msg: el("p", { class: "status", role: "status" }), sig: "" };
    const input = el("input", { type: "text", id: `add-${key}`, name: `add-${key}`, placeholder: "wss://relais.exemple.com", inputmode: "url", autocapitalize: "none", autocomplete: "off", spellcheck: "false" });
    const sel = key === "pub" ? roleSelect(`add-role-${key}`, true, true) : null;
    const add = el("button", { type: "submit", class: "btn btn-primary" }, t("lists.add"));
    box2.form = el("form", { class: "add-relay" }, el("label", { for: `add-${key}` }, t("lists.add.label")), input, sel, add);
    box2.form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) return;
      await run2(key, { type: "add", url: v, ...sel ? roleOf(sel.value) : {} }, box2);
      if (!box2.msg.classList.contains("status-error")) input.value = "";
    });
    box2.add = add;
    box2.input = input;
    box2.node = el("div", { class: "relay-list" }, el("h3", { class: "list-title" }, t(`lists.${key}`)), box2.date, box2.ul, box2.form, box2.msg);
    return box2;
  };
  for (const key of LIST_KEYS) boxes.set(key, makeBox(key));
  function drawAll(force = false) {
    const lists = state.get("lists");
    const prog = state.get("listsProgress");
    const editable = !!getSigner();
    const live2 = new Map(pool.status().map((r) => [r.url, r]));
    status.textContent = prog.running ? prog.total ? t("lists.progress", { done: prog.done, total: prog.total }) : t("lists.checking") : "";
    refresh.disabled = prog.running;
    for (const [key, box2] of boxes) {
      const info = lists[key];
      box2.date.textContent = info ? t("lists.date", { date: fmtDate(info.created_at) }) : t(lists.status === "loading" || prog.running ? "lists.checking" : "lists.none");
      box2.form.hidden = !editable;
      box2.add.disabled = busy2;
      box2.input.disabled = busy2;
      const sig = JSON.stringify([info?.event?.id, editable, busy2, key === "pub" || key === "dm" ? [...live2.values()].map((r) => [r.url, r.state, r.latency, r.authenticated]) : 0]);
      if (sig === box2.sig || !force && box2.ul.contains(document.activeElement)) continue;
      box2.sig = sig;
      box2.ul.replaceChildren(...(info?.relays ?? []).map((r) => row(key, box2, r, key === "pub" || key === "dm" ? live2.get(r.url) : null, editable)));
    }
  }
  const offs = [state.on("lists", () => drawAll()), state.on("listsProgress", () => drawAll()), pool.onChange(() => drawAll())];
  drawAll();
  const hint = getSigner() ? el("p", { class: "hint" }, t("lists.edit.hint")) : el("p", { class: "hint" }, t("lists.nosigner.hint"));
  const footer = el("div", { class: "relay-foot" }, el("div", { class: "row" }, refresh), status);
  const subs = [...boxes.values()].map((b) => ({ id: b.key, label: t(`lists.${b.key}`), build: () => ({ node: [hint, b.node, footer] }) }));
  return { subs, intro: hint, node: el("section", {}, el("h2", { class: "section-title" }, t("settings.lists")), hint, ...[...boxes.values()].map((b) => b.node), el("div", { class: "row" }, refresh), status), stop: () => offs.forEach((f) => f()) };
}
function accountSection() {
  const s = state.get("session");
  if (!s) return el(
    "section",
    {},
    el("h2", { class: "section-title" }, t("settings.account")),
    el("p", {}, t("settings.account.none")),
    el("a", { class: "btn", href: "#/login" }, t("login.cta"))
  );
  const caps = signerCapabilities(s);
  const out = el("button", { type: "button", class: "btn" }, t("login.logout"));
  out.addEventListener("click", () => {
    logout();
    location.hash = "#/login";
  });
  return el(
    "section",
    {},
    el("h2", { class: "section-title" }, t("settings.account")),
    el("p", {}, t(`login.connected.${s.method}`)),
    el("p", { class: "ident" }, npubEncode(s.pubkey)),
    el("p", { class: "hint" }, t("settings.signer.nip44", { state: t(`settings.signer.${caps.nip44}`) })),
    ...caps.nip44 === "no" ? [el("p", { class: "hint" }, t("settings.signer.nip44.missing"))] : [],
    out
  );
}
function buildSection(id) {
  const s = state.get("settings");
  const status = el("p", { class: "status", role: "status" });
  const save = (patch) => {
    state.set("settings", updateSettings(patch));
    status.className = "status status-ok";
    status.textContent = t("settings.saved");
  };
  const form = (...fields) => {
    const f = el("form", { class: "form" }, ...fields, status);
    f.addEventListener("submit", (e) => e.preventDefault());
    return f;
  };
  if (id === "account") return { node: accountSection() };
  if (id === "appearance") return { node: form(
    select("lang", "settings.lang", [["fr", "lang.fr"], ["en", "lang.en"]], s.lang, (v) => save({ lang: v })),
    select("threadMode", "settings.threadMode", [["flat", "threadMode.flat"], ["nested", "threadMode.nested"]], s.threadMode ?? "flat", (v) => save({ threadMode: v }))
  ) };
  if (id === "general") {
    const f = form(
      checkbox("loadMedia", "settings.media", "settings.media.hint", s.loadMedia, (v) => save({ loadMedia: v })),
      checkbox("linkPreviews", "settings.previews", "settings.previews.hint", s.linkPreviews !== false, (v) => save({ linkPreviews: v })),
      previewServiceField(s, save, status),
      checkbox("shareClient", "settings.shareClient", "settings.shareClient.hint", s.shareClient !== false, (v) => save({ shareClient: v })),
      ...typeof Notification !== "undefined" ? [checkbox("browserNotify", "settings.notify", "settings.notify.hint", s.browserNotify, async (v) => {
        if (v && Notification.permission !== "granted") {
          let perm = "denied";
          try {
            perm = await Notification.requestPermission();
          } catch {
          }
          if (perm !== "granted") {
            status.className = "status status-error";
            status.textContent = t("settings.notify.denied");
            const box2 = f.querySelector("input[name=browserNotify]");
            if (box2) box2.checked = false;
            return;
          }
        }
        save({ browserNotify: v });
      })] : []
    );
    return { node: f };
  }
  if (id === "relays") {
    const l = listsSection();
    return { node: l.intro, stop: l.stop, subs: l.subs };
  }
  if (id === "mute") {
    const labelOf = (k) => {
      const c = muteList();
      return t(`mute.${k}`, { n: { accounts: c.pubkeys, words: c.words, hashtags: c.hashtags, threads: c.events }[k].length });
    };
    const subs = ["accounts", "threads", "words", "hashtags"].map((k) => ({ id: k, label: labelOf(k), labelOf: () => labelOf(k), build: () => muteSection(k) }));
    return { node: el("p", { class: "hint" }, t("mute.hint")), subs };
  }
  if (id === "media") return { node: mediaServersSection() };
  if (id === "wallet") return { node: walletSection() };
  return { node: backupSection() };
}
var fmtDate, EDIT_ERRORS, SECTIONS, available;
var init_settings2 = __esm({
  "js/ui/settings.js"() {
    init_linkpreview();
    init_i18n();
    init_state();
    init_settings();
    init_pool();
    init_account();
    init_relaylists();
    init_nip19();
    init_auth();
    init_wallet2();
    init_mute3();
    init_mute2();
    init_backup2();
    init_mediaservers();
    init_choice();
    init_common();
    fmtDate = (ts) => new Intl.DateTimeFormat(document.documentElement.lang || "fr", { dateStyle: "long", timeStyle: "short" }).format(new Date(ts * 1e3));
    EDIT_ERRORS = {
      INVALID_URL: "lists.err.url",
      DUPLICATE: "lists.err.dup",
      MAX: "lists.err.max",
      LAST: "lists.err.last",
      NOT_FOUND: "lists.err.url",
      INVALID_ROLE: "lists.err.role",
      NO_SIGNER: "lists.err.signer",
      SIGN_FAILED: "lists.err.sign"
    };
    SECTIONS = [
      { id: "account", icon: "user", needs: null },
      { id: "appearance", icon: "settings", needs: null },
      { id: "general", icon: "search", needs: null },
      { id: "relays", icon: "repost", needs: "session" },
      { id: "media", icon: "imageplus", needs: null },
      { id: "mute", icon: "mute", needs: "session" },
      { id: "wallet", icon: "wallet", needs: "signer" },
      { id: "backup", icon: "copy", needs: "session" }
    ];
    available = (sec) => sec.needs === null || (sec.needs === "session" ? !!state.get("session") : !!getSigner());
  }
});

// js/ui/settingswin.js
function openSettings(path = [], opener = null) {
  const stops = [];
  let dlg = null;
  const openRubric = (sec, from, subId = null) => {
    const built = buildSection(sec.id);
    if (built.stop) stops.push(built.stop);
    const title = t(`settings.sec.${sec.id}`);
    const instant = !from;
    if (!built.subs) {
      pushPage(dlg, { title, body: wrap2(built.node), opener: from, instant, noBack: !from });
      return;
    }
    const openSub = (sub5, b, direct2 = false) => {
      const r = sub5.build();
      if (r.stop) stops.push(r.stop);
      const pg = pushPage(dlg, { title: sub5.label, body: wrap2(r.node), opener: b, instant: direct2, noBack: direct2 });
      if (sub5.labelOf) opened.set(sub5, pg.page);
    };
    const opened = /* @__PURE__ */ new Map();
    const rows2 = built.subs.map((sub5) => subMenuRow(null, sub5.label, (b) => openSub(sub5, b)));
    if (built.subs.some((x) => x.labelOf)) {
      stops.push(state.on("mute", () => {
        built.subs.forEach((sub5, i) => {
          if (!sub5.labelOf) return;
          const txt = sub5.labelOf();
          const span = rows2[i].querySelector(":scope > span:not(.nm-chev)");
          if (span && span.textContent !== txt) span.textContent = txt;
          const pg = opened.get(sub5);
          const h = pg?.querySelector(".sheet-subhead > h2");
          if (h && h.textContent !== txt) {
            h.textContent = txt;
            pg.setAttribute("aria-label", txt);
          }
        });
      }));
    }
    pushPage(dlg, { title, body: [wrap2(built.node), menu(rows2)], opener: from, instant, noBack: !from });
    const direct = subId && built.subs.find((x) => x.id === subId);
    if (direct) openSub(direct, null, true);
  };
  const rows = SECTIONS.filter(available).map((sec) => subMenuRow(sec.icon, t(`settings.sec.${sec.id}`), (b) => openRubric(sec, b)));
  dlg = openSheet({ title: t("nav.settings"), body: menu(rows), opener, cls: "settings-win", onClose: () => stops.forEach((f) => f()) });
  const first2 = SECTIONS.find((x) => x.id === path[0] && available(x));
  if (first2) openRubric(first2, null, path[1] ?? null);
  return dlg;
}
var wrap2, menu;
var init_settingswin = __esm({
  "js/ui/settingswin.js"() {
    init_i18n();
    init_common();
    init_icons();
    init_listwindow();
    init_sheetnav();
    init_settings2();
    wrap2 = (node) => el("div", { class: "settings-body" }, ...Array.isArray(node) ? node : [node]);
    menu = (rows) => el("ul", { class: "drawer-list nm-list" }, ...rows.map((b) => el("li", {}, b)));
  }
});

// js/ui/login.js
function renderConnected(main2, session) {
  const npub = npubEncode(session.pubkey);
  const out = el("button", { type: "button", class: "btn" }, t("login.logout"));
  out.addEventListener("click", () => {
    logout();
    renderLogin(main2);
  });
  main2.replaceChildren(
    pageTitle("nav.login"),
    el("p", {}, t(`login.connected.${session.method}`)),
    el("p", { class: "ident" }, npub),
    el("div", { class: "row" }, el("a", { class: "btn", href: `#/profile/${npub}` }, t("nav.profile")), out)
  );
}
function renderLogin(main2) {
  const session = state.get("session");
  if (session) return renderConnected(main2, session);
  const logo = el(
    "div",
    { class: "login-logo" },
    el("img", { src: "img/logo-libestria.webp", alt: "Libestria", width: 128, height: 128, decoding: "async" })
  );
  const welcome = el(
    "div",
    { class: "login-welcome" },
    el("h2", {}, t("login.welcome.title")),
    el("p", {}, t("login.welcome.tagline")),
    el("p", {}, ...t("login.welcome.keys").split(/(NIP-\d+)/).map((x) => /^NIP-\d+$/.test(x) ? el("span", { class: "nowrap" }, x) : x))
  );
  const cta = el("button", { type: "button", class: "btn btn-primary btn-accent login-cta", "aria-haspopup": "dialog" }, t("login.cta"));
  cta.addEventListener("click", () => openLoginMenu(cta));
  main2.replaceChildren(pageTitle("nav.login"), logo, welcome, el("div", { class: "login-cta-wrap" }, cta));
}
function openLoginMenu(opener) {
  const dlg = el("dialog", { class: "note-menu login-menu", "aria-label": t("login.cta"), tabindex: "-1", autofocus: "" });
  const close = closeButton(t("shell.menu.close"));
  close.addEventListener("click", () => dlg.close());
  const finish2 = (method) => {
    state.set("connectedNotice", method);
    dlg.close();
    location.hash = takeReturnTo();
  };
  const page = () => {
    const msg = el("p", { class: "status nm-msg", role: "status" });
    return { msg, setMsg: (text2, kind2 = false) => setStatus(msg, text2, kind2 === true ? "error" : kind2 === "ok" ? "ok" : "info") };
  };
  const open3 = (titleKey, build) => (node) => {
    const { msg, setMsg } = page();
    pushPage(dlg, { title: t(titleKey), body: [build(setMsg, finish2), msg], opener: node });
  };
  const items2 = [
    ["puzzle", "login.ext.title", open3("login.ext.title", (setMsg) => extensionPage(setMsg, finish2))],
    ["lock", "login.bunker.title", open3("login.bunker.title", (setMsg) => bunkerSection(setMsg, finish2))],
    ["link", "login.nc.title", open3("login.nc.title", (setMsg) => nostrConnectSection(setMsg, finish2, dlg))]
  ];
  const list = el("ul", { class: "drawer-list nm-list" });
  for (const [ic, key, run2] of items2) {
    const b = el("button", { type: "button", "aria-haspopup": "true" }, icon(ic, 20), el("span", {}, t(key)), el("span", { class: "nm-chev", "aria-hidden": "true" }, icon("chevron", 18)));
    b.addEventListener("click", () => run2(b));
    list.append(el("li", {}, b));
  }
  dlg.append(el("div", { class: "sd-head" }, el("h2", {}, t("login.cta")), close), list);
  dlg.addEventListener("close", () => {
    dlg.remove();
    returnFocus(opener);
  });
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) dlg.close();
  });
  document.body.append(dlg);
  dlg.showModal?.() ?? dlg.setAttribute("open", "");
}
function extensionPage(setMsg, finish2) {
  if (!hasExtension()) return el("div", { class: "login-page" }, el("p", { class: "hint" }, t("login.ext.missing")));
  const btn2 = el("button", { type: "button", class: "btn btn-primary btn-center" }, t("login.ext.button"));
  btn2.addEventListener("click", async () => {
    btn2.disabled = true;
    try {
      setSession(await connectExtension());
      finish2("nip07");
    } catch {
      setMsg(t("login.ext.denied"), true);
      btn2.disabled = false;
    }
  });
  return el("div", { class: "login-page" }, el("p", { class: "hint" }, t("login.ext.hint")), btn2);
}
function waitingNote(key, shown = false, extra = "") {
  const note = el("div", { class: `login-wait ${extra}`.trim(), "aria-live": "polite", "data-inline": "" }, el("span", { class: "spinner", "aria-hidden": "true" }), el("p", { class: "hint" }, t(key)));
  note.hidden = !shown;
  return note;
}
function bunkerSection(setMsg, finish2) {
  const input = el("input", { type: "text", id: "bunker", name: "bunker", placeholder: "bunker://\u2026", autocomplete: "off", autocapitalize: "none", spellcheck: "false", "aria-label": t("login.bunker.label"), "aria-describedby": "bunker-hint" });
  const go = el("button", { type: "submit", class: "btn btn-primary btn-end" }, t("login.bunker.button"));
  const wait = waitingNote("login.bunker.waiting");
  const form = el("form", { class: "form" }, el(
    "div",
    { class: "field login-field" },
    el("p", { class: "hint", id: "bunker-hint" }, t("login.bunker.hint")),
    el("div", { class: "row login-stack" }, input, go),
    wait
  ));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const value = input.value.trim();
    if (!value) return;
    if (/^(nsec|ncryptsec)1/i.test(value)) {
      input.value = "";
      return setMsg(t("login.nsec"), true);
    }
    go.disabled = true;
    setMsg("");
    wait.hidden = false;
    try {
      const info = await connectBunker(value);
      input.value = "";
      setRemoteSession(info);
      finish2("nip46");
    } catch (err) {
      wait.hidden = true;
      setMsg(t(errKey(err)), true);
      go.disabled = false;
    }
  });
  return el("div", { class: "login-page" }, form, el("p", { class: "hint" }, t("login.sameDevice.bunker")));
}
function nostrConnectSection(setMsg, finish2, win) {
  const gen2 = el("button", { type: "button", class: "btn btn-primary btn-center" }, t("login.nc.button"));
  gen2.addEventListener("click", async () => {
    gen2.disabled = true;
    setMsg("");
    let mine = null, finished = false, closed = false, watch = null;
    const end = () => {
      if (closed) return;
      closed = true;
      gen2.disabled = false;
      watch?.disconnect();
      win.removeEventListener("close", onWinClose);
    };
    const closing = () => {
      if (!finished) mine?.cancel();
      end();
    };
    const onWinClose = () => closing();
    try {
      let relays = pool.status().filter((r) => r.write).map((r) => r.url);
      if (!relays.length) {
        try {
          relays = await bootRelays();
        } catch {
          relays = [];
        }
      }
      mine = await startNostrConnect({ relays, name: "Client Nostr Libestria", url: location.origin });
      const msg = el("p", { class: "status nm-msg", role: "status" });
      const say = (text2, kind2 = false) => setStatus(msg, text2, kind2 === true ? "error" : kind2 === "ok" ? "ok" : "info");
      const copy3 = el("button", { type: "button", class: "btn btn-primary" }, t("login.nc.copy"));
      copy3.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(mine.uri);
          say(t("profile.copied"), "ok");
        } catch {
          say(t("profile.copyFail"), true);
        }
      });
      const cancel = el("button", { type: "button", class: "btn" }, t("login.nc.cancel"));
      const qrSlot = el("div", { class: "nc-qr" });
      const body = el(
        "div",
        { class: "nc-body" },
        el("p", { class: "hint" }, t("login.nc.hint")),
        qrSlot,
        el("code", { class: "nc-link" }, mine.uri),
        el("div", { class: "nc-actions" }, cancel, copy3),
        waitingNote("login.nc.waiting", true, "nc-wait"),
        msg
      );
      const { page, pop } = pushPage(win, { title: t("login.nc.title"), body, opener: gen2 });
      cancel.addEventListener("click", () => pop());
      win.addEventListener("close", onWinClose);
      let shown = false;
      watch = new MutationObserver(() => {
        if (page.isConnected) shown = true;
        else if (shown) closing();
      });
      watch.observe(win, { childList: true, subtree: true });
      qrSvg(mine.uri, t("login.nc.qr")).then((svg) => {
        if (!closed) qrSlot.append(svg);
      }).catch(() => {
      });
      const info = await mine.wait();
      if (closed) {
        info.close?.();
        return;
      }
      finished = true;
      setRemoteSession(info);
      end();
      finish2("nip46");
    } catch (err) {
      if (err?.code !== "cancelled") {
        setMsg(t(errKey(err)), true);
      }
      end();
    }
  });
  return el("div", { class: "login-page" }, el("p", { class: "hint" }, t("login.nc.or")), gen2, el("p", { class: "hint" }, t("login.sameDevice.nc")));
}
var errKey;
var init_login = __esm({
  "js/ui/login.js"() {
    init_i18n();
    init_state();
    init_common();
    init_nip19();
    init_auth();
    init_nip46();
    init_pool();
    init_account();
    init_qr();
    init_icons();
    init_sheetnav();
    init_toast();
    errKey = (e) => ({ invalid: "login.bunker.invalid", "no-relays": "login.bunker.noRelays", timeout: "login.bunker.timeout", unsupported: "login.bunker.unsupported", cancelled: "login.bunker.cancelled" })[e?.code] || "login.bunker.failed";
  }
});

// js/mediasync.js
function initMediaSync() {
  let handle2 = null, doneFor = null;
  const check2 = (session) => {
    handle2?.close();
    handle2 = null;
    if (!session || doneFor === session.pubkey || state.get("settings")?.mediaServersSet) return;
    doneFor = session.pubkey;
    handle2 = loadReplaceable(10063, session.pubkey, () => {
    }, (ev) => {
      if (state.get("settings")?.mediaServersSet) return;
      const list = parseServerList(ev);
      if (!list.length) return;
      state.set("settings", updateSettings({ mediaServers: list, mediaServersSet: true }));
    });
  };
  state.on("session", check2);
  check2(state.get("session"));
}
var init_mediasync = __esm({
  "js/mediasync.js"() {
    init_state();
    init_replaceable();
    init_blossom();
    init_settings();
  }
});

// js/ui/setup.js
function renderSetup(main2) {
  const title = pageTitle("setup.title");
  const lists = state.get("lists");
  if (!getSigner()) {
    const retry = el("button", { type: "button", class: "btn" }, t("lists.retry"));
    retry.addEventListener("click", () => {
      retry.disabled = true;
      loadAccountLists(state.get("session").pubkey);
    });
    main2.replaceChildren(title, el("p", {}, t("setup.nosigner")), el("p", {}, el("a", { class: "btn", href: "#/login" }, t("login.cta")), " ", retry));
    return;
  }
  const keys = LIST_KEYS.filter((k) => !lists[k]);
  const sel = {};
  const body = el("div");
  main2.replaceChildren(title, el("p", {}, t("setup.intro")), body);
  suggestedRelays().then((sug) => {
    for (const key of keys) sel[key] = new Map((sug[key] ?? []).map((u) => [u, true]));
    form();
  });
  function form(error) {
    const sections = keys.map((key) => {
      const ul = el("ul", { class: "relays" });
      const paint = () => ul.replaceChildren(...[...sel[key]].map(([url, on]) => {
        const box2 = el("input", { type: "checkbox", id: `setup-${key}-${url}`, checked: on });
        box2.addEventListener("change", () => sel[key].set(url, box2.checked));
        return el("li", { class: "relay" }, box2, el("label", { for: `setup-${key}-${url}`, class: "ident" }, short(url)));
      }));
      paint();
      const input = el("input", { type: "text", id: `setup-add-${key}`, placeholder: "wss://relais.exemple.com", inputmode: "url", autocapitalize: "none", autocomplete: "off", spellcheck: "false" });
      const msg = el("p", { class: "status", role: "status" });
      const add = el("form", { class: "add-relay" }, el("label", { for: `setup-add-${key}` }, t("lists.add.label")), input, el("button", { type: "submit", class: "btn" }, t("lists.add")));
      add.addEventListener("submit", (e) => {
        e.preventDefault();
        const url = normalizeRelayUrl(input.value.trim());
        msg.className = "status";
        if (!url) {
          msg.className = "status status-error";
          msg.textContent = t("lists.err.url");
          return;
        }
        if (sel[key].has(url)) {
          msg.className = "status status-error";
          msg.textContent = t("lists.err.dup");
          return;
        }
        if (sel[key].size >= MAX_LIST_RELAYS) {
          msg.className = "status status-error";
          msg.textContent = t("lists.err.max");
          return;
        }
        sel[key].set(url, true);
        input.value = "";
        msg.textContent = "";
        paint();
      });
      return el("div", { class: "relay-list" }, el("h3", { class: "list-title" }, t(`lists.${key}`)), el("p", { class: "hint" }, t(`setup.hint.${key}`)), ul, add, msg);
    });
    const next = el("button", { type: "button", class: "btn" }, t("setup.review"));
    const err = el("p", { class: "status status-error", role: "alert" }, error ? t(error) : "");
    next.addEventListener("click", () => {
      const chosen = chosenLists();
      if (!chosen.pub?.length) {
        err.textContent = t("setup.err.empty");
        return;
      }
      confirm(chosen);
    });
    body.replaceChildren(...sections, err, el("p", {}, next));
  }
  const chosenLists = () => Object.fromEntries(keys.map((k) => [k, [...sel[k]].filter(([, on]) => on).map(([u]) => u)]).filter(([, v]) => v.length));
  function confirm(chosen) {
    const go = el("button", { type: "button", class: "btn" }, t("setup.publish"));
    const back = el("button", { type: "button", class: "btn" }, t("setup.back"));
    back.addEventListener("click", () => form());
    go.addEventListener("click", () => publish2(chosen, go, back));
    body.replaceChildren(
      el("p", {}, t("setup.confirm")),
      ...Object.entries(chosen).map(([key, urls]) => el(
        "div",
        { class: "relay-list" },
        el("h3", { class: "list-title" }, t(`lists.${key}`)),
        el("ul", { class: "relays" }, ...urls.map((u) => el("li", { class: "relay" }, el("span", { class: "ident" }, short(u)))))
      )),
      el("p", {}, t("setup.confirm.hint")),
      el("p", {}, go, " ", back)
    );
  }
  async function publish2(chosen, go, back) {
    go.disabled = back.disabled = true;
    const status = el("p", { class: "status", role: "status" }, t("lists.publishing"));
    body.append(status);
    let created;
    try {
      created = await createLists(chosen, { signer: getSigner(), onProgress: (p) => {
        status.textContent = t("lists.progress.pub", { done: p.done, total: p.total });
      } });
    } catch (e) {
      form(ERR2[e.message] ?? "lists.err.generic");
      return;
    }
    result(created);
  }
  function result(created) {
    const blocks = Object.entries(created).map(([key, res]) => {
      const holder = el("div");
      const paint = (r) => {
        res = r;
        created[key] = r;
        const failed = !r.ok;
        const nodes = [
          el("p", { class: `status status-${publishKind(r)}`, role: "status" }, t(failed ? "lists.publish.failed" : "lists.published", { ok: r.ok, total: r.total })),
          el("details", {}, el("summary", {}, t("lists.details")), el("ul", { class: "relays" }, ...r.results.map((x) => el(
            "li",
            { class: "relay" },
            el("span", { class: `dot dot-${x.ok ? "open" : "closed"}`, "aria-hidden": "true" }),
            el(
              "div",
              { class: "relay-body" },
              el("span", { class: "ident" }, short(x.url)),
              el("span", { class: "relay-meta" }, x.ok ? t("lists.accepted") : `${t("lists.refused")}${x.message ? ` : ${x.message}` : ""}`)
            )
          ))))
        ];
        if (failed) {
          const again = el("button", { type: "button", class: "btn" }, t("lists.retry"));
          again.addEventListener("click", async () => {
            again.disabled = true;
            paint(await publishListEvent(key, r.event, null));
            refreshContinue();
          });
          nodes.push(again);
        }
        holder.replaceChildren(...nodes);
      };
      paint(res);
      return el("div", { class: "relay-list" }, el("h3", { class: "list-title" }, t(`lists.${key}`)), holder);
    });
    const cont = el("button", { type: "button", class: "btn" }, t("setup.continue"));
    const refreshContinue = () => {
      cont.disabled = !(created.pub?.ok > 0);
    };
    refreshContinue();
    cont.addEventListener("click", () => applyCreated(created));
    body.replaceChildren(el("p", {}, t("setup.done")), ...blocks, el("p", {}, cont));
  }
}
var ERR2, short;
var init_setup = __esm({
  "js/ui/setup.js"() {
    init_i18n();
    init_state();
    init_auth();
    init_relayurl();
    init_relaylists();
    init_account();
    init_common();
    ERR2 = { NO_SIGNER: "lists.err.signer", SIGN_FAILED: "lists.err.sign", EMPTY: "setup.err.empty" };
    short = (u) => u.replace(/^wss:\/\//, "");
  }
});

// js/ui/gate.js
function renderGate(main2, routeName) {
  const title = pageTitle("nav.login");
  const st = state.get("lists").status;
  if (st === "empty") {
    renderSetup(main2);
    return void 0;
  }
  if (st === "error") {
    const retry = el("button", { type: "button", class: "btn" }, t("lists.retry"));
    retry.addEventListener("click", () => {
      retry.disabled = true;
      loadAccountLists(state.get("session").pubkey);
    });
    main2.replaceChildren(title, stateBlock(st === "empty" ? "empty" : "error", st === "empty" ? "lists.empty" : "lists.error"), el("p", {}, retry));
    return void 0;
  }
  main2.replaceChildren(title, loadingScreen("lists.loading"));
  return void 0;
}
var init_gate = __esm({
  "js/ui/gate.js"() {
    init_i18n();
    init_state();
    init_account();
    init_common();
    init_setup();
  }
});

// js/dms.js
function dmIndex() {
  if (dmIdx) return dmIdx;
  const all = [...messages.values()].sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1));
  const byConv = /* @__PURE__ */ new Map();
  for (const m of all) {
    const arr = byConv.get(m.conv);
    if (arr) arr.push(m);
    else byConv.set(m.conv, [m]);
  }
  return dmIdx = { all, byConv };
}
function dmInvalidate() {
  dmIdx = null;
}
function dmNotify() {
  if (notifyTimer) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = null;
    set({});
  }, NOTIFY_MS);
}
function dmFlush() {
  if (!notifyTimer) return;
  clearTimeout(notifyTimer);
  notifyTimer = null;
}
function conversations() {
  const read3 = lsGet(readKey(me)) ?? {};
  const out = [];
  for (const [conv, arr] of dmIndex().byConv) {
    const readAt = read3[conv] ?? 0;
    let unread = 0;
    for (const m of arr) if (!m.mine && m.created_at > readAt) unread++;
    out.push({ conv, participants: arr[0].participants, last: arr[arr.length - 1], count: arr.length, unread });
  }
  return out.sort((a, b) => b.last.created_at - a.last.created_at);
}
function markRead(conv) {
  const last = conversationMessages(conv).at(-1);
  if (!me || !last) return;
  const read3 = lsGet(readKey(me)) ?? {};
  if ((read3[conv] ?? 0) >= last.created_at) return;
  read3[conv] = last.created_at;
  lsSet(readKey(me), read3);
  set({});
}
async function getCrypto() {
  return crypto2 ||= cryptoFromLib(await import("./vendor/nostr-tools-2.26.0.bundle.js"));
}
function parse04(ev, me3) {
  if (!ev || ev.kind !== 4 || typeof ev.content !== "string" || ev.content.length > 4e4 || !Array.isArray(ev.tags)) return null;
  const to = ev.tags.find((t2) => t2[0] === "p" && HEX6422.test(t2[1] ?? ""))?.[1];
  if (!to) return null;
  const mine = ev.pubkey === me3;
  if (!mine && to !== me3) return null;
  return { mine, partner: mine ? to : ev.pubkey };
}
async function handle04(ev, run2) {
  const parsed = parse04(ev, me);
  if (!parsed) {
    stats2.skipped++;
    stats2.reasons.nip04 = (stats2.reasons.nip04 ?? 0) + 1;
    await markDmSeen(ev.id);
    dmNotify();
    return;
  }
  const signer = getSigner();
  if (nip04Off || !signer?.nip04) return;
  try {
    stats2.pending++;
    dmNotify();
    const content = await withTimeout2(signer.nip04.decrypt(parsed.partner, ev.content), 45e3);
    stats2.pending--;
    if (run2 !== runId) return;
    if (typeof content !== "string") throw new Error("invalid");
    const participants = [.../* @__PURE__ */ new Set([me, parsed.partner])].sort();
    const rec = { id: ev.id, conv: participants.join(","), participants, from: ev.pubkey, mine: parsed.mine, created_at: ev.created_at, content: content.slice(0, 2e4), wrapId: ev.id, me, proto: "04" };
    await putDm(rec);
    messages.set(rec.id, rec);
    dmInvalidate();
    await markDmSeen(ev.id);
    stats2.opened++;
    nip04Ok++;
    dmNotify();
  } catch {
    stats2.pending = Math.max(0, stats2.pending - 1);
    if (nip04Ok > 0) {
      stats2.skipped++;
      await markDmSeen(ev.id);
    } else if (++nip04Fails >= NIP04_MAX_FAILS) {
      nip04Off = true;
      set({ nip04: "denied" });
    }
    dmNotify();
  }
}
async function handle(wrap3, run2) {
  if (await isDmSeen(wrap3.id)) return;
  if (wrap3.kind === 4) return handle04(wrap3, run2);
  const signer = getSigner();
  try {
    stats2.pending++;
    dmNotify();
    const opened = await withTimeout2(unwrap(wrap3, me, signer, await getCrypto()), 45e3);
    stats2.pending--;
    if (run2 !== runId) return;
    const rec = toRecord(opened, me, wrap3.id);
    await putDm(rec);
    messages.set(rec.id, rec);
    dmInvalidate();
    await markDmSeen(wrap3.id);
    stats2.opened++;
    dmNotify();
  } catch (e) {
    stats2.pending = Math.max(0, stats2.pending - 1);
    stats2.error = e?.code ?? "error";
    if (e instanceof DmError && e.code === "signer") throw e;
    stats2.skipped++;
    stats2.reasons[stats2.error] = (stats2.reasons[stats2.error] ?? 0) + 1;
    await markDmSeen(wrap3.id);
    dmNotify();
  }
}
async function drain(run2) {
  if (working) return;
  working = true;
  try {
    while (queue5.length && run2 === runId) await handle(queue5.shift(), run2);
  } catch {
    queue5 = [];
    if (run2 === runId) {
      sub3.forEach((x) => x.close());
      sub3 = [];
      set({ status: "denied" });
    }
  } finally {
    working = false;
  }
}
function dmCounts() {
  const c = { r17: 0, s17: 0, r04: 0, s04: 0 };
  for (const m of messages.values()) c[`${m.mine ? "s" : "r"}${m.proto === "04" ? "04" : "17"}`]++;
  return c;
}
function dmHistory() {
  const v = state.get("settings")?.dmHistory;
  return Object.hasOwn(HISTORY_DAYS, v) ? v : DEFAULT_HISTORY;
}
function historySince(key, now2) {
  const d = HISTORY_DAYS[key];
  return d == null ? 1 : now2 - d * DAY;
}
function setDmHistory(v) {
  if (!Object.hasOwn(HISTORY_DAYS, v) || v === dmHistory()) return;
  state.set("settings", updateSettings({ dmHistory: v }));
  startDms();
}
function dmStreams(nip04) {
  const list = [{ filter: { kinds: [1059], "#p": [me] }, scope: "dm", kind: 1059 }];
  if (nip04) {
    list.push({ filter: { kinds: [4], "#p": [me] }, scope: "general", kind: 4 });
    list.push({ filter: { kinds: [4], authors: [me] }, scope: "write", kind: 4 });
    list.push({ filter: { kinds: [4], "#p": [me] }, scope: "dm", kind: 4 });
    list.push({ filter: { kinds: [4], authors: [me] }, scope: "dm", kind: 4 });
  }
  return list;
}
function takeEvent(ev, st, run2, tally) {
  if (ev.kind !== st.kind || run2 !== runId) return;
  stats2.received++;
  if (ev.kind === 1059) {
    if (!stats2.oldest || ev.created_at < stats2.oldest) stats2.oldest = ev.created_at;
    if (ev.created_at > stats2.newest) stats2.newest = ev.created_at;
  }
  if (ev.created_at < tally.oldest) tally.oldest = ev.created_at;
  tally.count++;
  queue5.push(ev);
  drain(run2);
  dmNotify();
}
function stragglers(sub5) {
  return [...sub5.relays].filter((u) => !sub5.eosed.has(u) && !deaf.has(u));
}
function waitRelays(sub5, isDone) {
  const t0 = Date.now();
  return new Promise((resolve) => {
    const poll = () => {
      if (isDone()) return resolve();
      if (sub5.closed) {
        stragglers(sub5).forEach((u) => deaf.add(u));
        return resolve();
      }
      const late = stragglers(sub5);
      if (!late.length && sub5.pending === 0) return resolve();
      if (Date.now() - t0 > STRAGGLER_MS) {
        late.forEach((u) => deaf.add(u));
        return resolve();
      }
      setTimeout(poll, 100);
    };
    poll();
  });
}
function openStream(run2, st, since) {
  const tally = { oldest: Infinity, count: 0 };
  return new Promise((resolve) => {
    const sub5 = pool.subscribe([{ ...st.filter, since, limit: WRAP_LIMIT }], {
      scope: st.scope,
      maxEvents: Number.MAX_SAFE_INTEGER,
      onevent: (ev) => takeEvent(ev, st, run2, tally),
      oneose: async () => {
        try {
          await waitRelays(sub5, () => run2 !== runId);
          if (tally.count >= BACKFILL_MIN && Number.isFinite(tally.oldest)) await backfill(run2, st, since, tally.oldest);
        } finally {
          resolve();
        }
      }
    });
    sub3.push(sub5);
  });
}
function stopDms(clearMemory = true) {
  runId++;
  sub3.forEach((x) => x.close());
  sub3 = [];
  queue5 = [];
  dmFlush();
  if (clearMemory) {
    messages = /* @__PURE__ */ new Map();
    me = null;
  }
  dmInvalidate();
  set({ status: "off" });
}
function fetchPage(run2, st, since, until) {
  return new Promise((resolve) => {
    const tally = { oldest: Infinity, count: 0, ok: true };
    let done3 = false, sub5 = null;
    const finish2 = () => {
      if (done3) return;
      done3 = true;
      clearTimeout(timer);
      tally.ok = !!sub5 && sub5.relays.size > 0 && !sub5.failed?.size;
      sub5?.close();
      resolve(tally);
    };
    const timer = setTimeout(finish2, PAGE_TIMEOUT + STRAGGLER_MS);
    sub5 = pool.subscribe([{ ...st.filter, since, until, limit: WRAP_LIMIT }], {
      scope: st.scope,
      closeOnEose: true,
      maxEvents: 2e3,
      onevent: (ev) => takeEvent(ev, st, run2, tally),
      oneose: () => waitRelays(sub5, () => done3).then(finish2)
    });
  });
}
async function backfill(run2, st, since, oldestSeen) {
  let until = oldestSeen, fails = 0;
  for (let page = 0; page < BACKFILL_PAGES && run2 === runId && until > since; page++) {
    const t0 = Date.now();
    const got = await fetchPage(run2, st, since, until);
    if (run2 !== runId) return until;
    if (!got.ok) {
      if (++fails > BACKFILL_RETRIES) return until;
      await new Promise((r) => setTimeout(r, 1500 * 2 ** (fails - 1)));
      page--;
      continue;
    }
    fails = 0;
    if (got.count < BACKFILL_MIN_PAGE || !Number.isFinite(got.oldest)) return since;
    until = got.oldest < until ? got.oldest : got.oldest - 1;
    const wait3 = PAGE_GAP - (Date.now() - t0);
    if (wait3 > 0) await new Promise((r) => setTimeout(r, wait3));
  }
  return until > since ? until : since;
}
async function startDms() {
  stopDms(false);
  const session = state.get("session");
  const lists = state.get("lists");
  if (!session || lists.status !== "ready") return;
  if (signerCapabilities(session).nip44 === "no") {
    set({ status: "nosigner" });
    return;
  }
  if (!lists.dm?.relays?.length) {
    set({ status: "norelays" });
    return;
  }
  const run2 = ++runId;
  resetStats();
  me = session.pubkey;
  for (const r of await listDms(me)) messages.set(r.id, r);
  dmInvalidate();
  if (run2 !== runId) return;
  const startedAt2 = Math.floor(Date.now() / 1e3);
  const wanted = historySince(dmHistory(), startedAt2);
  const last = lsGet(syncKey(me));
  const since = Number.isInteger(last) ? last - OVERLAP : wanted;
  let covered = lsGet(fromKey(me));
  if (!Number.isInteger(covered)) covered = Number.isInteger(last) ? last - FIRST_SYNC_DAYS * DAY : startedAt2;
  const nip04 = signerCapabilities(session).nip04 !== "no";
  nip04Off = false;
  nip04Ok = 0;
  nip04Fails = 0;
  set({ status: "syncing", nip04: nip04 ? "ok" : "no", gap: false });
  deaf.clear();
  const all = dmStreams(nip04);
  let reached = wanted;
  const launch = (list) => {
    const tasks = list.map((st) => openStream(run2, st, since));
    if (wanted < covered - DAY) for (const st of list) tasks.push(backfill(run2, st, wanted, covered).then((r) => {
      if (r > reached) reached = r;
    }));
    return Promise.all(tasks);
  };
  const late = (st) => st.scope === "dm" && st.kind === 4;
  await launch(all.filter((st) => !late(st)));
  if (run2 !== runId) return;
  await launch(all.filter(late));
  if (run2 !== runId) return;
  stats2.eose = true;
  dmNotify();
  while ((queue5.length || working) && run2 === runId) await new Promise((r) => setTimeout(r, 100));
  if (run2 !== runId || state.get("dm").status === "denied") return;
  lsSet(syncKey(me), startedAt2);
  lsSet(fromKey(me), Math.min(covered, reached));
  set({ status: "ready", gap: reached > wanted });
}
function initDms() {
  let owner2 = null;
  const refresh = () => {
    const s = state.get("session");
    if (owner2 && owner2 !== s?.pubkey) {
      clearDms();
      try {
        localStorage.removeItem(syncKey(owner2));
        localStorage.removeItem(readKey(owner2));
        localStorage.removeItem(fromKey(owner2));
        localStorage.removeItem(`nostr-client:dm-from:${owner2}`);
      } catch {
      }
    }
    owner2 = s?.pubkey ?? null;
    if (!s) {
      stopDms();
      return;
    }
    startDms();
  };
  state.on("session", refresh);
  let lastKey = "";
  state.on("lists", (l) => {
    const key = `${l.status}|${JSON.stringify(l.dm?.relays ?? [])}`;
    if (key === lastKey) return;
    lastKey = key;
    if (state.get("session")) startDms();
  });
  owner2 = state.get("session")?.pubkey ?? null;
  if (owner2) startDms();
}
async function dmRelaysOf(pubkey) {
  let ev = await getReplaceable(10050, pubkey);
  if (!ev) {
    try {
      ev = await indexLookup.lookupLatest(10050, pubkey);
      if (ev) putEvent(ev);
    } catch {
    }
  }
  if (!ev) {
    try {
      const found = await discoverAccount(pubkey, { boot: await bootRelays() });
      ev = found.events[10050];
      if (ev) putEvent(ev);
    } catch {
    }
  }
  return ev ? relaysFromEvent(ev, "dm").map((r) => r.url) : [];
}
async function sendDm(partner, text2) {
  const signer = getSigner();
  if (!signer || !me) throw new Error("NO_SIGNER");
  if (!signer.nip44) throw new Error("NO_NIP44");
  if (!HEX6422.test(partner ?? "")) throw new Error("INVALID");
  const rcptRelays = await dmRelaysOf(partner);
  if (!rcptRelays.length) throw new Error("NO_DM_RELAYS");
  const c = await getCrypto();
  const rumor = buildRumor({ content: text2, pubkey: me, recipients: [partner] }, c);
  const toPartner = await wrapFor(rumor, partner, signer, c);
  const sign = (tpl) => signer.signEvent(tpl);
  const jobs = [publishToMany(rcptRelays, toPartner, { sign })];
  if (partner !== me) {
    const toSelf = await wrapFor(rumor, me, signer, c);
    const own = (state.get("lists").dm?.relays ?? []).map((r) => r.url);
    jobs.push(pool.publishDm(toSelf).then((r) => r.length ? r : publishToMany(own, toSelf, { sign })));
  }
  const [partnerRes, selfRes = []] = await Promise.all(jobs);
  const ok = partnerRes.filter((r) => r.ok).length;
  let record = null;
  if (ok) {
    const participants = [.../* @__PURE__ */ new Set([me, partner])].sort();
    record = toRecord({ rumor, participants, conv: participants.join(",") }, me, toPartner.id);
    await putDm(record);
    messages.set(record.id, record);
    dmInvalidate();
    set({});
  }
  return { record, partner: partnerRes, self: selfRes, ok };
}
var STRAGGLER_MS, BACKFILL_RETRIES, deaf, DAY, FIRST_SYNC_DAYS, OVERLAP, HEX6422, set, stats2, resetStats, dmStats, withTimeout2, me, sub3, messages, queue5, working, runId, crypto2, syncKey, readKey, lsGet, lsSet, allMessages, conversationMessages, unreadTotal, dmIdx, nip04Off, nip04Ok, nip04Fails, NIP04_MAX_FAILS, HISTORY_DAYS, DEFAULT_HISTORY, fromKey, notifyTimer, NOTIFY_MS, WRAP_LIMIT, BACKFILL_MIN, BACKFILL_MIN_PAGE, BACKFILL_PAGES, PAGE_TIMEOUT, PAGE_GAP;
var init_dms = __esm({
  "js/dms.js"() {
    init_state();
    init_pool();
    init_auth();
    init_dm();
    init_db();
    init_oneshot();
    init_discovery();
    init_account();
    init_relaylists();
    DAY = 86400;
    FIRST_SYNC_DAYS = 30;
    dmIdx = null;
    nip04Off = false;
    nip04Ok = 0;
    nip04Fails = 0;
    NIP04_MAX_FAILS = 5;
    HISTORY_DAYS = { "1w": 7, "1m": 30, "3m": 90, "6m": 180, "1y": 365, all: null };
    DEFAULT_HISTORY = "1m";
    fromKey = (pk) => `nostr-client:dm-from2:${pk}`;
    notifyTimer = null;
    NOTIFY_MS = 250;
    WRAP_LIMIT = 100;
    BACKFILL_MIN = 90;
    BACKFILL_MIN_PAGE = 40;
    BACKFILL_PAGES = 300;
    PAGE_TIMEOUT = 15e3;
    STRAGGLER_MS = 8e3;
    BACKFILL_RETRIES = 3;
    deaf = /* @__PURE__ */ new Set();
    PAGE_GAP = 450;
    OVERLAP = 3 * DAY;
    HEX6422 = /^[0-9a-f]{64}$/;
    set = (patch) => state.set("dm", { ...state.get("dm") ?? { status: "off", version: 0 }, ...patch, version: (state.get("dm")?.version ?? 0) + 1 });
    state.set("dm", { status: "off", version: 0 });
    stats2 = { received: 0, opened: 0, skipped: 0, pending: 0, eose: false, error: "", reasons: {}, oldest: 0, newest: 0 };
    resetStats = () => Object.assign(stats2, { received: 0, opened: 0, skipped: 0, pending: 0, eose: false, error: "", reasons: {}, oldest: 0, newest: 0 });
    dmStats = () => ({ ...stats2, reasons: { ...stats2.reasons } });
    withTimeout2 = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new DmError("signer")), ms))]);
    me = null;
    sub3 = [];
    messages = /* @__PURE__ */ new Map();
    queue5 = [];
    working = false;
    runId = 0;
    crypto2 = null;
    syncKey = (pk) => `nostr-client:dm-sync:${pk}`;
    readKey = (pk) => `nostr-client:dm-read:${pk}`;
    lsGet = (k) => {
      try {
        return JSON.parse(localStorage.getItem(k));
      } catch {
        return null;
      }
    };
    lsSet = (k, v) => {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch {
      }
    };
    allMessages = () => dmIndex().all;
    conversationMessages = (conv) => dmIndex().byConv.get(conv) ?? [];
    unreadTotal = () => me ? conversations().reduce((n, c) => n + c.unread, 0) : 0;
  }
});

// js/ui/dms.js
async function resolveRecipient(input) {
  const v = String(input).trim();
  if (HEX6423.test(v)) return v;
  if (parseIdentifier(v)) return (await resolveNip05(v)).pubkey;
  const d = decode2(v.replace(/^nostr:/i, ""));
  if (d.type === "npub") return d.data;
  if (d.type === "nprofile") return d.data.pubkey;
  throw new Error("invalid");
}
function protoPill() {
  return el("span", { class: "dm-proto", title: t("dm.proto04.hint") }, "NIP-04");
}
function renderDms(main2, params) {
  const me3 = state.get("session").pubkey;
  const title = pageTitle("nav.messages");
  const status = () => state.get("dm").status;
  const banner = () => {
    const s = status();
    if (s === "nosigner" || s === "norelays" || s === "denied" || s === "syncing") {
      const d = dmStats();
      const text2 = s === "syncing" && d.received > 0 ? t("dm.status.syncingN", { opened: d.opened + d.skipped, received: d.received }) : t(`dm.status.${s}`);
      const box2 = el("p", { class: `status${s === "syncing" ? "" : " warn"}`, role: "status", "data-inline": "" }, text2);
      if (s === "denied") {
        const b = el("button", { type: "button", class: "btn btn-small" }, t("dm.retry"));
        b.addEventListener("click", () => startDms());
        box2.append(" ", b);
      }
      return box2;
    }
    if (state.get("dm").gap) return el("p", { class: "status warn", role: "status", "data-inline": "" }, t("dm.status.gap"));
    const n4 = state.get("dm").nip04;
    if (n4 === "no" || n4 === "denied") return el("p", { class: "status warn", role: "status", "data-inline": "" }, t(n4 === "no" ? "dm.status.nonip04" : "dm.status.nip04denied"));
    return null;
  };
  const diag = () => {
    const d = dmStats();
    const relays = pool.status().filter((r) => r.dm);
    const traces = new Map(relays.map((r) => [r.url, r.trace ?? []]));
    const lines = relays.map((r) => `${r.url} \u2014 ${r.state}${r.authenticated ? ", authentifi\xE9" : ""}${r.notice ? ` (${String(r.notice).slice(0, 80)})` : ""} \xB7 ${t("dm.diag.relayStats", { n: r.events ?? 0, i: r.invalid ?? 0, d: r.dropped ?? 0 })}`);
    const reasons = Object.entries(d.reasons).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ");
    const dayOf = (ts) => new Date(ts * 1e3).toLocaleDateString(currentLang || void 0);
    return el(
      "details",
      { class: "dm-diag" },
      el("summary", {}, t("dm.diag.title")),
      el("p", {}, t("dm.diag.counts", dmCounts())),
      el("p", {}, t("dm.diag.stats", { received: d.received, opened: d.opened, skipped: d.skipped, pending: d.pending, eose: d.eose ? t("dm.diag.yes") : t("dm.diag.no") })),
      reasons ? el("p", {}, t("dm.diag.skips", { list: reasons })) : null,
      d.oldest ? el("p", {}, t("dm.diag.range", { from: dayOf(d.oldest), to: dayOf(d.newest) })) : null,
      d.error ? el("p", {}, t("dm.diag.error", { code: d.error })) : null,
      el("ul", {}, ...(lines.length ? lines : [t("dm.diag.norelay")]).map((l, i) => el("li", {}, l, ...(traces.get(relays[i]?.url) ?? []).map((x) => el("div", { class: "dm-trace" }, x)))))
    );
  };
  const stops = [];
  const openConversation = (conv, readOnlyGroup) => {
    const participants = conv.split(",");
    const partner = readOnlyGroup ? null : partnersOf(participants, me3)[0];
    participants.forEach(requestProfile);
    const heading = el("h2", {}, label(participants, me3));
    const list = el("ul", { class: "dm-thread", "aria-live": "polite" });
    const older = el("button", { type: "button", class: "btn btn-small dm-older", hidden: true }, t("dm.older"));
    let anchor = null, shownIds = [], first = true, forceEnd = false;
    const msgNode = (m) => el(
      "li",
      { class: m.mine ? "dm-msg dm-mine" : "dm-msg", "data-id": m.id },
      readOnlyGroup && !m.mine ? el("strong", {}, nameOf3(m.from)) : null,
      el("p", {}, m.content),
      el("time", { datetime: new Date(m.created_at * 1e3).toISOString() }, icon("clock", 12), agoLabel(m.created_at)),
      m.proto === "04" ? protoPill() : null
    );
    const atEnd = () => {
      const sc = scroller();
      return !sc || sc.scrollHeight - sc.scrollTop - sc.clientHeight < 160;
    };
    const toEnd = () => {
      const sc = scroller();
      if (sc) sc.scrollTop = sc.scrollHeight;
    };
    const paint = () => {
      const all = conversationMessages(conv);
      let from = anchor ? all.findIndex((m) => m.id === anchor) : -1;
      if (from < 0) from = Math.max(0, all.length - THREAD_PAGE);
      const msgs = all.slice(from);
      anchor = msgs[0]?.id ?? null;
      heading.textContent = label(participants, me3);
      older.hidden = msgs.length >= all.length;
      const append = shownIds.length > 0 && msgs.length >= shownIds.length && shownIds.every((id, i) => msgs[i]?.id === id);
      const stick = first || forceEnd || atEnd();
      if (!msgs.length) {
        list.replaceChildren(el("li", { class: "state" }, t("dm.empty")));
        shownIds = [];
      } else if (append) {
        if (msgs.length > shownIds.length) list.append(...msgs.slice(shownIds.length).map(msgNode));
        shownIds = msgs.map((m) => m.id);
      } else {
        list.setAttribute("aria-live", "off");
        list.replaceChildren(...msgs.map(msgNode));
        list.setAttribute("aria-live", "polite");
        shownIds = msgs.map((m) => m.id);
      }
      if (msgs.length && stick) {
        toEnd();
        if (first) requestAnimationFrame(() => requestAnimationFrame(toEnd));
      }
      first = false;
      forceEnd = false;
      markRead(conv);
    };
    older.addEventListener("click", () => {
      const sc = scroller();
      const before = sc ? sc.scrollHeight - sc.scrollTop : 0;
      const all = conversationMessages(conv);
      const at = anchor ? all.findIndex((m) => m.id === anchor) : -1;
      anchor = all[Math.max(0, (at < 0 ? all.length : at) - THREAD_PAGE)]?.id ?? null;
      paint();
      if (sc) sc.scrollTop = sc.scrollHeight - before;
    });
    const parts = [title, ...backNodes("#/messages"), heading, el("div", { class: "dm-banner" }, banner()), older, list];
    if (readOnlyGroup) parts.push(el("p", { class: "status" }, t("dm.group")));
    else {
      const ta = el("textarea", { id: "dm-text", rows: 2, maxlength: 2e4, "aria-label": t("dm.input"), placeholder: t("dm.input") });
      const send = el("button", { type: "submit", class: "btn dm-send", "aria-label": t("dm.send"), title: t("dm.send") }, icon("send", 20));
      const result = el("p", { class: "compose-result", role: "status" });
      const form = el("form", { class: "composer dm-compose" }, el("div", { class: "dm-inputrow" }, ta, send), result);
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const text2 = ta.value.trim();
        if (!text2) return;
        send.disabled = true;
        setStatus(result, t("dm.sending"));
        try {
          const res = await sendDm(partner, text2);
          if (res.ok) {
            ta.value = "";
            setStatus(result, t("dm.sent", { ok: res.ok, total: res.partner.length }), "ok");
          } else setStatus(result, t("dm.error.FAILED"), "error");
        } catch (err) {
          const code = err?.code === "signer" ? "SIGNER" : err?.message;
          setStatus(result, t(`dm.error.${["NO_DM_RELAYS", "NO_NIP44", "NO_SIGNER", "SIGNER", "INVALID"].includes(code) ? code : "FAILED"}`), "error");
        }
        send.disabled = false;
        forceEnd = true;
        paint();
      });
      parts.push(form);
    }
    parts.push(el("p", { class: "status" }, t("dm.privacy")));
    main2.replaceChildren(...parts);
    paint();
    stops.push(state.on("dm", () => {
      const keep = document.activeElement;
      paint();
      const b = main2.querySelector(".dm-banner");
      b?.replaceChildren(...[banner()].filter(Boolean));
      if (keep?.focus) keep.focus();
    }));
    stops.push(onProfiles(paint));
  };
  const openList = () => {
    const list = el("ul", { class: "dm-list" });
    const input = el("input", { type: "text", id: "dm-new", autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
    const go = el("button", { type: "submit", class: "btn" }, t("dm.new.go"));
    const err = el("p", { class: "compose-result", role: "alert" });
    const form = el("form", { class: "add-relay" }, el("label", { for: "dm-new" }, t("dm.new.label")), input, go, err);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      err.textContent = "";
      go.disabled = true;
      try {
        location.hash = `#/messages/${npubEncode(await resolveRecipient(input.value))}`;
      } catch {
        err.textContent = t("dm.new.invalid");
      }
      go.disabled = false;
    });
    const banner0 = el("div", { class: "dm-banner" }, banner());
    const histSel = el("select", { id: "dm-history" }, ...["1w", "1m", "3m", "6m", "1y", "all"].map((k) => el("option", { value: k }, t(`dm.history.${k}`))));
    histSel.value = dmHistory();
    histSel.addEventListener("change", () => setDmHistory(histSel.value));
    const histRow = el("div", { class: "field dm-history" }, el("label", { for: "dm-history" }, t("dm.history.label")), histSel, el("p", { class: "hint" }, t("dm.history.hint")));
    const diagBox = el("div", {}, diag());
    let lastSig = null;
    const paint = (force = false) => {
      const convs = conversations();
      const sig = convs.map((c) => `${c.conv}:${c.last.id}:${c.unread}`).join("|");
      if (!force && sig === lastSig) return;
      lastSig = sig;
      convs.forEach((c) => c.participants.forEach(requestProfile));
      if (!convs.length) {
        list.replaceChildren(el("li", {}, stateBlock("empty", "dm.empty")));
        return;
      }
      list.replaceChildren(...convs.map((c) => {
        const group = c.participants.length > 2;
        const href = group ? `#/messages/group/${encodeURIComponent(c.conv)}` : `#/messages/${npubEncode(partnersOf(c.participants, me3)[0])}`;
        const other = group ? c.participants.find((x) => x !== me3) ?? c.participants[0] : partnersOf(c.participants, me3)[0];
        return el(
          "li",
          { class: `dm-row${c.unread ? " dm-unread" : ""}` },
          el(
            "a",
            { href, "aria-label": c.unread ? `${label(c.participants, me3)} (${t("dm.unread", { n: c.unread })})` : label(c.participants, me3) },
            avatarNode(other),
            el(
              "span",
              { class: "dm-body" },
              el("span", { class: "dm-top" }, el("strong", {}, label(c.participants, me3)), el("time", { datetime: new Date(c.last.created_at * 1e3).toISOString() }, icon("clock", 12), agoLabel(c.last.created_at))),
              el("span", { class: "dm-preview" }, c.last.proto === "04" ? protoPill() : null, `${c.last.mine ? `${t("dm.me")} : ` : ""}${preview(c.last.content)}`)
            ),
            c.unread ? el("span", { class: "pill pill-inline", "aria-hidden": "true" }, c.unread > 99 ? "99+" : String(c.unread)) : null
          )
        );
      }));
    };
    main2.replaceChildren(title, banner0, histRow, diagBox, form, list, el("p", { class: "status" }, t("dm.privacy")));
    paint();
    stops.push(state.on("dm", () => {
      banner0.replaceChildren(...[banner()].filter(Boolean));
      if (!diagBox.querySelector("details[open]")) diagBox.replaceChildren(diag());
      if (!list.contains(document.activeElement)) paint();
    }));
    stops.push(onProfiles(() => {
      if (!list.contains(document.activeElement)) paint(true);
    }));
  };
  if (params[0] === "group" && params[1]) {
    openConversation(params[1], true);
    return () => stops.forEach((s) => s());
  }
  if (params[0]) {
    main2.replaceChildren(title, stateBlock("loading", "state.loading"));
    let alive = true;
    resolveRecipient(params[0]).then((pk) => {
      if (!alive) return;
      const conv = [.../* @__PURE__ */ new Set([me3, pk])].sort().join(",");
      openConversation(conv, false);
    }).catch(() => {
      if (alive) main2.replaceChildren(title, stateBlock("error", "dm.new.invalid"));
    });
    return () => {
      alive = false;
      stops.forEach((s) => s());
    };
  }
  openList();
  return () => stops.forEach((s) => s());
}
var HEX6423, nameOf3, label, preview, THREAD_PAGE;
var init_dms2 = __esm({
  "js/ui/dms.js"() {
    init_backbutton();
    init_i18n();
    init_state();
    init_nip19();
    init_nip05();
    init_profiles();
    init_dms();
    init_pool();
    init_dm();
    init_common();
    init_note();
    init_icons();
    HEX6423 = /^[0-9a-f]{64}$/;
    THREAD_PAGE = 50;
    nameOf3 = (pk) => {
      const p = getCached(pk);
      return p?.displayName || p?.name || shortNpub(pk);
    };
    label = (participants, me3) => {
      const others = participants.filter((p) => p !== me3);
      if (!others.length) return t("dm.self");
      return others.map(nameOf3).join(", ");
    };
    preview = (text2) => {
      const s = text2.replace(/\s+/g, " ").trim();
      return s.length > 90 ? `${s.slice(0, 90)}\u2026` : s;
    };
  }
});

// js/ui/settingsmenu.js
function openSettingsMenu(opener) {
  const dlg = el("dialog", { class: "note-menu settings-menu", "aria-label": t("nav.settings"), tabindex: "-1", autofocus: "" });
  const close = closeButton(t("shell.menu.close"));
  close.addEventListener("click", () => dlg.close());
  const apply3 = async (labelKey, choices, key, value) => {
    let rendered = Promise.resolve();
    if (key === "lang") {
      await setLang(value);
      rendered = new Promise((resolve) => {
        const done3 = () => {
          document.removeEventListener("app:rendered", done3);
          resolve();
        };
        document.addEventListener("app:rendered", done3);
        setTimeout(done3, 2e3);
      });
    }
    state.set("settings", updateSettings({ [key]: value }));
    dlg.close();
    await rendered;
    toast(t("settings.chosen", { label: t(labelKey), value: t(choices.find((c) => c[0] === value)[1]) }), { kind: "ok" });
  };
  const rubrics = [
    { ic: "globe", labelKey: "settings.lang", choices: LANGS3, key: "lang" }
  ];
  const list = el("ul", { class: "drawer-list nm-list" });
  for (const r of rubrics) {
    const current2 = state.get("settings")?.[r.key];
    const label2 = t(r.choices.find((c) => c[0] === current2)?.[1] ?? r.choices[0][1]);
    const b = el(
      "button",
      { type: "button", "aria-haspopup": "true" },
      icon(r.ic, 20),
      el("span", {}, t(r.labelKey)),
      el("span", { class: "nm-chev" }, el("span", { class: "nm-val" }, label2), icon("chevron", 18))
    );
    b.addEventListener("click", () => {
      const sub5 = choiceList(r.choices, state.get("settings")?.[r.key], (value) => {
        apply3(r.labelKey, r.choices, r.key, value);
      });
      pushPage(dlg, { title: t(r.labelKey), body: sub5, opener: b });
    });
    list.append(el("li", {}, b));
  }
  dlg.append(el("div", { class: "sd-head" }, el("h2", {}, t("nav.settings")), close), list);
  dlg.addEventListener("close", () => {
    dlg.remove();
    returnFocus(opener);
  });
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg) dlg.close();
  });
  document.body.append(dlg);
  dlg.showModal?.() ?? dlg.setAttribute("open", "");
}
var LANGS3;
var init_settingsmenu = __esm({
  "js/ui/settingsmenu.js"() {
    init_i18n();
    init_state();
    init_settings();
    init_common();
    init_icons();
    init_toast();
    init_sheetnav();
    init_choice();
    LANGS3 = [["fr", "lang.fr"], ["en", "lang.en"]];
  }
});

// js/ui/shell.js
function paintAvatar(box2, pubkey, size) {
  const p = pubkey ? getCached(pubkey) : null;
  const src = p?.picture && loadMedia() ? p.picture : "";
  if (box2.dataset.src === src && (!src || box2.dataset.painted)) return;
  box2.dataset.src = src;
  box2.dataset.painted = src ? "1" : "";
  box2.replaceChildren();
  if (src) {
    const img = el("img", { src, alt: "", width: size, height: size, decoding: "async", referrerpolicy: "no-referrer" });
    img.addEventListener("error", () => img.remove());
    box2.append(img);
  }
}
function buildTopbar() {
  const avatar = el("span", { class: "avatar", "aria-hidden": "true" });
  const open3 = el("button", { type: "button", class: "topbar-avatar", "aria-haspopup": "dialog" }, avatar);
  const gear = el("button", { type: "button", class: "topbar-btn topbar-gear", "aria-haspopup": "dialog", "aria-label": t("nav.settings") }, icon("settings", 22));
  gear.addEventListener("click", () => openSettingsMenu(gear));
  const bar = el("header", { class: "topbar" }, open3, el("span", { class: "topbar-title", "aria-hidden": "true" }), gear);
  document.body.insertBefore(bar, document.querySelector(".app"));
  const syncHeight = () => document.documentElement.style.setProperty("--topbar-h", `${Math.round(bar.getBoundingClientRect().height)}px`);
  syncHeight();
  const nav = document.getElementById("nav");
  const syncNav2 = () => nav && document.documentElement.style.setProperty("--nav-h", `${Math.round(nav.getBoundingClientRect().height)}px`);
  syncNav2();
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(syncHeight).observe(bar);
    if (nav) new ResizeObserver(syncNav2).observe(nav);
  } else addEventListener("resize", () => {
    syncHeight();
    syncNav2();
  });
  const refresh = () => {
    const s = state.get("session");
    open3.hidden = !s;
    open3.setAttribute("aria-label", t("shell.menu"));
    gear.hidden = !!s;
    gear.setAttribute("aria-label", t("nav.settings"));
    if (s) {
      requestProfile(s.pubkey);
      paintAvatar(avatar, s.pubkey, 34);
    }
  };
  async function fill(drawer, dismiss) {
    const s = state.get("session");
    if (!s) return;
    const pk = s.pubkey, p = getCached(pk);
    const banner = el("div", { class: "drawer-banner" });
    if (p?.banner && loadMedia()) {
      const img = el("img", { src: p.banner, alt: "", decoding: "async", referrerpolicy: "no-referrer" });
      img.addEventListener("error", () => img.remove());
      banner.append(img);
    }
    const pic = el("span", { class: "avatar avatar-xl", "aria-hidden": "true" });
    paintAvatar(pic, pk, 72);
    const close = dismiss ? closeButton(t("shell.menu.close"), { cls: "drawer-close" }) : null;
    const link = (href, ic, label2) => el("li", {}, el("a", { href }, icon(ic, 20), el("span", {}, label2)));
    const items2 = [
      link("#/profile", "user", t("nav.profile")),
      link("#/settings", "settings", t("nav.settings")),
      el("li", { class: "drawer-sep", role: "separator" }),
      link("#/bookmarks", "bookmark", t("nav.bookmarks")),
      link("#/messages", "mail", t("nav.messages"))
    ];
    if (getSigner()) items2.push(link("#/settings/wallet", "wallet", t("menu.wallet")));
    items2.push(link("#/settings/mute", "mute", t("menu.mute")));
    const out = el("button", { type: "button", class: "drawer-logout" }, icon("logout", 20), el("span", {}, t("menu.logout")));
    out.addEventListener("click", () => {
      dismiss?.();
      logout();
      location.hash = "#/login";
    });
    let keep = null;
    if (s.method === "nip46") {
      const box2 = el("input", { type: "checkbox", checked: isRemoteKept() });
      keep = el("label", { class: "drawer-keep" }, box2, el("span", {}, t("menu.keep")));
      box2.addEventListener("change", async () => {
        const want = box2.checked;
        box2.disabled = true;
        try {
          await setRemoteKept(want);
          toast(t(want ? "menu.keep.on" : "menu.keep.off"), { kind: "ok" });
        } catch {
          box2.checked = !want;
          toast(t("menu.keep.fail"), { error: true });
        }
        box2.disabled = false;
      });
    }
    const list = el("ul", { class: "drawer-list" }, ...items2);
    list.addEventListener("click", (e) => {
      if (e.target.closest("a")) dismiss?.();
    });
    close?.addEventListener("click", () => dismiss());
    drawer.replaceChildren(
      el("div", { class: "drawer-head" }, banner, close, pic),
      el("div", { class: "drawer-id" }, el("strong", {}, p?.displayName || p?.name || t("shell.account"))),
      list,
      el("div", { class: "drawer-foot" }, keep, out)
    );
  }
  open3.addEventListener("click", async () => {
    const drawer = el("dialog", { class: "drawer", "aria-label": t("shell.account"), tabindex: "-1", autofocus: "" });
    await fill(drawer, () => drawer.close());
    drawer.addEventListener("click", (e) => {
      if (e.target === drawer) drawer.close();
    });
    drawer.addEventListener("close", () => {
      drawer.remove();
      returnFocus(open3);
    });
    document.body.append(drawer);
    drawer.showModal?.() ?? drawer.setAttribute("open", "");
    drawer.focus();
  });
  const side = el("aside", { class: "drawer sidebar", id: "sidebar", "aria-label": t("shell.account") });
  document.body.insertBefore(side, document.querySelector(".app"));
  let sideKey = "";
  const paintSide = () => {
    const s = state.get("session");
    document.body.classList.toggle("has-sidebar", !!s);
    document.body.classList.toggle("signed-out", !s);
    const p = s ? getCached(s.pubkey) : null;
    const key = s ? [s.pubkey, s.method, p?.picture, p?.banner, p?.displayName, p?.name, !!getSigner(), state.get("settings")?.loadMedia].join("|") : "";
    if (key === sideKey) return;
    sideKey = key;
    if (s) fill(side, null);
    else side.replaceChildren();
  };
  addEventListener("hashchange", refresh);
  state.on("session", () => {
    refresh();
    paintSide();
  });
  onProfiles(() => {
    refresh();
    paintSide();
  });
  refresh();
  paintSide();
}
function buildFab() {
  const fab = el("button", { type: "button", class: "fab", "aria-haspopup": "dialog" }, icon("plus", 26));
  document.body.append(fab);
  const refresh = () => {
    fab.hidden = !(state.get("session") && getSigner());
    fab.setAttribute("aria-label", t("shell.newPost"));
    fab.title = t("shell.newPost");
  };
  fab.addEventListener("click", () => openCompose({ opener: fab }));
  state.on("session", refresh);
  state.on("signerReady", refresh);
  refresh();
}
function buildNav() {
  document.querySelectorAll("#nav a[data-route]").forEach((a) => {
    const slot = a.querySelector(".nav-icon");
    if (slot && !slot.firstChild) slot.append(icon(NAV_ICONS[a.dataset.route] ?? "home", 22));
    a.addEventListener("click", (e) => {
      const same = a.getAttribute("aria-current") === "page" && location.hash.replace(/\/$/, "") === a.getAttribute("href");
      if (same) {
        e.preventDefault();
        scrollToTop();
      }
    });
  });
}
function buildSwipe() {
  const view = document.getElementById("view");
  let start2 = null;
  view.addEventListener("touchstart", (e) => {
    const tch = e.touches[0];
    start2 = e.touches.length === 1 && !e.target.closest("textarea, input, select, dialog, [data-noswipe]") ? { x: tch.clientX, y: tch.clientY, at: Date.now() } : null;
  }, { passive: true });
  view.addEventListener("touchend", (e) => {
    if (!start2) return;
    const tch = e.changedTouches[0], dx = tch.clientX - start2.x, dy = tch.clientY - start2.y, dt = Date.now() - start2.at;
    start2 = null;
    if (Math.abs(dx) < 70 || Math.abs(dy) > 45 || dt > 700) return;
    const next = feedNeighbor(dx < 0 ? 1 : -1);
    if (next) location.hash = next;
  }, { passive: true });
}
function buildPullToRefresh() {
  const view = document.getElementById("view");
  let start2 = null;
  view.addEventListener("touchstart", (e) => {
    start2 = scrollTopNow() <= 0 && e.touches.length === 1 && !e.target.closest("dialog, textarea, input, select") ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
  }, { passive: true });
  view.addEventListener("touchend", (e) => {
    if (!start2) return;
    const tch = e.changedTouches[0], dy = tch.clientY - start2.y, dx = Math.abs(tch.clientX - start2.x);
    start2 = null;
    if (dy < 110 || dx > 60 || scrollTopNow() > 0) return;
    const btn2 = view.querySelector("button[data-refresh]:not(:disabled)");
    if (btn2) btn2.click();
  }, { passive: true });
}
function initShell() {
  buildPullToRefresh();
  buildNav();
  buildTopbar();
  buildFab();
  buildSwipe();
}
var NAV_ICONS, loadMedia;
var init_shell = __esm({
  "js/ui/shell.js"() {
    init_settingsmenu();
    init_i18n();
    init_state();
    init_auth();
    init_toast();
    init_feedmenu();
    init_profiles();
    init_common();
    init_icons();
    init_composedialog();
    NAV_ICONS = { login: "user", feed: "home", bookmarks: "bookmark", search: "search", notifications: "bell", messages: "mail", profile: "user", settings: "settings" };
    loadMedia = () => state.get("settings")?.loadMedia !== false;
  }
});

// js/ui/bookmarks.js
var bmNotes = /* @__PURE__ */ new Map(), bmCards = /* @__PURE__ */ new Map(), bmStash = null, bmPrep = null, bmWired = false;
var bmOk = (ev) => ev && (ev.kind === 1 || ev.kind === ARTICLE_KIND);
var bmIsAddr = (id) => id.includes(":");
var bmAddr = (id) => {
  const [k, pk, ...d] = id.split(":");
  return { kind: Number(k), pubkey: pk, identifier: d.join(":") };
};
var bmTag = (id) => {
  const ev = state.get("bookmarks").event;
  const tag = (ev?.tags ?? []).find((x) => (x[0] === "e" || x[0] === "a") && x[1] === id);
  const hints = tag?.[2] ? parentHint({ tags: [["e", id, tag[2]]] }, id) : [];
  const author = [tag?.[3], tag?.[4]].find((x) => /^[0-9a-f]{64}$/i.test(x ?? ""))?.toLowerCase();
  return { hints, author };
};
var BM_FALLBACK_RELAYS = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net"];
async function bmFindAddr(id, wide) {
  const ref = bmAddr(id);
  const found = await fetchRef(ref);
  if (found || !wide) return found;
  const known = new Set([...pool.relays.values()].filter((r) => r.scope === "account").map((r) => r.url));
  const urls = [];
  for (const raw of [...await authorWriteRelays(ref.pubkey), ...BM_FALLBACK_RELAYS]) {
    const u = normalizeRelayUrl(raw);
    if (u && !known.has(u) && !urls.includes(u) && !pool.isMuted(u)) urls.push(u);
  }
  if (!urls.length) return null;
  const filter = { kinds: [ref.kind], authors: [ref.pubkey], "#d": [ref.identifier], limit: 1 };
  return new Promise((resolve) => {
    let best = null, sub6 = null, done3 = false;
    const finish2 = () => {
      if (done3) return;
      done3 = true;
      clearTimeout(timer5);
      sub6?.close();
      if (best) putEvent(best);
      resolve(best);
    };
    const timer5 = setTimeout(finish2, 5e3);
    sub6 = pool.subscribe([filter], { closeOnEose: true, relayFilters: new Map(urls.slice(0, 8).map((u) => [u, [filter]])), oneose: finish2, onevent: (ev) => {
      if (ev.kind === ref.kind && ev.pubkey === ref.pubkey && (!best || ev.created_at > best.created_at)) best = ev;
    } });
  });
}
function bmReset() {
  bmNotes.clear();
  bmCards.clear();
  bmPrep = null;
  bmStash = null;
}
function bmCard(id) {
  let c = bmCards.get(id);
  if (!c) {
    const ev = bmNotes.get(id);
    if (!ev) return null;
    c = noteCard(ev);
    bmCards.set(id, c);
  }
  return c;
}
function prepareBookmarks() {
  if (bmPrep) return bmPrep;
  if (!bmWired) {
    bmWired = true;
    onProfiles(() => bmStash && updateAuthors(bmStash));
    state.on("mute", () => bmCards.clear());
  }
  bmPrep = new Promise((resolve) => {
    if (!state.get("session")) return resolve();
    let started = false, off = null;
    const fetchSet = async (list2, ms) => {
      await Promise.all(list2.filter((id) => !bmNotes.has(id)).map((id) => (bmIsAddr(id) ? bmFindAddr(id, false) : getEvent(id)).then((ev) => {
        if (bmOk(ev)) bmNotes.set(id, ev);
      }).catch(() => {
      })));
      const rest = list2.filter((id) => !bmNotes.has(id) && !bmIsAddr(id));
      for (let i = 0; i < rest.length; i += 50) {
        const part = rest.slice(i, i + 50);
        await new Promise((done3) => {
          let sub6 = null;
          const timer5 = setTimeout(() => {
            sub6?.close?.();
            done3();
          }, ms);
          sub6 = pool.subscribe([{ ids: part, limit: part.length }], { closeOnEose: true, maxEvents: part.length, onevent: (ev) => {
            if (bmOk(ev) && part.includes(ev.id)) {
              bmNotes.set(ev.id, ev);
              putEvent(ev);
            }
          }, oneose: () => {
            clearTimeout(timer5);
            done3();
          } });
        });
      }
    };
    const go = async () => {
      if (started) return;
      started = true;
      off?.();
      const ids = bookmarkIds().slice(0, SHOWN);
      const first2 = ids.slice(0, CHUNK);
      try {
        await fetchSet(first2, 2500);
        bmStash ||= el("div");
        for (let i = 0; i < first2.length; i += 5) {
          first2.slice(i, i + 5).forEach((id) => {
            const c = bmCard(id);
            if (c) bmStash.append(c);
          });
          await new Promise((r) => setTimeout(r, 16));
        }
      } catch {
      }
      resolve();
      try {
        for (let i = CHUNK; i < ids.length; i += 50) await fetchSet(ids.slice(i, i + 50), 4e3);
      } catch {
      }
    };
    if (state.get("bookmarks").loaded) go();
    else off = state.on("bookmarks", (bk) => {
      if (bk.loaded) go();
    });
  });
  return bmPrep;
}
function renderBookmarks(main2) {
  const asked2 = /* @__PURE__ */ new Set();
  let alive = true, timer4 = null, sub5 = null, shownLimit = CHUNK, gate = false, gateTimer = null;
  const holder = el("div");
  const list = el("div", { class: "notes notes-top" });
  const more = el("button", { type: "button", class: "btn" }, t("feed.more"));
  more.hidden = true;
  const auto = autoLoad(more, { load: () => revealMore(), count: () => Math.min(bookmarkIds().length, SHOWN), margin: 1500 });
  const listDate = el("span");
  const listLine = el("p", { class: "note-context list-date", hidden: "" }, icon("bookmark", 20), listDate);
  main2.replaceChildren(pageTitle("nav.bookmarks"), listLine, holder, list, auto.sentinel, auto.endNote, more);
  const countPill = el("span", { class: "title-count", hidden: "" });
  document.querySelector(".topbar-title")?.append(countPill);
  const paintCount = () => {
    const bk = state.get("bookmarks");
    const total = bk?.loaded ? bk.ids.length : 0;
    countPill.hidden = total === 0;
    countPill.textContent = String(total);
    const at = bk?.loaded ? bk.event?.created_at : 0;
    listLine.hidden = !at;
    if (at) {
      const day = new Intl.DateTimeFormat(document.documentElement.lang || "fr", { dateStyle: "long" }).format(new Date(at * 1e3));
      listDate.textContent = t("bookmarks.listDate", { date: day });
    }
  };
  paintCount();
  holder.replaceChildren(loadingScreen());
  const missingCards = /* @__PURE__ */ new Map();
  function missingCard(id) {
    let card = missingCards.get(id);
    if (card) return card;
    const text2 = el("p", {}, t("bookmarks.missing"));
    const retry = el("button", { type: "button", class: "btn btn-small missing-retry" }, t("note.missing.retry"));
    retry.addEventListener("click", () => {
      retry.disabled = true;
      retry.textContent = t("note.missing.busy");
      const tag = bmTag(id);
      (bmIsAddr(id) ? bmFindAddr(id, true) : fetchRef({ id, hints: [...tag.hints, ...BM_FALLBACK_RELAYS], author: tag.author, force: true })).then((ev) => {
        if (!alive) return;
        if (bmOk(ev)) {
          bmNotes.set(id, ev);
          missingCards.delete(id);
          schedule();
          return;
        }
        text2.textContent = t(ev ? "note.unsupported.text" : "note.missing.still");
        retry.disabled = !!ev;
        retry.textContent = t("note.missing.retry");
        if (ev) retry.hidden = true;
      }).catch(() => {
        text2.textContent = t("note.missing.still");
        retry.disabled = false;
        retry.textContent = t("note.missing.retry");
      });
    });
    card = el(
      "article",
      { class: "note note-missing" },
      el("div", { class: "note-head" }, el("div", { class: "author author-block" }, el("span", { class: "author-av" }, el("span", { class: "avatar avatar-note", "aria-hidden": "true" })), el("div", { class: "author-text" }, el("span", { class: "author-link" }, el("span", { class: "author-name" }, t("note.missing.title")))))),
      el("div", { class: "note-content" }, el("div", { class: "note-body" }, text2, el("p", {}, retry)))
    );
    missingCards.set(id, card);
    return card;
  }
  function draw() {
    timer4 = null;
    if (!alive || !gate) return;
    const all = bookmarkIds().slice(0, SHOWN);
    const state_ = state.get("bookmarks");
    if (!all.length) {
      holder.replaceChildren(screenBlock(state_.loaded ? "empty" : "loading", state_.loaded ? "bookmarks.empty" : "state.loading"));
      list.replaceChildren();
      return;
    }
    holder.replaceChildren();
    const ids = all.slice(0, shownLimit);
    let budget = SLICE, leftover = false;
    const cards = [];
    for (const id of ids) {
      if (bmCards.has(id) || !bmNotes.has(id)) cards.push(bmCard(id) ?? missingCard(id));
      else if (budget > 0) {
        budget--;
        cards.push(bmCard(id));
      } else leftover = true;
    }
    list.replaceChildren(...cards);
    if (leftover) timer4 ||= setTimeout(draw, 16);
    updateAuthors(list);
    auto.shown();
    for (const k of [...bmCards.keys()]) if (!all.includes(k)) bmCards.delete(k);
    fetchMissing(ids);
  }
  const schedule = () => {
    timer4 ||= setTimeout(draw, 150);
  };
  function revealMore() {
    const total = Math.min(bookmarkIds().length, SHOWN);
    if (shownLimit >= total) {
      auto.cancel();
      return;
    }
    shownLimit += CHUNK;
    clearTimeout(timer4);
    draw();
    auto.reset();
  }
  more.addEventListener("click", revealMore);
  function openGate() {
    if (gate || !alive) return;
    gate = true;
    clearTimeout(gateTimer);
    clearTimeout(timer4);
    draw();
  }
  function fetchMissing(ids) {
    const want = ids.filter((id) => !bmNotes.has(id) && !asked2.has(id));
    if (!want.length) return;
    want.forEach((id) => asked2.add(id));
    Promise.all(want.map((id) => (bmIsAddr(id) ? bmFindAddr(id, false) : getEvent(id)).then((ev) => {
      if (bmOk(ev)) bmNotes.set(id, ev);
    }).catch(() => {
    }))).then(() => {
      schedule();
      const rest = want.filter((id) => !bmNotes.has(id) && !bmIsAddr(id));
      if (!rest.length || !alive) return;
      sub5?.close();
      sub5 = pool.subscribe([{ ids: rest, limit: rest.length }], { closeOnEose: true, maxEvents: rest.length, onevent: (ev) => {
        if (bmOk(ev) && rest.includes(ev.id)) {
          bmNotes.set(ev.id, ev);
          putEvent(ev);
          schedule();
        }
      } });
      for (const id of rest) {
        const { hints, author } = bmTag(id);
        if (!hints.length && !author) continue;
        fetchRef({ id, hints, author }).then((ev) => {
          if (alive && bmOk(ev) && !bmNotes.has(id)) {
            bmNotes.set(id, ev);
            schedule();
          }
        }).catch(() => {
        });
      }
    });
  }
  const off = [state.on("bookmarks", schedule), state.on("bookmarks", paintCount), onProfiles(() => list.isConnected && updateAuthors(list))];
  gateTimer = setTimeout(openGate, gateDelay());
  prepareBookmarks().then(openGate);
  return () => {
    alive = false;
    clearTimeout(timer4);
    clearTimeout(gateTimer);
    sub5?.close();
    off.forEach((f) => f?.());
    countPill.remove();
    auto.destroy();
    bmStash ||= el("div");
    bmCards.forEach((c) => bmStash.append(c));
  };
}
var SHOWN;
var init_bookmarks3 = __esm({
  "js/ui/bookmarks.js"() {
    init_i18n();
    init_state();
    init_pool();
    init_db();
    init_profiles();
    init_bookmarks2();
    init_common();
    init_note();
    SHOWN = 200;
  }
});

// js/notifications.js
function waitLud16() {
  const now2 = payAddressOf(getCached(me2));
  if (now2) return Promise.resolve(now2);
  if (lud16Wait) return lud16Wait;
  const owner3 = me2;
  lud16Wait = new Promise((resolve) => {
    let off = null, timer4 = 0;
    const done3 = (v) => {
      clearTimeout(timer4);
      off?.();
      if (!v) lud16Wait = null;
      resolve(v);
    };
    const get = () => owner3 === me2 ? payAddressOf(getCached(owner3)) || null : null;
    timer4 = setTimeout(() => done3(get()), LUD16_WAIT_MS);
    off = onProfiles(() => {
      const v = get();
      if (v) done3(v);
    });
    requestProfile(owner3);
  });
  return lud16Wait;
}
async function verifyZap(ev, attempt = 0) {
  const lud16 = await waitLud16();
  if (!lud16) return null;
  try {
    return checkReceipt(ev, { recipient: me2, nostrPubkey: (await lnurlInfo(lud16)).nostrPubkey });
  } catch (e) {
    if (e?.code === "LNURL_UNREACHABLE" && attempt < ZAP_RETRIES) {
      await new Promise((r) => setTimeout(r, ZAP_RETRY_MS * (attempt + 1)));
      return verifyZap(ev, attempt + 1);
    }
    return null;
  }
}
async function take(ev, run2) {
  if (items.has(ev.id)) return;
  const c = classify(ev, me2);
  if (!c) return;
  if (c.type === "follow") {
    const key = `follow-${c.actor}`;
    if (items.has(key) && items.get(key).created_at >= ev.created_at) return;
    if (run2 !== gen || muteReason({ pubkey: c.actor, id: ev.id, kind: 3, tags: [], content: "" }, state.get("mute"))) return;
    items.set(key, { id: key, ...c, created_at: ev.created_at, content: "" });
    requestProfile(c.actor);
    publish();
    return;
  }
  const mute = state.get("mute");
  let n = { id: ev.id, ...c, created_at: ev.created_at, content: String(ev.content ?? "").slice(0, 300) };
  if (c.type === "reply" || c.type === "mention") n.ev = ev;
  if (c.type === "zap") {
    const z = await verifyZap(ev);
    if (!z || run2 !== gen) return;
    n = { ...n, actor: z.from, sats: z.sats, content: z.comment };
  }
  if (run2 !== gen || muteReason({ pubkey: n.actor, id: ev.id, kind: ev.kind, tags: [], content: "" }, mute)) return;
  items.set(ev.id, n);
  requestProfile(n.actor);
  publish();
  if (live && n.created_at >= startedAt - 30) browserNotify(n);
}
function browserNotify(n) {
  try {
    if (!state.get("settings")?.browserNotify || typeof Notification === "undefined" || Notification.permission !== "granted" || !document.hidden) return;
    const p = getCached(n.actor);
    const name = p?.displayName || p?.name || "\u2026";
    new Notification(t(`notif.${n.type}`, { name, emoji: n.emoji ?? "", n: n.sats ?? "" }), { body: n.content.slice(0, 120), tag: n.id });
  } catch {
  }
}
function startNotifications() {
  stopNotifications(false);
  const s = state.get("session");
  if (!s || state.get("lists").status !== "ready") return;
  const run2 = ++gen;
  me2 = s.pubkey;
  startedAt = Math.floor(Date.now() / 1e3);
  live = false;
  const legacy2 = readSeen(me2);
  seen3 = {};
  for (const g of GROUPS) {
    const v = readSeen(me2, g) ?? legacy2 ?? startedAt;
    seen3[g] = v;
    if (readSeen(me2, g) == null) writeSeen(me2, g, v);
  }
  rawSeen = /* @__PURE__ */ new Set();
  oldest = startedAt - WEEK;
  oldestZ = startedAt;
  lud16Wait = null;
  olderBusy = false;
  sub4 = pool.subscribe([{ kinds: NOTIF_KINDS.filter((k) => k !== 9735), "#p": [me2], since: startedAt - WEEK, limit: 150 }], {
    onevent: (ev) => {
      noteRaw(ev);
      take(ev, run2);
    },
    oneose: () => {
      live = true;
    }
  });
  subZ = pool.subscribe([{ kinds: [9735], "#p": [me2], limit: ZAP_PAGE }], {
    onevent: (ev) => {
      noteRaw(ev);
      take(ev, run2);
    }
  });
}
function noteRaw(ev) {
  rawSeen.add(ev.id);
  if (ev.kind === 9735) {
    if (ev.created_at < oldestZ) oldestZ = ev.created_at;
  } else if (ev.created_at < oldest) oldest = ev.created_at;
}
function notifRawCount() {
  return rawSeen.size;
}
function notifLive() {
  return live;
}
function loadOlderNotifications(group = null) {
  const run2 = gen;
  const zaps = group === "zaps";
  if (!me2 || olderBusy || !live) return Promise.resolve(0);
  olderBusy = true;
  return new Promise((resolve) => {
    let fresh = 0, done3 = false, sub5 = null;
    const finish2 = () => {
      if (done3) return;
      done3 = true;
      clearTimeout(guard);
      sub5?.close();
      olderBusy = false;
      resolve(fresh);
    };
    const guard = setTimeout(finish2, 12e3);
    sub5 = pool.subscribe([zaps ? { kinds: [9735], "#p": [me2], until: oldestZ, limit: ZAP_PAGE } : { kinds: NOTIF_KINDS.filter((k) => k !== 9735), "#p": [me2], until: oldest, limit: 150 }], {
      closeOnEose: true,
      oneose: finish2,
      onevent: (ev) => {
        if (run2 !== gen || rawSeen.has(ev.id)) return;
        fresh++;
        noteRaw(ev);
        take(ev, run2);
      }
    });
  });
}
function stopNotifications(clear = true) {
  gen++;
  sub4?.close();
  sub4 = null;
  subZ?.close();
  subZ = null;
  if (clear) {
    items = /* @__PURE__ */ new Map();
    rawSeen = /* @__PURE__ */ new Set();
    olderBusy = false;
    me2 = null;
    seen3 = {};
    state.set("notif", { items: [], unread: 0, by: zeroBy() });
  }
}
function markNotificationsSeen(group) {
  if (!me2 || !GROUPS.includes(group) || !(state.get("notif").by?.[group] > 0)) return;
  seen3[group] = Math.max(seen3[group] ?? 0, Math.floor(Date.now() / 1e3));
  writeSeen(me2, group, seen3[group]);
  publish();
}
function initNotifications() {
  let lastStatus = "", owner2 = null;
  const refresh = () => {
    const s = state.get("session");
    if (!s) {
      stopNotifications();
      owner2 = null;
      return;
    }
    if (owner2 !== s.pubkey) {
      owner2 = s.pubkey;
      stopNotifications();
    }
    startNotifications();
  };
  state.on("session", refresh);
  state.on("lists", (l) => {
    if (l.status !== lastStatus) {
      lastStatus = l.status;
      refresh();
    }
  });
  refresh();
}
var rawSeen, oldest, oldestZ, subZ, lud16Wait, LUD16_WAIT_MS, ZAP_RETRIES, ZAP_RETRY_MS, ZAP_PAGE, olderBusy, MAX_ITEMS, WEEK, seenKey, readSeen, writeSeen, me2, sub4, items, seen3, live, startedAt, gen, zeroBy, publish, seenAt;
var init_notifications = __esm({
  "js/notifications.js"() {
    init_state();
    init_pool();
    init_profiles();
    init_notif();
    init_nip57();
    init_zap();
    init_mute();
    init_i18n();
    rawSeen = /* @__PURE__ */ new Set();
    oldest = 0;
    oldestZ = 0;
    subZ = null;
    lud16Wait = null;
    LUD16_WAIT_MS = 1e4;
    ZAP_RETRIES = 2;
    ZAP_RETRY_MS = 15e3;
    ZAP_PAGE = 100;
    olderBusy = false;
    MAX_ITEMS = 1e3;
    WEEK = 7 * 86400;
    seenKey = (pk, g) => `nostr-client:notif-seen:${pk}${g ? `:${g}` : ""}`;
    readSeen = (pk, g) => {
      try {
        const v = Number(localStorage.getItem(seenKey(pk, g)));
        return Number.isFinite(v) && v > 0 ? v : null;
      } catch {
        return null;
      }
    };
    writeSeen = (pk, g, v) => {
      try {
        localStorage.setItem(seenKey(pk, g), String(v));
      } catch {
      }
    };
    me2 = null;
    sub4 = null;
    items = /* @__PURE__ */ new Map();
    seen3 = {};
    live = false;
    startedAt = 0;
    gen = 0;
    zeroBy = () => Object.fromEntries(GROUPS.map((g) => [g, 0]));
    state.set("notif", { items: [], unread: 0, by: zeroBy() });
    publish = () => {
      const mute = state.get("mute");
      const list = [...items.values()].filter((n) => !muteReason({ pubkey: n.actor, id: n.id, kind: n.type === "follow" ? 3 : 1, tags: [], content: "" }, mute)).sort((a, b) => b.created_at - a.created_at).slice(0, MAX_ITEMS);
      const by = zeroBy();
      for (const n of list) if (n.created_at > (seen3[groupOf(n.type)] ?? 0)) by[groupOf(n.type)]++;
      state.set("notif", { items: list, unread: GROUPS.reduce((a, g) => a + by[g], 0), by });
    };
    seenAt = (group) => seen3[group] ?? 0;
  }
});

// js/ui/notifications.js
function syncChildren(parent, nodes) {
  nodes.forEach((node, i) => {
    const cur = parent.children[i];
    if (cur !== node) parent.insertBefore(node, cur ?? null);
  });
  while (parent.children.length > nodes.length) parent.lastElementChild.remove();
}
function newMark() {
  return el("span", { class: "notif-new-ico", role: "img", "aria-label": t("notif.new") }, icon("bell", 20));
}
var notifPage = null;
function renderNotifications(main2, params = []) {
  const pick = (p) => GROUPS.includes(p?.[0]) ? p[0] : GROUPS.find((g) => state.get("notif").by?.[g] > 0) ?? "reactions";
  const tabs = el("nav", { class: "tabs tabs-icons", "aria-label": t("notif.tabs") });
  const title = pageTitle("nav.notifications");
  let cur = null;
  const shared = { cards: /* @__PURE__ */ new Map(), expanded: /* @__PURE__ */ new Set(), fetching: /* @__PURE__ */ new Set(), queue: /* @__PURE__ */ new Set(), flushT: 0, paint: null };
  const show = (group) => {
    cur?.destroy();
    cur = mountNotifGroup(group, tabs, shared);
    main2.replaceChildren(title, tabs, ...cur.nodes);
    cur.start();
  };
  show(pick(params));
  const page = {
    main: main2,
    tabs,
    go: (p) => show(pick(p))
  };
  notifPage = page;
  return () => {
    if (notifPage === page) notifPage = null;
    cur?.destroy();
    clearTimeout(shared.flushT);
    shared.paint = null;
  };
}
function mountNotifGroup(group, tabs, shared) {
  const seenBefore = seenAt(group);
  const list = el("ul", { class: "notif-list" });
  const more = el("button", { type: "button", class: "btn", hidden: true, disabled: true }, t("notif.more"));
  const waitKey = el("span", { hidden: true });
  let ready = false, gate = 0, soft = 0, profilesOk = false;
  const auto = autoLoad(more, { load: () => loadMore(), count: () => notifRawCount() + 1 });
  auto.endNote.textContent = t("notif.end");
  let loadingOlder = false;
  const loadMore = () => {
    if (loadingOlder || !alive) return;
    if (!notifLive()) {
      auto.cancel();
      setTimeout(() => {
        if (alive) auto.reset();
      }, 700);
      return;
    }
    loadingOlder = true;
    more.disabled = true;
    loadOlderNotifications(group).then(() => {
      loadingOlder = false;
      more.disabled = false;
      if (alive) auto.settled();
    });
  };
  more.addEventListener("click", loadMore);
  const paintTabs = () => {
    const by = state.get("notif").by ?? {};
    tabs.replaceChildren(...GROUPS.map((g) => {
      const n = g === group ? 0 : by[g] ?? 0;
      const label2 = t(`notif.tab.${g}`);
      return el(
        "a",
        { class: "tab tab-icon", href: `#/notifications/${g}`, "aria-current": g === group ? "page" : false, "aria-label": n ? `${label2} (${n})` : label2, title: label2 },
        el("span", { class: "tab-ico" }, icon(TAB_ICON[g], 20), n ? el("span", { class: "pill" }, n > 99 ? "99+" : String(n)) : null),
        el("span", { class: "tab-label" }, t(`notif.tabs.short.${g}`))
      );
    }));
  };
  let alive = true;
  const expanded = shared.expanded;
  const reactionCard = (g) => {
    const key = `${g.type}|${g.target}`;
    let noteNode = null;
    if (g.target) {
      need(g.target);
      const ev = targets2.get(g.target);
      if (ev && !isMuted(ev)) noteNode = quoteCard(ev, { bare: true });
      else if (targets2.has(g.target)) noteNode = el("a", { class: "note-ref", href: noteHref(g.target) }, t("note.ref"));
      else noteNode = el("p", { class: "hint" }, t("note.quote.loading"));
    }
    const isRp = g.type === "repost";
    const isZp = g.type === "zap";
    const satsText = (n) => `${compact(n, document.documentElement.lang || "fr") || n} sats`;
    const rowOf = (it) => {
      const link = el("a", { class: "notif-acct", href: `#/profile/${npubEncode(it.actor)}` }, authorBlockSmall(it.actor, it.created_at), isZp ? el("span", { class: "notif-sats" }, icon(TAB_ICON.zaps, 18), el("span", { class: "notif-sats-amt" }, el("span", { class: "notif-sats-n" }, satsText(it.sats ?? 0).replace(/\s*sats$/, "")), el("span", { class: "notif-sats-u" }, "sats"))) : isRp ? null : el("span", { class: "notif-emoji" }, it.emoji ?? ""));
      if (!isZp || !it.content) return link;
      return el("div", { class: "notif-zap-row" }, link, el("p", { class: "notif-zmsg" }, icon("reply", 16), el("span", {}, it.content)));
    };
    const lines = [...g.items].sort((a, b) => b.created_at - a.created_at);
    const open = expanded.has(key);
    const rows = (open ? lines : lines.slice(0, RX_ROWS)).map(rowOf);
    const toggle = lines.length > RX_ROWS ? el("button", { type: "button", class: "notif-rx-toggle", "aria-expanded": open ? "true" : "false" }, open ? t("notif.rx.less") : t("notif.rx.more", { n: lines.length - RX_ROWS })) : null;
    toggle?.addEventListener("click", () => {
      if (open) expanded.delete(key);
      else expanded.add(key);
      shared.paint?.();
    });
    return el(
      "li",
      { class: "card notif notif-reaction" },
      el("p", { class: "notif-rx-head" }, icon(isZp ? TAB_ICON.zaps : isRp ? TAB_ICON.reposts : TAB_ICON.reactions, 20), el("span", {}, isZp && !g.target ? t("notif.zp.profile") : isZp ? t(lines.length === 1 ? "notif.zp.one" : "notif.zp.many", { n: lines.length, sats: satsText(lines.reduce((a, it) => a + (it.sats ?? 0), 0)).replace(/ sats$/, "") }) : t(isRp ? lines.length === 1 ? "notif.rp.one" : "notif.rp.many" : lines.length === 1 ? "notif.rx.one" : "notif.rx.many", { n: lines.length })), g.created_at > seenBefore ? newMark() : null),
      noteNode,
      el("div", { class: "notif-rx-list" }, ...rows, toggle)
    );
  };
  const flushNeeds = () => {
    shared.flushT = 0;
    const ids = [...shared.queue];
    shared.queue.clear();
    for (let i = 0; i < ids.length; i += 40) {
      const part = ids.slice(i, i + 40);
      fetchRefs(part).then((found) => {
        for (const id of part) {
          targets2.set(id, found.get(id) ?? null);
          shared.fetching.delete(id);
        }
        shared.paint?.();
      });
    }
  };
  const need = (id) => {
    if (!id || targets2.has(id) || shared.fetching.has(id)) return;
    shared.fetching.add(id);
    shared.queue.add(id);
    if (!shared.flushT) shared.flushT = setTimeout(flushNeeds, 30);
  };
  const quoteFor = (id) => {
    const ev = targets2.get(id);
    if (ev && !isMuted(ev)) return quoteCard(ev, { bare: true });
    if (targets2.has(id)) return el("a", { class: "note-ref", href: noteHref(id) }, t("note.ref"));
    return el("p", { class: "hint" }, t("note.quote.loading"));
  };
  const replyCard = (g) => {
    const n = g.items[0];
    need(g.target);
    if (!n.ev) need(n.id);
    const ev = n.ev ?? targets2.get(n.id);
    let body;
    if (ev && !isMuted(ev)) body = noteCard(ev, { context: false });
    else if (ev || muteReason({ pubkey: n.actor, id: n.id, kind: 1, tags: [], content: n.content ?? "" }, state.get("mute"))) body = el("a", { class: "note-ref", href: noteHref(n.id) }, t("note.ref"));
    else if (targets2.has(n.id)) body = el("a", { class: "note-ref", href: noteHref(n.id) }, t("note.ref"));
    else body = el("p", { class: "hint" }, t("note.quote.loading"));
    requestProfile(n.actor);
    const who = el("a", { class: "mention", href: `#/profile/${npubEncode(n.actor)}`, "data-pk": n.actor });
    fillMention(who);
    const parent = g.target ? quoteFor(g.target) : null;
    const link = parent?.classList?.contains("quote-card") ? el("span", { class: "notif-link", "aria-hidden": "true" }) : null;
    return el(
      "li",
      { class: "card notif notif-reply" },
      el("p", { class: "notif-rx-head" }, icon(TAB_ICON.mentions, 20), el("span", {}, who, " ", t(`notif.${g.type}.tail`)), g.created_at > seenBefore ? newMark() : null),
      parent,
      link,
      body
    );
  };
  const followCard = (g) => {
    const n = g.items[0];
    return el(
      "li",
      { class: "card notif notif-reaction notif-follow" },
      el("p", { class: "notif-rx-head" }, icon(TAB_ICON.follows, 20), el("span", {}, t("notif.follow.head")), g.created_at > seenBefore ? newMark() : null),
      el("a", { class: "notif-acct", href: `#/profile/${npubEncode(n.actor)}` }, authorBlockSmall(n.actor, n.created_at))
    );
  };
  const card = (g) => {
    if (g.type === "follow") return followCard(g);
    if (g.type === "reaction" || g.type === "repost" || g.type === "zap") return reactionCard(g);
    return replyCard(g);
  };
  if (!shared.cards.has(group)) shared.cards.set(group, /* @__PURE__ */ new Map());
  const cards = shared.cards.get(group);
  let first = true, stage = 0;
  const targetState = (g) => g.target ? targets2.has(g.target) ? targets2.get(g.target) ? 2 : 1 : 0 : -1;
  const sigOf = (g) => [g.type, g.target ?? "", g.items.length, g.items[0].id, g.actors.length, g.created_at, g.created_at > seenBefore ? 1 : 0, targetState(g), expanded.has(`${g.type}|${g.target}`) ? 1 : 0, g.type === "reply" || g.type === "mention" ? (targets2.has(g.items[0].id) ? targets2.get(g.items[0].id) ? 2 : 1 : 0) : "", ""].join("|");
  let raf = 0;
  const paint = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (alive) paintNow();
    });
  };
  const release = () => {
    if (ready) return;
    ready = true;
    clearTimeout(gate);
    clearTimeout(soft);
    gate = 0;
    if (owner === waitKey) hide();
    more.disabled = false;
    auto.reset();
  };
  const ripe = (groups) => groups.slice(0, NOTIF_CHUNK).every((g) => {
    const ids = [g.target, g.type === "reply" || g.type === "mention" ? g.items[0].id : null].filter(Boolean);
    if (!ids.every((id) => targets2.has(id))) return false;
    const pks = new Set(g.actors.slice(0, RX_ROWS));
    ids.forEach((id) => {
      const e = targets2.get(id);
      if (e) pks.add(e.pubkey);
    });
    return profilesOk || [...pks].every((pk) => getCached(pk));
  });
  const paintNow = () => {
    const items2 = state.get("notif").items.filter((n) => groupOf(n.type) === group);
    items2.forEach((n) => requestProfile(n.actor));
    paintTabs();
    if (!items2.length) {
      release();
      list.replaceChildren(el("li", {}, stateBlock("empty", "notif.emptyTab")));
      return;
    }
    const groups = groupNotifs(items2);
    if (!ready) {
      groups.slice(0, NOTIF_CHUNK).forEach((g) => {
        need(g.target);
        if (g.type === "reply" || g.type === "mention") need(g.items[0].id);
        g.actors.slice(0, RX_ROWS).forEach((pk) => requestProfile(pk));
        [g.target, g.items[0].id].forEach((id) => {
          const e = id && targets2.get(id);
          if (e) requestProfile(e.pubkey);
        });
      });
      if (!ripe(groups)) {
        if (!gate) {
          toast(t("state.loading"), { from: waitKey });
          soft = setTimeout(() => {
            profilesOk = true;
            if (alive) paintNow();
          }, NOTIF_SOFT);
          gate = setTimeout(() => {
            gate = 0;
            if (alive) {
              release();
              paintNow();
            }
          }, NOTIF_WAIT);
        }
        return;
      }
      release();
    }
    const keep = /* @__PURE__ */ new Set();
    const nodes = [];
    let budget = first ? NOTIF_CHUNK : NOTIF_SLICE, more2 = false;
    for (const g of groups) {
      const key = `${g.type}|${g.target ?? ""}|${g.items[0].id}`;
      const sig = sigOf(g);
      keep.add(key);
      const hit = cards.get(key);
      if (hit && hit.sig === sig) {
        nodes.push(hit.node);
        continue;
      }
      if (budget <= 0) {
        more2 = true;
        break;
      }
      budget--;
      const node = card(g);
      cards.set(key, { sig, node });
      nodes.push(node);
    }
    first = false;
    for (const k of cards.keys()) if (!keep.has(k)) cards.delete(k);
    syncChildren(list, nodes);
    if (more2) {
      clearTimeout(stage);
      stage = setTimeout(() => {
        if (alive) paintNow();
      }, 16);
    }
    updateAuthors(list);
    auto.shown();
  };
  let stops = [];
  return {
    nodes: [list, waitKey, auto.sentinel, auto.endNote, more],
    start() {
      shared.paint = paint;
      paintNow();
      markNotificationsSeen(group);
      stops = [state.on("notif", () => {
        paint();
        markNotificationsSeen(group);
      }), onProfiles(paint)];
    },
    destroy() {
      alive = false;
      if (shared.paint === paint) shared.paint = null;
      if (raf) cancelAnimationFrame(raf);
      clearTimeout(stage);
      clearTimeout(gate);
      clearTimeout(soft);
      if (owner === waitKey) hide();
      auto.destroy();
      stops.forEach((s) => s());
    }
  };
}
var TAB_ICON, RX_ROWS, NOTIF_CHUNK, NOTIF_SLICE, NOTIF_WAIT, NOTIF_SOFT, targets2;
var init_notifications2 = __esm({
  "js/ui/notifications.js"() {
    init_i18n();
    init_state();
    init_nip19();
    init_content();
    init_profiles();
    init_notifications();
    init_notif();
    init_embed();
    init_note();
    init_nip57();
    init_common();
    init_icons();
    TAB_ICON = { mentions: "reply", reactions: "like", reposts: "repost", zaps: "zap", follows: "users" };
    RX_ROWS = 5;
    NOTIF_CHUNK = 20;
    NOTIF_SLICE = 5;
    NOTIF_WAIT = 3e3;
    NOTIF_SOFT = 1200;
    targets2 = /* @__PURE__ */ new Map();
  }
});

// js/ui/search.js
function renderSearch(main2, params = []) {
  const { query, filter: initial } = parseSearchParams(params);
  let filter = initial;
  const input = el("input", { type: "search", id: "q", value: query, maxlength: 200, autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
  input.setAttribute("aria-label", t("search.label"));
  input.setAttribute("placeholder", t("search.label"));
  input.setAttribute("enterkeyhint", "search");
  const clear = el("button", { type: "button", class: "search-clear", hidden: !query, title: t("search.clear"), "aria-label": t("search.clear") }, icon("close", 18));
  input.addEventListener("input", () => {
    clear.hidden = !input.value;
  });
  clear.addEventListener("click", () => {
    input.value = "";
    clear.hidden = true;
    input.focus();
  });
  const form = el("form", { class: "search-form", role: "search" }, el("div", { class: "searchbox" }, icon("search", 20), input, clear), el("button", { type: "submit", class: "btn btn-primary search-go" }, icon("search", 18), el("span", {}, t("search.go"))));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const v = input.value.trim();
    location.hash = v ? `#/search/${encodeURIComponent(v)}` : "#/search";
  });
  const out = el("div", { class: "search-results", "aria-live": "polite" });
  main2.replaceChildren(pageTitle("nav.search"), el("p", { class: "hint search-hint" }, t("search.hint")), form, out);
  const gear = el("button", { type: "button", class: "topbar-btn topbar-gear", title: t("search.relays"), "aria-label": t("search.relays"), "aria-haspopup": "dialog" }, icon("settings", 22));
  gear.addEventListener("click", () => openSettings(["relays", "search"], gear));
  document.querySelector(".topbar")?.append(gear);
  if (!query) return () => gear.remove();
  let alive = true;
  const stops = [];
  const q = parseQuery(query);
  const go = (hash) => {
    if (alive) location.replace(hash);
  };
  (async () => {
    if (q.type === "profile") return go(`#/profile/${npubEncode(q.pubkey)}`);
    if (q.type === "note") return go(noteHref(q.id));
    if (q.type === "nip05") {
      out.replaceChildren(stateBlock("loading", "state.loading"));
      try {
        return go(`#/profile/${npubEncode((await resolveNip05(q.identifier)).pubkey)}`);
      } catch {
        if (alive) out.replaceChildren(stateBlock("error", "search.nip05.fail"));
        return;
      }
    }
    if (q.type !== "text") return;
    const relays = (state.get("lists")?.search?.relays ?? []).filter((r) => r.read !== false).map((r) => r.url);
    if (!relays.length) {
      out.replaceChildren(stateBlock("empty", "search.norelay"));
      return;
    }
    out.replaceChildren(stateBlock("loading", "search.loading"));
    const { events, responded, total } = await searchRelays(relays, [{ kinds: [1], search: q.text, limit: 40 }, { kinds: [0], search: q.text, limit: 20 }, { kinds: [30023], search: q.text, limit: 20 }], { sign: (tpl) => pool.signer?.(tpl) });
    if (!alive) return;
    events.forEach((e) => putEvent(e));
    events.filter((e) => e.kind === 0).forEach((e) => {
      const p = parseProfile(e);
      if (p) acceptProfileEvent(e);
    });
    const found = classify2(events, parseProfile);
    found.notes.forEach((n2) => requestProfile(n2.pubkey));
    found.articles.forEach((n2) => requestProfile(n2.pubkey));
    const n = counts(found);
    const summary = searchSummary(n.all, responded, total);
    const status = el("p", { class: "note-context search-count", role: "status", "data-inline": "" }, icon("search", 20), el("span", {}, summary));
    toast(summary, { error: responded === 0 });
    const body = el("div", { class: "search-body" });
    const sess = state.get("session");
    const follows2 = followController(sess?.pubkey, (text2, kind2) => {
      if (text2) toast(text2, kind2 === true ? { error: true } : kind2 ? { kind: kind2 } : {});
    });
    stops.push(() => {
      cache.forEach((node) => node._dispose?.());
      follows2.close();
    });
    const bioNodes = (text2) => tokenizeContent(text2).map((tk) => {
      if (tk.type === "link") return el("span", { class: "ext" }, tk.label.length > 40 ? `${tk.label.slice(0, 40)}\u2026` : tk.label);
      if (tk.type === "mention") {
        requestProfile(tk.pubkey);
        return el("span", { class: "mention", "data-pk": tk.pubkey }, `@${shortNpub(tk.pubkey)}`);
      }
      if (tk.type === "hashtag") return el("span", { class: "hashtag" }, `#${tk.raw ?? tk.tag}`);
      if (tk.type === "note") return el("span", { class: "note-ref" }, t("note.ref"));
      if (tk.type === "addr") return t("note.ref");
      return tk.text;
    });
    const profileCard = ({ e, p }) => {
      const pk = e.pubkey;
      const act = follows2.pillButton(pk);
      const head = el("a", { class: "pcard-id", href: `#/profile/${npubEncode(pk)}` }, avatarNode(pk), el(
        "span",
        { class: "pcard-who" },
        el("strong", { class: "who", "data-pk": pk }, p.displayName || p.name || shortNpub(pk)),
        nip05Line(pk, { verify: false })
      ));
      const li = el(
        "li",
        { class: "pcard" },
        head,
        p.about ? el("div", { class: "pcard-bio" }, ...bioNodes(p.about.slice(0, 500))) : null,
        act ? el("div", { class: "pcard-act" }, act.node) : null
      );
      if (act) li._dispose = act.dispose;
      return li;
    };
    const SEARCH_CHUNK = 20, SEARCH_SLICE = 5;
    const cache = /* @__PURE__ */ new Map();
    let shown = SEARCH_CHUNK, drawTimer = null;
    const more = el("button", { type: "button", class: "btn" }, t("feed.more"));
    more.hidden = true;
    const entries = () => {
      const list = filter === "profiles" ? found.profiles : filter === "notes" ? found.notes : filter === "articles" ? found.articles : found.media;
      const kind2 = filter === "profiles" ? "p" : "n";
      return list.map((x) => ({ kind: kind2, item: x, id: x.id ?? x.e.id }));
    };
    const totalCards = () => entries().length;
    const auto = autoLoad(more, { load: () => loadMore(), count: () => Math.max(0, totalCards() - shown), margin: 1500 });
    const draw = () => {
      drawTimer = null;
      if (!alive) return;
      const seq = entries();
      const parts = [];
      const nodes = [];
      let count = 0, budget = SEARCH_SLICE, leftover = false;
      for (const x of seq) {
        if (count >= shown) break;
        let node = cache.get(x.id);
        if (!node) {
          if (budget <= 0) {
            leftover = true;
            break;
          }
          budget--;
          node = x.kind === "p" ? profileCard(x.item) : noteCard(x.item);
          cache.set(x.id, node);
        }
        nodes.push(node);
        count++;
      }
      if (nodes.length) parts.push(filter === "profiles" ? el("ul", { class: "pcard-list" }, ...nodes) : el("div", { class: "notes" }, ...nodes));
      if (!seq.length) parts.push(stateBlock("empty", n.all ? "search.empty.filter" : "search.empty"));
      body.replaceChildren(...parts);
      updateAuthors(body);
      if (leftover) drawTimer ||= setTimeout(draw, 16);
      if (totalCards() > count || leftover) auto.shown();
      else more.hidden = true;
    };
    function loadMore() {
      if (shown >= totalCards()) {
        auto.cancel();
        return;
      }
      shown += SEARCH_CHUNK;
      clearTimeout(drawTimer);
      draw();
      auto.reset();
    }
    more.addEventListener("click", loadMore);
    stops.push(() => {
      clearTimeout(drawTimer);
      auto.destroy();
    });
    const bar = el("div", { class: "search-filters", role: "group", "aria-label": t("search.filters") });
    const ICONS = { profiles: "user", notes: "reply", articles: "article", media: "image" };
    const buttons = FILTERS.map((f) => {
      const b = el("button", { type: "button", class: `sf${n[f] ? "" : " sf-zero"}`, "aria-pressed": String(f === filter) }, el("span", { class: "sf-top" }, icon(ICONS[f], 20), el("small", { class: "sf-count", "aria-label": t("search.count", { n: n[f] }) }, String(n[f]))), el("span", { class: "sf-label" }, t(`search.f.${f}`)));
      b.addEventListener("click", () => {
        filter = f;
        buttons.forEach((x, i) => x.setAttribute("aria-pressed", String(FILTERS[i] === filter)));
        history.replaceState(history.state, "", searchHash(query, filter));
        shown = SEARCH_CHUNK;
        clearTimeout(drawTimer);
        draw();
        auto.reset();
      });
      return b;
    });
    bar.append(...buttons);
    draw();
    out.replaceChildren(bar, status, body, auto.sentinel, more);
    stops.push(onProfiles(() => {
      updateAuthors(out);
      out.querySelectorAll(".nip05-line").forEach((l) => l._paint?.());
    }));
  })();
  return () => {
    alive = false;
    gear.remove();
    stops.forEach((s) => s());
  };
}
var init_search3 = __esm({
  "js/ui/search.js"() {
    init_i18n();
    init_state();
    init_pool();
    init_nip19();
    init_content();
    init_search();
    init_content();
    init_searchfilter();
    init_nip05();
    init_profile();
    init_search2();
    init_profiles();
    init_db();
    init_common();
    init_note();
    init_icons();
    init_settingswin();
    init_profiles();
    init_follow();
    init_toast();
  }
});

// js/main.js
var main_exports = {};
function parseHash() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  return { name: parts[0] || "feed", params: parts.slice(1) };
}
async function render(focus = false) {
  if (parseHash().name === "notifications" && notifPage && notifPage.main === main && main.contains(notifPage.tabs) && state.get("session")) {
    if (focus) scrollToTop(false);
    notifPage.go(parseHash().params);
    return;
  }
  const id = ++renderId;
  if (cleanup) {
    cleanup();
    cleanup = null;
  }
  if (focus) scrollToTop(false);
  const { name, params } = parseHash();
  const view = Object.hasOwn(routes, name) ? routes[name] : null;
  if (name === "notifications") runDeferred("notifications");
  if (name === "messages") runDeferred("messages");
  if (view && !OPEN_ROUTES.has(name) && !state.get("session")) {
    rememberReturnTo(location.hash || "#/feed");
    location.hash = "#/login";
    return;
  }
  document.querySelectorAll("#nav a").forEach((a) => {
    if (a.dataset.route === name) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  document.title = APP_TITLE;
  document.body.dataset.route = name;
  const gated = view && !OPEN_ROUTES.has(name) && state.get("lists").status !== "ready";
  if (!gated) main.replaceChildren(loadingScreen());
  try {
    if (!view) main.replaceChildren(stateBlock("error", "state.notFound"));
    else {
      const done3 = gated ? renderGate(main, name) : await view(main, params);
      if (typeof done3 === "function") {
        if (id === renderId) cleanup = done3;
        else done3();
      }
    }
  } catch (err) {
    console.error(err);
    if (id === renderId) main.replaceChildren(stateBlock("error", "state.error"));
  }
  if (focus && id === renderId) {
    if (name !== "note") scrollToTop(false);
    main.focus({ preventScroll: true });
  }
  if (id === renderId && state.get("connectedNotice")) {
    const st = state.get("lists").status;
    if (st === "ready" && !gated) {
      const method = state.get("connectedNotice");
      state.set("connectedNotice", null);
      toast(t(`login.connected.${method}`), { kind: "ok" });
    } else if (st === "error" || st === "empty") state.set("connectedNotice", null);
  }
  if (id === renderId) document.dispatchEvent(new Event("app:rendered"));
}
function syncNav() {
  const connected = !!state.get("session");
  document.querySelectorAll("#nav a[data-route]").forEach((a) => {
    const r = a.dataset.route;
    a.parentElement.hidden = r === "login" ? connected : !connected && !OPEN_ROUTES.has(r);
  });
}
async function applyLang(lang2) {
  currentLang = lang2;
  try {
    await setLang(lang2);
  } catch (err) {
    console.error(err);
  }
  applyI18n();
}
var deferredTasks = /* @__PURE__ */ new Map(), paintWaiters = [], painted = false;
function defer(name, fn) {
  deferredTasks.set(name, { fn, done: false });
}
function runDeferred(name) {
  const d = deferredTasks.get(name);
  if (!d || d.done) return;
  d.done = true;
  d.fn();
}
function onFirstPaint(fn) {
  if (painted) fn();
  else paintWaiters.push(fn);
}
function markFirstPaint() {
  if (painted) return;
  painted = true;
  paintWaiters.splice(0).forEach((f) => f());
}
async function boot() {
  window.__nostrBooted = true;
  const settings = loadSettings();
  state.set("settings", settings);
  state.set("session", loadSession());
  let walletAdded = null;
  try {
    walletAdded = finishAuthorization(location.search);
  } catch {
  }
  if (walletAdded) history.replaceState(null, "", location.pathname + location.hash);
  restoreRemoteSession();
  pool.onVerified = putEvent;
  pool.signer = (tpl) => getSigner()?.signEvent(tpl) ?? null;
  const resume = () => {
    if (document.visibilityState === "visible") pool.reconnectAll();
  };
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("online", resume);
  setTimeout(() => prune(), 5e3);
  await applyLang(settings.lang);
  state.on("settings", async (s) => {
    bmCards.clear();
    if (s.lang !== currentLang) {
      await applyLang(s.lang);
      render();
    }
  });
  const onSession = (s, fresh) => {
    bmReset();
    if (s) setTimeout(() => prepareBookmarks(), 6e3);
    runDeferred("notifications");
    runDeferred("messages");
    syncNav();
    resetAccount();
    if (s) loadAccountLists(s.pubkey);
  };
  state.on("session", (s) => {
    onSession(s, true);
    render();
  });
  let lastStatus = state.get("lists").status;
  state.on("lists", (l) => {
    if (l.status === lastStatus) return;
    lastStatus = l.status;
    if (!OPEN_ROUTES.has(parseHash().name)) render();
  });
  defer("messages", initDms);
  defer("notifications", initNotifications);
  initWallet();
  initMute();
  initBookmarks();
  initMediaSync();
  initShell();
  initToast();
  initSheetAnim();
  initQueue();
  onFirstPaint(() => {
    setTimeout(() => runDeferred("notifications"), 1500);
    setTimeout(() => runDeferred("messages"), 3e3);
    setTimeout(() => prepareBookmarks(), 4500);
  });
  setTimeout(markFirstPaint, 4e3);
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {
  });
  const badges = () => {
    const set2 = (route, n) => {
      const a = document.querySelector(`#nav a[data-route="${route}"]`);
      if (!a) return;
      if (n > 0) {
        a.dataset.count = n > 99 ? "99+" : String(n);
        a.setAttribute("aria-label", `${t(`nav.${route}`)} (${a.dataset.count})`);
      } else {
        delete a.dataset.count;
        a.removeAttribute("aria-label");
      }
    };
    set2("notifications", state.get("notif").unread);
    set2("messages", unreadTotal());
  };
  state.on("notif", badges);
  state.on("dm", badges);
  state.on("session", badges);
  const first2 = state.get("session");
  syncNav();
  if (first2) loadAccountLists(first2.pubkey);
  const offline = document.getElementById("offline");
  const syncOnline = () => {
    state.set("online", navigator.onLine);
    offline.hidden = navigator.onLine;
  };
  addEventListener("online", () => {
    syncOnline();
    pool.reconnectAll();
  });
  addEventListener("offline", syncOnline);
  syncOnline();
  document.getElementById("skip").addEventListener("click", () => main.focus());
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest?.('a[href^="#/settings"]');
    if (!a) return;
    e.preventDefault();
    const path = a.getAttribute("href").replace(/^#\/settings\/?/, "").split("/").filter(Boolean);
    document.querySelectorAll("dialog[open]:not(.compose-dialog)").forEach((d) => d.close?.());
    if (!state.get("session")) {
      location.hash = "#/login";
      return;
    }
    openSettings(path, a.isConnected ? a : null);
  });
  addEventListener("hashchange", () => {
    document.querySelectorAll("dialog[open]:not(.compose-dialog)").forEach((d) => d.close?.());
    noteNavigation();
    render(true);
  });
  if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  render();
  if (walletAdded) {
    toast(t("nwc.added", { n: walletAdded.name }), { kind: "ok" });
    if (state.get("session")) openSettings(["wallet"]);
  }
}
var routes, main, renderId, currentLang, cleanup, OPEN_ROUTES;
var init_main = __esm({
  "js/main.js"() {
    init_state();
    init_i18n();
    init_settings();
    init_common();
    init_feed();
    init_profile2();
    init_nav();
    init_thread2();
    init_settingswin();
    init_login();
    init_session();
    init_auth();
    init_pool();
    init_db();
    init_account();
    init_mediasync();
    init_gate();
    init_dms2();
    init_dms();
    init_wallet();
    init_mute2();
    init_bookmarks2();
    init_shell();
    init_toast();
    init_sheetanim();
    init_bookmarks3();
    init_notifications();
    init_queue();
    init_notifications2();
    init_search3();
    init_dms();
    routes = {
      feed: renderFeed,
      search: renderSearch,
      notifications: renderNotifications,
      messages: renderDms,
      profile: renderProfile,
      note: renderThread,
      bookmarks: renderBookmarks,
      // Les réglages sont une fenêtre Liquid : une adresse #/settings… ouvre la page d'accueil, remplace l'adresse, puis ouvre la fenêtre
      settings: async (m, params) => {
        history.replaceState(null, "", location.pathname + location.search);
        const done3 = await renderFeed(m, []);
        openSettings(params);
        return done3;
      },
      login: renderLogin
    };
    main = document.getElementById("view");
    renderId = 0;
    currentLang = null;
    cleanup = null;
    OPEN_ROUTES = /* @__PURE__ */ new Set(["login"]);
    if (typeof document !== "undefined") boot();
  }
});

// entry.js
init_account();
init_netinfo();
init_nip05check();
init_article();
init_backup();
init_blossom();
init_bookmarks();
init_cleanurl();
init_compose();
init_contacts();
init_content();
init_dm();
init_events();
init_linkpreview();
init_mentions();
init_mute();
init_nip05();
init_nip19();
init_nip46();
init_nip47();
init_nip57();
init_noteinfo();
init_notif();
init_outbox();
init_profile();
init_relaylists();
init_relayurl();
init_search();
init_searchfilter();
init_stats();
init_thread();
init_discovery();
init_lookup();
init_nwc();
init_oneshot();
init_pool();
init_probe();
init_relay();
init_search2();
init_seen();
init_state();
init_settings();
init_vault();
init_common();

// js/ui/fit.js
var fit_exports = {};
__export(fit_exports, {
  fitLine: () => fitLine,
  middle: () => middle
});
function middle(full, max) {
  const text2 = String(full ?? "");
  if (!Number.isFinite(max) || text2.length <= max) return text2;
  if (max < 3) return "\u2026";
  const keep = max - 1, head = Math.ceil(keep / 2), tail = keep - head;
  return `${text2.slice(0, head)}\u2026${text2.slice(text2.length - tail)}`;
}
function fitLine(node, full) {
  const fit = () => {
    node.textContent = full;
    const w = node.clientWidth;
    if (!w || node.scrollWidth <= w) return;
    const per = node.scrollWidth / full.length;
    let max = Math.floor(w / per);
    node.textContent = middle(full, max);
    while (node.scrollWidth > node.clientWidth && max > 3) node.textContent = middle(full, --max);
  };
  fit();
  if (typeof ResizeObserver === "function") {
    const ro = new ResizeObserver(() => {
      if (!node.isConnected) {
        ro.disconnect();
        return;
      }
      fit();
    });
    ro.observe(node);
  }
  node.title = full;
}

// entry.js
if (typeof document !== "undefined") await Promise.resolve().then(() => (init_main(), main_exports));
export {
  account_exports as account,
  netinfo_exports as netinfo,
  nip05check_exports as nip05check,
  article_exports as nostr_article,
  backup_exports as nostr_backup,
  blossom_exports as nostr_blossom,
  bookmarks_exports as nostr_bookmarks,
  cleanurl_exports as nostr_cleanurl,
  compose_exports as nostr_compose,
  contacts_exports as nostr_contacts,
  content_exports as nostr_content,
  dm_exports as nostr_dm,
  events_exports as nostr_events,
  linkpreview_exports as nostr_linkpreview,
  mentions_exports as nostr_mentions,
  mute_exports as nostr_mute,
  nip05_exports as nostr_nip05,
  nip19_exports as nostr_nip19,
  nip46_exports as nostr_nip46,
  nip47_exports as nostr_nip47,
  nip57_exports as nostr_nip57,
  noteinfo_exports as nostr_noteinfo,
  notif_exports as nostr_notif,
  outbox_exports as nostr_outbox,
  profile_exports as nostr_profile,
  relaylists_exports as nostr_relaylists,
  relayurl_exports as nostr_relayurl,
  search_exports as nostr_search,
  searchfilter_exports as nostr_searchfilter,
  stats_exports as nostr_stats,
  thread_exports as nostr_thread,
  discovery_exports as relays_discovery,
  lookup_exports as relays_lookup,
  nwc_exports as relays_nwc,
  oneshot_exports as relays_oneshot,
  pool_exports as relays_pool,
  probe_exports as relays_probe,
  relay_exports as relays_relay,
  search_exports2 as relays_search,
  seen_exports as relays_seen,
  state_exports as state,
  settings_exports as storage_settings,
  vault_exports as storage_vault,
  common_exports as ui_common,
  fit_exports as ui_fit
};
