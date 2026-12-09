// shared.js: loaded by both the popup and the service worker.
(function (g) {
  'use strict';

  var PROVIDERS = {
    groq:       { label: 'Groq',          kind: 'openai',    json: true, url: 'https://api.groq.com/openai/v1/chat/completions', modelsUrl: 'https://api.groq.com/openai/v1/models', keyUrl: 'https://console.groq.com/keys' },
    openai:     { label: 'OpenAI',        kind: 'openai',    json: true, url: 'https://api.openai.com/v1/chat/completions', modelsUrl: 'https://api.openai.com/v1/models', keyUrl: 'https://platform.openai.com/api-keys' },
    anthropic:  { label: 'Anthropic',     kind: 'anthropic', url: 'https://api.anthropic.com/v1/messages', modelsUrl: 'https://api.anthropic.com/v1/models', keyUrl: 'https://console.anthropic.com/settings/keys' },
    gemini:     { label: 'Google Gemini', kind: 'openai',    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', modelsUrl: 'https://generativelanguage.googleapis.com/v1beta/models', keyUrl: 'https://aistudio.google.com/apikey' },
    openrouter: { label: 'OpenRouter',    kind: 'openai',    url: 'https://openrouter.ai/api/v1/chat/completions', modelsUrl: 'https://openrouter.ai/api/v1/models', keyUrl: 'https://openrouter.ai/keys' },
    custom:     { label: 'Other (OpenAI-compatible)', kind: 'openai', url: '', modelsUrl: '', keyUrl: '' }
  };

  var CURRENCIES = ['AED', 'SAR', 'USD', 'EUR', 'GBP'];

  var DEFAULTS = {
    provider: 'groq',
    keys: {},
    models: {},
    customUrl: '',
    currency: 'AED',
    stores: { google: true, amazon: true },
    offerOnShopping: true
  };

  function getSettings() {
    return chrome.storage.local.get('settings').then(function (r) {
      var s = r.settings || {};
      return {
        provider: PROVIDERS[s.provider] ? s.provider : DEFAULTS.provider,
        keys: Object.assign({}, s.keys),
        models: sanitizeModels(s.models),
        customUrl: s.customUrl || '',
        currency: CURRENCIES.indexOf(s.currency) > -1 ? s.currency : DEFAULTS.currency,
        stores: Object.assign({}, DEFAULTS.stores, s.stores),
        offerOnShopping: s.offerOnShopping === undefined ? true : !!s.offerOnShopping
      };
    });
  }

  function hasKey(s) {
    if (!(s.keys[s.provider] || '').trim()) return false;
    if (!(s.models[s.provider] || '').trim()) return false;
    if (s.provider === 'custom') return !!s.customUrl;
    return true;
  }

  function parsePrice(raw) {
    if (raw == null) return null;
    var c = String(raw).replace(/[^\d.,]/g, '');
    if (!c) return null;
    var d = c.lastIndexOf('.'), m = c.lastIndexOf(',');
    if (d > -1 && m > -1) {
      c = m > d ? c.replace(/\./g, '').replace(',', '.') : c.replace(/,/g, '');
    } else if (m > -1) {
      c = (c.length - m - 1 === 3 && c.length > 4) ? c.replace(/,/g, '') : c.replace(',', '.');
    }
    var n = parseFloat(c);
    return isFinite(n) && n > 0 && n < 1000000 ? n : null;
  }

  function agoText(iso) {
    var days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
    if (!isFinite(days) || days < 1) return 'today';
    if (days < 14) return days + (days === 1 ? ' day ago' : ' days ago');
    if (days < 60) return Math.round(days / 7) + ' weeks ago';
    if (days < 730) return Math.round(days / 30.4) + ' months ago';
    return Math.round(days / 365) + ' years ago';
  }

  function fmt(n, cur) {
    return (cur ? cur + ' ' : '') + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  // Runs INSIDE the Amazon.ae search results page, so it must stay self-contained.
  function scrapeAmazon() {
    var out = [];
    var cards = document.querySelectorAll('[data-component-type="s-search-result"]');
    if (!cards.length) cards = document.querySelectorAll('[data-asin]:not([data-asin=""])');
    for (var i = 0; i < cards.length && out.length < 12; i++) {
      var h = cards[i].querySelector('h2');
      var p = cards[i].querySelector('.a-price .a-offscreen');
      var a = cards[i].querySelector('h2 a') || cards[i].querySelector('a.a-link-normal[href*="/dp/"]');
      if (!h || !p || !a) continue;
      out.push({ title: h.textContent.replace(/\s+/g, ' ').trim(), priceText: p.textContent.trim(), url: a.href });
    }
    return out;
  }

  // Runs INSIDE the Google Shopping results page, so it must stay self-contained.
  // Returns raw price text; it is parsed afterwards with parsePrice().
  function scrapeGoogleShopping() {
    var out = [], seen = {};
    var priceRe = /(?:AED|Dhs?\.?)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:AED|Dhs?\.?)/i;
    var anchors = document.querySelectorAll('a[href]');
    for (var i = 0; i < anchors.length && out.length < 20; i++) {
      var a = anchors[i], url = '';
      try {
        var u = new URL(a.href);
        if (/(^|\.)google\./.test(u.hostname)) {
          if (u.pathname !== '/url') continue;           // Google's own pages: skip
          url = u.searchParams.get('q') || '';           // redirect to the store: take the real link
        } else {
          url = a.href;
        }
      } catch (e) { continue; }
      if (!/^https?:\/\//.test(url) || seen[url]) continue;
      var price = null, node = a;
      for (var d = 0; d < 6 && node && !price; d++) {
        node = node.parentElement;
        if (!node) break;
        var m = (node.innerText || '').match(priceRe);
        if (m) price = m[1] || m[2];
      }
      var title = '';
      String(a.innerText || a.textContent || '').split('\n').forEach(function (line) {
        line = line.replace(/\s+/g, ' ').trim();
        if (!title && /[a-z]/i.test(line) && line.length > 8) title = line;
      });
      if (!price || !title) continue;
      seen[url] = true;
      out.push({ title: title, priceText: price, url: url });
    }
    return out;
  }

  // Stores we will recommend. Anything else on Google Shopping is ignored.
  var TRUSTED_STORES = [
    { name: 'Amazon.ae', domain: 'amazon.ae' },
    { name: 'Amazon', domain: 'amazon.com' },
    { name: 'Noon', domain: 'noon.com' },
    { name: 'Sharaf DG', domain: 'sharafdg.com' },
    { name: 'Lulu', domain: 'luluhypermarket.com' },
    { name: 'Carrefour', domain: 'carrefouruae.com' },
    { name: 'Extra', domain: 'extra.com' },
    { name: 'IKEA', domain: 'ikea.com' },
    { name: 'Apple', domain: 'apple.com' },
    { name: 'Samsung', domain: 'samsung.com' },
    { name: 'Ounass', domain: 'ounass.ae' },
    { name: 'Namshi', domain: 'namshi.com' },
    { name: '6thStreet', domain: '6thstreet.com' },
    { name: 'Best Buy', domain: 'bestbuy.com' }
  ];

  // The trusted store's name for this link, or null if the store is not on the list.
  function trustedStore(url) {
    var host;
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return null; }
    for (var i = 0; i < TRUSTED_STORES.length; i++) {
      var d = TRUSTED_STORES[i].domain;
      if (host === d || host.slice(-(d.length + 1)) === '.' + d) return TRUSTED_STORES[i].name;
    }
    return null;
  }

  var STORES = {
    google: {
      name: 'Google Shopping',
      url: function (q) { return 'https://www.google.com/search?q=' + encodeURIComponent(q) + '&udm=28&hl=en&gl=ae'; },
      scrape: scrapeGoogleShopping
    },
    amazon: {
      name: 'Amazon.ae',
      url: function (q) { return 'https://www.amazon.ae/s?k=' + encodeURIComponent(q); },
      scrape: scrapeAmazon
    }
  };

  // ───── Models: asked from each provider, never hard-coded ─────
  // Anything that is not a chat model is dropped from the list.
  var NON_CHAT = /embed|whisper|tts|speech|orpheus|canopy|playai|audio|moderation|dall-e|image|transcri|realtime|guard|rerank|davinci|babbage|imagen|veo|lyria|search-preview|computer-use/i;

  function modelsUrl(provider, customUrl) {
    if (provider === 'custom') {
      var base = String(customUrl || '').replace(/\/+$/, '');
      return base ? base + '/models' : '';
    }
    return PROVIDERS[provider] ? PROVIDERS[provider].modelsUrl : '';
  }

  function filterModels(provider, data) {
    var out = [], seen = {};
    function add(id) {
      id = String(id || '').replace(/^models\//, '').trim();
      if (!id || seen[id] || NON_CHAT.test(id)) return;
      seen[id] = true;
      out.push(id);
    }
    if (provider === 'gemini') {
      ((data && data.models) || []).forEach(function (m) {
        if (m && (m.supportedGenerationMethods || []).indexOf('generateContent') > -1) add(m.name);
      });
    } else {
      var arr = (data && Array.isArray(data.data)) ? data.data : (data && Array.isArray(data.models) ? data.models : []);
      arr.forEach(function (m) { add(typeof m === 'string' ? m : (m && (m.id || m.name))); });
    }
    return out;
  }

  // Resolves to a list of model ids, or [] if the provider gave none or failed.
  function fetchModelsInfo(provider, key, customUrl) {
    var url = modelsUrl(provider, customUrl);
    if (!url) return Promise.resolve({ ids: [], error: 'No address for this provider.' });
    var headers = {};
    if (provider === 'anthropic') {
      headers['x-api-key'] = key;
      headers['anthropic-version'] = '2026-10-21';
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
      url += '?limit=1000';
    } else if (provider === 'gemini') {
      headers['x-goog-api-key'] = key;
      url += '?pageSize=1000';
    } else if (key) {
      headers.authorization = 'Bearer ' + key;
    }
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 12000) : null;
    return fetch(url, { headers: headers, signal: ctrl ? ctrl.signal : undefined })
      .then(function (res) {
        if (res.ok) return res.json();
        // Pass on the provider's own explanation (wrong key, no access, etc.)
        return res.json().catch(function () { return {}; }).then(function (body) {
          var e = body && body.error;
          throw new Error(String((e && (e.message || e)) || ('The provider answered with status ' + res.status + '.')));
        });
      })
      .then(function (data) {
        var ids = filterModels(provider, data);
        return { ids: ids, error: ids.length ? '' : 'The provider sent no chat models.' };
      })
      .catch(function (err) {
        var msg = err && err.name === 'AbortError' ? 'The provider took too long to answer.' : String((err && err.message) || 'Could not reach the provider.');
        return { ids: [], error: msg };
      })
      .then(function (r) { clearTimeout(timer); return r; });
  }

  // Groq: gpt-oss-20b first, then OpenAI, Qwen, Llama or Allam. Other providers: the first chat model listed.
  var GROQ_PREFERRED = ['openai/gpt-oss-20b', 'allam', 'openai', 'qwen', 'llama'];
  function pickDefaultModel(provider, ids) {
    if (!ids || !ids.length) return '';
    if (provider !== 'groq') return ids[0];
    for (var i = 0; i < GROQ_PREFERRED.length; i++) {
      var want = GROQ_PREFERRED[i];
      for (var j = 0; j < ids.length; j++) if (ids[j].toLowerCase().indexOf(want) > -1) return ids[j];
    }
    return ids[0];
  }

  // A speech or embedding model saved from earlier is replaced, so it can never be used for a verdict.
  function sanitizeModels(models) {
    var out = Object.assign({}, models);
    Object.keys(out).forEach(function (p) {
      if (NON_CHAT.test(out[p] || '')) {
        if (p === 'groq') out[p] = 'openai/gpt-oss-20b';
        else delete out[p];
      }
    });
    return out;
  }

  function fetchModels(provider, key, customUrl) {
    return fetchModelsInfo(provider, key, customUrl).then(function (r) { return r.ids; });
  }

  // ───── People: each one has a name and a light colour ─────
  var USER_COLORS = [
    { name: 'light red',      hex: '#F8D3CF' },
    { name: 'light blue',     hex: '#D2E5FA' },
    { name: 'light yellow',   hex: '#FBF0BE' },
    { name: 'light peach',    hex: '#FFDCC4' },
    { name: 'light pink',     hex: '#F9D6E6' },
    { name: 'light green',    hex: '#D4F0D8' },
    { name: 'light lavender', hex: '#E2D9F6' },
    { name: 'light mint',     hex: '#CDF2EA' }
  ];

  // A random light colour, preferring one nobody else in `used` has.
  function randomColor(used) {
    var taken = used || [];
    var free = USER_COLORS.filter(function (c) { return taken.indexOf(c.hex) < 0; });
    var pool = free.length ? free : USER_COLORS;
    return pool[Math.floor(Math.random() * pool.length)].hex;
  }

  function newId() {
    return 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  // Always returns at least one person. Data saved before people existed belongs to the first one.
  function getUsers() {
    return chrome.storage.local.get('users').then(function (r) {
      var list = Array.isArray(r.users) ? r.users.filter(function (u) { return u && u.id && u.name; }) : [];
      if (list.length) return list;
      list = [{ id: 'me', name: 'Me', color: randomColor([]) }];
      return chrome.storage.local.set({ users: list }).then(function () { return list; });
    });
  }

  // The person a saved item belongs to. Unknown or missing ids fall back to the first person.
  function userOf(users, id) {
    for (var i = 0; i < users.length; i++) if (users[i].id === id) return users[i];
    return users[0];
  }

  g.Buryit = {
    PROVIDERS: PROVIDERS, CURRENCIES: CURRENCIES, DEFAULTS: DEFAULTS, STORES: STORES,
    getSettings: getSettings, hasKey: hasKey, parsePrice: parsePrice, agoText: agoText, fmt: fmt,
    fetchModels: fetchModels, fetchModelsInfo: fetchModelsInfo, pickDefaultModel: pickDefaultModel, COLORS: USER_COLORS, randomColor: randomColor, newId: newId,
    getUsers: getUsers, userOf: userOf, trustedStore: trustedStore, TRUSTED_STORES: TRUSTED_STORES
  };
})(self);
