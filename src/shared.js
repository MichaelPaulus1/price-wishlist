/* Helpers shared by background, popup and options page (and the node tests). */
(function (root) {
  "use strict";

  const TRACKING_PARAM = /^(utm_.*|fbclid|gclid|gclsrc|dclid|msclkid|mc_cid|mc_eid|_ga|srsltid|wt_mc|yclid)$/i;

  /** Canonical form of a product URL, used as the wishlist key. */
  function normalizeUrl(input) {
    let url;
    try {
      url = new URL(input);
    } catch {
      return input;
    }
    url.hash = "";
    // Amazon: everything except the ASIN is noise.
    if (/(^|\.)amazon\.[a-z.]+$/i.test(url.hostname)) {
      const m = url.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i);
      if (m) return `${url.origin}/dp/${m[1].toUpperCase()}`;
    }
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAM.test(key)) url.searchParams.delete(key);
    }
    return url.toString();
  }

  function hostOf(input) {
    try {
      return new URL(input).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  }

  function formatPrice(value, currency) {
    if (value == null) return "–";
    try {
      return new Intl.NumberFormat("de-DE", { style: "currency", currency: currency || "EUR" }).format(value);
    } catch {
      return `${value.toFixed(2).replace(".", ",")} ${currency || ""}`.trim();
    }
  }

  /** Relative change from `from` to `to` in percent (negative = cheaper). */
  function pctChange(from, to) {
    if (!from || to == null) return 0;
    return ((to - from) / from) * 100;
  }

  const EPS = 0.005;
  const isReduced = (it) => it.currentPrice != null && it.addedPrice != null && it.currentPrice < it.addedPrice - EPS;
  const isRaised = (it) => it.currentPrice != null && it.addedPrice != null && it.currentPrice > it.addedPrice + EPS;

  function relTime(ts, now = Date.now()) {
    if (!ts) return "nie";
    const s = Math.round((now - ts) / 1000);
    if (s < 60) return "gerade eben";
    const m = Math.round(s / 60);
    if (m < 60) return `vor ${m} min`;
    const h = Math.round(m / 60);
    if (h < 48) return `vor ${h} h`;
    return `vor ${Math.round(h / 24)} Tagen`;
  }

  function formatDate(ts) {
    return new Date(ts).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
  }

  const api = { normalizeUrl, hostOf, formatPrice, pctChange, isReduced, isRaised, relTime, formatDate, EPS };
  root.PWShared = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
