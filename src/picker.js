/*
 * Element picker, injected into a shop tab when no price was found (or it was wrong).
 * The user clicks the price; we send a CSS selector for it to the background page,
 * which remembers it for this shop and adds/corrects the item.
 * Requires extract.js (PW_parsePrice) to be injected first.
 */
(() => {
  /* global PW_parsePrice */
  if (window.__pwPickerActive) return;
  window.__pwPickerActive = true;

  const Z = "2147483647";
  const box = document.createElement("div");
  Object.assign(box.style, {
    position: "fixed", zIndex: Z, pointerEvents: "none", border: "2px solid #1a7f37",
    background: "rgba(26,127,55,.12)", borderRadius: "3px", transition: "all 60ms", display: "none",
  });
  const hint = document.createElement("div");
  Object.assign(hint.style, {
    position: "fixed", zIndex: Z, top: "12px", left: "50%", transform: "translateX(-50%)",
    background: "#1a7f37", color: "#fff", font: "600 14px/1.4 system-ui, sans-serif",
    padding: "8px 14px", borderRadius: "8px", boxShadow: "0 4px 16px rgba(0,0,0,.25)", pointerEvents: "none",
  });
  hint.textContent = "Preis-Wishlist: Klicke auf den Preis · Esc bricht ab";
  document.documentElement.append(box, hint);

  let current = null;

  function onMove(e) {
    const el = e.target;
    if (!(el instanceof Element) || el === current) return;
    current = el;
    const r = el.getBoundingClientRect();
    Object.assign(box.style, {
      display: "block", left: `${r.left - 2}px`, top: `${r.top - 2}px`,
      width: `${r.width + 4}px`, height: `${r.height + 4}px`,
    });
  }

  function swallow(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  function onClick(e) {
    swallow(e);
    const el = current || e.target;
    const text = (el.getAttribute("content") || el.textContent || "").trim();
    if (PW_parsePrice(text) == null) {
      hint.textContent = "Hier ist kein Preis erkennbar – bitte direkt auf die Zahl klicken (Esc bricht ab)";
      hint.style.background = "#b35900";
      return;
    }
    const selector = selectorFor(el);
    cleanup();
    browser.runtime.sendMessage({ type: "picked", selector, text });
  }

  function onKey(e) {
    if (e.key === "Escape") {
      swallow(e);
      cleanup();
    }
  }

  const unstableClass = (c) => /\d{3,}|^(is-|has-)|active|hover|focus|selected|^css-|^sc-/.test(c) || c.length > 40;

  function selectorFor(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      if (node.id && !/\d{3,}/.test(node.id) && document.querySelectorAll(`#${CSS.escape(node.id)}`).length === 1) {
        parts.unshift(`#${CSS.escape(node.id)}`);
        break;
      }
      let part = node.localName;
      const classes = [...node.classList].filter((c) => !unstableClass(c)).slice(0, 2);
      if (classes.length) part += classes.map((c) => `.${CSS.escape(c)}`).join("");
      const parent = node.parentElement;
      if (parent) {
        const same = [...parent.children].filter((s) => s.matches(part));
        if (same.length > 1) part += `:nth-of-type(${[...parent.children].filter((s) => s.localName === node.localName).indexOf(node) + 1})`;
      }
      parts.unshift(part);
      const sel = parts.join(" > ");
      if (document.querySelector(sel) === el) return sel;
      node = parent;
    }
    return parts.join(" > ");
  }

  const opts = { capture: true };
  function cleanup() {
    document.removeEventListener("mouseover", onMove, opts);
    document.removeEventListener("click", onClick, opts);
    document.removeEventListener("mousedown", swallow, opts);
    document.removeEventListener("mouseup", swallow, opts);
    document.removeEventListener("keydown", onKey, opts);
    box.remove();
    hint.remove();
    window.__pwPickerActive = false;
  }

  document.addEventListener("mouseover", onMove, opts);
  document.addEventListener("click", onClick, opts);
  document.addEventListener("mousedown", swallow, opts);
  document.addEventListener("mouseup", swallow, opts);
  document.addEventListener("keydown", onKey, opts);
})();
