/* global PWShared */
"use strict";

const { formatPrice, formatDate, relTime, hostOf, normalizeUrl, isReduced, isRaised, pctChange, targetReached } = PWShared;
const $ = (s) => document.querySelector(s);

let activeTab = null;
let items = [];
let folders = [];
let thumbs = {}; // item id → data URL
let ui = { sort: "new", onlyReduced: false, folder: "all" }; // folder: "all" | "none" | folder id
let editing = null; // null | { mode: "new" } | { mode: "rename", id } | { mode: "target", id }
const expanded = new Set(); // item ids whose price history is shown
let busy = false; // add/picker in progress → don't overwrite the status line

/** Tiny DOM builder; text is always set via textContent (shop titles are untrusted). */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c);
  return el;
}

const send = (msg) => browser.runtime.sendMessage(msg);
const folderById = (id) => folders.find((f) => f.id === id) || null;
const selectedFolder = () => folderById(ui.folder);
const saveUi = () => browser.storage.local.set({ ui });

/** Button that needs a second click within 3 s. */
function confirmButton(label, confirmLabel, attrs, action) {
  let armed = false;
  const btn = h("button", {
    ...attrs,
    onclick: async () => {
      if (!armed) {
        armed = true;
        btn.textContent = confirmLabel;
        btn.classList.add("confirm");
        setTimeout(() => {
          armed = false;
          btn.textContent = label;
          btn.classList.remove("confirm");
        }, 3000);
        return;
      }
      await action();
    },
  }, label);
  return btn;
}

// ---------- folders ----------

function folderInput(initial, onSubmit) {
  const input = h("input", { class: "folder-input", type: "text", maxlength: "40", placeholder: "Ordnername", value: initial });
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    if (save && input.value.trim()) await onSubmit(input.value.trim());
    editing = null;
    render(); // storage updates were held back while editing
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finish(true);
    if (e.key === "Escape") {
      e.preventDefault(); // don't close the popup
      finish(false);
    }
  });
  input.addEventListener("blur", () => finish(true));
  setTimeout(() => {
    input.focus();
    input.select();
  });
  return input;
}

function chip(id, label, list) {
  const reduced = list.filter(isReduced).length;
  return h("button", {
    class: `chip${ui.folder === id ? " active" : ""}`,
    onclick: () => {
      ui.folder = id;
      saveUi();
      render();
    },
  },
  label,
  h("span", { class: "count" }, String(list.length)),
  reduced > 0 && h("span", { class: "count down", title: `${reduced} reduziert` }, `↓${reduced}`));
}

function renderFolders() {
  const chips = [chip("all", "Alle", items)];
  for (const f of [...folders].sort((a, b) => a.name.localeCompare(b.name, "de"))) {
    if (editing?.mode === "rename" && editing.id === f.id) {
      chips.push(folderInput(f.name, (name) => send({ type: "rename-folder", id: f.id, name })));
    } else {
      chips.push(chip(f.id, f.name, items.filter((it) => it.folderId === f.id)));
    }
  }
  const unsorted = items.filter((it) => !folderById(it.folderId));
  if (folders.length && (unsorted.length || ui.folder === "none")) chips.push(chip("none", "Ohne Ordner", unsorted));
  chips.push(editing?.mode === "new"
    ? folderInput("", async (name) => {
      const r = await send({ type: "create-folder", name });
      if (r.ok) {
        ui.folder = r.folder.id;
        saveUi();
      }
    })
    : h("button", {
      class: "chip add", title: "Neuer Ordner",
      onclick: () => {
        editing = { mode: "new" };
        renderFolders();
      },
    }, "+ Ordner"));
  $("#folders").replaceChildren(...chips);

  const f = selectedFolder();
  $("#folder-tools").hidden = !f;
  if (f) {
    $("#folder-tools").replaceChildren(
      h("button", {
        class: "link",
        onclick: () => {
          editing = { mode: "rename", id: f.id };
          renderFolders();
        },
      }, "Umbenennen"),
      confirmButton("Ordner löschen", "Wirklich löschen? Artikel bleiben erhalten", { class: "link danger" }, async () => {
        await send({ type: "delete-folder", id: f.id });
        ui.folder = "all";
        saveUi();
      }),
    );
  }
}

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
  const target = selectedFolder();
  btn.disabled = !!existing;
  btn.textContent = existing
    ? "✓ Bereits auf der Wishlist"
    : `Diese Seite merken${target ? ` → ${target.name}` : ""}`;
  if (existing && !$("#status").childElementCount) {
    const where = folderById(existing.folderId);
    setStatus("muted",
      `Gemerkt für ${formatPrice(existing.addedPrice, existing.currency)}${where ? ` in „${where.name}“` : ""}. Preis falsch? `,
      pickButton("Selbst markieren"));
  }
}

function setStatus(cls, ...content) {
  $("#status").replaceChildren(h("span", { class: cls }, ...content));
}

function pickButton(label) {
  return h("button", {
    class: "link",
    onclick: async () => {
      await send({ type: "start-picker", tabId: activeTab.id, folderId: selectedFolder()?.id ?? null });
      window.close(); // the user now clicks on the page
    },
  }, label);
}

async function addCurrent() {
  const btn = $("#add");
  busy = true;
  btn.disabled = true;
  btn.textContent = "Suche Preis …";
  const r = await send({ type: "add-current", tabId: activeTab.id, folderId: selectedFolder()?.id ?? null });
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
    renderCurrent();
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
  title.textContent = `${it.history.length} Preisstände seit ${formatDate(it.history[0].t)} – klicken für Details`;
  svg.append(title);
  svg.addEventListener("click", () => {
    if (expanded.has(it.id)) expanded.delete(it.id);
    else expanded.add(it.id);
    renderList();
  });
  return svg;
}

const formatDateTime = (ts) =>
  new Date(ts).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Price history with a delete button per entry, for readings that hit the wrong price. */
function historyList(it) {
  if (!expanded.has(it.id) || it.history.length < 2) return null;
  return h("ul", { class: "history" },
    [...it.history].reverse().map((entry) =>
      h("li", {},
        h("span", { class: "muted" }, formatDateTime(entry.t)),
        h("span", {}, formatPrice(entry.p, it.currency)),
        confirmButton("✕", "Löschen?", { class: "link danger", title: "Falsch erkannten Preis aus dem Verlauf löschen" },
          () => send({ type: "delete-price-point", id: it.id, t: entry.t })))));
}

/** A reading the background check held back because it was far off the last price. */
function suspectBox(it) {
  if (!it.suspect) return null;
  return h("div", { class: "suspect" },
    h("span", { class: "warn" },
      `⚠ ${formatDateTime(it.suspect.t)}: ${formatPrice(it.suspect.p, it.currency)} erkannt, weit weg vom bisherigen Preis. Nicht übernommen. `),
    h("button", { class: "link", onclick: () => send({ type: "accept-suspect", id: it.id }) }, "Übernehmen"),
    " · ",
    h("button", { class: "link", onclick: () => send({ type: "dismiss-suspect", id: it.id }) }, "Verwerfen"));
}

/** Target price: a link to set it, the current value, or the input while editing. */
function targetBox(it) {
  if (editing?.mode === "target" && editing.id === it.id) return targetInput(it);
  const edit = (label, cls) => h("button", {
    class: `link ${cls}`, title: "Wunschpreis ändern – leer lassen zum Entfernen",
    onclick: () => {
      editing = { mode: "target", id: it.id };
      renderList();
    },
  }, label);
  if (it.targetPrice == null) return h("div", { class: "target" }, edit("Wunschpreis setzen", "quiet"));
  const price = formatPrice(it.targetPrice, it.currency);
  return h("div", { class: "target" }, targetReached(it)
    ? edit(`✓ Wunschpreis ${price} erreicht`, "down")
    : [edit(`Wunschpreis ${price}`, "quiet"),
      h("span", { class: "muted" }, ` · noch ${formatPrice(it.currentPrice - it.targetPrice, it.currency)}`)]);
}

function targetInput(it) {
  const input = h("input", {
    class: "target-input", type: "text", inputmode: "decimal", placeholder: "z. B. 600", "aria-label": "Wunschpreis",
    value: it.targetPrice == null ? "" : it.targetPrice.toFixed(2).replace(".", ","),
  });
  const session = editing;
  let done = false;
  const close = () => {
    done = true;
    if (editing === session) editing = null;
    render(); // storage updates were held back while editing
  };
  const save = async () => {
    if (done) return;
    const r = await send({ type: "set-target", id: it.id, text: input.value });
    if (done) return;
    if (r?.ok) close();
    else input.classList.add("invalid");
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") save();
    if (e.key === "Escape") {
      e.preventDefault(); // don't close the popup
      close();
    }
  });
  input.addEventListener("blur", async () => {
    await save();
    if (!done) close(); // unreadable input: keep the old value
  });
  setTimeout(() => {
    input.focus();
    input.select();
  });
  return h("div", { class: "target" }, "Wunschpreis ", input, h("span", { class: "muted", title: "Enter speichert, Esc bricht ab, leer entfernt den Wunschpreis" }, " ↵ Enter"));
}

function thumbFor(it) {
  const placeholder = () => h("div", { class: "thumb empty" });
  const src = thumbs[it.id] || it.image;
  if (!src) return placeholder();
  const img = h("img", { class: "thumb", src, alt: "", referrerpolicy: "no-referrer" });
  img.addEventListener("error", () => img.replaceWith(placeholder()), { once: true });
  return img;
}

function moveSelect(it) {
  if (!folders.length) return null;
  return h("select", {
    class: "move", title: "In Ordner verschieben",
    onchange: (e) => send({ type: "move-item", id: it.id, folderId: e.target.value || null }),
  },
  h("option", { value: "" }, "Ohne Ordner"),
  [...folders].sort((a, b) => a.name.localeCompare(b.name, "de"))
    .map((f) => {
      const o = h("option", { value: f.id }, f.name);
      if (f.id === it.folderId) o.selected = true;
      return o;
    }));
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
    thumbFor(it),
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
      suspectBox(it),
      targetBox(it),
      sparkline(it),
      historyList(it),
    ),
    h("div", { class: "prices" },
      h("div", { class: "now" }, formatPrice(it.currentPrice, it.currency)),
      (reduced || raised) && h("div", { class: "then" },
        h("s", {}, formatPrice(it.addedPrice, it.currency)),
        h("span", { class: `delta ${reduced ? "down" : "up"}` }, `${pct > 0 ? "+" : "−"}${Math.abs(pct).toFixed(0)} %`)),
      it.lowestPrice != null && it.lowestPrice < it.currentPrice - 0.005 &&
        h("div", { class: "low" }, `Tiefst ${formatPrice(it.lowestPrice, it.currency)}`),
      h("div", { class: "actions" },
        moveSelect(it),
        checkBtn,
        confirmButton("✕", "Entfernen?", { title: "Entfernen" }, () => send({ type: "remove", id: it.id }))),
    ),
  );
}

function visibleItems() {
  let out = items;
  if (ui.folder === "none") out = out.filter((it) => !folderById(it.folderId));
  else if (ui.folder !== "all") out = out.filter((it) => it.folderId === ui.folder);
  if (ui.onlyReduced) out = out.filter(isReduced);
  out = [...out];
  if (ui.sort === "saving") out.sort((a, b) => pctChange(a.addedPrice, a.currentPrice) - pctChange(b.addedPrice, b.currentPrice));
  else if (ui.sort === "price") out.sort((a, b) => (a.currentPrice ?? Infinity) - (b.currentPrice ?? Infinity));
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
  const list = visibleItems();
  $("#toolbar").hidden = items.length === 0;
  $("#empty").hidden = list.length > 0;
  $("#empty").textContent = items.length === 0
    ? "Noch nichts gemerkt. Öffne eine Produktseite und klicke „Diese Seite merken“."
    : ui.onlyReduced ? "Hier ist nichts reduziert." : "Dieser Ordner ist leer.";
  $("#list").replaceChildren(...list.map((it) => renderItem(it, it === cur)));
}

function renderProgress(check) {
  const running = !!check?.running;
  $("#progress").hidden = !running;
  $("#check").disabled = running;
  $("#check").textContent = running ? `↻ ${check.done}/${check.total}` : "↻ Prüfen";
  if (running) $("#progress-bar").style.width = `${check.total ? (check.done / check.total) * 100 : 0}%`;
}

function render() {
  if (ui.folder !== "all" && ui.folder !== "none" && !selectedFolder()) ui.folder = "all";
  renderFolders();
  renderCurrent();
  renderList();
}

// ---------- init ----------

async function init() {
  [activeTab] = await browser.tabs.query({ active: true, currentWindow: true });
  const stored = await browser.storage.local.get(null);
  items = stored.items || [];
  folders = stored.folders || [];
  ui = { ...ui, ...stored.ui };
  for (const [k, v] of Object.entries(stored)) if (k.startsWith("thumb:") && v?.data) thumbs[k.slice(6)] = v.data;
  $("#sort").value = ui.sort;
  $("#only-reduced").checked = ui.onlyReduced;

  const { check } = await browser.storage.session.get("check");
  renderProgress(check);
  $("#perm-banner").hidden = await browser.permissions.contains({ origins: ["<all_urls>"] });
  render();

  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "session" && changes.check) renderProgress(changes.check.newValue);
    if (area !== "local") return;
    let dirty = false;
    if (changes.items) {
      items = changes.items.newValue || [];
      dirty = true;
    }
    if (changes.folders) {
      folders = changes.folders.newValue || [];
      dirty = true;
    }
    for (const [k, c] of Object.entries(changes)) {
      if (!k.startsWith("thumb:")) continue;
      if (c.newValue?.data) thumbs[k.slice(6)] = c.newValue.data;
      else delete thumbs[k.slice(6)];
      dirty = true;
    }
    if (dirty && !editing) render();
  });

  $("#add").addEventListener("click", addCurrent);
  $("#check").addEventListener("click", () => send({ type: "check-all" }));
  const { version } = browser.runtime.getManifest();
  $("#info").title = `Preis-Wishlist ${version}\nKlicken: Änderungen dieser Version`;
  $("#info").addEventListener("click", () => {
    browser.tabs.create({ url: `https://github.com/MichaelPaulus1/price-wishlist/releases/tag/v${version}` });
    window.close();
  });
  $("#settings").addEventListener("click", () => {
    browser.runtime.openOptionsPage();
    window.close();
  });
  $("#perm-fix").addEventListener("click", async () => {
    if (await browser.permissions.request({ origins: ["<all_urls>"] })) $("#perm-banner").hidden = true;
  });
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
