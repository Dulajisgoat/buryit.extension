// background.js
// 1) Opens the extension UI when buryit.pages.dev asks.
// 2) Runs analyses: reads store prices in background tabs, asks the user's AI provider.
// Progress is written to chrome.storage.local ("job") so the popup can close and reopen safely.

importScripts('shared.js');

var B = self.Buryit;

var SYSTEM = 'You are Buryit, a calm, friendly shopping advisor. Decide whether the user should buy, wait, or skip an item, and explain in plain words. ' +
  'The item name and the price are facts: the price is exactly what the product page charges. Never doubt it, call it too low or too high to be real, or say it does not match anything. ' +
  'The store listings are only loose search results. They may be a different brand, size or style, so they are for comparison only. Ignore any listing that is not clearly the same product, and never mention the ones you ignored. ' +
  'A price lower than the listings is good news, so never skip or warn because of it. A price higher than a matching listing is a reason to wait. ' +
  'If there are no useful listings, judge from the recent purchases and common sense, and do not mention that listings were missing. ' +
  'Use their recent purchases to check if they already own something similar and how long ago they bought it. ' +
  'Verdicts: \"buy\" = fair or good price and no reason to hold back. ' +
  '\"wait\" = they may want it, but a matching listing is cheaper, or they bought something similar recently so they should give it time. ' +
  '\"skip\" = only when their purchases show they already own the same or a very similar item. Never skip because of the price, missing listings, or details that do not line up. ' +
  'Reply with JSON only: {\"verdict\":\"buy\"|\"wait\"|\"skip\",\"reason\":\"one or two short, friendly sentences that speak to the user as \'you\' and use no technical words such as listings, data or mismatch\",\"deals\":[numbers]}. ' +
  '\"deals\" lists up to 2 listing numbers that are the same or a very similar product and cheaper than the user\'s price, even when the verdict is \"buy\". ' +
  'Use [] if none qualify or if the verdict is \"skip\". ' +
  'Only recommend deals from trusted, established retailers. Never recommend a listing from a store you do not recognise or a listing whose price looks like a scam. ' +
  'Product page details only help you confirm what the item is. Do not compare them with the listings, and do not suggest that the user got the wrong product.';

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  if (!message) return;

  // --- Analyze: only from our own popup ---
  if (message.action === 'analyze') {
    var fromPopup = (sender.url || '').indexOf(chrome.runtime.getURL('')) === 0;
    if (!fromPopup) { sendResponse({ ok: false, error: 'unauthorized' }); return; }
    analyze(String(message.item || '').slice(0, 80), Number(message.price), String(message.userId || ''), String(message.details || '').slice(0, 600));
    sendResponse({ ok: true });
    return;
  }

  // --- Popup "Detect" button: the AI reads the page text for name and price ---
  if (message.action === 'extractPage') {
    if ((sender.url || '').indexOf(chrome.runtime.getURL('')) !== 0) { sendResponse({ ok: false, error: 'unauthorized' }); return; }
    extractWithAI(String(message.text || ''), String(message.url || ''))
      .then(function (r) { sendResponse(Object.assign({ ok: true }, r)); })
      .catch(function (e) { sendResponse({ ok: false, error: e.message }); });
    return true;
  }

  // --- Product-page prompt: user tapped "Yes, check it" (from our injected content script) ---
  if (message.action === 'promptAccept') {
    if (sender.id !== chrome.runtime.id || !sender.tab) { sendResponse({ ok: false, error: 'unauthorized' }); return; }
    handlePromptPage(String(message.text || ''), String(message.url || ''), sender.tab.windowId);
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

// ───────────────────────── Product-page prompt ─────────────────────────

// Open the toolbar popup if Chrome allows it, otherwise a small popup window.
function openUI(windowId) {
  if (chrome.action && typeof chrome.action.openPopup === 'function') {
    var p = windowId != null ? chrome.action.openPopup({ windowId: windowId }) : chrome.action.openPopup();
    return Promise.resolve(p).catch(function () { openPopupWindow(function () {}); });
  }
  openPopupWindow(function () {});
  return Promise.resolve();
}

// First install: open Buryit straight away so the key setup is the first thing you see.
chrome.runtime.onInstalled.addListener(function (details) {
  if (details.reason === 'install') openUI();
});

// ───────────────────────── Reading a page with the AI ─────────────────────────

var EXTRACT_SYSTEM = 'You read the text of a shopping web page and find the product being sold. ' +
  'Reply with JSON only: {"name":"short product name, without the store or site name","price":number or null,"currency":"three-letter code or null"}. ' +
  'The price is what the customer pays now for the main product: not shipping, not a crossed-out old price, not a related or recommended item. ' +
  'Use null when there is no clear product or price.';

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
}

async function extractWithAI(text, url) {
  var S = await B.getSettings();
  if (!B.hasKey(S)) throw new Error('Add your AI key in Settings first.');
  if (!text.trim()) throw new Error('This page has no readable text.');
  var ans = await askAI(S, 'Page address: ' + url + '\n\nPage text:\n' + text.slice(0, 12000), EXTRACT_SYSTEM);
  var price = Number(ans.price);
  return {
    name: String(ans.name || '').replace(/\s+/g, ' ').trim().slice(0, 80),
    price: isFinite(price) && price > 0 ? price : null,
    currency: ans.currency ? String(ans.currency).toUpperCase().slice(0, 3) : null
  };
}

// Product-page prompt: show progress, let the AI read the page, then ask who it's for (or just check it).
async function handlePromptPage(text, url, windowId) {
  await setJob({ status: 'running', step: 'Reading the product page\u2026', item: '', price: 0, currency: '' });
  openUI(windowId);
  var S = await B.getSettings();
  var got;
  try {
    got = await extractWithAI(text, url);
  } catch (e) {
    await chrome.storage.local.set({ job: { status: 'error', error: e.message, item: '', price: 0, currency: S.currency, at: Date.now() } });
    return;
  }
  var host = hostOf(url);
  var details = 'Page says: ' + [got.name, got.price ? (got.currency || '') + ' ' + got.price : ''].join(' ').trim() + ' | Site: ' + host;
  var users = await B.getUsers();

  if (!got.name || !got.price) {
    // Not enough to check: hand what was found to the popup so the user can fill the gap.
    await chrome.storage.local.set({ pending: { item: got.name, price: got.price || 0, at: Date.now(), needsUser: false, details: details } });
    await chrome.storage.local.remove('job');
    return;
  }
  if (users.length === 1 && B.hasKey(S)) {
    await chrome.storage.local.remove('pending');
    await chrome.storage.local.remove('job');
    analyze(got.name, got.price, users[0].id, details);
  } else {
    // Several people: set the question first, then clear the reading progress so the question shows.
    await chrome.storage.local.set({ pending: { item: got.name, price: got.price, at: Date.now(), needsUser: B.hasKey(S), details: details } });
    await chrome.storage.local.remove('job');
  }
}

// ───────────────────────── Analysis// ───────────────────────── Analysis ─────────────────────────

// A short search query: drop site suffixes ("Headphones | Brand") and keep the first few words.
function searchQuery(item) {
  var core = String(item || '').split(/\s+[|\-\u2013\u2014]\s+|\s*\|\s*|:\s/)[0];
  return core.replace(/\s+/g, ' ').trim().split(' ').slice(0, 6).join(' ');
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function setJob(j) {
  var finished = j.status === 'done';
  var value = Object.assign({ at: Date.now() }, j);
  if (finished) value.doneAt = Date.now();
  return chrome.storage.local.set({ job: value }).then(function () { if (finished) notifyFinished(); });
}

// When a check finishes: if the popup is closed, open it so the green tick plays. If it's open, it plays inside.
async function notifyFinished() {
  var open = false;
  try {
    var ctx = await chrome.runtime.getContexts({ contextTypes: ['POPUP'] });
    open = ctx.length > 0;
  } catch (e) { open = false; }
  if (!open) openUI();
}

async function analyze(item, price, userId, details) {
  var S = await B.getSettings();
  var users = await B.getUsers();
  var user = B.userOf(users, userId);
  var base = { item: item, price: price, currency: S.currency, userId: user.id };

  var cur = (await chrome.storage.local.get('job')).job;
  if (cur && cur.status === 'running' && Date.now() - cur.at < 90000) return;

  // Keeps the background worker awake and the job fresh while a check is running (the browser can
  // otherwise stop an idle worker mid-check, which left the popup waiting forever).
  var beat = setInterval(function () {
    chrome.storage.local.get('job').then(function (r) {
      var now = r.job;
      if (now && now.status === 'running') return chrome.storage.local.set({ job: Object.assign({}, now, { at: Date.now() }) });
    }).catch(function () {});
  }, 15000);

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
      var query = searchQuery(item);
      var results = await Promise.all(storeKeys.map(function (k) { return fetchStore(k, query); }));
      results.forEach(function (items, i) {
        var name = B.STORES[storeKeys[i]].name;
        if (!items.length) return;   // no listings for this store: say nothing, just recommend nothing from it
        var trusted = 0;
        items.forEach(function (it) {
          var store = B.trustedStore(it.url);
          if (!store || trusted >= 5) return;     // only trusted stores are ever shown or recommended
          trusted++;
          cands.push({ store: store, title: it.title, price: it.price, url: it.url });
        });
        if (!trusted) notes.push('No listings from trusted stores were found at ' + name + '.');
      });
    }

    await setJob(Object.assign({ status: 'running', step: 'Asking ' + B.PROVIDERS[S.provider].label + '\u2026' }, base));

    var purchases = ((await chrome.storage.local.get('purchases')).purchases || []).filter(function (p) {
      return B.userOf(users, p.userId).id === user.id;
    });
    purchases.sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
    var history = purchases.slice(0, 20).map(function (p) {
      return '- ' + p.name + (p.price ? ', ' + S.currency + ' ' + p.price : '') + ' (' + B.agoText(p.date) + ')';
    }).join('\n') || '(none provided)';
    var listing = cands.map(function (c, i) {
      return (i + 1) + '. ' + c.store + ': ' + c.title.slice(0, 90) + ' - AED ' + c.price;
    }).join('\n') || '(none found)';

    var msg = 'Today: ' + new Date().toISOString().slice(0, 10) +
      '\nItem: ' + item + '\nPrice on the product page: ' + S.currency + ' ' + price +
      '\nRecent purchases:\n' + history + '\nProduct page details: ' + (details || '(none given)') + '\nStore listings (loose search results, may be different products):\n' + listing;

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
    checks.unshift({ id: Date.now(), item: item, price: price, currency: S.currency, verdict: verdict, at: new Date().toISOString(), userId: user.id });
    await chrome.storage.local.set({ checks: checks.slice(0, 50) });
  } catch (err) {
    await setJob(Object.assign({ status: 'error', error: (err && err.message) || 'Something went wrong. Please try again.' }, base));
  } finally {
    clearInterval(beat);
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

async function askAI(S, userMsg, system) {
  var P = B.PROVIDERS[S.provider];
  var key = (S.keys[S.provider] || '').trim();
  var model = (S.models[S.provider] || '').trim();
  if (!model) throw new Error('Pick a model in Settings first.');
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
        body: JSON.stringify({ model: model, max_tokens: 400, system: system || SYSTEM, messages: [{ role: 'user', content: userMsg }] })
      });
    } else {
      var body = { model: model, temperature: 0.2, messages: [{ role: 'system', content: system || SYSTEM }, { role: 'user', content: userMsg }] };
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
