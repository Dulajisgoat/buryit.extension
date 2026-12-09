# Buryit extension

Load unpacked in `chrome://extensions` (Developer mode), choose this folder.

1. Settings: pick an AI provider, paste your key, choose stores, save.
2. Check: enter an item and price (or detect them from the page), then Analyze.
3. Purchases: log what you've bought so Buryit can spot repeats.

Font: add BricolageGrotesque.ttf to `fonts/` (see fonts/README.txt).

Files: `popup.*` UI, `background.js` (store price tabs + AI call), `shared.js` (providers, store scrapers), `detect.js` (page name/price reader), `content-bridge.js` (talks to the website).
Store selectors live in `shared.js` (`scrapeAmazon`, `scrapeNoon`). Edit them there if a store changes its layout.
