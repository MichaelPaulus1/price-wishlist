/* global PWShared */
"use strict";

const { formatPrice, formatDate, relTime, hostOf, normalizeUrl, isReduced, isRaised, pctChange } = PWShared;
const $ = (s) => document.querySelector(s);

let activeTab = null;
let items = [];
let ui = { sort: "new", onlyReduced: false };
let busy = false; // add/picker in progress → don't overwrite the status line

/** Tiny DOM builder; text is always set via textContent (shop titles are untrusted). */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c);
  return el;
}

const send = (msg) => browser.runtime.sendMessage(msg);

// ---------- current page ----------

function currentItem() {
  const url = activeTab?.url;
  return url && /^https?:/.test(url) ? items.find((it) => it.url === normalizeUrl(url)) : null;
}

function renderCurrent() {
  const btn = $("#add");
  if (busy) return;
  if (!activeTab?.url || !/^https?:/.test(activeTab.url)) {
    btn.disabled = true;
    btn.textContent = "Diese Seite kann nicht gemerkt werden";
    return;
  }
  const existing = currentItem();
  btn.disabled = !!existing;
  btn.textContent = existing ? "✓ Bereits auf der Wishlist" : "Diese Seite merken";
  if (existing && !$("#status").childElementCount) {
    setStatus("muted", `Gemerkt für ${formatPrice(existing.addedPrice, existing.currency)}. Preis falsch? `, pickButton("Selbst markieren"));
  }
}

function setStatus(cls, ...content) {
  $("#status").replaceChildren(h("span", { class: cls }, ...content));
}

function pickButton(label) {
  return h("button", {
    class: "link",
    onclick: async () => {
      await send({ type: "start-picker", tabId: activeTab.id });
      window.close(); // the user now clicks on the page
    },
  }, label);
}

async function addCurrent() {
  const btn = $("#add");
  busy = true;
  btn.disabled = true;
  btn.textContent = "Suche Preis …";
  const r = await send({ type: "add-current", tabId: activeTab.id });
  busy = false;
  if (r.ok) {
    renderCurrent();
    setStatus("down", `Gemerkt: ${formatPrice(r.item.currentPrice, r.item.currency)}. Falscher Preis? `, pickButton("Selbst markieren"));
  } else if (r.reason === "no-price") {
    renderCurrent();
    setStatus("warn", "Auf dieser Seite wurde kein Preis erkannt. ", pickButton("Preis auf der Seite markieren"));
  } else if (r.reason === "duplicate") {
    renderCurrent();
  } else {
    btn.disabled = false;
    btn.textContent = "Diese Seite merken";
    setStatus("up", `Fehler: ${r.message || "unbekannt"}`);
  }
}

// ---------- list ----------

function sparkline(it) {
  const pts = it.history.map((x) => x.p);
  if (pts.length < 2) return null;
  const w = 90, hgt = 16;
  const min = Math.min(...pts), max = Math.max(...pts);
  const span = max - min || 1;
  const coords = pts.map((p, i) => `${((i / (pts.length - 1)) * w).toFixed(1)},${(hgt - 1 - ((p - min) / span) * (hgt - 2)).toFixed(1)}`);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "spark");
  svg.setAttribute("width", w);
  svg.setAttribute("height", hgt);
  const line = document.createElementNS(NS, "polyline");
  line.setAttribute("points", coords.join(" "));
  svg.append(line);
  const title = document.createElementNS(NS, "title");
  title.textContent = `${it.history.length} Preisstände seit ${formatDate(it.history[0].t)}`;
  svg.append(title);
  return svg;
}

function removeButton(it) {
  let armed = false;
  const btn = h("button", {
    title: "Entfernen",
    onclick: async () => {
      if (!armed) {
        armed = true;
        btn.textContent = "Entfernen?";
        btn.classList.add("confirm");
        setTimeout(() => {
          armed = false;
          btn.textContent = "✕";
          btn.classList.remove("confirm");
        }, 3000);
        return;
      }
      await send({ type: "remove", id: it.id });
    },
  }, "✕");
  return btn;
}

function renderItem(it, isCurrent) {
  const reduced = isReduced(it);
  const raised = isRaised(it);
  const pct = pctChange(it.addedPrice, it.currentPrice);
  const meta = [hostOf(it.url), `seit ${formatDate(it.addedAt)}`, `geprüft ${relTime(it.lastChecked)}`];

  const metaEl = h("div", { class: "meta" }, meta.join(" · "));
  if (it.availability === "out_of_stock") metaEl.append(" · ", h("span", { class: "up" }, "nicht lieferbar"));
  if (it.lastError) metaEl.append(" · ", h("span", { class: "warn", title: it.lastError }, "⚠ Prüfung fehlgeschlagen"));

  const checkBtn = h("button", {
    title: "Diesen Preis jetzt prüfen",
    onclick: async () => {
      checkBtn.disabled = true;
      checkBtn.textContent = "…";
      await send({ type: "check-one", id: it.id });
    },
  }, "↻");

  return h("li", { class: ["item", reduced && "reduced", raised && "raised", isCurrent && "current"].filter(Boolean).join(" ") },
    it.image
      ? h("img", { class: "thumb", src: it.image, alt: "", referrerpolicy: "no-referrer", loading: "lazy" })
      : h("div", { class: "thumb" }),
    h("div", { class: "info" },
      h("a", {
        class: "title", title: it.title, href: it.url,
        onclick: (e) => {
          e.preventDefault();
          browser.tabs.create({ url: it.url });
          window.close();
        },
      }, it.title),
      metaEl,
      sparkline(it),
    ),
    h("div", { class: "prices" },
      h("div", { class: "now" }, formatPrice(it.currentPrice, it.currency)),
      (reduced || raised) && h("div", { class: "then" },
        h("s", {}, formatPrice(it.addedPrice, it.currency)),
        h("span", { class: `delta ${reduced ? "down" : "up"}` }, `${pct > 0 ? "+" : "−"}${Math.abs(pct).toFixed(0)} %`)),
      it.lowestPrice != null && it.lowestPrice < it.currentPrice - 0.005 &&
        h("div", { class: "low" }, `Tiefst ${formatPrice(it.lowestPrice, it.currency)}`),
      h("div", { class: "actions" }, checkBtn, removeButton(it)),
    ),
  );
}

function sorted(list) {
  const out = ui.onlyReduced ? list.filter(isReduced) : [...list];
  if (ui.sort === "saving") out.sort((a, b) => pctChange(a.addedPrice, a.currentPrice) - pctChange(b.addedPrice, b.currentPrice));
  else if (ui.sort === "name") out.sort((a, b) => a.title.localeCompare(b.title, "de"));
  else out.sort((a, b) => b.addedAt - a.addedAt);
  return out;
}

function renderList() {
  const cur = currentItem();
  const reducedCount = items.filter(isReduced).length;
  $("#summary").textContent = items.length
    ? `${items.length} Artikel${reducedCount ? ` · ${reducedCount} reduziert` : ""}`
    : "";
  $("#empty").hidden = items.length > 0;
  $("#toolbar").hidden = items.length === 0;
  $("#list").replaceChildren(...sorted(items).map((it) => renderItem(it, it === cur)));
}

function renderProgress(check) {
  const running = !!check?.running;
  $("#progress").hidden = !running;
  $("#check").disabled = running;
  $("#check").textContent = running ? `↻ ${check.done}/${check.total}` : "↻ Prüfen";
  if (running) $("#progress-bar").style.width = `${check.total ? (check.done / check.total) * 100 : 0}%`;
}

function render() {
  renderCurrent();
  renderList();
}

// ---------- init ----------

async function init() {
  [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
  const stored = await browser.storage.local.get({ items: [], ui });
  items = stored.items;
  ui = { ...ui, ...stored.ui };
  $("#sort").value = ui.sort;
  $("#only-reduced").checked = ui.onlyReduced;

  const { check } = await browser.storage.session.get("check");
  renderProgress(check);
  $("#perm-banner").hidden = await browser.permissions.contains({ origins: ["<all_urls>"] });
  render();

  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.items) {
      items = changes.items.newValue || [];
      render();
    }
    if (area === "session" && changes.check) renderProgress(changes.check.newValue);
  });

  $("#add").addEventListener("click", addCurrent);
  $("#check").addEventListener("click", () => send({ type: "check-all" }));
  $("#settings").addEventListener("click", () => {
    browser.runtime.openOptionsPage();
    window.close();
  });
  $("#perm-fix").addEventListener("click", async () => {
    if (await browser.permissions.request({ origins: ["<all_urls>"] })) $("#perm-banner").hidden = true;
  });
  const saveUi = () => browser.storage.local.set({ ui });
  $("#sort").addEventListener("change", (e) => {
    ui.sort = e.target.value;
    saveUi();
    renderList();
  });
  $("#only-reduced").addEventListener("change", (e) => {
    ui.onlyReduced = e.target.checked;
    saveUi();
    renderList();
  });
}

init();
