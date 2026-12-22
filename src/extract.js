/*
 * Product/price extraction. Works on any Document:
 *  - injected into a shop tab (popup "add", picker, tab fallback)
 *  - in the background page on HTML fetched and parsed with DOMParser
 * Sources, in order: user-picked selector, site-specific selectors,
 * JSON-LD (schema.org Product), meta tags, microdata.
 */
(function (root) {
  "use strict";

  // ---------- price parsing ----------

  const round2 = (x) => Math.round(x * 100) / 100;
  const positive = (x) => (Number.isFinite(x) && x > 0 ? round2(x) : null);

  /**
   * Parse a price from text like "1.299,99 €", "$1,299.99", "19,-" or a number.
   * `structured` = value comes from JSON-LD/meta, where "49.90" is canonical.
   */
  function parsePrice(input, structured = false) {
    if (input == null || input === "") return null;
    if (typeof input === "number") return positive(input);
    const s = String(input).replace(/[   ]/g, " ").trim();
    if (structured && /^\d+(\.\d+)?$/.test(s)) return positive(Number(s));
    const m = s.match(/\d{1,3}(?:[ '’.,]\d{3})+(?:[.,]\d{1,2})?(?!\d)|\d+(?:[.,]\d{1,2})?(?!\d)/);
    if (!m) return null;
    const raw = m[0];
    const dec = raw.match(/[.,](\d{1,2})$/);
    const intPart = (dec ? raw.slice(0, -dec[0].length) : raw).replace(/\D/g, "");
    return positive(parseFloat(intPart + (dec ? "." + dec[1] : "")));
  }

  const SYMBOLS = [
    ["€", "EUR"], ["£", "GBP"], ["US$", "USD"], ["$", "USD"], ["CHF", "CHF"], ["Fr.", "CHF"],
    ["zł", "PLN"], ["Kč", "CZK"], ["¥", "JPY"],
  ];

  function detectCurrency(text) {
    if (!text) return null;
    const code = String(text).match(/\b(EUR|USD|GBP|CHF|PLN|CZK|SEK|NOK|DKK|JPY)\b/);
    if (code) return code[1];
    for (const [sym, iso] of SYMBOLS) if (String(text).includes(sym)) return iso;
    return null;
  }

  function availabilityOf(value) {
    const v = String(value || "");
    if (/OutOfStock|SoldOut|Discontinued/i.test(v)) return "out_of_stock";
    if (/PreOrder|PreSale|BackOrder/i.test(v)) return "preorder";
    if (/InStock|LimitedAvailability|OnlineOnly|InStoreOnly/i.test(v)) return "in_stock";
    return null;
  }

  // ---------- JSON-LD ----------

  const asArray = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
  const typesOf = (n) => asArray(n && n["@type"]).map((t) => String(t).replace(/^.*[/#]/, "").toLowerCase());
  const PRODUCT_TYPES = new Set(["product", "productgroup", "individualproduct", "productmodel", "book", "vehicle", "car"]);
  // Keys that lead to *other* products (recommendations, accessories, category lists).
  const SKIP_KEYS = new Set(["offers", "hasVariant", "isRelatedTo", "isSimilarTo", "isAccessoryOrSparePartFor",
    "isConsumableFor", "itemListElement", "review", "isVariantOf"]);

  /** Some shops wrap JSON-LD in "<!-- ... -->"; this only prepares text for JSON.parse, it is no HTML filter. */
  function stripCommentMarkers(raw) {
    let text = raw.trim();
    if (text.startsWith("<!--")) text = text.slice(4);
    if (text.endsWith("-->")) text = text.slice(0, -3);
    return text.trim();
  }

  function readJsonLd(doc) {
    const out = [];
    for (const el of doc.querySelectorAll('script[type="application/ld+json"]')) {
      const text = stripCommentMarkers(el.textContent || "");
      if (!text) continue;
      try {
        out.push(JSON.parse(text));
      } catch {
        // broken JSON-LD is common; ignore that block
      }
    }
    return out;
  }

  function findProducts(objects) {
    const found = [];
    const seen = new Set();
    const visit = (n, depth) => {
      if (!n || typeof n !== "object" || depth > 10 || seen.has(n)) return;
      seen.add(n);
      if (Array.isArray(n)) {
        n.forEach((x) => visit(x, depth + 1));
        return;
      }
      if (typesOf(n).some((t) => PRODUCT_TYPES.has(t))) found.push(n);
      for (const [k, v] of Object.entries(n)) if (!SKIP_KEYS.has(k)) visit(v, depth + 1);
    };
    visit(objects, 0);
    return found;
  }

  function sameUrl(a, b) {
    if (!a || !b) return false;
    try {
      const x = new URL(a, b);
      const y = new URL(b);
      const path = (u) => u.pathname.replace(/\/+$/, "");
      return x.hostname === y.hostname && path(x) === path(y) && x.search === y.search;
    } catch {
      return false;
    }
  }

  function flattenOffers(offers, out = []) {
    for (const o of asArray(offers)) {
      if (!o || typeof o !== "object") continue;
      if (o.offers) flattenOffers(o.offers, out); // AggregateOffer with concrete offers: prefer those
      out.push(o);
    }
    return out;
  }

  function offerValue(o) {
    let price = o.price ?? o.lowPrice;
    let currency = o.priceCurrency;
    if (price == null && o.priceSpecification) {
      const spec = asArray(o.priceSpecification).find(
        (s) => s && !/strikethrough|listprice|srp|msrp/i.test(String(s.priceType || "")),
      );
      if (spec) {
        price = spec.price ?? spec.minPrice;
        currency = currency || spec.priceCurrency;
      }
    }
    return {
      price: parsePrice(price, true),
      currency: currency ? String(currency).toUpperCase() : null,
      availability: availabilityOf(o.availability),
      url: o.url,
    };
  }

  function priceFromProduct(product, pageUrl) {
    let offers = product.offers;
    const variants = asArray(product.hasVariant);
    if (variants.length) {
      const v = variants.find((x) => x && (sameUrl(x.url, pageUrl) || asArray(x.offers).some((o) => o && sameUrl(o.url, pageUrl))));
      if (v && v.offers) offers = v.offers;
      else if (!offers) offers = variants.flatMap((x) => asArray(x && x.offers));
    }
    const values = flattenOffers(offers).map(offerValue).filter((o) => o.price != null);
    if (!values.length) return null;
    return (
      values.find((o) => sameUrl(o.url, pageUrl)) ||
      values.find((o) => o.availability === "in_stock") ||
      values[0]
    );
  }

  function chooseProduct(products, pageUrl) {
    const matches = (p) =>
      sameUrl(p.url, pageUrl) || asArray(p.offers).some((o) => o && sameUrl(o.url, pageUrl));
    return (
      products.find((p) => matches(p) && priceFromProduct(p, pageUrl)) ||
      products.find((p) => priceFromProduct(p, pageUrl)) ||
      products[0] ||
      null
    );
  }

  function imageOf(img) {
    const first = asArray(img)[0];
    if (!first) return null;
    return typeof first === "string" ? first : first.url || first.contentUrl || null;
  }

  // ---------- site-specific ----------

  // Every selector is anchored at the buy box: Amazon puts other products' prices
  // (sponsored, "alternative items", bundles) above the real one in the DOM.
  const SITE_SELECTORS = [
    [/(^|\.)amazon\.[a-z.]+$/, [
      "#corePriceDisplay_desktop_feature_div .priceToPay",
      "#corePriceDisplay_desktop_feature_div .a-price:not(.a-text-price)",
      "#apex-pricetopay-accessibility-label",
      "#corePrice_feature_div .a-price:not(.a-text-price)",
      "#corePrice_desktop .a-price:not(.a-text-price)",
      "#tp_price_block_total_price_ww .a-price",
      "#priceblock_dealprice",
      "#priceblock_ourprice",
      "#usedBuySection .offer-price", // only used offers ("Kaufen Gebraucht")
    ]],
  ];

  /**
   * Visible price text of an element. Handles Amazon-style split prices, where the
   * screen-reader copy (.a-offscreen) is often empty and the visible price is
   * spread over .a-price-whole / .a-price-fraction / .a-price-symbol.
   */
  function textOf(el) {
    const attr = el.getAttribute("content") || el.value;
    if (attr) return String(attr).trim();
    const offscreen = el.querySelector(".a-offscreen");
    if (offscreen && offscreen.textContent.trim()) return offscreen.textContent.trim();
    const whole = el.querySelector(".a-price-whole");
    if (whole) {
      const digits = whole.textContent.replace(/[^\d.,]/g, "").replace(/[.,]$/, "");
      const fraction = (el.querySelector(".a-price-fraction")?.textContent || "").replace(/\D/g, "");
      const symbol = (el.querySelector(".a-price-symbol")?.textContent || "").trim();
      return `${digits}${fraction ? `,${fraction}` : ""} ${symbol}`.trim();
    }
    return (el.textContent || "").trim();
  }

  // ---------- main ----------

  // One pass, so "&amp;lt;" stays "&lt;". The result is only ever used as plain text.
  const ENTITIES = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", "#39": "'", "#039": "'" };
  const decodeEntities = (s) => s && s.replace(/&(amp|quot|apos|lt|gt|#0?39);/g, (_, name) => ENTITIES[name]);

  function absolute(u, base) {
    if (!u) return null;
    try {
      return new URL(u, base).toString();
    } catch {
      return null;
    }
  }

  /**
   * @param selectors { item, host }: the element the user picked for this item, and
   *   the one picked last on this shop. A plain string counts as the host selector.
   */
  function extract(doc, pageUrl, selectors) {
    const { item: itemSelector = null, host: hostSelector = null } =
      typeof selectors === "string" ? { host: selectors } : selectors || {};
    let host = "";
    try {
      host = new URL(pageUrl).hostname;
    } catch {
      // keep empty
    }
    const meta = (sel) => {
      const el = doc.querySelector(sel);
      const v = el && (el.getAttribute("content") || el.getAttribute("value"));
      return v ? v.trim() : null;
    };
    const products = findProducts(readJsonLd(doc));
    const product = chooseProduct(products, pageUrl);
    const offer = product ? priceFromProduct(product, pageUrl) : null;

    const r = { title: null, image: null, price: null, currency: null, availability: null, source: null };

    const fromElement = (sel, source) => {
      if (r.price != null || !sel) return;
      let el = null;
      try {
        el = doc.querySelector(sel);
      } catch {
        return; // invalid selector
      }
      if (!el) return;
      const text = textOf(el);
      const p = parsePrice(text);
      if (p != null) {
        r.price = p;
        r.source = source;
        r.currency = detectCurrency(text);
      }
    };

    // Order: what the user picked for this very item, then the built-in shop rules,
    // then the shop-wide pick (it was made on another product page of the shop, so
    // on big shops like Amazon it may point at the wrong price here).
    fromElement(itemSelector, "selector");
    for (const [re, sels] of SITE_SELECTORS) if (re.test(host)) sels.forEach((s) => fromElement(s, "site"));
    fromElement(hostSelector, "selector");

    if (r.price == null && offer) {
      r.price = offer.price;
      r.currency = offer.currency;
      r.availability = offer.availability;
      r.source = "json-ld";
    }
    if (r.price == null) {
      const p = parsePrice(meta('meta[property="product:price:amount"], meta[property="og:price:amount"]'), true);
      if (p != null) {
        r.price = p;
        r.currency = meta('meta[property="product:price:currency"], meta[property="og:price:currency"]');
        r.source = "meta";
      }
    }
    if (r.price == null) {
      fromElement('[itemprop="price"]', "microdata");
      if (r.source === "microdata") r.currency = meta('[itemprop="priceCurrency"]') || r.currency;
    }

    if (r.price != null) {
      r.currency =
        r.currency ||
        (offer && offer.currency) ||
        meta('meta[property="product:price:currency"], meta[property="og:price:currency"]') ||
        null;
      if (r.currency) r.currency = r.currency.toUpperCase();
      r.availability =
        r.availability ||
        (offer && offer.availability) ||
        availabilityOf(doc.querySelector('[itemprop="availability"]')?.getAttribute("href") ||
          meta('[itemprop="availability"]') || meta('meta[property="product:availability"]'));
    }

    r.title = decodeEntities(
      (product && typeof product.name === "string" && product.name.trim()) ||
      meta('meta[property="og:title"]') ||
      (doc.title || "").trim() ||
      null,
    );
    r.image = absolute(findImage(doc, host, product), pageUrl);
    return r;
  }

  function findImage(doc, host, product) {
    const attr = (sel, ...names) => {
      const el = doc.querySelector(sel);
      if (!el) return null;
      for (const n of names) {
        const v = el.getAttribute(n);
        if (v && v.trim() && !v.startsWith("data:")) return v.trim();
      }
      return null;
    };
    const amazon = /(^|\.)amazon\.[a-z.]+$/.test(host)
      ? attr("#landingImage", "data-old-hires", "src") || attr("#imgTagWrapperId img", "data-old-hires", "src") ||
        attr("#imgBlkFront", "src")
      : null;
    return (
      amazon ||
      attr('meta[property="og:image:secure_url"], meta[property="og:image"], meta[name="og:image"]', "content") ||
      attr('meta[name="twitter:image"], meta[property="twitter:image"], meta[name="twitter:image:src"]', "content") ||
      (product && imageOf(product.image)) ||
      attr('link[rel="image_src"]', "href") ||
      attr('[itemprop="image"]', "content", "src", "href", "data-src") ||
      null
    );
  }

  const api = { extract, parsePrice, detectCurrency, _internal: { findProducts, chooseProduct, priceFromProduct, availabilityOf, decodeEntities, stripCommentMarkers, textOf } };
  root.PW_extract = extract;
  root.PW_parsePrice = parsePrice;
  root.PW_priceText = textOf;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
