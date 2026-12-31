/* global PWShared */
"use strict";

const $ = (s) => document.querySelector(s);
const ALL = { origins: ["<all_urls>"] };

async function renderPermission() {
  const ok = await browser.permissions.contains(ALL);
  $("#perm-ok").hidden = !ok;
  $("#perm-missing").hidden = ok;
}

async function loadSettings() {
  const { settings } = await browser.storage.local.get({ settings: {} });
  const s = { ...PWShared.DEFAULT_SETTINGS, ...settings };
  $("#interval").value = String(s.intervalHours);
  $("#tabFallback").value = s.tabFallback;
  $("#notify").checked = s.notify;
  $("#minDropPct").value = String(s.minDropPct);
}

async function saveSettings() {
  const settings = {
    intervalHours: Number($("#interval").value),
    tabFallback: $("#tabFallback").value,
    notify: $("#notify").checked,
    minDropPct: Number($("#minDropPct").value),
  };
  await browser.storage.local.set({ settings });
  await browser.runtime.sendMessage({ type: "settings-changed" });
}

async function renderSelectors() {
  const { selectors } = await browser.storage.local.get({ selectors: {} });
  const rows = Object.entries(selectors).sort(([a], [b]) => a.localeCompare(b));
  $("#no-selectors").hidden = rows.length > 0;
  $("#selectors").replaceChildren(
    ...rows.map(([host, sel]) => {
      const tr = document.createElement("tr");
      const tdHost = document.createElement("td");
      tdHost.textContent = host;
      const tdSel = document.createElement("td");
      const code = document.createElement("code");
      code.textContent = sel;
      tdSel.append(code);
      const tdBtn = document.createElement("td");
      const btn = document.createElement("button");
      btn.textContent = "Löschen";
      btn.addEventListener("click", async () => {
        const cur = (await browser.storage.local.get({ selectors: {} })).selectors;
        delete cur[host];
        await browser.storage.local.set({ selectors: cur });
        renderSelectors();
      });
      tdBtn.append(btn);
      tr.append(tdHost, tdSel, tdBtn);
      return tr;
    }),
  );
}

async function renderCount() {
  const { items } = await browser.storage.local.get({ items: [] });
  $("#count").textContent = `${items.length} Artikel auf der Wishlist.`;
}

async function exportData() {
  const { items, folders, selectors } = await browser.storage.local.get({ items: [], folders: [], selectors: {} });
  const data = { version: 2, exportedAt: new Date().toISOString(), folders, items, selectors };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `preis-wishlist-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function importData(file) {
  const status = $("#data-status");
  try {
    const data = JSON.parse(await file.text());
    const r = await browser.runtime.sendMessage({ type: "import", items: data.items, folders: data.folders });
    if (!r.ok) throw new Error(r.message);
    if (data.selectors && typeof data.selectors === "object") {
      const { selectors } = await browser.storage.local.get({ selectors: {} });
      await browser.storage.local.set({ selectors: { ...data.selectors, ...selectors } });
    }
    status.className = "down";
    status.textContent = `${r.added} Artikel importiert.`;
    renderSelectors();
    renderCount();
  } catch (e) {
    status.className = "up";
    status.textContent = `Import fehlgeschlagen: ${e.message}`;
  }
}

$("#perm-request").addEventListener("click", async () => {
  await browser.permissions.request(ALL);
  renderPermission();
});
for (const id of ["interval", "tabFallback", "notify", "minDropPct"]) $(`#${id}`).addEventListener("change", saveSettings);
$("#export").addEventListener("click", exportData);
$("#import").addEventListener("click", () => $("#import-file").click());
$("#import-file").addEventListener("change", (e) => e.target.files[0] && importData(e.target.files[0]));
browser.permissions.onAdded.addListener(renderPermission);
browser.permissions.onRemoved.addListener(renderPermission);

$("#version").textContent = `v${browser.runtime.getManifest().version}`;
renderPermission();
loadSettings();
renderSelectors();
renderCount();
