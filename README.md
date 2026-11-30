# Snooker & Tea Club — sales and stock system

A phone app (Android and iPhone, installable from the browser) that runs a real snooker and tea club:
three snooker tables, a tea counter and a snack counter. In daily use since October 2026, with **800+ real bills**.

**Try it with demo data:** https://zaheergillani.pages.dev (Work → Snooker)

## What it does
- **Snooker tables:** timers per table, game types and prices, bills per game
- **Tea and snack counter:** quick sales, pending bills that can grow ("add more cups") and be paid later
- **Payments:** cash, online, pending, credit and part payments, with a running "owed" list
- **Stock** linked to every sale; items, prices and your own cost price for profit
- **Three kinds of login:** admin sees everything (day, week, month reports, profit, expenses, activity log);
  tea and snooker staff only see what their job needs
- **Receipts** shared by WhatsApp; staff cannot change a confirmed receipt, every change is logged
- **Safe updates:** phones check for a new version every minute and reload themselves, but never in the middle of a sale

## How it is built
| Part | Tech |
|---|---|
| App | Plain JavaScript, HTML, CSS, installable web app (PWA) with a service worker |
| Server | Cloudflare Worker (`cloud/worker.js`) — one deploy serves the app and the API |
| Database | Cloudflare D1 (SQLite), schema in `cloud/schema.sql`, migrations alongside |
| Tests | 20 server test files in `tests/`, run on a clean local database |

## Tests
Every release is gated by the full test run (378 checks). The same run happens on GitHub on every push
(see the **tests** badge / Actions tab).
```bash
cd cloud && npm ci && cd ..
bash tests/run.sh        # starts a local server on a fresh local database, runs all 20 files
```
Test logins are random and generated on each run; nothing touches the live app.

## Run it yourself
```bash
cd cloud
npx wrangler login
./deploy.sh              # creates the D1 database the first time, then deploys
```
The first screen creates the admin login. `wrangler.toml` holds a placeholder database id that `deploy.sh` fills in.

---
Built by **Zaheer Gillani** — full stack developer & digital manager, Slough, UK ·
[Portfolio](https://zaheergillani.pages.dev) · [LinkedIn](https://www.linkedin.com/in/zaheergillani)
