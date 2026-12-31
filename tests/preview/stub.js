// Sample data and a fake `browser` API so popup.html renders outside the add-on (scripts/popup-preview.sh).
window.addEventListener("error", (e) => document.body.insertAdjacentHTML("afterbegin", `<pre style="color:red;white-space:pre-wrap">${e.message} @ ${e.filename}:${e.lineno}</pre>`));
(() => {
const now = Date.now(), d = 86400e3;
const items = [
  { id: "1", url: "https://www.amazon.de/dp/B00N2X804B", title: "Fujifilm X30 Digitalkamera silber (12 Megapixel, 4x opt. Zoom)", image: null, currency: "EUR", addedPrice: 799.99, addedAt: now - 2*d, currentPrice: 799.99, lowestPrice: 799.99, lastChecked: now - 3600e3, history: [{t: now-2*d, p: 799.99}], folderId: "f1" },
  { id: "2", url: "https://www.amazon.de/dp/B00N2X804A", title: "Fujifilm X30 Digitalkamera schwarz (12 Megapixel, 4x opt. Zoom, HDMI, USB 2.0)", image: null, currency: "EUR", addedPrice: 679.99, addedAt: now - 2*d, currentPrice: 679.99, lowestPrice: 409.99, lastChecked: now - 60e3, history: [{t: now-2*d, p: 679.99}, {t: now-d, p: 409.99}, {t: now-60e3, p: 679.99}], folderId: "f1", suspect: null, targetPrice: 600 },
  { id: "3", url: "https://www.amazon.de/dp/B0SONYRX100", title: "Sony RX100 VII Premium Kompaktkamera", image: null, currency: "EUR", addedPrice: 749.00, addedAt: now - 2*d, currentPrice: 699.80, lowestPrice: 699.80, lastChecked: now - 60e3, history: [{t: now-2*d, p: 749}, {t: now-60e3, p: 699.8}], folderId: "f1", targetPrice: 700, lastError: "HTTP 503", suspect: { p: 99.99, t: now - 30e3 } },
];
const store = { items, folders: [{ id: "f1", name: "Kamera", createdAt: now }], ui: { sort: "new", onlyReduced: false, folder: "all" } };
window.browser = {
  tabs: { query: async () => [{ id: 1, url: "https://www.amazon.de/dp/B00N2X804A" }], create: () => {} },
  storage: { local: { get: async () => store, set: async () => {} }, session: { get: async () => ({}) }, onChanged: { addListener() {} } },
  permissions: { contains: async () => true, request: async () => true },
  runtime: { sendMessage: async () => ({ ok: true }), getManifest: () => ({ version: "0.0.0-preview" }), openOptionsPage() {} },
};

})();
