# Buryit extension

Load unpacked in `chrome://extensions` (Developer mode), choose this folder.

1. First open: Buryit asks you to pick an AI provider and paste your key. It then loads the model list from that provider. If it can't, you type the model name.
2. Check: enter an item and price (or detect them from the page), then Analyze.
3. People: add more people in Settings. Each one gets their own purchase log and checks. With more than one person, Buryit asks who a check is for.
4. Optional: Settings > Shopping pages. Turn on "Ask me when I'm on a product page" (Chrome asks for site access once). Buryit asks this question once and then leaves it alone.
5. Purchases: log what you've bought so Buryit can spot repeats.
6. Remove everything: Settings > Remove all Buryit data. This clears your key, people, purchases, checks and settings, and takes back site access.

Files: `popup.*` UI, `background.js` (service worker: handles the on-page prompt and opening the popup), `shared.js` (providers, model lists, storage helpers, store scrapers), `detect.js` (page name/price reader, used both as a content script and from the popup), `content-bridge.js` (talks to the companion website), `prompt.js` (on-page "want a second opinion?" banner, only active once you opt in).

Branding: icons and the accent color (`#519B6A`) regenerated from the provided logo.

## Note on this rebuild

The icons, `manifest.json` and `popup.html` here are pulled from the original repo (`Dulajisgoat/buryit.extension`, `main`). `popup.css`, `popup.js`, `background.js`, `shared.js`, `detect.js`, `content-bridge.js` and `prompt.js` are a from-scratch reconstruction matching that same HTML and the behavior described above — GitHub stopped letting this tool fetch those specific files mid-session, so they aren't byte-for-byte the original source. In particular, the real store-price search (Google Shopping / Amazon.ae / Noon scraping) is simplified here to a stub — `shared.askVerdict` calls your AI provider with the item, price and purchase history, but doesn't yet open background tabs to fetch live store prices.
