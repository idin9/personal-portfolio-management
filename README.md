# Personal Portfolio Management

A local-first, lot-level portfolio tracker for a multi-currency account set. It pulls live spot prices and FX rates from Yahoo Finance, values every open position and every individual buy lot in your preferred currency, and logs each buy/sell decision against the specific lots it consumed.

**[ภาษาไทย](README.th.md)**

![Dashboard](docs/screenshot.png)

---

## What it does

- **Lot-level (specific-identification) accounting** — each BUY stays its own lot forever. Average cost is recomputed only from open lots, so selling a cheap lot correctly moves the average cost *up* instead of hiding the loss.
- **Expandable holdings** — one row per `Ticker + Broker + Account Type` (toggle: Ticker only). Expanding a row shows every lot with its own live spot, market value and unrealized P&L, so profitable lots are visible even when the overall position is underwater.
- **Customizable columns** — `Buying Cost` (original price paid for the units you still hold: buying currency on top, live THB underneath) and `Fees` (fees still embedded in open lots) sit beside `Net Qty` and `Avg Cost`. Show/hide and reorder any column via the **Columns** dialog — the layout is saved in your browser.
- **Groups** — tag positions into your own named groups (assign from the Edit dialog or the transaction form), filter by group, rename a group everywhere at once via **Groups**, and chart allocation by group.
- **Black–Scholes ceiling/floor** — the Edit dialog's *Suggest* button fills Target Buy / Target Sell from a 30-day, 90% geometric-Brownian-motion band computed from 1 year of daily volatility.
- **Fibonacci half-year targets** — a second *Suggest* button uses the last 180 days' swing: floor = 61.8% retracement (buy zone), ceiling = 1.618 extension (6-month upside target).
- **Sell from specific lots** — the Sell modal has a lot allocation picker with **FIFO / LIFO / Lowest Cost / Highest Gain** helpers, per-lot projected realized P&L, and validation that allocations never exceed what a lot still holds.
- **Multi-currency** — a persistent USD/THB/EUR/GBP/JPY/SGD… switcher revalues totals, cost bases and P&L using live Yahoo FX pairs (`USDTHB=X`), with USD triangulation when a direct pair is missing.
- **Decision support** — KPI cards (value, cost basis, unrealized, realized, today's P&L), allocation donut by asset/account/broker/currency, top gainers/losers, and `±5%` target-price highlights.
- **Archive instead of delete** — nothing is lost by default. Archived positions, lots and transactions drop out of active totals and can be restored in one click; permanent deletion sits behind a confirmation modal.
- **CSV backup & bulk import** — one-click export of the whole ledger, and CSV import for onboarding (imported sells are auto-allocated FIFO).

## Tech stack

| Layer | Choice |
|---|---|
| App | Next.js 16 (App Router) + TypeScript |
| UI | Tailwind CSS 4 + shadcn/ui, dark/light mode |
| Charts | Recharts |
| Data | SQLite + Prisma ORM (swap `datasource` to PostgreSQL later) |
| Market data | `yahoo-finance2`, server-side only (no CORS, rate-limit safe) |
| Data fetching | TanStack Query (polling + invalidation after mutations) |
| Tests | Vitest |

## Quick start

```bash
npm install
npm run db:push     # create prisma/dev.db
npm run seed        # realistic multi-currency sample portfolio
npm run dev         # http://localhost:3000
```

Other scripts:

```bash
npm test             # portfolio math unit tests (the GOOG scenario)
npm run lint         # eslint
npm run build        # production build
npm run start        # serve the production build
```

The first page load fetches live quotes from Yahoo Finance (results are cached in memory for **60 seconds**). The page then auto-refreshes every **15 minutes** by default (configurable via `refreshIntervalMs` in the settings table) — press **Refresh** whenever you want live prices right now.

First run opens the account screen: register with your invite code (the first account adopts the seeded portfolio).

## Accounts & access control

Every account has its own portfolio. Registration is gated by an invite code in `.env.local`:

```bash
echo "INVITE_CODE=$(openssl rand -base64 15 | tr -d '/+=' | head -c 16)" >> .env.local
npm run dev        # restart the server after editing .env.local
```

- **First account adopts existing data** — whoever registers first takes over every row already in `dev.db` (the single-user setup), so nothing is lost when you add accounts. Every later account starts empty.
- **Sessions** — signing in stores an opaque random token (a `Session` row in SQLite) in an `httpOnly` cookie for 30 days. Signing out deletes the row, so the cookie is dead immediately.
- **Scoping** — every query filters by the session's `userId`; another account's record ids answer `404`, and API calls without a valid cookie answer `401` (the app then bounces you to `/login`).
- **Brute force** — 5 failed attempts (wrong password, unknown user, or wrong invite code) from the same client within 15 minutes lock that client out for 60 seconds.
- **Open registration** — while `INVITE_CODE` is unset, anyone who can reach the server can create an account (each still sees only their own data).

## How to use it

1. **Currency** — pick your display currency in the top bar. Everything (values, cost basis, P&L) converts immediately; the original buying currency stays visible as a secondary line.
2. **+ Add Transaction** — ticker search validates against Yahoo Finance and auto-fills name + native currency. Fees are folded into the lot's effective unit cost.
3. **Expand a holding** — click a row to open its lots. `Sell Lot` opens the Sell modal pre-filled with that lot's remaining quantity.
4. **General sell** — `+ Add Sell` lists all open lots; use the FIFO/LIFO/Lowest Cost/Highest Gain buttons, then adjust allocations by hand if you want.
5. **Archive** — from the holdings row (archives the position and its transactions) or the Transactions tab. Archived records live in the **Archived** tab with Restore / Delete.
6. **CSV** — `Export` downloads every transaction; `Import` accepts the same columns (`type,date,ticker,name,assetClass,group,broker,account,amount,pricePerUnit,fees,currency,notes,archived`).

### Archive rules (why the warnings exist)

- Archiving a **BUY lot** that still backs active sells is blocked (HTTP 409) — the sold units must be archived with it, otherwise average cost would silently drift.
- Archiving a **SELL** returns its units to the original lots (it is excluded from allocation math), so the asset's average cost is recalculated. The UI shows this warning before you confirm.
- Restoring a **position** restores its transactions with it.

## The math

All of it lives in one pure, tested module: [`lib/portfolio-math.ts`](lib/portfolio-math.ts).

```
Lot effective unit cost = BuyPricePerUnit + BuyFees / OriginalBuyQty
Remaining qty           = Buy.amount − Σ(active SELL allocations)
Asset average cost      = Σ(Remaining × EffectiveUnitCost) / Σ(Remaining)   [open lots only]
Lot realized P&L        = (SellPrice − LotEffectiveUnitCost) × AllocatedQty − ProRataSellFees
```

Worked example — the required unit test in [`lib/portfolio-math.test.ts`](lib/portfolio-math.test.ts):

| Step | Result |
|---|---|
| BUY 100 GOOG @ 100, BUY 50 GOOG @ 40 (spot 60) | 150 units, avg cost **80**, unrealized **−3,000 (−25%)** |
| Lot 1 / Lot 2 unrealized | −4,000 (−40%) / **+1,000 (+50%)** |
| SELL 50 @ 60 allocated to Lot 2 | realized **+1,000**, Lot 2 → CLOSED (kept until archived) |
| After the sell | 100 units, avg cost **back to 100**, unrealized **−4,000** |

Run it with `npm test` (13 tests, including FX triangulation, allocation validation and the Black–Scholes price band).

## API

| Route | Purpose |
|---|---|
| `GET /api/portfolio` | Full computed view: positions, lots, totals, quotes, FX (`?refresh=1` bypasses cache) |
| `GET/POST /api/transactions` | Ledger (`?archived=1\|0`), create BUY/SELL with lot allocations |
| `PATCH/DELETE /api/transactions/[id]` | Edit, archive/restore, permanent delete (archived only) |
| `PATCH/DELETE /api/positions/[id]` | Stance/targets, archive/restore (cascades to transactions), permanent delete |
| `GET/PUT /api/settings` | Preferred currency, refresh interval |
| `PATCH /api/groups` | Rename a group across every position that uses it |
| `GET /api/market/search?q=` | Ticker autocomplete / validation |
| `GET /api/market/quotes?symbols=` | Batched spot quotes (60s cache) |
| `GET /api/market/band?symbol=` | Black–Scholes floor/ceiling band (30d, 90%, 1-year volatility) |
| `GET /api/market/fib?symbol=` | Fibonacci floor/ceiling from the last 180-day swing (61.8% retrace / 1.618 extension) |
| `GET /api/export` · `POST /api/import` | CSV backup and bulk onboarding |

All routes require a session cookie (`401` otherwise) and are scoped to the signed-in account.

## Structure

```
app/                 Next.js App Router pages + API routes
components/          dashboard, holdings table, transaction modal, tabs, charts
lib/portfolio-math.ts   pure math (unit tested)
lib/portfolio.ts        server-side view assembly + FX conversion
lib/auth.ts             accounts (scrypt), sessions, invite code, lockout
lib/market.ts           Yahoo Finance client with 60s cache + stale fallback
lib/types.ts            API response types shared with the UI
prisma/schema.prisma    AssetPosition · Transaction · SellAllocation · UserSettings · User · Session
prisma/seed.ts          sample portfolio (2-lot GOOG, THB blue chip, BTC, archived record)
```

## Notes, caveats & limitations

> **ข้อพึงระวังและต้องรู้ / Read this before trusting a number**

### Caveats of the newer features

- **The Black–Scholes suggestion band is fixed** — 30-day horizon, 90% confidence, risk-free rate `r = 0`, volatility from 1 year of daily closes (252-day annualization), constants in [`lib/market.ts`](lib/market.ts) + [`lib/portfolio-math.ts`](lib/portfolio-math.ts). It is a decision aid, not a price forecast; the `Suggest` button only fills the target inputs — nothing is saved until you press **Save**.
- **The Fibonacci suggestion is fixed too** — 180-day swing, floor = 61.8% retracement, ceiling = 1.618 extension (ratios in [`lib/portfolio-math.ts`](lib/portfolio-math.ts)). A swing whose low is near the high gives a very narrow band; treat it as one reference among others.
- **Accounts, not a shared password** — passwords are scrypt-hashed per user, sessions are opaque rows in SQLite (signing out deletes the row), and the 5-attempts lockout lives in memory (it resets if the server restarts). There is no password reset: register a new account or edit `passwordHash` in `dev.db`. The cookie travels over plain HTTP if you serve the app on `http://LAN-IP` — put HTTPS in front (tunnel/reverse proxy) before exposing it beyond this machine.
- **Yahoo rate limits (HTTP 429)** — every Yahoo request goes through one gate in [`lib/market.ts`](lib/market.ts): calls are spaced ≥1s apart and never run in parallel. If Yahoo answers `429` (or the request fails), the gate backs off — 60s, doubling to a 10-minute cap, reset by the next success — and refuses further calls until it expires, so the app stops hammering instead of retrying every poll. During the cooldown the dashboard keeps serving its last quotes (`stale` flag, yellow marker), while `GET /api/market/band` / `fib` answer `502` with *"Yahoo is rate-limiting requests — try again in Ns"*. Band results are also cached 10 minutes per symbol, quotes/FX 60s.
- **`Grouped: Ticker only` rows mix currencies** — Buying Cost / Fees / Avg Cost native figures are summed across brokers even when positions used different buying currencies (the cost-basis columns behaved this way before). Use the default `Ticker + Broker + Account` grouping when you need exact per-currency figures.

### Existing limitations

- The database is local (`prisma/dev.db`, git-ignored). Nothing leaves your machine except quote/FX requests to Yahoo Finance.
- The quantity of a SELL that already has lot allocations cannot be edited — archive it and create a new SELL (keeps allocation math provable).
- Realized P&L KPI counts **active** records only; archived records stay out of active totals by design.
- Yahoo rate limits: quotes are batched and cached for 60s. Invalid tickers show the last cached price with an amber marker instead of failing.

---

MIT — build on it.
