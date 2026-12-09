// popup.js
(function () {
  'use strict';

  var B = self.Buryit;
  var store = chrome.storage.local;
  var S = null;                 // saved settings
  var currentJob = null;
  var $ = function (id) { return document.getElementById(id); };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function today() { return new Date().toISOString().slice(0, 10); }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  var toastTimer;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 3000);
  }

  async function getList(key) {
    var r = await store.get(key);
    return Array.isArray(r[key]) ? r[key] : [];
  }

  // ───────────── Tabs ─────────────
  function showTab(name) {
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      var on = t.dataset.tab === name;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      $('tab-' + name).hidden = !on;
    });
    if (name === 'purchases') renderPurchases();
    if (name === 'settings') fillSettings();
  }
  Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
    t.addEventListener('click', function () { showTab(t.dataset.tab); });
  });

  // ───────────── Check tab ─────────────
  function updatePriceLabel() { $('priceLabel').textContent = 'Price (' + S.currency + ')'; }

  function validate() {
    var item = $('itemInput').value.trim();
    var price = parseFloat($('priceInput').value);
    var okPrice = isFinite(price) && price > 0;
    $('itemErr').textContent = item ? '' : 'Enter what you\u2019re eyeing.';
    $('priceErr').textContent = okPrice ? '' : 'Enter a price above 0.';
    return item && okPrice ? { item: item, price: price } : null;
  }

  $('checkForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var v = validate();
    if (!v) return;
    if (!B.hasKey(S)) {
      showTab('settings');
      toast('Add your AI key first.');
      return;
    }
    $('analyzeBtn').disabled = true;
    chrome.runtime.sendMessage({ action: 'analyze', item: v.item, price: v.price }, function (resp) {
      $('analyzeBtn').disabled = false;
      if (chrome.runtime.lastError || !resp || !resp.ok) toast('Could not start. Reload the extension and try again.');
    });
  });

  function renderJob(job) {
    currentJob = job || null;
    var state = 'form';
    if (job && Date.now() - job.at < 600000) {
      if (job.status === 'running') state = Date.now() - job.at < 120000 ? 'progress' : 'form';
      else state = 'result';
    }
    $('checkForm').hidden = state !== 'form';
    $('progress').hidden = state !== 'progress';
    $('verdict').hidden = state !== 'result';
    $('checkNote').hidden = state === 'progress';

    if (job && state !== 'form') {
      $('itemInput').value = job.item || '';
      $('priceInput').value = job.price || '';
    }
    if (state === 'progress') $('progressText').textContent = job.step || 'Working\u2026';
    if (state === 'result') renderVerdict(job);
  }

  function renderVerdict(job) {
    var box = $('verdict'), isErr = job.status === 'error';
    var r = job.result || {};
    box.dataset.v = isErr ? 'err' : r.verdict;
    $('vPrice').textContent = B.fmt(job.price, job.currency);
    $('vItem').textContent = job.item;
    $('vBadge').textContent = isErr ? 'Couldn\u2019t finish' : cap(r.verdict);
    $('vReason').textContent = isErr ? job.error : r.reason;
    $('vNotes').textContent = isErr ? '' : (r.notes || []).join(' ');
    $('boughtBtn').hidden = isErr;
    $('boughtBtn').disabled = false;
    $('againBtn').textContent = isErr ? 'Try again' : 'New check';

    var ul = $('vDeals');
    ul.textContent = '';
    var deals = isErr ? [] : (r.deals || []);
    deals.forEach(function (d) {
      var li = el('li');
      var left = el('div');
      var a = el('a', null, d.store);
      a.href = d.url;
      a.target = '_blank';
      a.rel = 'noopener';
      left.appendChild(a);
      left.appendChild(el('small', null, d.title));
      li.appendChild(left);
      li.appendChild(el('span', 'amt', B.fmt(d.price, 'AED')));
      ul.appendChild(li);
    });
    ul.hidden = !deals.length;
  }

  $('againBtn').addEventListener('click', async function () {
    await store.remove('job');
    renderJob(null);
    $('itemInput').focus();
  });

  $('boughtBtn').addEventListener('click', async function () {
    if (!currentJob) return;
    var list = await getList('purchases');
    list.unshift({ id: Date.now(), name: currentJob.item, price: currentJob.price, date: today() });
    await store.set({ purchases: list.slice(0, 200) });
    this.disabled = true;
    toast('Added to your purchase log.');
  });

  // ───────────── Detect name & price from page ─────────────
  (function initDetect() {
    var trigger = $('detectBtn'), status = $('detectStatus'), panel = $('consent');
    function setStatus(msg, isErr) { status.textContent = msg || ''; status.classList.toggle('is-error', !!isErr); }

    if (!chrome.scripting) { trigger.disabled = true; return; }

    function activeTab() {
      return new Promise(function (resolve) {
        chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
          var tab = tabs && tabs[0];
          if (!tab || !tab.id) return resolve({ reason: 'no-tab' });
          var u = tab.url || '';
          if (u.indexOf('chrome-extension://') === 0) return resolve({ reason: 'standalone' });
          if (!/^https?:/i.test(u)) return resolve({ reason: 'unsupported' });
          resolve({ tab: tab });
        });
      });
    }
    function reasonMsg(r) {
      if (r === 'standalone') return 'Open Buryit from the toolbar icon on the product page to detect its price.';
      if (r === 'unsupported') return 'This page can\u2019t be read. Try a normal product page.';
      return 'No active tab found.';
    }

    trigger.addEventListener('click', async function () {
      setStatus('');
      var res = await activeTab();
      if (!res.tab) return setStatus(reasonMsg(res.reason), true);
      panel.hidden = false;
      $('consentAllow').focus();
    });
    $('consentCancel').addEventListener('click', function () { panel.hidden = true; setStatus(''); trigger.focus(); });

    $('consentAllow').addEventListener('click', async function () {
      panel.hidden = true;
      setStatus('Reading name & price\u2026');
      trigger.disabled = true;
      try {
        var res = await activeTab();
        if (!res.tab) return setStatus(reasonMsg(res.reason), true);
        var inj = await chrome.scripting.executeScript({ target: { tabId: res.tab.id }, func: scrapePriceFromPage });
        var f = inj && inj[0] && inj[0].result;
        var gotName = !!(f && f.name), gotPrice = !!(f && typeof f.price === 'number' && f.price > 0);
        if (gotName) $('itemInput').value = f.name;
        if (gotPrice) $('priceInput').value = String(f.price);
        if (gotName && gotPrice) {
          var off = f.currency && f.currency !== S.currency;
          setStatus(off ? 'Filled from page. The price looks like ' + f.currency + '. Change your currency in Settings if needed.' : 'Filled name and price from page.', off);
        } else if (gotName) setStatus('Filled name. Could not find a price. Enter it manually.', true);
        else if (gotPrice) setStatus('Filled price. Could not find a name. Enter it manually.', true);
        else setStatus('Could not find name or price on this page. Enter them manually.', true);
      } catch (err) {
        setStatus('This page can\u2019t be read. Try opening Buryit from the toolbar icon.', true);
      } finally {
        trigger.disabled = false;
      }
    });
  })();

  // ───────────── Purchases tab ─────────────
  async function renderPurchases() {
    var list = await getList('purchases');
    list.sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
    var ul = $('purchaseList');
    ul.textContent = '';
    if (!list.length) ul.appendChild(el('li', null)).appendChild(el('span', 'empty', 'Nothing logged yet. Add things you\u2019ve bought so Buryit can spot repeats.'));
    list.forEach(function (p) {
      var li = el('li'), g = el('div', 'grow');
      g.appendChild(el('div', 'name', p.name));
      g.appendChild(el('div', 'meta', (p.price ? B.fmt(p.price, S.currency) + ' \u00B7 ' : '') + B.agoText(p.date)));
      var x = el('button', 'x', '\u00D7');
      x.type = 'button';
      x.setAttribute('aria-label', 'Remove ' + p.name);
      x.addEventListener('click', async function () {
        var cur = await getList('purchases');
        await store.set({ purchases: cur.filter(function (q) { return q.id !== p.id; }) });
        renderPurchases();
      });
      li.appendChild(g);
      li.appendChild(x);
      ul.appendChild(li);
    });

    var checks = await getList('checks');
    var cl = $('checkList');
    cl.textContent = '';
    $('clearChecksBtn').hidden = !checks.length;
    if (!checks.length) cl.appendChild(el('li', null)).appendChild(el('span', 'empty', 'Your past checks will show up here.'));
    checks.slice(0, 15).forEach(function (c) {
      var li = el('li'), g = el('div', 'grow');
      g.appendChild(el('div', 'name', c.item));
      g.appendChild(el('div', 'meta', B.fmt(c.price, c.currency) + ' \u00B7 ' + B.agoText(c.at)));
      li.appendChild(g);
      li.appendChild(el('span', 'badge b-' + c.verdict, cap(c.verdict)));
      cl.appendChild(li);
    });
  }

  $('pDate').value = today();
  $('pDate').max = today();
  $('purchaseForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var name = $('pName').value.trim(), price = parseFloat($('pPrice').value);
    var date = $('pDate').value || today();
    if (!name) { $('pErr').textContent = 'Enter what you bought.'; return; }
    $('pErr').textContent = '';
    var list = await getList('purchases');
    list.unshift({ id: Date.now(), name: name, price: isFinite(price) && price > 0 ? price : null, date: date });
    await store.set({ purchases: list.slice(0, 200) });
    $('pName').value = '';
    $('pPrice').value = '';
    $('pDate').value = today();
    renderPurchases();
  });

  $('clearChecksBtn').addEventListener('click', async function () {
    await store.remove('checks');
    renderPurchases();
  });

  // ───────────── Settings tab ─────────────
  var provSel = $('provSel'), curSel = $('curSel');
  Object.keys(B.PROVIDERS).forEach(function (k) {
    var o = el('option', null, B.PROVIDERS[k].label);
    o.value = k;
    provSel.appendChild(o);
  });
  B.CURRENCIES.forEach(function (c) {
    var o = el('option', null, c);
    o.value = c;
    curSel.appendChild(o);
  });

  function fillProvider(p) {
    var P = B.PROVIDERS[p];
    $('keyInput').value = S.keys[p] || '';
    $('modelInput').value = S.models[p] || '';
    $('modelInput').placeholder = P.model || 'e.g. gpt-4o-mini';
    $('urlField').hidden = p !== 'custom';
    $('urlInput').value = S.customUrl || '';
    var link = $('keyLink');
    link.hidden = !P.keyUrl;
    if (P.keyUrl) link.href = P.keyUrl;
    $('keyInput').type = 'password';
    $('showKeyBtn').textContent = 'Show';
  }
  function fillSettings() {
    provSel.value = S.provider;
    fillProvider(S.provider);
    curSel.value = S.currency;
    $('storeAmazon').checked = !!S.stores.amazon;
    $('storeNoon').checked = !!S.stores.noon;
  }
  provSel.addEventListener('change', function () { fillProvider(provSel.value); });
  $('showKeyBtn').addEventListener('click', function () {
    var show = $('keyInput').type === 'password';
    $('keyInput').type = show ? 'text' : 'password';
    this.textContent = show ? 'Hide' : 'Show';
  });

  $('saveBtn').addEventListener('click', async function () {
    var p = provSel.value;
    var next = {
      provider: p,
      keys: Object.assign({}, S.keys),
      models: Object.assign({}, S.models),
      customUrl: S.customUrl,
      currency: curSel.value,
      stores: { amazon: $('storeAmazon').checked, noon: $('storeNoon').checked }
    };
    next.keys[p] = $('keyInput').value.trim();
    next.models[p] = $('modelInput').value.trim();

    if (p === 'custom') {
      var raw = $('urlInput').value.trim();
      var origin;
      try {
        var u = new URL(raw);
        var local = /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
        if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error('scheme');
        origin = u.origin + '/*';
      } catch (err) {
        toast('Enter a full https:// address for your provider.');
        return;
      }
      next.customUrl = raw;
      var granted = await chrome.permissions.request({ origins: [origin] });
      if (!granted) { toast('Buryit needs permission to reach that address.'); return; }
    }

    await store.set({ settings: next });
    S = await B.getSettings();
    updatePriceLabel();
    toast('Settings saved.');
  });

  var wipeArmed = false, wipeTimer;
  $('wipeBtn').addEventListener('click', async function () {
    if (!wipeArmed) {
      wipeArmed = true;
      this.textContent = 'Tap again to delete everything';
      wipeTimer = setTimeout(function () { wipeArmed = false; $('wipeBtn').textContent = 'Delete all my Buryit data'; }, 4000);
      return;
    }
    clearTimeout(wipeTimer);
    wipeArmed = false;
    this.textContent = 'Delete all my Buryit data';
    await store.clear();
    S = await B.getSettings();
    fillSettings();
    updatePriceLabel();
    renderJob(null);
    toast('All Buryit data deleted.');
  });

  // ───────────── Init ─────────────
  store.onChanged.addListener(function (changes, area) {
    if (area !== 'local') return;
    if (changes.job) renderJob(changes.job.newValue);
  });

  (async function init() {
    S = await B.getSettings();
    updatePriceLabel();
    var r = await store.get('job');
    renderJob(r.job);
    if (!B.hasKey(S) && !(r.job && Date.now() - r.job.at < 600000)) {
      $('checkNote').textContent = 'First, add your AI key in Settings. ' + $('checkNote').textContent;
    }
  })();
})();
