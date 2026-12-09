// background.js
// 1) Opens the extension UI when buryit.pages.dev asks.
// 2) Runs analyses: reads store prices in background tabs, asks the user's AI provider.
// Progress is written to chrome.storage.local ("job") so the popup can close and reopen safely.

importScripts('shared.js');

var B = self.Buryit;

var SYSTEM = 'You are Buryit, a calm shopping advisor. Decide whether the user should buy, wait, or skip an item. ' +
  'Use their recent purchases to check if they already own something similar and how long ago they bought it. ' +
  'Use the numbered store listings to judge the price. ' +
  'Reply with JSON only: {"verdict":"buy"|"wait"|"skip","reason":"one or two plain sentences, not technical","deals":[numbers]}. ' +
  '"deals" lists up to 2 listing numbers that are the same or a very similar product and cheaper than the user\'s price, even when the verdict is "buy". ' +
  'Use [] if none qualify or if the verdict is "skip". ' +
  'Use "wait" when the need is real but they should compare prices or give it time.';

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  if (!message) return;

  // --- Analyze: only from our own popup ---
  if (message.action === 'analyze') {
    var fromPopup = (sender.url || '').indexOf(chrome.runtime.getURL('')) === 0;
    if (!fromPopup) { sendResponse({ ok: false, error: 'unauthorized' }); return; }
    analyze(String(message.item || '').slice(0, 80), Number(message.price));
    sendResponse({ ok: true });
    return;
  }

  if (message.action !== 'openPopup') return;

  // --- Open popup: only from buryit.pages.dev / localhost ---
  var url = sender.url || '';
  var ok = /^https:\/\/buryit\.pages\.dev\//.test(url) ||
           /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
  if (!ok) { sendResponse({ ok: false, error: 'unauthorized' }); return; }

  if (chrome.action && typeof chrome.action.openPopup === 'function') {
    chrome.action.openPopup()
      .then(function () { sendResponse({ ok: true, method: 'openPopup' }); })
      .catch(function () { openPopupWindow(sendResponse); });
    return true;
  }
  openPopupWindow(sendResponse);
  return true;
});

function openPopupWindow(sendResponse) {
  try {
    chrome.windows.create({
      url: chrome.runtime.getURL('popup.html'), type: 'popup', width: 400, height: 640, focused: true
    }, function (win) {
      if (chrome.runtime.lastError) { sendResponse({ ok: false, error: chrome.runtime.lastError.message }); return; }
      sendResponse({ ok: true, method: 'window', windowId: win && win.id });
    });
  } catch (err) {
    sendResponse({ ok: false, error: String(err) });
  }
}

// ───────────────────────── Analysis ─────────────────────────

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function setJob(j) { return chrome.storage.local.set({ job: Object.assign({ at: Date.now() }, j) }); }

async function analyze(item, price) {
  var S = await B.getSettings();
  var base = { item: item, price: price, currency: S.currency };

  var cur = (await chrome.storage.local.get('job')).job;
  if (cur && cur.status === 'running' && Date.now() - cur.at < 90000) return;

  try {
    if (!item || !(price > 0)) throw new Error('Enter an item and a price.');
    if (!B.hasKey(S)) throw new Error('Add your AI key in Settings first.');

    var cands = [], notes = [];
    var storeKeys = Object.keys(B.STORES).filter(function (k) { return S.stores[k]; });

    if (storeKeys.length && S.currency !== 'AED') {
      notes.push('Store prices are in AED, so store comparison was skipped.');
      storeKeys = [];
    }

    if (storeKeys.length) {
      var names = storeKeys.map(function (k) { return B.STORES[k].name; }).join(' and ');
      await setJob(Object.assign({ status: 'running', step: 'Checking prices at ' + names + '\u2026' }, base));
      var query = item.split(/\s+/).slice(0, 8).join(' ');
      var results = await Promise.all(storeKeys.map(function (k) { return fetchStore(k, query); }));
      results.forEach(function (items, i) {
        var name = B.STORES[storeKeys[i]].name;
        if (!items.length) { notes.push('Could not read prices from ' + name + '.'); return; }
        items.slice(0, 5).forEach(function (it) {
          cands.push({ store: name, title: it.title, price: it.price, url: it.url });
        });
      });
    }

    await setJob(Object.assign({ status: 'running', step: 'Asking ' + B.PROVIDERS[S.provider].label + '\u2026' }, base));

    var purchases = (await chrome.storage.local.get('purchases')).purchases || [];
    purchases.sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
    var history = purchases.slice(0, 20).map(function (p) {
      return '- ' + p.name + (p.price ? ', ' + S.currency + ' ' + p.price : '') + ' (' + B.agoText(p.date) + ')';
    }).join('\n') || '(none provided)';
    var listing = cands.map(function (c, i) {
      return (i + 1) + '. ' + c.store + ': ' + c.title.slice(0, 90) + ' - AED ' + c.price;
    }).join('\n') || '(none found)';

    var msg = 'Today: ' + new Date().toISOString().slice(0, 10) +
      '\nItem: ' + item + '\nPrice: ' + S.currency + ' ' + price +
      '\nRecent purchases:\n' + history + '\nStore listings:\n' + listing;

    var ans = await askAI(S, msg);
    var verdict = String(ans.verdict || '').toLowerCase();
    if (['buy', 'wait', 'skip'].indexOf(verdict) < 0) throw new Error('Could not read the answer. Please try again.');

    var deals = [];
    if (verdict !== 'skip' && Array.isArray(ans.deals)) {
      ans.deals.forEach(function (n) {
        var c = cands[Number(n) - 1];
        if (c && c.price < price && deals.indexOf(c) < 0) deals.push(c);
      });
    }

    await setJob(Object.assign({
      status: 'done',
      result: { verdict: verdict, reason: String(ans.reason || ''), deals: deals.slice(0, 2), notes: notes }
    }, base));

    var checks = (await chrome.storage.local.get('checks')).checks || [];
    checks.unshift({ id: Date.now(), item: item, price: price, currency: S.currency, verdict: verdict, at: new Date().toISOString() });
    await chrome.storage.local.set({ checks: checks.slice(0, 50) });
  } catch (err) {
    await setJob(Object.assign({ status: 'error', error: (err && err.message) || 'Something went wrong. Please try again.' }, base));
  }
}

// ───────────────────────── Store prices ─────────────────────────

function waitComplete(tabId, ms) {
  return new Promise(function (resolve) {
    var done = false, t;
    function fin() {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(on);
      clearTimeout(t);
      resolve();
    }
    function on(id, info) { if (id === tabId && info.status === 'complete') fin(); }
    t = setTimeout(fin, ms);
    chrome.tabs.onUpdated.addListener(on);
    chrome.tabs.get(tabId).then(function (tab) { if (tab.status === 'complete') fin(); }).catch(fin);
  });
}

// Opens a background tab, reads the results, and always closes the tab again.
async function fetchStore(key, query) {
  var store = B.STORES[key], tabId = null;
  try {
    var tab = await chrome.tabs.create({ url: store.url(query), active: false });
    tabId = tab.id;
    await waitComplete(tabId, 20000);
    var end = Date.now() + 12000;
    while (Date.now() < end) {
      try {
        var r = await chrome.scripting.executeScript({ target: { tabId: tabId }, func: store.scrape });
        var list = (r && r[0] && r[0].result) || [];
        var items = [];
        list.forEach(function (x) {
          var p = B.parsePrice(x.priceText);
          if (p && x.title) items.push({ title: x.title, price: p, url: x.url });
        });
        if (items.length) return items;
      } catch (e) { /* page still loading, try again */ }
      await sleep(1000);
    }
    return [];
  } catch (e) {
    return [];
  } finally {
    if (tabId != null) chrome.tabs.remove(tabId).catch(function () {});
  }
}

// ───────────────────────── AI provider ─────────────────────────

async function askAI(S, userMsg) {
  var P = B.PROVIDERS[S.provider];
  var key = (S.keys[S.provider] || '').trim();
  var model = (S.models[S.provider] || '').trim() || P.model;
  var url = P.url;
  if (S.provider === 'custom') {
    url = S.customUrl.replace(/\/+$/, '');
    if (!/\/chat\/completions$/.test(url)) url += '/chat/completions';
  }

  var res;
  try {
    if (P.kind === 'anthropic') {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json', 'x-api-key': key,
          'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify({ model: model, max_tokens: 400, system: SYSTEM, messages: [{ role: 'user', content: userMsg }] })
      });
    } else {
      var body = { model: model, temperature: 0.2, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: userMsg }] };
      if (P.json) body.response_format = { type: 'json_object' };
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
        body: JSON.stringify(body)
      });
    }
  } catch (e) {
    throw new Error('Could not reach the provider. Check your connection, key and provider settings.');
  }

  var data = await res.json().catch(function () { return {}; });
  if (!res.ok) {
    var e = data && data.error;
    throw new Error((e && (e.message || (typeof e === 'string' ? e : ''))) || 'The provider returned an error (' + res.status + ').');
  }
  var text = P.kind === 'anthropic'
    ? (data.content && data.content[0] && data.content[0].text)
    : (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content);
  var m = (text || '').match(/\{[\s\S]*\}/);
  if (!m) throw new Error('Could not read the answer. Please try again.');
  try { return JSON.parse(m[0]); } catch (e2) { throw new Error('Could not read the answer. Please try again.'); }
}
