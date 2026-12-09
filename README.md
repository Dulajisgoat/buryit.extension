# Buryit extension

Load unpacked in `chrome://extensions` (Developer mode), choose this folder.

1. First open: Buryit asks you to pick an AI provider and paste your key. It then loads the model list from that provider. If it can't, you type the model name.
2. Check: enter an item and price (or detect them from the page), then Analyze.
3. People: add more people in Settings. Each one gets their own purchase log and checks. With more than one person, Buryit asks who a check is for.
4. Optional: Settings > Shopping pages. Turn on "Ask me when I'm on a product page" (Chrome asks for site access once). Buryit asks this question once and then leaves it alone.
5. Purchases: log what you've bought so Buryit can spot repeats.
6. Remove everything: Settings > Remove all Buryit data. This clears your key, people, purchases, checks and settings, and takes back site access.

Font: Bricolage Grotesque is bundled in `fonts/` (see fonts/README.txt).

Files: `popup.*` UI, `background.js` (store price tabs + AI call), `shared.js` (providers, model lists, people, store scrapers), `detect.js` (page name/price reader), `content-bridge.js` (talks to the website), `prompt.js` (product-page prompt, registered only when the user opts in).
Store selectors live in `shared.js` (`scrapeAmazon`, `scrapeNoon`). Edit them there if a store changes its layout.
