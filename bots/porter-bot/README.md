# Porter robot

Books Porter 2-wheeler trips for online food orders from the **Branditude Porter Enterprise account** (Porter agreed to
this by phone with Kunal, 16–17 Dec 2026). Porter has no food API any more and books only in its app or the
Enterprise dashboard (pfe.porter.in), so this robot drives the dashboard in a real browser.

How it fits: "Book rider" on an order → `fd-delivery` puts a job in `fd_porter_jobs` → this robot claims it
(`x-bot-key`), does it on Porter, reports the fare / trip id / rider back. Porter then competes with Borzo,
Shadowfax and Shiprocket Quick on "fastest at a fair price". Fares are charged to the Branditude Porter wallet;
bill restaurants for trips.

## Run it (any always-on Linux server, 1 GB RAM is enough; ~₹500–800/month)
1. Supabase SQL editor: `select value from internal_secrets where key = 'porter_bot_key';` (that's BOT_KEY).
2. On the server (Docker installed):
   ```
   git clone https://github.com/kunalahuja392/branditude-growth-plan && cd branditude-growth-plan/bots/porter-bot
   docker build -t porter-bot .
   docker run -d --restart=always --name porter-bot -e BOT_KEY=<value> -v porter-data:/data porter-bot
   ```
3. Admin → Food delivery → **Porter robot** shows "Online". Click **Sign in**, enter the Porter Enterprise email,
   then type the code Porter sends. The browser profile in the `porter-data` volume keeps it signed in.

Update: `git pull && docker build -t porter-bot . && docker rm -f porter-bot && docker run …` (same command).

## Status
- Sign-in: mapped (email → code).
- Quote / book / track / cancel: to map on the live account (`HEADLESS=0 node map.mjs` prints a page's fields
  without clicking anything), then fill the BOOKING section of `porter-site.mjs`.
