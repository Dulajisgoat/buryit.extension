// popup.js
(function () {
  'use strict';

  var B = self.Buryit;
  var store = chrome.storage.local;
  var DAY = 86400000;
  var S = null;                 // saved settings
  var users = [];               // people who use Buryit
  var currentJob = null;
  var pendingPick = null;
  var pageDetails = '';         // what the product page said about itself       // a page check waiting for "who is this for?"
  var checkUserId = '';
  var pUserId = '';
  var modelDD = null;
  var modelMode = 'text';       // 'list' when the provider gave us models, 'text' when the user types one
  var modelReq = 0;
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

  // ───────────── Custom dropdown ─────────────
  // createDropdown(mountEl, [{value,label}]) -> { value (get/set), setItems(list), onChange(fn) }
  // The mount element's id + "Btn" becomes the trigger's id, so <label for="...Btn"> works.
  function createDropdown(root, initialItems) {
    var NS = 'http://www.w3.org/2000/svg';
    var uid = root.id;
    var items = initialItems || [];
    var value = items.length ? items[0].value : '';
    var isOpen = false, active = -1, typed = '', typedTimer, handlers = [], opts = [];

    root.classList.add('dd');
    var btn = el('button', 'dd-btn');
    btn.type = 'button';
    btn.id = uid + 'Btn';
    btn.setAttribute('role', 'combobox');
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', uid + 'List');
    var text = el('span', 'dd-label');
    var arrow = document.createElementNS(NS, 'svg');
    arrow.setAttribute('class', 'dd-arrow');
    arrow.setAttribute('viewBox', '0 0 16 16');
    arrow.setAttribute('aria-hidden', 'true');
    var chev = document.createElementNS(NS, 'path');
    chev.setAttribute('d', 'M4 6.5l4 4 4-4');
    chev.setAttribute('fill', 'none');
    chev.setAttribute('stroke', 'currentColor');
    chev.setAttribute('stroke-width', '1.7');
    chev.setAttribute('stroke-linecap', 'round');
    chev.setAttribute('stroke-linejoin', 'round');
    arrow.appendChild(chev);
    btn.appendChild(text);
    btn.appendChild(arrow);

    var list = el('ul', 'dd-list');
    list.id = uid + 'List';
    list.setAttribute('role', 'listbox');
    list.hidden = true;
    root.appendChild(btn);
    root.appendChild(list);

    function indexOf(v) {
      for (var i = 0; i < items.length; i++) if (items[i].value === v) return i;
      return -1;
    }
    function paint() {
      var i = indexOf(value);
      text.textContent = i > -1 ? items[i].label : '';
      opts.forEach(function (o, n) { o.setAttribute('aria-selected', n === i ? 'true' : 'false'); });
    }
    function setActive(i) {
      active = i;
      opts.forEach(function (o, n) { o.classList.toggle('is-active', n === i); });
      if (i < 0) { btn.removeAttribute('aria-activedescendant'); return; }
      btn.setAttribute('aria-activedescendant', opts[i].id);
      var o = opts[i];
      if (o.offsetTop < list.scrollTop) list.scrollTop = o.offsetTop - 4;
      else if (o.offsetTop + o.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = o.offsetTop + o.offsetHeight - list.clientHeight + 4;
    }
    function open() {
      if (isOpen) return;
      document.dispatchEvent(new CustomEvent('buryit-dd-open', { detail: root }));
      isOpen = true;
      list.hidden = false;
      root.classList.add('is-open');
      btn.setAttribute('aria-expanded', 'true');
      var r = btn.getBoundingClientRect();
      var need = Math.min(list.scrollHeight, 260) + 8;
      root.classList.toggle('dd-up', window.innerHeight - r.bottom < need && r.top > window.innerHeight - r.bottom);
      setActive(Math.max(indexOf(value), 0));
    }
    function close() {
      if (!isOpen) return;
      isOpen = false;
      list.hidden = true;
      root.classList.remove('is-open');
      btn.setAttribute('aria-expanded', 'false');
      setActive(-1);
    }
    function choose(i) {
      var changed = items[i].value !== value;
      value = items[i].value;
      paint();
      close();
      if (changed) handlers.forEach(function (fn) { fn(value); });
    }
    function build() {
      list.textContent = '';
      opts = items.map(function (it, i) {
        var li = el('li', 'dd-opt', it.label);
        li.id = uid + 'Opt' + i;
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', 'false');
        li.addEventListener('click', function () { choose(i); });
        li.addEventListener('mousemove', function () { if (active !== i) setActive(i); });
        list.appendChild(li);
        return li;
      });
    }

    btn.addEventListener('click', function () { if (isOpen) close(); else open(); });
    btn.addEventListener('blur', close);
    list.addEventListener('mousedown', function (e) { e.preventDefault(); });   // keep focus on the trigger
    document.addEventListener('mousedown', function (e) { if (!root.contains(e.target)) close(); });
    document.addEventListener('buryit-dd-open', function (e) { if (e.detail !== root) close(); });

    btn.addEventListener('keydown', function (e) {
      var k = e.key;
      if (k === 'ArrowDown' || k === 'ArrowUp') {
        e.preventDefault();
        if (!isOpen) { open(); return; }
        setActive(Math.min(items.length - 1, Math.max(0, active + (k === 'ArrowDown' ? 1 : -1))));
      } else if (k === 'Home' || k === 'End') {
        if (!isOpen) return;
        e.preventDefault();
        setActive(k === 'Home' ? 0 : items.length - 1);
      } else if ((k === 'Enter' || k === ' ') && isOpen) {
        e.preventDefault();
        if (active > -1) choose(active); else close();
      } else if (k === 'Escape' && isOpen) {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (k === 'Tab') {
        close();
      } else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && k !== ' ') {
        typed += k.toLowerCase();
        clearTimeout(typedTimer);
        typedTimer = setTimeout(function () { typed = ''; }, 600);
        for (var n = 0; n < items.length; n++) {
          if (items[n].label.toLowerCase().indexOf(typed) === 0) {
            if (!isOpen) open();
            setActive(n);
            break;
          }
        }
      }
    });

    build();
    paint();
    return {
      get value() { return value; },
      set value(v) { if (indexOf(v) > -1) { value = v; paint(); } },
      setItems: function (next) {
        close();
        items = next || [];
        if (indexOf(value) < 0) value = items.length ? items[0].value : '';
        build();
        paint();
      },
      onChange: function (fn) { handlers.push(fn); }
    };
  }

  // ───────────── People and their chips ─────────────
  async function loadUsers() {
    users = await B.getUsers();
    if (!users.some(function (u) { return u.id === checkUserId; })) checkUserId = users[0].id;
    if (!users.some(function (u) { return u.id === pUserId; })) pUserId = users[0].id;
  }

  // Colour chips to pick one person. selected = id of the chip that is on (or null).
  function renderChips(box, selected, onPick) {
    box.textContent = '';
    users.forEach(function (u) {
      var b = el('button', 'user-chip big', u.name);
      b.type = 'button';
      b.style.background = u.color;
      b.setAttribute('aria-pressed', u.id === selected ? 'true' : 'false');
      b.addEventListener('click', function () { onPick(u.id); });
      box.appendChild(b);
    });
  }

  function userChip(u, small) {
    var c = el('span', 'user-chip static' + (small ? ' xs' : ''), u.name);
    c.style.background = u.color;
    return c;
  }

  // Shows the "For" chips on the check and purchase forms, but only when there is more than one person.
  function refreshChips() {
    var multi = users.length > 1;
    $('checkUserField').hidden = !multi;
    $('pUserField').hidden = !multi;
    renderChips($('checkChips'), checkUserId, function (id) { checkUserId = id; refreshChips(); });
    renderChips($('pChips'), pUserId, function (id) { pUserId = id; refreshChips(); });
    $('checkChips').classList.add('chips');
    $('pChips').classList.add('chips');
  }

  // ───────────── Tabs ─────────────
  function showTab(name) {
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (t) {
      var on = t.dataset.tab === name;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      $('tab-' + t.dataset.tab).hidden = !on;
    });
    if (!S) return;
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
      showSetup();
      return;
    }
    $('analyzeBtn').disabled = true;
    chrome.runtime.sendMessage({ action: 'analyze', item: v.item, price: v.price, userId: checkUserId, details: pageDetails }, function (resp) {
      $('analyzeBtn').disabled = false;
      if (chrome.runtime.lastError || !resp || !resp.ok) toast('Could not start. Reload the extension and try again.');
    });
  });

  var pollTimer = null, tickTimer = null;

  // Shows the job state. A pending "who is this for?" question takes priority over old results.
  function renderJob(job) {
    // A check that has gone quiet for 90 seconds has stalled: say so instead of spinning forever.
    if (job && job.status === 'running' && Date.now() - job.at >= 90000) {
      job = Object.assign({}, job, { status: 'error', error: 'That took too long. Please try again.' });
    }
    currentJob = job || null;
    var state = 'form';
    if (job && Date.now() - job.at < 600000) state = job.status === 'running' ? 'progress' : 'result';

    var picking = !!pendingPick && state !== 'progress';
    $('pickUser').hidden = !picking;
    $('checkForm').hidden = picking || state !== 'form';
    $('progress').hidden = state !== 'progress';
    $('verdict').hidden = picking || state !== 'result';
    $('checkNote').hidden = state === 'progress' || picking;

    if (job && state !== 'form' && !picking) {
      $('itemInput').value = job.item || '';
      $('priceInput').value = job.price || '';
    }
    if (state === 'progress') {
      $('progressText').textContent = job.step || 'Working\u2026';
      startPoll();
    } else {
      stopPoll();
    }
    if (state === 'result' && !picking) {
      renderVerdict(job);
      maybeTick(job);
    }
    if (picking) renderPick();
  }

  // Re-reads the job every 1.5 seconds while it's running, so the result shows even if a change event is missed.
  function startPoll() {
    if (pollTimer) return;
    pollTimer = setInterval(function () {
      store.get('job').then(function (r) {
        var j = r.job;
        if (!j || !currentJob) return;
        if (j.at !== currentJob.at || j.status !== currentJob.status || j.step !== currentJob.step) renderJob(j);
      });
    }, 1500);
  }
  function stopPoll() { clearInterval(pollTimer); pollTimer = null; }

  // Green tick: plays once per finished check, if it finished in the last two minutes.
  async function maybeTick(job) {
    if (job.status !== 'done' || !job.doneAt) return;
    if (Date.now() - job.doneAt > 120000) return;
    var seen = (await store.get('tickedAt')).tickedAt;
    if (seen === job.doneAt) return;                 // already played for this check
    await store.set({ tickedAt: job.doneAt });
    var o = $('donePop');
    o.hidden = false;
    o.classList.remove('play');
    void o.offsetWidth;
    o.classList.add('play');
    clearTimeout(tickTimer);
    tickTimer = setTimeout(function () { o.hidden = true; }, 2000);
  }

  function renderPick() {
    var p = pendingPick;
    $('pickWhat').textContent = p.item + (p.price > 0 ? ' \u00B7 ' + B.fmt(p.price, S.currency) : '');
    var box = $('pickChips');
    box.textContent = '';
    users.forEach(function (u) {
      var b = el('button', 'user-chip big', u.name);
      b.type = 'button';
      b.style.background = u.color;
      b.addEventListener('click', function () { choosePick(u.id); });
      box.appendChild(b);
    });
  }

  async function choosePick(id) {
    var p = pendingPick;
    if (!p) return;
    pendingPick = null;
    await store.remove('pending');
    var job = { status: 'running', step: 'Starting\u2026', item: p.item, price: p.price, currency: S.currency, at: Date.now() };
    renderJob(job);
    chrome.runtime.sendMessage({ action: 'analyze', item: p.item, price: p.price, userId: id, details: p.details || '' }, function (resp) {
      if (chrome.runtime.lastError || !resp || !resp.ok) toast('Could not start. Reload the extension and try again.');
    });
  }

  $('pickCancel').addEventListener('click', async function () {
    var p = pendingPick;
    pendingPick = null;
    await store.remove('pending');
    if (p) { $('itemInput').value = p.item || ''; $('priceInput').value = p.price || ''; }
    renderJob(currentJob);
  });

  function renderVerdict(job) {
    var box = $('verdict'), isErr = job.status === 'error';
    var r = job.result || {};
    box.dataset.v = isErr ? 'err' : r.verdict;
    $('vPrice').textContent = B.fmt(job.price, job.currency);
    $('vItem').textContent = job.item;
    $('vBadge').textContent = isErr ? 'Couldn\u2019t finish' : cap(r.verdict);
    $('vReason').textContent = isErr ? job.error : r.reason;
    $('vNotes').textContent = isErr ? '' : (r.notes || []).join(' ');
    var who = B.userOf(users, job.userId);
    var chip = $('vUser');
    chip.textContent = who ? who.name : '';
    chip.style.background = who ? who.color : '';
    chip.hidden = !who || users.length < 2;
    var bought = !!job.bought && !isErr;
    $('boughtBtn').hidden = isErr;
    setBoughtState($('boughtBtn'), bought);
    $('noBtn').hidden = bought;
    $('noBtn').textContent = isErr ? 'Try again' : 'Didn\u2019t buy it';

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

  // Either answer closes the check. Nothing else stays on screen.
  $('noBtn').addEventListener('click', async function () {
    pageDetails = '';
    await store.remove('job');
    renderJob(null);
    $('itemInput').focus();
  });

  // Ticks straight away: the tick is drawn with CSS, so there's no wait for storage.
  function tickIcon() {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'tick');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS(NS, 'path');
    path.setAttribute('d', 'M3.5 8.5l3 3 6-7');
    svg.appendChild(path);
    return svg;
  }

  // The green "Bought" state. on = true shows the ticked button, false the normal one.
  function setBoughtState(btn, on) {
    btn.classList.toggle('is-done', on);
    btn.disabled = on;
    btn.textContent = '';
    if (on) {
      btn.appendChild(tickIcon());
      btn.appendChild(document.createTextNode(' Bought'));
    } else {
      btn.textContent = 'I bought it';
    }
  }

  var boughtBusy = false;
  $('boughtBtn').addEventListener('click', async function () {
    var job = currentJob;
    if (!job || job.status !== 'done' || job.bought || boughtBusy) return;
    boughtBusy = true;
    var who = B.userOf(users, job.userId);
    try {
      // Mark the check bought first: this shows the tick at once and blocks a second log.
      await store.set({ job: Object.assign({}, job, { bought: true, at: Date.now() }) });
      var list = await getList('purchases');
      list.unshift({ id: Date.now(), name: job.item, price: job.price, date: today(), userId: who.id });
      await store.set({ purchases: list.slice(0, 200) });
      toast('Saved to ' + who.name + '\u2019s purchase log.');
      await new Promise(function (r) { setTimeout(r, 900); });
      pageDetails = '';
      await store.remove('job');
      renderJob(null);
    } catch (err) {
      await store.set({ job: job });
      toast('Could not save that. Try again.');
    } finally {
      boughtBusy = false;
    }
  });

  // Runs in the page. Gathers the text the AI needs to find the product's name and price.
  function readPageForAI() {
    var parts = [document.title || ''];
    var ld = document.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < ld.length && i < 10; i++) parts.push((ld[i].textContent || '').slice(0, 4000));
    var body = (document.body && document.body.innerText) || '';
    parts.push(body.replace(/\n{3,}/g, '\n\n').slice(0, 9000));
    return { url: location.href, host: location.hostname.replace(/^www\./, ''), text: parts.join('\n').slice(0, 12000) };
  }

  // ───────────── Detect name & price from page (the AI reads it) ─────────────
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
          if (u && !/^https?:/i.test(u)) return resolve({ reason: 'unsupported' });
          resolve({ tab: tab });
        });
      });
    }
    function reasonMsg(r) {
      if (r === 'standalone') return 'Open Buryit from the toolbar icon on the product page to detect its price.';
      if (r === 'unsupported') return 'This page can\u2019t be read. Try a normal product page.';
      return 'No active tab found.';
    }

    trigger.addEventListener('click', function () {
      setStatus('');
      panel.hidden = false;
      $('consentAllow').focus();
    });
    $('consentCancel').addEventListener('click', function () { panel.hidden = true; setStatus(''); trigger.focus(); });

    $('consentAllow').addEventListener('click', async function () {
      panel.hidden = true;
      trigger.disabled = true;
      setStatus('The AI is reading the page\u2026');
      try {
        var res = await activeTab();
        if (!res.tab) return setStatus(reasonMsg(res.reason), true);
        var inj = await chrome.scripting.executeScript({ target: { tabId: res.tab.id }, func: readPageForAI });
        var page = inj && inj[0] && inj[0].result;
        if (!page || !page.text) return setStatus('Could not read this page. Enter the name and price manually.', true);
        var r = await chrome.runtime.sendMessage({ action: 'extractPage', url: page.url, text: page.text });
        if (!r || !r.ok) return setStatus((r && r.error) || 'The AI could not read this page. Enter the name and price manually.', true);

        if (r.name) $('itemInput').value = r.name;
        if (r.price) $('priceInput').value = String(r.price);
        pageDetails = 'Page says: ' + [r.name, r.price ? (r.currency || '') + ' ' + r.price : ''].join(' ').trim() + ' | Site: ' + page.host;

        if (r.name && r.price) {
          var off = r.currency && r.currency !== S.currency;
          setStatus(off ? 'Filled from page. The price looks like ' + r.currency + '. Change your currency in Settings if needed.' : 'Filled name and price from page.', off);
        } else if (r.name) setStatus('Filled name. Could not find a price. Enter it manually.', true);
        else if (r.price) setStatus('Filled price. Could not find a name. Enter it manually.', true);
        else setStatus('Could not find a product on this page. Enter it manually.', true);
      } catch (err) {
        setStatus('This page can\u2019t be read. Open Buryit on a product page and try again.', true);
      } finally {
        trigger.disabled = false;
      }
    });
  })();

  // ───────────── Purchases tab ─────────────
  async function renderPurchases() {
    await loadUsers();
    refreshChips();
    var list = await getList('purchases');
    list.sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
    var ul = $('purchaseList');
    ul.textContent = '';
    if (!list.length) ul.appendChild(el('li', null)).appendChild(el('span', 'empty', 'Nothing logged yet. Add things you\u2019ve bought so Buryit can spot repeats.'));
    list.forEach(function (p) {
      var li = el('li'), g = el('div', 'grow');
      var row = el('div', 'name-row');
      row.appendChild(el('span', 'name', p.name));
      if (users.length > 1) row.appendChild(userChip(B.userOf(users, p.userId), true));
      g.appendChild(row);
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
      var row = el('div', 'name-row');
      row.appendChild(el('span', 'name', c.item));
      if (users.length > 1) row.appendChild(userChip(B.userOf(users, c.userId), true));
      g.appendChild(row);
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
    list.unshift({ id: Date.now(), name: name, price: isFinite(price) && price > 0 ? price : null, date: date, userId: pUserId });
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
  var providerItems = Object.keys(B.PROVIDERS).map(function (k) { return { value: k, label: B.PROVIDERS[k].label }; });
  var provSel = createDropdown($('provSel'), providerItems);
  var curSel = createDropdown($('curSel'), B.CURRENCIES.map(function (c) { return { value: c, label: c }; }));
  modelDD = createDropdown($('modelSel'), []);

  function fillProvider(p) {
    var P = B.PROVIDERS[p];
    $('keyInput').value = S.keys[p] || '';
    $('urlField').hidden = p !== 'custom';
    $('urlInput').value = S.customUrl || '';
    var link = $('keyLink');
    link.hidden = !P.keyUrl;
    if (P.keyUrl) link.href = P.keyUrl;
    $('keyInput').type = 'password';
    $('showKeyBtn').textContent = 'Show';
    loadModels(p, false);
  }

  // Shows the model list the provider gave us. If it gave none, the user types the name.
  function applyModels(ids, saved, message) {
    var status = $('modelStatus');
    if (ids.length) {
      modelDD.setItems(ids.map(function (id) { return { value: id, label: id }; }));
      modelDD.value = saved && ids.indexOf(saved) > -1 ? saved : B.pickDefaultModel(provSel.value, ids);
      $('modelSel').hidden = false;
      $('modelTextWrap').hidden = true;
      modelMode = 'list';
      status.textContent = saved && ids.indexOf(saved) < 0 ? 'Your saved model isn\u2019t in this list. Pick another.' : '';
    } else {
      $('modelSel').hidden = true;
      $('modelTextWrap').hidden = false;
      $('modelInput').value = saved || '';
      modelMode = 'text';
      status.textContent = message || 'Couldn\u2019t load the model list. Type the model name your provider uses.';
    }
  }

  async function loadModels(p, force) {
    var my = ++modelReq;
    var saved = S.models[p] || '';
    var key = ($('keyInput').value || '').trim() || (S.keys[p] || '');
    var baseUrl = p === 'custom' ? ($('urlInput').value.trim() || S.customUrl || '') : '';
    if (p !== 'openrouter' && !key) { applyModels([], saved, 'Paste your key to load the model list.'); return; }
    if (p === 'custom' && !baseUrl) { applyModels([], saved, 'Enter your base URL to load the model list.'); return; }

    var cache = (await store.get('modelCache')).modelCache || {};
    var entry = cache[p];
    if (!force && entry && entry.ids && entry.ids.length && Date.now() - entry.at < DAY) {
      if (my === modelReq) applyModels(entry.ids, saved);
      return;
    }
    $('modelStatus').textContent = 'Loading models\u2026';
    var info = await B.fetchModelsInfo(p, key, baseUrl);
    var ids = info.ids;
    if (my !== modelReq) return;
    cache[p] = { at: Date.now(), ids: ids };
    await store.set({ modelCache: cache });
    if (my !== modelReq) return;
    applyModels(ids, saved, info.error ? info.error + ' Type the model name instead.' : '');
  }

  async function fillSettings() {
    await loadUsers();
    provSel.value = S.provider;
    fillProvider(S.provider);
    curSel.value = S.currency;
    $('offerToggle').checked = !!S.offerOnShopping;
    renderMuted();
    renderPeople();
  }

  async function renderMuted() {
    var sites = await getList('blockedSites');
    $('mutedBox').hidden = !sites.length;
    var ul = $('mutedList');
    ul.textContent = '';
    sites.forEach(function (h) {
      var li = el('li'), g = el('div', 'grow');
      g.appendChild(el('div', 'name', h));
      var x = el('button', 'x', '\u00D7');
      x.type = 'button';
      x.setAttribute('aria-label', 'Unmute ' + h);
      x.addEventListener('click', async function () {
        var cur = await getList('blockedSites');
        await store.set({ blockedSites: cur.filter(function (q) { return q !== h; }) });
        renderMuted();
      });
      li.appendChild(g);
      li.appendChild(x);
      ul.appendChild(li);
    });
  }

  // People list in Settings
  function renderPeople() {
    var ul = $('userList');
    ul.textContent = '';
    users.forEach(function (u) {
      var li = el('li'), dot = el('span', 'dot'), g = el('div', 'grow');
      dot.style.background = u.color;
      var name = el('input', 'name-input');
      name.type = 'text';
      name.maxLength = 24;
      name.value = u.name;
      name.setAttribute('aria-label', 'Name');
      name.addEventListener('change', async function () {
        var v = name.value.trim();
        if (!v) { name.value = u.name; return; }
        await patchUser(u.id, { name: v.slice(0, 24) });
      });
      var shuffle = el('button', 'link-btn sm', 'Change colour');
      shuffle.type = 'button';
      shuffle.addEventListener('click', function () {
        patchUser(u.id, { color: B.randomColor(users.filter(function (x) { return x.id !== u.id; }).map(function (x) { return x.color; })) });
      });
      g.appendChild(name);
      g.appendChild(shuffle);
      li.appendChild(dot);
      li.appendChild(g);
      if (users.length > 1) {
        var x = el('button', 'x', '\u00D7');
        x.type = 'button';
        x.setAttribute('aria-label', 'Remove ' + u.name);
        var armed = false, timer;
        x.addEventListener('click', function () {
          if (!armed) {
            armed = true;
            x.textContent = 'Remove?';
            x.classList.add('armed');
            timer = setTimeout(function () { armed = false; x.textContent = '\u00D7'; x.classList.remove('armed'); }, 3000);
            return;
          }
          clearTimeout(timer);
          removeUser(u.id);
        });
        li.appendChild(x);
      }
      ul.appendChild(li);
    });
  }

  async function refreshPeople() {
    await loadUsers();
    refreshChips();
    renderPeople();
  }

  async function patchUser(id, patch) {
    var list = await B.getUsers();
    list = list.map(function (u) { return u.id === id ? Object.assign({}, u, patch) : u; });
    await store.set({ users: list });
    await refreshPeople();
  }

  // Removing a person also removes their purchases and checks.
  async function removeUser(id) {
    var list = await B.getUsers();
    var gone = list.filter(function (u) { return u.id === id; })[0];
    var first = list[0].id;
    var keep = function (x) { return (x.userId || first) !== id; };
    var purchases = await getList('purchases'), checks = await getList('checks');
    await store.set({
      users: list.filter(function (u) { return u.id !== id; }),
      purchases: purchases.filter(keep),
      checks: checks.filter(keep)
    });
    toast('Removed ' + (gone ? gone.name : 'them') + ' and their history.');
    await refreshPeople();
  }

  $('userForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var name = $('userName').value.trim(), err = $('userErr');
    if (!name) { err.textContent = 'Enter a name.'; return; }
    var list = await B.getUsers();
    if (list.length >= 10) { err.textContent = 'You can add up to 10 people.'; return; }
    list.push({ id: B.newId(), name: name.slice(0, 24), color: B.randomColor(list.map(function (u) { return u.color; })) });
    await store.set({ users: list });
    $('userName').value = '';
    err.textContent = '';
    toast('Added ' + name + '.');
    await refreshPeople();
  });

  // Product-page prompt on/off. No browser permission is asked: the content script is always there,
  // and this setting decides whether it shows the prompt.
  async function saveOffer(on) {
    var cur = (await store.get('settings')).settings || {};
    cur.offerOnShopping = on;
    await store.set({ settings: cur });
    S = await B.getSettings();
    $('offerToggle').checked = on;
    toast(on ? 'Buryit will show a prompt on product pages.' : 'Product-page prompts are off.');
  }
  $('offerToggle').addEventListener('change', function () { saveOffer(this.checked); });

  provSel.onChange(function (v) { fillProvider(v); });
  $('keyInput').addEventListener('change', function () { loadModels(provSel.value, true); });
  $('urlInput').addEventListener('change', function () { loadModels(provSel.value, true); });
  $('refreshModels').addEventListener('click', function () { loadModels(provSel.value, true); });
  $('showKeyBtn').addEventListener('click', function () {
    var show = $('keyInput').type === 'password';
    $('keyInput').type = show ? 'text' : 'password';
    this.textContent = show ? 'Hide' : 'Show';
  });

  // Returns the permission origin for a custom provider URL, or null if it isn't acceptable.
  function customOrigin(raw) {
    try {
      var u = new URL(raw);
      var local = /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
      if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return null;
      return u.origin + '/*';
    } catch (err) { return null; }
  }

  $('saveBtn').addEventListener('click', async function () {
    var p = provSel.value;
    var model = modelMode === 'list' ? modelDD.value : $('modelInput').value.trim();
    var next = {
      provider: p,
      keys: Object.assign({}, S.keys),
      models: Object.assign({}, S.models),
      customUrl: S.customUrl,
      currency: curSel.value,
      stores: S.stores,
      offerOnShopping: S.offerOnShopping
    };
    next.keys[p] = $('keyInput').value.trim();
    next.models[p] = model || '';

    if (p === 'custom') {
      var raw = $('urlInput').value.trim();
      var origin = customOrigin(raw);
      if (!origin) {
        toast('Enter a full https:// address for your provider.');
        return;
      }
      next.customUrl = raw;
      var granted = await chrome.permissions.request({ origins: [origin] });
      if (!granted) { toast('Buryit needs permission to reach that address.'); return; }
    }
    if (next.keys[p] && !model) {
      toast('Choose or type a model.');
      return;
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
      this.textContent = 'Tap again to remove everything';
      wipeTimer = setTimeout(function () { wipeArmed = false; $('wipeBtn').textContent = 'Remove all Buryit data'; }, 4000);
      return;
    }
    clearTimeout(wipeTimer);
    wipeArmed = false;
    this.textContent = 'Remove all Buryit data';

    // Everything Buryit stored on this device, plus the access given to a custom AI address.
    var origins = [];
    if (S.customUrl) { var o = customOrigin(S.customUrl); if (o) origins.push(o); }
    await store.clear();
    if (origins.length) { try { await chrome.permissions.remove({ origins: origins }); } catch (e) { /* not granted */ } }

    pendingPick = null;
    currentJob = null;
    S = await B.getSettings();
    await loadUsers();
    refreshChips();
    updatePriceLabel();
    renderJob(null);
    toast('All Buryit data removed from this device.');
    showSetup();
  });

  // ───────────── First-run setup ─────────────
  var setupProv = createDropdown($('setupProv'), providerItems);

  function fillSetupProvider(p) {
    var P = B.PROVIDERS[p], isCustom = p === 'custom';
    $('setupKey').value = S.keys[p] || '';
    $('setupKey').type = 'password';
    $('setupShowKey').textContent = 'Show';
    $('setupUrlField').hidden = !isCustom;
    $('setupUrl').value = S.customUrl || '';
    $('setupModelField').hidden = true;
    $('setupModel').value = S.models[p] || '';
    $('setupKeyLink').hidden = !P.keyUrl;
    if (P.keyUrl) $('setupKeyLink').href = P.keyUrl;
    $('setupErr').textContent = '';
    $('setupHint').textContent = '';
  }

  function showSetup() {
    $('tabsNav').hidden = true;
    $('mainView').hidden = true;
    $('setup').hidden = false;
    setupProv.value = S.provider;
    fillSetupProvider(S.provider);
    $('setupKey').focus();
  }

  function hideSetup() {
    $('setup').hidden = true;
    $('tabsNav').hidden = false;
    $('mainView').hidden = false;
    showTab('check');
  }

  setupProv.onChange(function (v) { fillSetupProvider(v); });
  $('setupShowKey').addEventListener('click', function () {
    var show = $('setupKey').type === 'password';
    $('setupKey').type = show ? 'text' : 'password';
    this.textContent = show ? 'Hide' : 'Show';
  });

  $('setupForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var p = setupProv.value, err = $('setupErr'), hint = $('setupHint'), btn = $('setupSave');
    var key = $('setupKey').value.trim();
    if (!key) { err.textContent = 'Paste your API key to continue.'; $('setupKey').focus(); return; }

    var raw = S.customUrl || '';
    var typed = $('setupModelField').hidden ? '' : $('setupModel').value.trim();
    if (p === 'custom') {
      raw = $('setupUrl').value.trim();
      var origin = customOrigin(raw);
      if (!origin) { err.textContent = 'Enter a full https:// address for your provider.'; $('setupUrl').focus(); return; }
      // Must be the first await in the click so Chrome still counts it as a user gesture.
      var granted = await chrome.permissions.request({ origins: [origin] });
      if (!granted) { err.textContent = 'Buryit needs permission to reach that address.'; return; }
    }

    err.textContent = '';
    btn.disabled = true;
    hint.textContent = 'Checking your key and loading models\u2026';
    var info = await B.fetchModelsInfo(p, key, raw);
    var ids = info.ids;
    btn.disabled = false;
    hint.textContent = '';

    // Typed name wins. Otherwise: the saved one if the list has it, else the first model in the list.
    var saved = S.models[p] || '';
    var model = typed || (ids.length ? (ids.indexOf(saved) > -1 ? saved : B.pickDefaultModel(p, ids)) : saved);
    if (!model) {
      $('setupModelField').hidden = false;
      err.textContent = (info.error ? info.error + ' ' : '') + 'Type the model name your provider uses.';
      $('setupModel').focus();
      return;
    }

    var next = {
      provider: p,
      keys: Object.assign({}, S.keys),
      models: Object.assign({}, S.models),
      customUrl: p === 'custom' ? raw : S.customUrl,
      currency: S.currency,
      stores: Object.assign({}, S.stores),
      offerOnShopping: S.offerOnShopping
    };
    next.keys[p] = key;
    next.models[p] = model;

    await store.set({ settings: next });
    S = await B.getSettings();
    updatePriceLabel();
    hideSetup();
    toast('Key saved. You\u2019re ready to check an item.');
  });

  // ───────────── Init ─────────────
  store.onChanged.addListener(function (changes, area) {
    if (area !== 'local') return;
    if (changes.job) renderJob(changes.job.newValue);
    // A product page was just read and several people use Buryit: ask who it's for, live.
    if (changes.pending && changes.pending.newValue && changes.pending.newValue.needsUser && B.hasKey(S)) {
      pendingPick = changes.pending.newValue;
      pageDetails = pendingPick.details || '';
      renderJob(currentJob);
    }
  });

  // Coming back to the window: pick up whatever happened while it was away.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    store.get('job').then(function (r) { renderJob(r.job); });
  });

  (async function init() {
    S = await B.getSettings();
    await loadUsers();
    updatePriceLabel();
    refreshChips();

    var r = await store.get(['job', 'pending']);
    if (r.job && r.job.bought) { await store.remove('job'); r.job = null; }
    var jobActive = !!(r.job && Date.now() - r.job.at < 600000);
    var fresh = !!(r.pending && Date.now() - r.pending.at < 300000);

    if (fresh && r.pending.needsUser && B.hasKey(S) && !jobActive) {
      // A page was confirmed and several people use Buryit: ask who it's for.
      pendingPick = r.pending;
    } else {
      await store.remove('pending');
    }
    renderJob(r.job);

    // Opened from the "Do you want to use Buryit?" prompt: prefill what was found.
    if (!pendingPick && fresh && !jobActive && r.pending) {
      pageDetails = r.pending.details || '';
      $('itemInput').value = r.pending.item || '';
      $('priceInput').value = r.pending.price || '';
      if (!B.hasKey(S)) toast('Add your AI key to check this item.');
    }

    if (!B.hasKey(S)) showSetup();
  })();
})();
