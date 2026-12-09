function scrapePriceFromPage() {
  function toNumber(raw) {
    if (raw == null) return null;
    if (typeof raw === 'number' && isFinite(raw)) {
      return raw >= 0 && raw < 1000000 ? raw : null;
    }
    var s = String(raw).trim();
    if (!s) return null;
    var cleaned = s.replace(/[^\d.,\-]/g, '');
    var lastDot = cleaned.lastIndexOf('.');
    var lastComma = cleaned.lastIndexOf(',');
    if (lastDot > -1 && lastComma > -1) {
      if (lastComma > lastDot) {
        cleaned = cleaned.replace(/\./g, '').replace(',', '.');
      } else {
        cleaned = cleaned.replace(/,/g, '');
      }
    } else if (lastComma > -1) {
      var after = cleaned.slice(lastComma + 1);
      if (after.length === 3 && cleaned.length > 4) {
        cleaned = cleaned.replace(/,/g, '');
      } else {
        cleaned = cleaned.replace(',', '.');
      }
    }
    var n = parseFloat(cleaned);
    return isFinite(n) && n >= 0 && n < 1000000 ? n : null;
  }

  function detectCurrency(text) {
    if (!text) return null;
    if (/AED|\u062F\.\u0625|\bDhs?\b/i.test(text)) return 'AED';
    if (/\$|USD/i.test(text)) return 'USD';
    if (/\u20AC|EUR/i.test(text)) return 'EUR';
    if (/\u00A3|GBP/i.test(text)) return 'GBP';
    return null;
  }

  function findPrice() {
    var ldScripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < ldScripts.length; i++) {
      try {
        var data = JSON.parse(ldScripts[i].textContent || '');
        var stack = [data];
        while (stack.length) {
          var node = stack.pop();
          if (!node || typeof node !== 'object') continue;
          if (Array.isArray(node)) { stack.push.apply(stack, node); continue; }
          var type = node['@type'];
          if (type === 'Product' || type === 'Offer' || type === 'AggregateOffer' ||
              (Array.isArray(type) && type.indexOf('Product') > -1)) {
            var direct = node.price != null ? node.price : null;
            if (direct == null && node.offers && !Array.isArray(node.offers)) {
              direct = node.offers.price;
            }
            var p = toNumber(direct);
            if (p !== null) {
              return {
                price: p,
                currency: node.priceCurrency ||
                          (node.offers && node.offers.priceCurrency) || null,
                source: 'json-ld'
              };
            }
            if (node.offers) stack.push(node.offers);
          }
          for (var k in node) {
            if (k === '@context') continue;
            if (node[k] && typeof node[k] === 'object') stack.push(node[k]);
          }
        }
      } catch (e) { /* ignore malformed JSON-LD */ }
    }

    var meta = document.querySelector(
      'meta[property="product:price:amount"], meta[property="og:price:amount"], meta[itemprop="price"]'
    );
    if (meta) {
      var mp = toNumber(meta.getAttribute('content'));
      if (mp !== null) {
        var cur = document.querySelector(
          'meta[property="product:price:currency"], meta[property="og:price:currency"]'
        );
        return { price: mp, currency: (cur && cur.getAttribute('content')) || null, source: 'meta' };
      }
    }

    var md = document.querySelector('[itemprop="price"]');
    if (md) {
      var mdp = toNumber(md.getAttribute('content') || md.textContent);
      if (mdp !== null) {
        var curEl = document.querySelector('[itemprop="priceCurrency"]');
        return {
          price: mdp,
          currency: (curEl && (curEl.getAttribute('content') || curEl.textContent)) || null,
          source: 'microdata'
        };
      }
    }

    var selectors = [
      '[data-price]',
      '[data-product-price]',
      '[data-testid*="price" i]',
      '.product-price',
      '.price-current',
      '.price-now',
      '.current-price',
      '#price',
      '.price',
      '.a-price .a-offscreen'
    ];
    for (var s = 0; s < selectors.length; s++) {
      var els2 = document.querySelectorAll(selectors[s]);
      for (var j = 0; j < els2.length; j++) {
        var raw = els2[j].getAttribute('data-price') ||
                  els2[j].getAttribute('content') ||
                  els2[j].textContent;
        var hp = toNumber(raw);
        if (hp !== null && hp > 0) {
          return { price: hp, currency: detectCurrency(raw), source: 'heuristic' };
        }
      }
    }

    return null;
  }

  function findName() {
    // A product name is short and reads like a name. Sentences ("Product summary presents key ...")
    // and long descriptions are rejected, so the next source (heading, page title) is used instead.
    function normalizeName(value) {
      if (typeof value !== 'string') return null;
      var name = value.replace(/\s+/g, ' ').trim();
      if (name.length < 3 || name.length > 160) return null;
      if (/^(product summary|product description|description|overview|details|about)\b/i.test(name)) return null;
      if (/\b(presents|features|provides|offers|designed to|key product information)\b/i.test(name)) return null;
      if (/[.!?]\s+[A-Z]/.test(name)) return null;          // two sentences
      if (name.split(' ').length > 12) return null;          // too wordy to be a product name
      if (name.length <= 80) return name;
      return name.slice(0, 80).replace(/\s+\S*$/, '').trim() || null;   // cut at a word boundary
    }

    var ldScripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < ldScripts.length; i++) {
      try {
        var data = JSON.parse(ldScripts[i].textContent || '');
        var stack = [data];
        while (stack.length) {
          var node = stack.pop();
          if (!node || typeof node !== 'object') continue;
          if (Array.isArray(node)) { stack.push.apply(stack, node); continue; }
          var type = node['@type'];
          if ((type === 'Product' || (Array.isArray(type) && type.indexOf('Product') > -1)) &&
              node.name != null) {
            var productName = normalizeName(node.name);
            if (productName) return productName;
          }
          for (var k in node) {
            if (k === '@context') continue;
            if (node[k] && typeof node[k] === 'object') stack.push(node[k]);
          }
        }
      } catch (e) { /* ignore malformed JSON-LD */ }
    }

    var metaTitle = document.querySelector('meta[property="og:title"]');
    var name = normalizeName(metaTitle && metaTitle.getAttribute('content'));
    if (name) return name;

    var microdataName = document.querySelector('[itemprop="name"]');
    name = normalizeName(microdataName &&
      (microdataName.getAttribute('content') || microdataName.textContent));
    if (name) return name;

    var heading = document.querySelector('h1');
    name = normalizeName(heading && heading.textContent);
    if (name) return name;

    var title = document.title || '';
    var previous;
    do {
      previous = title;
      title = title.replace(/\s*\|\s*[^|]+$/, '').replace(/\s+-\s+[^|]+$/, '').trim();
    } while (title !== previous);
    return normalizeName(title);
  }

  // A short summary of the page itself (brand, model, description, heading), so the AI can check
  // that the store listings are the same product. Nothing is read beyond these few fields.
  function findDetails() {
    var parts = [], brand = '', desc = '', sku = '';
    var ld = document.querySelectorAll('script[type="application/ld+json"]');
    for (var i = 0; i < ld.length && i < 20; i++) {
      try {
        var stack = [JSON.parse(ld[i].textContent || '')], nodes = 0;
        while (stack.length && nodes < 3000) {
          var node = stack.pop(); nodes++;
          if (!node || typeof node !== 'object') continue;
          if (Array.isArray(node)) { stack.push.apply(stack, node); continue; }
          var t = node['@type'];
          if (t === 'Product' || (Array.isArray(t) && t.indexOf('Product') > -1)) {
            if (!brand && node.brand) brand = typeof node.brand === 'string' ? node.brand : (node.brand.name || '');
            if (!desc && node.description) desc = String(node.description);
            if (!sku && (node.sku || node.mpn)) sku = String(node.sku || node.mpn);
          }
          for (var k in node) if (k !== '@context' && node[k] && typeof node[k] === 'object') stack.push(node[k]);
        }
      } catch (e) { /* ignore malformed JSON-LD */ }
    }
    var md = document.querySelector('meta[name="description"], meta[property="og:description"]');
    if (!desc && md) desc = md.getAttribute('content') || '';
    if (brand) parts.push('Brand: ' + String(brand).replace(/\s+/g, ' ').trim());
    if (sku) parts.push('Model/SKU: ' + sku.replace(/\s+/g, ' ').trim());
    if (desc) parts.push('Description: ' + desc.replace(/\s+/g, ' ').trim().slice(0, 300));
    var h1 = document.querySelector('h1');
    if (h1 && h1.textContent) parts.push('Heading: ' + h1.textContent.replace(/\s+/g, ' ').trim().slice(0, 120));
    parts.push('Site: ' + location.hostname.replace(/^www\./, ''));
    return parts.join(' | ').slice(0, 600);
  }

  var price = findPrice();
  return {
    price: price ? price.price : null,
    currency: price ? price.currency : null,
    source: price ? price.source : null,
    name: findName(),
    details: findDetails()
  };
}
