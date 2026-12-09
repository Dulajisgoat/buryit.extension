// shared.js: loaded by both the popup and the service worker.
(function (g) {
  'use strict';

  var PROVIDERS = {
    groq:       { label: 'Groq',          kind: 'openai',    json: true, model: 'llama-3.3-70b-versatile', url: 'https://api.groq.com/openai/v1/chat/completions', keyUrl: 'https://console.groq.com/keys' },
    openai:     { label: 'OpenAI',        kind: 'openai',    json: true, model: 'gpt-4o-mini',             url: 'https://api.openai.com/v1/chat/completions',      keyUrl: 'https://platform.openai.com/api-keys' },
    anthropic:  { label: 'Anthropic',     kind: 'anthropic',             model: 'claude-haiku-5-5',        url: 'https://api.anthropic.com/v1/messages',           keyUrl: 'https://console.anthropic.com/settings/keys' },
    gemini:     { label: 'Google Gemini', kind: 'openai',                model: 'gemini-2.5-flash',        url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', keyUrl: 'https://aistudio.google.com/apikey' },
    openrouter: { label: 'OpenRouter',    kind: 'openai',                model: 'openai/gpt-4o-mini',      url: 'https://openrouter.ai/api/v1/chat/completions',   keyUrl: 'https://openrouter.ai/keys' },
    custom:     { label: 'Other (OpenAI-compatible)', kind: 'openai',    model: '',                        url: '',                                                keyUrl: '' }
  };

  var CURRENCIES = ['AED', 'SAR', 'USD', 'EUR', 'GBP'];

  var DEFAULTS = {
    provider: 'groq',
    keys: {},
    models: {},
    customUrl: '',
    currency: 'AED',
    stores: { amazon: true, noon: true }
  };

  function getSettings() {
    return chrome.storage.local.get('settings').then(function (r) {
      var s = r.settings || {};
      return {
        provider: PROVIDERS[s.provider] ? s.provider : DEFAULTS.provider,
        keys: Object.assign({}, s.keys),
        models: Object.assign({}, s.models),
        customUrl: s.customUrl || '',
        currency: CURRENCIES.indexOf(s.currency) > -1 ? s.currency : DEFAULTS.currency,
        stores: Object.assign({}, DEFAULTS.stores, s.stores)
      };
    });
  }

  function hasKey(s) {
    var ok = !!(s.keys[s.provider] || '').trim();
    if (s.provider === 'custom') ok = ok && !!s.customUrl && !!(s.models.custom || '').trim();
    return ok;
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
    return (cur ? cur + ' ' : '') + Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
  }

  // These two run INSIDE the store page, so they must stay self-contained.
  // They return raw price text; it is parsed afterwards with parsePrice().
  function scrapeAmazon() {
    var out = [];
    var cards = document.querySelectorAll('[data-component-type="s-search-result"]');
    for (var i = 0; i < cards.length && out.length < 6; i++) {
      var h = cards[i].querySelector('h2');
      var p = cards[i].querySelector('.a-price .a-offscreen');
      var a = cards[i].querySelector('h2 a') || cards[i].querySelector('a.a-link-normal[href*="/dp/"]');
      if (!h || !p || !a) continue;
      out.push({ title: h.textContent.replace(/\s+/g, ' ').trim(), priceText: p.textContent.trim(), url: a.href });
    }
    return out;
  }

  function scrapeNoon() {
    var out = [], seen = {};
    var links = document.querySelectorAll('a[href*="/p/"]');
    for (var i = 0; i < links.length && out.length < 6; i++) {
      var a = links[i];
      if (seen[a.href]) continue;
      var lines = (a.innerText || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
      if (lines.length < 2) continue;
      var price = null, title = '';
      for (var j = 0; j < lines.length && !price; j++) {
        var l = lines[j];
        var m = l.match(/^(?:AED|Dhs?\.?)\s*([\d,]+(?:\.\d+)?)$/i) || l.match(/^([\d,]+(?:\.\d+)?)\s*(?:AED|Dhs?\.?)$/i);
        if (m) price = m[1];
        else if (/^AED$/i.test(l) && lines[j + 1] && /^[\d,]+(\.\d+)?$/.test(lines[j + 1])) price = lines[j + 1];
      }
      lines.forEach(function (l) {
        if (/[a-z]/i.test(l) && !/^(AED|Dhs?)\b/i.test(l) && l.indexOf('%') < 0 && l.length > title.length) title = l;
      });
      if (!price || !title) continue;
      seen[a.href] = 1;
      out.push({ title: title, priceText: price, url: a.href });
    }
    return out;
  }

  var STORES = {
    amazon: { name: 'Amazon.ae', url: function (q) { return 'https://www.amazon.ae/s?k=' + encodeURIComponent(q); }, scrape: scrapeAmazon },
    noon:   { name: 'Noon',      url: function (q) { return 'https://www.noon.com/uae-en/search/?q=' + encodeURIComponent(q); }, scrape: scrapeNoon }
  };

  g.Buryit = {
    PROVIDERS: PROVIDERS, CURRENCIES: CURRENCIES, DEFAULTS: DEFAULTS, STORES: STORES,
    getSettings: getSettings, hasKey: hasKey, parsePrice: parsePrice, agoText: agoText, fmt: fmt
  };
})(self);
