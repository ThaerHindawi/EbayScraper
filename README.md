# eBay Search Scraper

A Node.js tool that scrapes eBay search results (or a seller's items) and shows them in a web page.
For every listing it collects the **title**, **price**, **watchers** and the **item link**, saves each run
to a **SQLite** database, and can copy the table as text ready to paste into ChatGPT for analysis.

> Developed by [Thaer Hendawi](https://github.com/thaerhindawi) · [Website](https://www.thaerhendawi.com/)

## Features

- Paste an eBay **search link** or a **seller page link** and scrape 1–10 pages.
- Web page with sorting, title filter, "only with watchers", item numbers (`#`) and quick stats.
- Every scrape is saved to `ebay.db` (SQLite), with a history dropdown to reopen or delete old runs.
- **Copy for ChatGPT** button: copies the rows you are viewing as a compact markdown table.
- Polite scraping: random 5–10 s pause between pages and a 10-page cap.
- Private by default; optional network sharing with an optional password.
- Command-line mode that also writes `results.json` / `results.csv`.
- macOS installer that starts the app at login and restarts it if it crashes.

## Requirements

- **Node.js 18+** (developed on Node 20).
- **Google Chrome** (or Microsoft Edge) installed. eBay blocks plain HTTP requests, Puppeteer's bundled
  Chromium and headless mode, so the scraper drives your real Chrome in a visible window.
  If Chrome is in a non-standard location, set the `CHROME_PATH` environment variable.

## Install

```bash
npm install
```

## Run the web app

```bash
npm start
```

Open <http://localhost:3000>, paste an eBay link, pick the number of pages and press **Scrape**.
A Chrome window opens while it works (this is expected); results appear in the table when it finishes.

Accepted links:

| Link type | Example |
|---|---|
| Search | `https://www.ebay.com/sch/i.html?_nkw=batman` |
| Seller's items | `https://www.ebay.com/sch/i.html?item=123&_ssn=seller_name` |
| Seller profile | `https://www.ebay.com/usr/seller_name` |

If the link already contains `_pgn=4`, scraping starts at page 4 and continues forward.

### Using the results

- Click a column header to sort; click `#` to return to eBay's original order.
- **Copy for ChatGPT** copies exactly the rows currently shown (after filtering/sorting) as a markdown
  table with the search name, link and a short note explaining the columns. Paste it into ChatGPT and
  type your question under it.
- "Watchers" of `–` / `0` means eBay did not show a watcher count for that item.

## Command line

```bash
node index.js "<ebay link>" [--pages 3] [--out results] [--headless]
# or
npm run scrape -- "<ebay link>" --pages 3
```

Prints a table, writes `<out>.json` and `<out>.csv`, and saves the run to `ebay.db`.
(`--headless` is available but eBay usually blocks it.)

## Sharing on your network

By default the app listens on `127.0.0.1`, so **only the computer running it can open it**.

```bash
npm run network                                      # reachable from other devices on your network
npm run network -- --password=your-password          # ...with a login (username can be anything)
npm run network -- --no-password                     # ...explicitly without a login
```

The startup message prints the addresses to open (e.g. `http://192.168.1.32:3000`) and whether the
password is on. Notes:

- Use `--` after `npm run network` so npm passes the flags through.
- A password can also come from the `APP_PASSWORD` environment variable. `--no-password` overrides it.
- Passwords typed on the command line may appear in shell history; prefer `APP_PASSWORD` on shared machines.
- The connection is plain HTTP. Use this on a trusted home network only; never port-forward it to the internet.
- Windows Firewall may block other devices. Allow it once (Administrator PowerShell):
  `New-NetFirewallRule -DisplayName "eBay Scraper" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private`
- Scraping always runs (and the Chrome window opens) on the computer hosting the app.

## Run automatically on macOS

`deploy/mac/install.sh` installs the app as a LaunchAgent: it starts at login, restarts after a crash
(at least 10 s apart), and keeps the Mac from idle-sleeping while it runs. Logs go to
`~/Library/Logs/ebayscraper.log`.

```bash
bash deploy/mac/install.sh                          # private (this Mac only)
bash deploy/mac/install.sh --network                # share on your network (asks for a password)
bash deploy/mac/install.sh --network --no-password  # share without a login
bash deploy/mac/uninstall.sh                        # remove (keeps your data)
```

Limits: the Mac must be on, awake and logged in (closing the lid sleeps it unless it is plugged in with an
external display). Turn on automatic login if you want it to come back after a reboot.

## Configuration

| Variable / flag | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `--network` / `EXPOSE_NETWORK=1` | off | Listen on all network interfaces |
| `HOST` | `127.0.0.1` | Explicit bind address (overrides the network flag) |
| `--password=…` / `APP_PASSWORD` | none | Require a login |
| `--no-password` | – | Disable the login even if `APP_PASSWORD` is set |
| `CHROME_PATH` | auto-detected | Path to Chrome/Edge |
| `PAGE_DELAY_MIN_MS` / `PAGE_DELAY_MAX_MS` | `5000` / `10000` | Random pause between pages |
| `DB_PATH` | `./ebay.db` | SQLite database file |

## Data

SQLite file `ebay.db` (created automatically, driver: `node-sqlite3-wasm`, no native build needed):

- `searches` – one row per scrape (`keyword`, `url`, `pages`, `item_count`, `scraped_at`).
- `listings` – the items of a scrape (`title`, `price`, `price_value`, `watchers`, `url`).

Open it with any SQLite viewer (e.g. DB Browser for SQLite). Repeating a search creates a new scrape;
old ones are kept so you can compare runs.

## Project structure

```
server.js          Express server: web page + JSON API
scraper.js         Puppeteer scraping logic (shared by the web app and the CLI)
db.js              SQLite storage
index.js           Command-line entry point
public/index.html  The web page (single file, no build step)
deploy/mac/        macOS auto-start installer / uninstaller
```

JSON API (used by the page): `POST /api/scrape`, `GET /api/searches`, `GET /api/searches/:id`
(or `latest`), `DELETE /api/searches/:id`.

## How it works / good to know

- The scraper reuses a Chrome profile in `.profile/` so eBay's "checking your browser" step passes
  and cookies persist between runs. This folder is git-ignored; don't share it.
- eBay silently ignores the page number (`_pgn`) when a link contains `_odkw` / `_osacat` (added when eBay
  suggests or corrects a search). The scraper strips those (and `_trksid`) before paging, and skips
  listings it has already collected, so pages are never duplicated.
- Only one scrape runs at a time. The page cap is 10 (`MAX_PAGES` in `server.js`).
- eBay changes its page markup from time to time. If a scrape suddenly returns nothing or wrong data,
  the CSS selectors in `scraper.js` (`extractListings`) are the place to update.

## Troubleshooting

**Where to see errors**

1. The red message under the **Scrape** button on the page. It says why nothing was found (bot check,
   blocked, no results, or a changed eBay layout) with the HTTP status, page title and URL.
2. The log: on the Mac auto-start install run `tail -f ~/Library/Logs/ebayscraper.log`; when you run
   `npm start` yourself, it is the terminal window. Progress lines show what eBay answered for each page.
3. `debug/last-failure.png`: a screenshot of what Chrome saw the last time a scrape found nothing.

If eBay shows a verification page, the scraper waits up to 90 s for you to complete it in the open Chrome window.

| Problem | Fix |
|---|---|
| "Could not find Chrome/Edge" | Install Chrome or set `CHROME_PATH` |
| "No listings found" | eBay may have blocked the request; wait a bit and try again, don't use `--headless` |
| Other devices can't connect | Start with `npm run network`, check the firewall rule above, use the LAN address printed at startup |
| Copy button does nothing on another device | Reload the page; plain-HTTP pages use a fallback copy method |
| Same listings on every page (old scrapes) | Scrapes made before the paging fix may contain repeats; delete and re-scrape them |

## Responsible use

Scraping may be restricted by eBay's terms of service. Keep request volume low, don't use the data in ways
the terms forbid, and consider eBay's official APIs for large-scale or commercial use.
