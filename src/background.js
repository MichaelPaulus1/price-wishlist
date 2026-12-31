/*
 * Background event page: owns all writes to the wishlist, runs the periodic
 * price check, shows notifications and the badge (number of deals, see isDeal).
 */
/* global PW_extract, PW_parsePrice, PWShared */
"use strict";

const ALARM = "price-check";
const HISTORY_CAP = 200;
const FETCH_TIMEOUT_MS = 20000;
const TAB_TIMEOUT_MS = 30000;
const TAB_SETTLE_MS = 2500;
const SAME_HOST_GAP_MS = 2000;
const ICON = browser.runtime.getURL("icons/icon.svg");

const { normalizeUrl, hostOf, formatPrice, pctChange, EPS, DEFAULT_SETTINGS, isDeal, evaluateAlert, resetAlert } = PWShared;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- storage ----------

// All item writes go through one queue, so a running check and a popup action
// never overwrite each other.
let queue = Promise.resolve();
function serialized(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

async function loadItems() {
  const { items } = await browser.storage.local.get({ items: [] });
  return items;
}

/** Serialized read-modify-write of items and folders. */
function mutate(fn) {
  return serialized(async () => {
    const state = await browser.storage.local.get({ items: [], folders: [] });
    const result = await fn(state);
    await browser.storage.local.set({ items: state.items, folders: state.folders });
    updateBadge(state.items);
    return result;
  });
}

const mutateItems = (fn) => mutate((state) => fn(state.items));

// ---------- thumbnails ----------
// Shop CDNs often refuse hotlinked images, so we download each image once and
// keep a small local copy under its own key ("thumb:<id>") to keep `items` small.

const THUMB_PX = 96;

async function makeThumb(imageUrl) {
  const res = await fetch(imageUrl, { credentials: "omit", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob());
  const scale = Math.min(1, THUMB_PX / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // transparent PNGs look odd on dark backgrounds otherwise
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/webp", 0.85);
}

/** Download and store the thumbnail for an item; failures are silent (popup falls back to the URL). */
async function ensureThumb(item) {
  if (!item.image) return;
  const key = `thumb:${item.id}`;
  const stored = await browser.storage.local.get(key);
  if (stored[key]?.src === item.image) return;
  try {
    await browser.storage.local.set({ [key]: { src: item.image, data: await makeThumb(item.image) } });
  } catch (e) {
    console.warn("thumbnail failed", item.image, e);
  }
}

async function getSettings() {
  const { settings } = await browser.storage.local.get({ settings: {} });
  return { ...DEFAULT_SETTINGS, ...settings };
}

async function getSelectors() {
  const { selectors } = await browser.storage.local.get({ selectors: {} });
  return selectors;
}

async function updateBadge(items) {
  const { minDropPct } = await getSettings();
  const n = items.filter((it) => isDeal(it, minDropPct)).length;
  browser.action.setBadgeText({ text: n ? String(n) : "" });
  browser.action.setBadgeBackgroundColor({ color: "#1a7f37" });
  browser.action.setBadgeTextColor?.({ color: "#ffffff" });
}

function setProgress(check) {
  return browser.storage.session.set({ check });
}

// ---------- scheduling ----------

async function ensureAlarm(reset = false) {
  const { intervalHours } = await getSettings();
  const period = Math.max(1, Number(intervalHours) || DEFAULT_SETTINGS.intervalHours) * 60;
  const existing = await browser.alarms.get(ALARM);
  if (!reset && existing && existing.periodInMinutes === period) return;
  // First run shortly after start; checkAll skips items that were checked recently.
  await browser.alarms.create(ALARM, { delayInMinutes: reset ? period : 2, periodInMinutes: period });
}

browser.runtime.onInstalled.addListener(async ({ reason }) => {
  await ensureAlarm();
  updateBadge(await loadItems());
  if (reason === "install") browser.runtime.openOptionsPage();
});

browser.runtime.onStartup.addListener(async () => {
  await ensureAlarm();
  updateBadge(await loadItems());
});

browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) checkAll({ manual: false });
});

browser.notifications.onClicked.addListener(async (id) => {
  browser.notifications.clear(id);
  if (id.startsWith("item:")) {
    const item = (await loadItems()).find((it) => it.id === id.slice(5));
    if (item) browser.tabs.create({ url: item.url });
  } else {
    browser.action.openPopup?.().catch(() => {});
  }
});

// ---------- extraction ----------

/** `sels` = { item, host }: the price element picked for this item / last picked on this shop. */
async function extractInTab(tabId, sels) {
  await browser.scripting.executeScript({ target: { tabId }, files: ["src/extract.js"] });
  const [res] = await browser.scripting.executeScript({
    target: { tabId },
    func: (s) => PW_extract(document, location.href, s),
    args: [{ item: sels?.item || null, host: sels?.host || null }],
  });
  if (res?.error) throw new Error(String(res.error.message || res.error));
  return res?.result ?? null;
}

async function extractViaFetch(url, sels) {
  let res;
  try {
    res = await fetch(url, {
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (e) {
    throw new Error(e.name === "TimeoutError" ? "Zeitüberschreitung" : `Abruf fehlgeschlagen (${e.message})`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const doc = new DOMParser().parseFromString(await res.text(), "text/html");
  return PW_extract(doc, res.url || url, sels);
}

function waitForTabComplete(tabId, timeout) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Tab lädt nicht (Zeitüberschreitung)"));
    }, timeout);
    const listener = (id, info, tab) => {
      if (id === tabId && info.status === "complete" && /^https?:/.test(tab.url || "")) {
        cleanup();
        resolve();
      }
    };
    function cleanup() {
      clearTimeout(timer);
      browser.tabs.onUpdated.removeListener(listener);
    }
    browser.tabs.onUpdated.addListener(listener, { tabId, properties: ["status"] });
  });
}

/** For shops that render the price with JavaScript: load the page in a background tab. */
async function extractViaTab(url, sels) {
  const tab = await browser.tabs.create({ url, active: false });
  try {
    await waitForTabComplete(tab.id, TAB_TIMEOUT_MS);
    await sleep(TAB_SETTLE_MS);
    return await extractInTab(tab.id, sels);
  } finally {
    browser.tabs.remove(tab.id).catch(() => {});
  }
}

async function fetchPrice(url, sels, allowTab) {
  let error;
  try {
    const data = await extractViaFetch(url, sels);
    if (data?.price != null) return { data };
    error = "Preis nicht im HTML gefunden";
  } catch (e) {
    error = e.message;
  }
  if (allowTab) {
    try {
      const data = await extractViaTab(url, sels);
      if (data?.price != null) return { data };
      error = "Preis auch im Tab nicht gefunden";
    } catch (e) {
      error = e.message;
    }
  }
  return { data: null, error };
}

/** Write a freshly read price into an item. */
function applyPrice(it, data, now) {
  const prev = it.currentPrice;
  it.currentPrice = data.price;
  it.lastChecked = now;
  it.lastError = null;
  delete it.suspect;
  if (data.availability) it.availability = data.availability;
  if (!it.currency && data.currency) it.currency = data.currency;
  if (!it.image && data.image) it.image = data.image;
  if (prev == null || Math.abs(prev - data.price) > EPS) {
    it.history.push({ t: now, p: data.price });
    if (it.history.length > HISTORY_CAP) it.history.splice(0, it.history.length - HISTORY_CAP);
  }
  it.lowestPrice = Math.min(it.lowestPrice ?? data.price, data.price);
}

// A background check that suddenly reads a fraction or a multiple of the last price
// has most likely hit another product's price (recommendations, "alternative items").
// Such readings are held back until the user confirms them in the popup.
const PLAUSIBLE_MIN = 0.4;
const PLAUSIBLE_MAX = 2.5;
const isPlausible = (prev, price) => prev == null || (price >= prev * PLAUSIBLE_MIN && price <= prev * PLAUSIBLE_MAX);

function recomputeFromHistory(it) {
  const last = it.history[it.history.length - 1];
  if (last) it.currentPrice = last.p;
  it.lowestPrice = it.history.length ? Math.min(...it.history.map((h) => h.p)) : it.currentPrice;
}

// ---------- adding ----------

async function addTab(tab, opts = {}) {
  const r = await addTabInner(tab, opts);
  if (r.ok) ensureThumb(r.item); // in the background; the popup updates when it lands
  return r;
}

async function addTabInner(tab, { fromPicker = false, folderId = null, pickedSelector = null } = {}) {
  if (!/^https?:/.test(tab.url || "")) return { ok: false, reason: "error", message: "Diese Seite kann nicht gemerkt werden." };
  const url = normalizeUrl(tab.url);
  const selectors = await getSelectors();
  const known = (await loadItems()).find((it) => it.url === url);
  const data = await extractInTab(tab.id, { item: pickedSelector || known?.selector, host: selectors[hostOf(tab.url)] });
  if (!data || data.price == null) return { ok: false, reason: "no-price" };
  const now = Date.now();
  const { minDropPct } = await getSettings();

  return mutate(({ items, folders }) => {
    const existing = items.find((it) => it.url === url);
    if (existing) {
      if (!fromPicker) return { ok: false, reason: "duplicate", item: existing };
      // The user picked the correct price element for an item we already track.
      if (existing.history.length <= 1) {
        existing.addedPrice = data.price;
        existing.history = [];
        existing.lowestPrice = null;
      }
      if (pickedSelector) existing.selector = pickedSelector;
      applyPrice(existing, data, now);
      resetAlert(existing, minDropPct);
      return { ok: true, updated: true, item: existing };
    }
    const item = {
      id: crypto.randomUUID(),
      url,
      folderId: folders.some((f) => f.id === folderId) ? folderId : null,
      title: data.title || tab.title || url,
      image: data.image || null,
      currency: data.currency || null,
      addedPrice: data.price,
      addedAt: now,
      currentPrice: null,
      lowestPrice: null,
      availability: null,
      lastChecked: null,
      lastError: null,
      source: data.source,
      selector: pickedSelector || null,
      history: [],
    };
    applyPrice(item, data, now);
    items.unshift(item);
    return { ok: true, item };
  });
}

// ---------- checking ----------

let running = null;
function checkAll(opts) {
  if (!running) running = runCheck(opts).finally(() => (running = null));
  return running;
}

async function runCheck({ manual, ids }) {
  const settings = await getSettings();
  const periodMs = settings.intervalHours * 3600e3;
  let todo = await loadItems();
  if (ids) todo = todo.filter((it) => ids.includes(it.id));
  else if (!manual) todo = todo.filter((it) => !it.lastChecked || Date.now() - it.lastChecked > periodMs * 0.8);
  // Oldest first, so an interrupted run continues where it stopped next time.
  todo.sort((a, b) => (a.lastChecked || 0) - (b.lastChecked || 0));

  const allowTab = settings.tabFallback === "always" || (manual && settings.tabFallback === "manual");
  const selectors = await getSelectors();
  const lastHit = new Map();
  const alerts = [];
  const thumbsTodo = [];
  const total = todo.length;
  await setProgress({ running: true, done: 0, total });

  try {
    for (let i = 0; i < total; i++) {
      const { id, url, selector } = todo[i];
      const host = hostOf(url);
      const wait = (lastHit.get(host) || 0) + SAME_HOST_GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      const { data, error } = await fetchPrice(url, { item: selector, host: selectors[host] }, allowTab);
      lastHit.set(host, Date.now());
      const now = Date.now();
      await mutateItems((items) => {
        const it = items.find((x) => x.id === id);
        if (!it) return; // removed meanwhile
        if (data && !isPlausible(it.currentPrice, data.price)) {
          it.lastChecked = now;
          it.lastError = null;
          it.suspect = { p: data.price, t: now, source: data.source };
        } else if (data) {
          applyPrice(it, data, now);
          const reason = evaluateAlert(it, settings.minDropPct);
          if (reason) alerts.push({ item: { ...it }, reason });
          thumbsTodo.push({ ...it });
        } else {
          it.lastChecked = now;
          it.lastError = error || "Preis nicht gefunden";
        }
      });
      await setProgress({ running: true, done: i + 1, total });
    }
  } finally {
    await setProgress({ running: false, done: total, total, finishedAt: Date.now() });
  }
  if (settings.notify) notifyAlerts(alerts);
  for (const it of thumbsTodo) await ensureThumb(it); // backfills items saved before thumbnails existed
  return { ok: true, checked: total, alerts: alerts.length };
}

function notifyAlerts(alerts) {
  if (!alerts.length) return;
  const line = ({ item, reason }) => {
    const price = formatPrice(item.currentPrice, item.currency);
    return `${item.title.slice(0, 60)}: ` + (reason === "target"
      ? `${price} (Wunschpreis ${formatPrice(item.targetPrice, item.currency)})`
      : `${formatPrice(item.addedPrice, item.currency)} → ${price} (−${Math.abs(pctChange(item.addedPrice, item.currentPrice)).toFixed(0)} %)`);
  };
  if (alerts.length === 1) {
    browser.notifications.create(`item:${alerts[0].item.id}`, {
      type: "basic", iconUrl: ICON,
      title: alerts[0].reason === "target" ? "Wunschpreis erreicht" : "Preis gesunken",
      message: line(alerts[0]),
    });
  } else {
    browser.notifications.create("drops", {
      type: "basic", iconUrl: ICON, title: `${alerts.length} Preise gesunken`,
      message: alerts.slice(0, 4).map(line).join("\n") + (alerts.length > 4 ? "\n…" : ""),
    });
  }
}

// ---------- messages from popup / options / picker ----------

const handlers = {
  async "add-current"({ tabId, folderId }) {
    return addTab(await browser.tabs.get(tabId), { folderId });
  },

  async "start-picker"({ tabId, folderId }) {
    // The popup closes while the user picks, so remember the target folder per tab.
    await browser.storage.session.set({ [`pickerFolder:${tabId}`]: folderId ?? null });
    await browser.scripting.executeScript({ target: { tabId }, files: ["src/extract.js", "src/picker.js"] });
    return { ok: true };
  },

  async picked({ selector }, sender) {
    const tab = sender.tab;
    const selectors = await getSelectors();
    selectors[hostOf(tab.url)] = selector;
    await browser.storage.local.set({ selectors });
    const key = `pickerFolder:${tab.id}`;
    const folderId = (await browser.storage.session.get(key))[key] ?? null;
    await browser.storage.session.remove(key);
    const r = await addTab(tab, { fromPicker: true, folderId, pickedSelector: selector });
    browser.notifications.create({
      type: "basic", iconUrl: ICON,
      title: r.ok ? (r.updated ? "Preis korrigiert" : "Zur Wishlist hinzugefügt") : "Konnte nicht hinzufügen",
      message: r.ok ? `${r.item.title.slice(0, 80)}: ${formatPrice(r.item.currentPrice, r.item.currency)}` : "Der markierte Preis war nicht lesbar.",
    });
    return r;
  },

  /** The user confirms a reading the plausibility check held back. */
  async "accept-suspect"({ id }) {
    const { minDropPct } = await getSettings();
    return mutateItems((items) => {
      const it = items.find((x) => x.id === id);
      if (!it?.suspect) return { ok: false };
      applyPrice(it, { price: it.suspect.p }, it.suspect.t);
      resetAlert(it, minDropPct);
      return { ok: true };
    });
  },

  "dismiss-suspect"({ id }) {
    return mutateItems((items) => {
      const it = items.find((x) => x.id === id);
      if (it) delete it.suspect;
      return { ok: !!it };
    });
  },

  /** Remove a wrong reading from the price history (current/lowest price follow). */
  async "delete-price-point"({ id, t }) {
    const { minDropPct } = await getSettings();
    return mutateItems((items) => {
      const it = items.find((x) => x.id === id);
      if (!it || it.history.length <= 1) return { ok: false };
      const i = it.history.findIndex((h) => h.t === t);
      if (i < 0) return { ok: false };
      it.history.splice(i, 1);
      recomputeFromHistory(it);
      resetAlert(it, minDropPct); // the last alert may have been about the deleted price
      return { ok: true };
    });
  },

  /** `text` as typed by the user ("600", "1.299,90 €"); empty removes the target price. */
  "set-target"({ id, text }) {
    const raw = String(text ?? "").trim();
    const price = raw ? PW_parsePrice(raw) : null;
    if (raw && price == null) return { ok: false, message: "Kein gültiger Preis." };
    return mutateItems((items) => {
      const it = items.find((x) => x.id === id);
      if (!it) return { ok: false };
      it.targetPrice = price;
      it.targetHit = PWShared.targetReached(it); // already there: the popup shows it, no alert needed
      return { ok: true };
    });
  },

  async remove({ id }) {
    await mutateItems((items) => {
      const i = items.findIndex((it) => it.id === id);
      if (i >= 0) items.splice(i, 1);
    });
    await browser.storage.local.remove(`thumb:${id}`);
    return { ok: true };
  },

  "move-item"({ id, folderId }) {
    return mutate(({ items, folders }) => {
      const it = items.find((x) => x.id === id);
      if (it) it.folderId = folders.some((f) => f.id === folderId) ? folderId : null;
      return { ok: !!it };
    });
  },

  "create-folder"({ name }) {
    const clean = String(name || "").trim().slice(0, 40);
    if (!clean) return { ok: false, message: "Name fehlt." };
    return mutate(({ folders }) => {
      const dupe = folders.find((f) => f.name.toLowerCase() === clean.toLowerCase());
      if (dupe) return { ok: true, folder: dupe };
      const folder = { id: crypto.randomUUID(), name: clean, createdAt: Date.now() };
      folders.push(folder);
      return { ok: true, folder };
    });
  },

  "rename-folder"({ id, name }) {
    const clean = String(name || "").trim().slice(0, 40);
    if (!clean) return { ok: false, message: "Name fehlt." };
    return mutate(({ folders }) => {
      const f = folders.find((x) => x.id === id);
      if (f) f.name = clean;
      return { ok: !!f };
    });
  },

  "delete-folder"({ id }) {
    return mutate((state) => {
      state.folders = state.folders.filter((f) => f.id !== id);
      for (const it of state.items) if (it.folderId === id) it.folderId = null;
      return { ok: true };
    });
  },

  async "check-all"() {
    checkAll({ manual: true }); // runs on; the popup follows progress via storage.session
    return { ok: true };
  },

  "check-one"({ id }) {
    return checkAll({ manual: true, ids: [id] });
  },

  async "settings-changed"() {
    await ensureAlarm(true);
    await updateBadge(await loadItems());
    return { ok: true };
  },

  import({ items: incoming, folders: incomingFolders }) {
    if (!Array.isArray(incoming)) return { ok: false, message: "Keine Artikelliste in der Datei." };
    return mutate(({ items, folders }) => {
      for (const f of Array.isArray(incomingFolders) ? incomingFolders : []) {
        if (f && typeof f.id === "string" && typeof f.name === "string" && !folders.some((x) => x.id === f.id)) {
          folders.push({ id: f.id, name: f.name.slice(0, 40), createdAt: f.createdAt || Date.now() });
        }
      }
      const folderIds = new Set(folders.map((f) => f.id));
      const known = new Set(items.map((it) => it.url));
      let added = 0;
      for (const x of incoming) {
        if (!x || typeof x.url !== "string" || typeof x.addedPrice !== "number") continue;
        const url = normalizeUrl(x.url);
        if (known.has(url)) continue;
        known.add(url);
        items.push({
          title: url, image: null, currency: null, addedAt: Date.now(),
          currentPrice: x.addedPrice, lowestPrice: x.addedPrice, availability: null,
          lastChecked: null, lastError: null, source: null, ...x,
          url, id: crypto.randomUUID(), history: Array.isArray(x.history) ? x.history : [],
          folderId: folderIds.has(x.folderId) ? x.folderId : null,
        });
        added++;
      }
      return { ok: true, added };
    });
  },
};

browser.runtime.onMessage.addListener((msg, sender) => {
  const handler = msg && handlers[msg.type];
  if (!handler) return undefined;
  return Promise.resolve()
    .then(() => handler(msg, sender))
    .catch((e) => ({ ok: false, reason: "error", message: e.message }));
});
