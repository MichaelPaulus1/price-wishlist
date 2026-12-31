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

  // tabFallback: never | manual | always. minDropPct: 0 = alert on any drop.
  const DEFAULT_SETTINGS = { intervalHours: 6, notify: true, minDropPct: 10, tabFallback: "manual" };

  const targetReached = (it) => it.targetPrice != null && it.currentPrice != null && it.currentPrice <= it.targetPrice + EPS;

  /** Is `price` at least `pct` percent below `ref`? With pct 0 any real drop counts. */
  const droppedBy = (ref, price, pct) => (pct > 0 ? price <= ref * (1 - pct / 100) + EPS : price < ref - EPS);

  /** Worth the badge: far enough below the price when added, or at the target price. */
  const isDeal = (it, pct) =>
    targetReached(it) || (it.currentPrice != null && it.addedPrice != null && droppedBy(it.addedPrice, it.currentPrice, pct));

  // An offer only counts as over once the price has clearly recovered. Otherwise a price
  // wobbling around the limit would raise the same alert again and again.
  const TARGET_REARM = 1.02;

  /**
   * Decide whether the current price deserves an alert: "target", "drop" or null.
   * Compares with the price when added, or with the last alerted price if there was one
   * (not with the previous check, so a slow slide adds up and a rise-and-return is quiet).
   * Updates the item's alert state: `alertPrice` (last alerted price), `targetHit`.
   */
  function evaluateAlert(it, pct) {
    const price = it.currentPrice;
    if (price == null || it.addedPrice == null) return null;

    if (it.alertPrice != null && !droppedBy(it.addedPrice, price, pct / 2)) it.alertPrice = null;
    if (it.targetHit && (it.targetPrice == null || price > it.targetPrice * TARGET_REARM)) it.targetHit = false;

    const target = targetReached(it) && !it.targetHit;
    const drop = droppedBy(it.alertPrice ?? it.addedPrice, price, pct);
    if (target) it.targetHit = true;
    if (target || drop) it.alertPrice = price;
    return target ? "target" : drop ? "drop" : null;
  }

  /** Rebuild the alert state after a manual correction; the user has just seen the price. */
  function resetAlert(it, pct) {
    it.alertPrice = null;
    it.targetHit = false;
    evaluateAlert(it, pct);
  }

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

  const api = { normalizeUrl, hostOf, formatPrice, pctChange, isReduced, isRaised, relTime, formatDate, EPS,
    DEFAULT_SETTINGS, targetReached, isDeal, evaluateAlert, resetAlert };
  root.PWShared = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
