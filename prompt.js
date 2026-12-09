// prompt.js
// Injected (after the user opts in) on https pages, together with detect.js.
// Spots a product page on the device and asks "Do you want to use Buryit?".
// Nothing is read from the page for Buryit's use, or sent anywhere, until the user taps Yes.

(function () {
  'use strict';
  if (window.top !== window || window.__buryitPrompt) return;
  window.__buryitPrompt = true;

  var SNOOZE_MS = 6 * 3600 * 1000;
  var host = location.hostname.replace(/^www\./, '');
  var lastKey = '';
  var root = null;

  // ───────── Is this a product page? (runs locally, result never leaves the page) ─────────
  function looksLikeProductPage() {
    var products = 0, hasOffer = false, nodes = 0;
    var ld = document.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < ld.length && i < 20; i++) {
      try {
        var stack = [JSON.parse(ld[i].textContent || '')];
        while (stack.length && nodes < 5000) {
          var n = stack.pop(); nodes++;
          if (!n || typeof n !== 'object') continue;
          if (Array.isArray(n)) { stack.push.apply(stack, n); continue; }
          var t = n['@type'];
          if (t === 'Product' || (Array.isArray(t) && t.indexOf('Product') > -1)) {
            products++;
            if (n.offers) hasOffer = true;
          }
          for (var k in n) if (k !== '@context' && n[k] && typeof n[k] === 'object') stack.push(n[k]);
        }
      } catch (e) { /* ignore malformed JSON-LD */ }
    }
    if (products >= 1 && products <= 3 && hasOffer) return true;

    var og = document.querySelector('meta[property="og:type"]');
    if (og && /product/i.test(og.getAttribute('content') || '')) return true;
    if (document.querySelector('meta[property="product:price:amount"], meta[property="og:price:amount"]')) return true;

    var micro = document.querySelectorAll('[itemtype*="schema.org/Product"]');
    if (micro.length >= 1 && micro.length <= 3 && document.querySelector('[itemprop="price"]')) return true;

    // Fallback: one or two "Add to cart" style buttons (many means a listing page).
    var re = /\b(add to (cart|bag|basket|trolley)|buy (it )?now)\b|\u0623\u0636\u0641\s*\u0625\u0644\u0649\s*(\u0627\u0644)?\u0633\u0644\u0629|\u0627\u0634\u062a\u0631\u0650?\s*\u0627\u0644\u0622\u0646/i;
    var btns = document.querySelectorAll('button, input[type="submit"], input[type="button"], a[role="button"]');
    var count = 0;
    for (var j = 0; j < btns.length && j < 600; j++) {
      var b = btns[j];
      var label = (b.value || b.getAttribute('aria-label') || b.textContent || '').slice(0, 60);
      if (re.test(label) && b.offsetParent !== null) count++;
    }
    return count >= 1 && count <= 2;
  }

  // ───────── The prompt ─────────
  var CSS =
    ':host{all:initial}' +
    '.card{position:fixed;top:16px;right:16px;z-index:2147483647;width:min(320px,calc(100vw - 32px));box-sizing:border-box;' +
    'background:#fff;color:#1f2421;border:1px solid #ddd8cc;border-top:3px solid #1f4d3a;border-radius:20px;padding:14px 16px 14px;' +
    'font:400 14px/1.5 "Bricolage Grotesque",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;box-shadow:0 24px 48px -20px rgba(31,36,33,.5);' +
    'animation:in .2s ease-out}' +
    '@keyframes in{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}' +
    '@media (prefers-reduced-motion:reduce){.card{animation:none}}' +
    '.top{display:flex;justify-content:space-between;align-items:center;font-weight:800;font-size:15px}' +
    '.x{border:0;background:none;font-size:22px;line-height:1;color:#62665c;cursor:pointer;padding:0 4px}.x:hover{color:#1f2421}' +
    'h2{margin:8px 0 2px;font-size:17px;font-weight:800;letter-spacing:-.01em}' +
    'p{margin:0;color:#62665c;font-size:13.5px}' +
    '.row{display:flex;gap:8px;margin-top:12px}' +
    'button.b{flex:1;padding:9px 12px;border-radius:14px;border:1px solid #ddd8cc;background:transparent;font:inherit;font-weight:600;font-size:14px;color:#1f2421;cursor:pointer}' +
    'button.b:hover{border-color:#62665c}' +
    'button.p{background:#1f4d3a;border-color:#1f4d3a;color:#f3f0ea;border-radius:14px}button.p:hover{background:#17402f;border-color:#17402f}' +
    'button.l{display:block;margin:10px 0 0;padding:0;border:0;background:none;font:inherit;font-size:12.5px;color:#62665c;cursor:pointer;text-decoration:underline}' +
    'button.l:hover{color:#1f2421}' +
    '.n{margin-top:8px;font-size:12px}' +
    'button:focus-visible{outline:2px solid #1f4d3a;outline-offset:2px}';

  function hide() {
    if (root) { root.remove(); root = null; }
    document.removeEventListener('keydown', onKey, true);
  }
  function onKey(e) { if (e.key === 'Escape') notNow(); }

  function key() { return location.origin + location.pathname; }

  async function notNow() {
    var k = key();
    hide();
    try {
      var r = await chrome.storage.local.get('snoozed');
      var s = r.snoozed || {}, now = Date.now();
      Object.keys(s).forEach(function (x) { if (s[x] < now) delete s[x]; });
      s[k] = now + SNOOZE_MS;
      await chrome.storage.local.set({ snoozed: s });
    } catch (e) { /* extension was reloaded */ }
  }

  async function muteSite() {
    hide();
    try {
      var r = await chrome.storage.local.get('blockedSites');
      var list = Array.isArray(r.blockedSites) ? r.blockedSites : [];
      if (list.indexOf(host) < 0) list.push(host);
      await chrome.storage.local.set({ blockedSites: list });
    } catch (e) { /* extension was reloaded */ }
  }

  // Page text for the AI: title, product data (JSON-LD) and the visible text. The AI finds name and price.
  function pageText() {
    var parts = [document.title || ''];
    var ld = document.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < ld.length && i < 10; i++) parts.push((ld[i].textContent || '').slice(0, 4000));
    var body = (document.body && document.body.innerText) || '';
    parts.push(body.replace(/\n{3,}/g, '\n\n').slice(0, 9000));
    return parts.join('\n').slice(0, 12000);
  }

  function accept() {
    var text = '';
    try { text = pageText(); } catch (e) { /* ignore */ }
    hide();
    try {
      chrome.runtime.sendMessage({ action: 'promptAccept', url: location.href, text: text });
    } catch (e) { /* extension was reloaded */ }
  }

  function btn(cls, text, fn) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = text;
    b.addEventListener('click', fn);
    return b;
  }
  function el(tag, text) { var n = document.createElement(tag); n.textContent = text; return n; }

  function show() {
    if (root) return;
    root = document.createElement('div');
    var sh = root.attachShadow({ mode: 'closed' });
    var style = document.createElement('style');
    style.textContent = CSS;

    var card = document.createElement('div');
    card.className = 'card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Buryit');

    var top = document.createElement('div');
    top.className = 'top';
    top.appendChild(el('span', 'Buryit'));
    var x = btn('x', '\u00D7', notNow);
    x.setAttribute('aria-label', 'Close');
    top.appendChild(x);

    var row = document.createElement('div');
    row.className = 'row';
    var yes = btn('b p', 'Yes, check it', accept);
    row.appendChild(yes);
    row.appendChild(btn('b', 'Not now', notNow));

    card.appendChild(top);
    card.appendChild(el('h2', 'Do you want to use Buryit?'));
    card.appendChild(el('p', 'This looks like a product page. Buryit can give you a second opinion before you buy.'));
    card.appendChild(row);
    card.appendChild(btn('l', 'Don\u2019t ask on this site', muteSite));
    var note = el('p', 'Buryit only reads the product name and price if you say yes.');
    note.className = 'n';
    card.appendChild(note);

    sh.appendChild(style);
    sh.appendChild(card);
    document.documentElement.appendChild(root);
    document.addEventListener('keydown', onKey, true);
  }

  // ───────── When to ask ─────────
  async function check() {
    var k = key();
    if (root || k === lastKey) return;
    try {
      var r = await chrome.storage.local.get(['settings', 'blockedSites', 'snoozed']);
      if (!(r.settings && r.settings.offerOnShopping)) return;
      if ((r.blockedSites || []).indexOf(host) > -1) return;
      if (r.snoozed && r.snoozed[k] > Date.now()) return;
    } catch (e) { return; }
    if (!looksLikeProductPage()) return;
    lastKey = k;
    show();
  }

  function schedule() {
    setTimeout(check, 900);
    setTimeout(check, 3500);   // pages that render late
  }
  schedule();

  // Single-page sites change the URL without reloading.
  var seen = location.href;
  setInterval(function () {
    if (location.href === seen) return;
    seen = location.href;
    hide();
    schedule();
  }, 2500);
})();
