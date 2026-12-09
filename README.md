# Discord Receipt Splitter

A Discord bot that splits restaurant receipts among users. Post a receipt photo, and the bot uses Claude's vision models to extract line items. Users claim their items, and the bot calculates each person's share including proportional tax and tip.

## Features

- **AI-powered receipt reading** — Claude Vision extracts line items, per-unit prices, tax, tip, and totals from receipt photos
- **Foreign languages & currencies** — reads receipts in any language/script, **translates line items to English by default**, and converts foreign currencies to USD automatically (exchange-rate service configurable)
- **Skew-aware parsing** — handles photos taken at an angle, with automatic self-correction when line items don't reconcile to the subtotal (see [Prompting & Accuracy](#prompting--accuracy))
- **Configurable model** — choose `haiku`, `sonnet`, or `opus` per your accuracy/cost needs
- **Item claiming** — claim items by number with ranges (`claim 1-3 5`)
- **Item splitting** — split shared items between users, evenly or by percentage (`split 3 @alice @bob`)
- **Proportional tax/tip** — each user's tax and tip is based on their share of the subtotal
- **Discounts** — apply a flat or percentage discount that flows through to every item
- **Proxy users** — add placeholders for people who aren't in Discord
- **Payment tracking** — users mark themselves paid; the bot notifies when all payments are in
- **Leaderboard** — track top restaurants and spenders across receipts, filter by a single restaurant or a date range/window, plus per-user personal stats. Proxy users are tracked too, and merge across receipts by name
- **Food / non-food categories** — receipts default to food and count toward leaderboards; the primary user can mark a receipt as non-food so it is excluded, including after it has settled (its spend is removed retroactively)
- **Roulette** — let opted-in users randomly decide who pays the pooled bill, weighted by each person's share of the cost
- **Concurrent receipts** — each receipt gets its own Discord thread
- **Persistent storage** — SQLite database survives restarts
- **Daily spend cap** — a built-in API-cost limit guards against runaway spend

## Quick Start

```bash
# 1. Clone and install
git clone <your-repo-url>
cd discord-receipt-splitter
npm install

# 2. Configure environment
cp .env.example .env
# Edit .env with your tokens (see Setup below)

# 3. Run in development mode
bash dev.sh
```

## Setup

### 1. Create a Discord Bot

1. Go to the [Discord Developer Portal](https://discord.com/developers/applications)
2. Click **New Application**, give it a name, and create it
3. Go to the **Bot** tab and click **Add Bot**
4. Enable **Message Content Intent** under Privileged Gateway Intents — required for the bot to read message text
5. Copy the **Bot Token** for your `.env` file

### 2. Invite the Bot to Your Server

1. In the Developer Portal, go to **OAuth2 > URL Generator**
2. Under **Scopes**, select `bot`
3. Under **Bot Permissions**, select:
   - Send Messages
   - Send Messages in Threads
   - Create Public Threads
   - Read Message History
   - Add Reactions
   - Manage Messages
   - Embed Links
4. Open the generated URL, select your server, and authorize

### 3. Get an Anthropic API Key

1. Go to [console.anthropic.com](https://console.anthropic.com/)
2. Create an account or sign in, and generate an API key
3. See [Model Selection](#model-selection) for per-receipt cost by model

### 4. Configure Environment Variables

Copy `.env.example` to `.env` and fill in:

```env
DISCORD_TOKEN=your_discord_bot_token
ANTHROPIC_API_KEY=your_anthropic_api_key
CLAUDE_MODEL=sonnet
DATABASE_PATH=./data/receipts.db
```

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `DISCORD_TOKEN` | **Yes** | — | Discord bot token |
| `ANTHROPIC_API_KEY` | **Yes** | — | Anthropic API key |
| `YELP_API_KEY` | No | — | Yelp Fusion API key (required for the `new` command) — see [docs/yelp-api-key.md](docs/yelp-api-key.md) |
| `CLAUDE_MODEL` | No | `sonnet` | Model alias (`haiku` \| `sonnet` \| `opus`) or a full model id — see [Model Selection](#model-selection) |
| `DATABASE_PATH` | No | `./data/receipts.db` | SQLite database file path |
| `MODIFIER_PREFIXES` | No | `add ,extra ,w/ ,with ` | Comma-separated prefixes that mark a line as a modifier/add-on to roll into its parent item |
| `DAILY_SPEND_LIMIT_USD` | No | `0.10` | Max estimated Anthropic spend per UTC day before scans are blocked |
| `EXCHANGE_RATE_API_URL` | No | `https://api.frankfurter.app/latest` | Exchange-rate service URL. Use `{from}`, `{to}`, and `{apikey}` placeholders if needed |
| `EXCHANGE_RATE_API_KEY` | No | — | API key for the exchange-rate service, if required by your chosen provider |
| `PORT` | No | `3000` | Port for the health-check HTTP server (used by hosting platforms) |

> **Daily spend cap:** the bot blocks new scans once estimated Anthropic spend reaches `DAILY_SPEND_LIMIT_USD` for the current UTC day (resets at midnight UTC) as a safety guard. The `0.10` default is only a handful of receipts per day on `sonnet`/`opus` — raise it to match your expected volume.

## Model Selection

`CLAUDE_MODEL` accepts a short alias or a full model id. Aliases also set the correct pricing so the daily-spend cap is tracked accurately.

| Alias | Model | Approx. cost / receipt¹ | Notes |
|-------|-------|-------------------------|-------|
| `haiku` | `claude-haiku-4-5` | ~$0.005–0.01 | Cheapest, fastest. Weakest at angled/skewed receipts. No adaptive thinking. |
| `sonnet` *(default)* | `claude-sonnet-4-6` | ~$0.02–0.04 | Best balance. Strong vision + adaptive thinking. **Recommended.** |
| `opus` | `claude-opus-4-8` | ~$0.05–0.08 | Strongest reasoning for difficult layouts. Highest cost. |

¹ Rough estimate including the occasional automatic reconciliation retry; varies with receipt size.

Notes:
- On `sonnet`/`opus`, the bot uses **adaptive thinking** to reason about price-to-item alignment before answering. `haiku` doesn't support it, so the request automatically falls back to a plain call — it still works, just with less alignment reasoning.
- A full model id (e.g. `claude-opus-4-8`) is also accepted; pricing is inferred from the family name for cost tracking.
- If you're seeing persistent mis-reads on angled receipts, the single biggest lever is moving from `haiku` to `sonnet` or `opus`.

## Usage

### Starting a Receipt

In a channel where the bot can post, send a message with:
- A receipt photo (JPEG, PNG, GIF, or WebP)
- An `@mention` of the bot
- `@mentions` of everyone splitting the receipt
- The restaurant name as text (optional)

**Example:**
```
@ReceiptBot @alice @bob Sakura Sushi
[attached receipt photo]
```

The bot will create a thread, parse the receipt, and post numbered line items with a command reference.

### Restaurant Names

Restaurant names are case-insensitive: `Chubby Mart`, `chubby mart`, and `CHUBBY MART` are all the same restaurant on leaderboards, stats, and recommendations. Names are stored lowercase and shown in Title Case, so the casing you type never splits a restaurant in two.

Special cases live in [`src/utils/restaurantName.ts`](src/utils/restaurantName.ts):

- **Aliases** — `tk` / `tkebab` / `t kebab` → **T Kebob**, `snd` → **SunNongDan**, `chubby` → **Chubby Cattle**. Aliases match the whole name only, so "Chubby Mart" is left alone.
- **Display casing** — acronyms and names whose real casing isn't Title Case keep it: **BCD**, **BBQ**, **KBBQ**, **IHOP**, **SunNongDan**. Add your own to `WORD_DISPLAY_OVERRIDES` (single words) or `NAME_DISPLAY_OVERRIDES` (whole names).
- Minor words stay lowercase mid-name (**House of Pies**), and hyphenated names capitalize each part (**Chick-Fil-A**).

Existing databases are migrated automatically on startup: stored names are lowercased and rows that collapse onto the same name (`Chubby Mart` + `chubby mart`) have their spend and receipt counts merged. The migration runs once, guarded by the `restaurant_name_lowercase_v1` key in the `meta` table.

### Claiming Items

Reply in the receipt thread with item numbers (the `claim`/`c` keyword is optional for bare numbers):

```
claim 1 3 5       # claim specific items
c 1-3             # claim a range (inclusive)
c 1 through 3     # same range — `to` and `thru` also work
c 1-3 7           # mix ranges and specific numbers
```

The bot replies with your calculated total (items + proportional tax + tip).

### Splitting Items

```
split 3 @alice @bob              # split item 3 evenly (you are NOT auto-included)
split 3 5 @alice @bob            # split multiple items
split 3 @alice 30% @bob 70%      # uneven split (percentages must sum to 100%)
split 3 @alice bob               # mix Discord users and proxy names
split 3 all                      # split item 3 evenly among everyone on the receipt
```

Split items appear once in the receipt summary (with full details: item, cost, and who it's split with); each person's embed just shows their combined `Split Items` amount.

### Setting Tip & Discount (primary user only)

```
tip 20%           # percentage of subtotal
tip 15.00         # flat dollar amount
tip 0             # no tip

discount 5.00     # flat discount
discount 15%      # percentage discount
discount remove   # clear the discount
```

If no tip is detected on the receipt, the bot applies a default 20% tip and says so in the thread.

**Yen receipts are an exception.** Tipping isn't customary in Japan, so when the detected currency is `JPY` the bot sets **tip to 0** and skips the default tip (the primary user can still set one manually with `tip <amount>`). Tax is never added unless the receipt actually adds it: most Japanese receipts are tax-inclusive (内税), where the tax line is just a breakdown of prices already paid, so tax is 0. If the receipt adds tax on top of the subtotal (外税, e.g. `小計 ¥1,000 / 消費税 ¥100 / 合計 ¥1,100`), that tax is kept and split proportionally as usual. The bot only keeps a yen tax line when `subtotal − discount + tax` matches the printed total; otherwise it treats the tax as included.

### Payment

```
paid              # mark yourself as paid
unpaid            # undo
sum               # your unpaid totals across all receipts
sum paid          # mark all your unpaid items as paid
```

When all items are claimed and everyone is marked paid, the bot notifies the primary user that all payments are in.

### Roulette

Anyone who has claimed items can opt in to a weighted roulette. The bot pools all items claimed by opted-in users, then randomly picks one of them to pay the whole pool. Each person's chance equals their share of the pooled cost.

```
roulette join       # opt in (alias: rj)
roulette leave      # opt out (alias: rl)
roulette            # show who has opted in
roulette spin       # run the roulette (alias: rs)
```

- At least two users must opt in to spin.
- Only opted-in users or the primary user can spin.
- Items split between opted-in and opted-out users block the spin; unsplit them or have everyone on the split opt in.
- The winner's claimed items are replaced with the entire pooled bill, and other opted-in users are removed from the receipt.

## Commands Reference

Aliases are shown after the `/`. In a thread, the bot reads every reply; in a channel, mention the bot.

### Thread commands (anyone)

| Command | Description |
|---------|-------------|
| `claim 1 3 5` / `c 1 3 5` | Claim items by number (ranges like `1-3`, `1 to 3`, or `1 through 3` work; bare numbers also work). Ranges also work for `unclaim` and `remove` |
| `unclaim 1 3` / `uc 1 3` | Release claimed items |
| `split 3 5 @user1 @user2` / `s ...` | Split item(s) between mentioned users (even, or `@user 30%` for uneven; proxy names allowed). `split 3 all` splits evenly among everyone on the receipt |
| `split all` / `s all` | Split every **unclaimed** item evenly among everyone on the receipt (claimed items are left untouched — never errors on them). Exclude items and/or users after `-`: `split all - 3 5 - @alice` |
| `venmo <handle>` / `v <handle>` | Set the receipt poster's Venmo handle so each debtor's summary (including proxy users) shows a **Pay with Venmo** button that pays the poster. Omit handle to see current; `venmo remove` to clear |
| `roulette join` / `rj` | Opt in to the roulette pool |
| `roulette leave` / `rl` | Leave the roulette pool |
| `roulette spin` / `rs` | Run the roulette (opted-in users or primary user only) |
| `roulette` / `roulette status` / `rst` | Show current roulette opt-ins |
| `paid` / `p` | Mark yourself as paid |
| `unpaid` / `up` | Mark yourself as unpaid |
| `status` / `st` | Show current claim status |
| `sum` / `sm` | Show your unpaid totals across all receipts, with a **Pay with Venmo** button per person you owe (if they've set a handle) |
| `sum paid` / `sp` | Mark all your unpaid items as paid |
| `help` / `h` | Show the thread command list |

### Thread commands — primary user only

The primary user is whoever posted the receipt. These manage the receipt itself.

| Command | Description |
|---------|-------------|
| `tip 20%` / `t 20%` | Set tip (percentage or flat amount; `tip 0` to skip) |
| `discount 5.00` / `disc 15%` / `discount remove` | Add, edit, or remove a discount |
| `rename TK` / `rn TK` | Rename the restaurant |
| `edit 5 12.50` / `e 5 12.50` | Fix an item's price |
| `add Diet Coke 1.75 2` / `a Diet Coke 1.75` | Add an item (trailing number = optional quantity) |
| `remove 5` / `rm 3 5 7` | Remove items |
| `adduser @user` / `au @user` | Add a user to the receipt |
| `addproxy Alice` / `ap Alice` | Add a placeholder for someone not in Discord |
| `rescan <optional hint>` | Re-parse the receipt image (resets all claims/splits/payments) — see [Prompting & Accuracy](#prompting--accuracy) |
| `nonfood` / `nf` | Mark this receipt as non-food so it won't count on leaderboards. Works on already-settled receipts too, and removes any spend the receipt already contributed |
| `food` | Mark this receipt as food so it counts on leaderboards (default) |
| `void` | Void the receipt and lock the thread |

> **Acting on behalf of others:** the primary user can append `@user` to most commands (e.g. `claim 3 @alice`) or `as <proxyname>` to act for a proxy user.

> **Non-food is retroactive, but one-way.** `nonfood` deletes the receipt's settlement history and subtracts it from the aggregate spend totals, so the restaurant disappears from every leaderboard, stat, and recommendation. A settled receipt therefore can't be marked back as `food` — the entries are gone. Void and re-upload if you need it counted again.

### Channel commands (mention the bot)

| Command | Description |
|---------|-------------|
| `@bot <image> @user1 @user2 [restaurant]` | Start a new receipt split |
| `@bot sum` / `@bot sum paid` | Show/settle your unpaid totals across all receipts, with a **Pay with Venmo** button per person you owe (if they've set a handle) |
| `@bot recent [n]` (or bare `@bot 10`) | List your last _n_ uploaded receipts (default 10, max 25) with status — 🟢 Open / ✅ Closed / 🚫 Voided |
| `@bot recentpaid [n]` | List your last _n_ settled payments (default 5, max 25) — restaurant, amount, and date |
| `@bot open` | List all your open (unsettled) receipts |
| `@bot leaderboard` | Show top restaurants and spenders (all-time) |
| `@bot leaderboard <restaurant>` | Per-restaurant leaderboard: total spend, receipt count, and top spenders at that restaurant (e.g. `leaderboard TK`) |
| `@bot leaderboard <today\|week\|month\|year>` | Limit any leaderboard to a recent window (`week` = last 7 days, `month` = last 30, `year` = last 365) |
| `@bot leaderboard from 2026-01-01 to 2026-03-31` | Limit to an explicit date range (`to` optional; `from`/`since` interchangeable) |
| `@bot personal leaderboard` | Show your own spending stats (top restaurants, priciest receipts, lifetime spend, rank) |
| `@bot recommend [n]` | Suggest `n` random places you've eaten before (default 5, max 25) |
| `@bot rate <restaurant> <0-10>` | Rate a restaurant; re-rating updates your score |
| `@bot rating <restaurant>` | Show the average rating and everyone's scores for a restaurant |
| `@bot addtotal [restaurant] @user1 amount1 @user2 amount2` | Manually log a receipt to the leaderboard |
| `@bot new <location>` | Yelp restaurants near you, similar to your group's favorites, that are open for at least 2 more hours (e.g. `@bot new Austin, TX`) |
| `@bot help` | Show the channel command list |

> **Combining leaderboard filters:** the restaurant and date filters compose — e.g. `@bot leaderboard TK month` or `@bot leaderboard Sakura from 2026-01-01`. Date-filtered leaderboards are computed from per-receipt settlement history, so any receipts settled before that history was tracked (older manual `addtotal` entries) only appear in the unfiltered all-time view.

### DM commands

DM the bot directly (no mention needed) with someone's **user ID** (right-click them → Copy User ID; enable Developer Mode in Settings → Advanced if you don't see it) to check your open balance with them — netted across every open receipt you two share, regardless of server or who posted.

| Command | Description |
|---------|-------------|
| `<user id>` (in a DM to the bot) | Show your net open balance with that user. If they owe you, includes a **Pay with Venmo** button/link using your own Venmo handle (set it first via `venmo <handle>` in any receipt thread) so you can forward it to them |

If you're the one who owes money, the bot just tells you the amount — no link, since the request needs to come from the other person's own handle.

## Prompting & Accuracy

The bot sends the receipt image to Claude with a structured prompt and validates the result before showing it.

**How extraction works:**
- Each line item is extracted with a name, quantity, line total, and — when the receipt prints one — a per-unit price (e.g. the `18.99` in `5 @18.99`).
- The bot self-checks two ways: line totals must sum to the **subtotal**, and any printed per-unit price must satisfy `quantity × unit = line total`. The per-unit check is what catches an angled photo whose price column has shifted by a row (a shift still sums to the same subtotal, so the subtotal alone can't catch it).
- If a scan fails either check, the bot **automatically retries once** with a targeted hint, then keeps whichever attempt reconciles best.

**Foreign receipts are translated to English.** Item names from a non-English receipt are translated as part of extraction — there is no separate translation pass or extra API call, so it costs nothing beyond the normal scan. The prompt (see the `TRANSLATION` section in [`src/receipt/parser.ts`](src/receipt/parser.ts)) asks for natural English names rather than literal word-by-word renderings, keeps dish names English speakers already use (`Pad Thai`, `Bulgogi`, `Pho`), keeps brand and proper names as printed (transliterating non-Latin scripts), and adds a short gloss when a dish has no clean equivalent (`Shashlik (Chicken Skewers)`). Only names are translated — quantities and prices are never touched. Amounts are separately converted to USD, and the summary notes the original currency. Yen receipts additionally get tip zeroed and only keep tax that's added on top of the subtotal (see [Setting Tip & Discount](#setting-tip--discount-primary-user-only)).

Translation is a default, not a hard rule: an explicit `rescan` hint overrides it, so `rescan keep the item names in Japanese` returns the original script. For a single awkward name, `remove <n>` and `add <name> <price>` is cheaper than a full re-scan (and doesn't reset claims).

**Writing a good `rescan` hint.** When a scan is wrong, a specific hint helps far more than a vague one. Name the item and state the correction:

```
rescan item 3 should be $18.99
rescan the strawberry is a $3.69 add-on to the hotcake, not its own item
rescan the prices are shifted up one row
rescan Country Steak & Eggs is 5 @ 18.99 = 94.95
```

**`rescan` vs. manual edits.** `rescan` re-parses the *entire* receipt and **resets all claims, splits, and payments** — use it when the overall mapping is off. For a single known error, prefer the targeted commands, which don't reset anything:

```
edit 5 12.50          # fix one price
add Side Salad 4.50   # add a missed item
remove 7              # delete a phantom item
```

**Improving accuracy:**
- Take the photo as flat and square-on as possible; even lighting helps.
- Use `sonnet` or `opus` rather than `haiku` for receipts with skew, dense layouts, or per-unit pricing (see [Model Selection](#model-selection)).

## Deployment

### Local Development

```bash
bash dev.sh
```

Runs with hot reload via `tsx watch`. The script checks for `.env` and required variables before starting.

### Production (Railway)

1. Install the [Railway CLI](https://docs.railway.com/guides/cli):
   ```bash
   npm install -g @railway/cli
   railway login
   ```
2. Create a project:
   ```bash
   railway init
   ```
3. In the Railway dashboard:
   - Add environment variables (`DISCORD_TOKEN`, `ANTHROPIC_API_KEY`, and optionally `CLAUDE_MODEL`)
   - Add a persistent volume mounted at `/app/data` (for the SQLite database)
4. Deploy:
   ```bash
   bash deploy.sh
   ```

### Production (Docker)

```bash
# Build
npm run build
docker build -t discord-receipt-splitter .

# Run
docker run -d \
  --env-file .env \
  -v receipt-data:/app/data \
  discord-receipt-splitter
```

## Project Structure

```
src/
  index.ts              — Entry point + health-check HTTP server
  config.ts             — Environment variable loading
  bot/
    client.ts           — Discord client setup
    events/
      messageCreate.ts  — Main message handler (receipts, claims, payments, admin)
      ready.ts          — Bot ready event
  receipt/
    parser.ts           — Claude Vision extraction, model selection, reconciliation
    recommend.ts        — AI-powered restaurant recommendations based on group history
    formatter.ts        — Discord embed/message formatting + help text
    calculator.ts       — Proportional tax/tip math
    types.ts            — TypeScript interfaces
  session/
    manager.ts          — Session business logic + daily spend tracking
    store.ts            — SQLite CRUD operations + daily spend cap
    migrations.ts       — Database schema
    nonFood.ts          — Removes a receipt's leaderboard footprint (history + aggregates)
  utils/
    discord.ts          — Mention parsing, display name resolution, non-blocking reactions
    http.ts             — fetch() wrapper with a hard timeout
    restaurantName.ts   — Restaurant name canonicalization (lowercase storage, Title Case display)
```

## Reliability: timeouts and progress reactions

Every network call the bot makes is bounded, and none of them are cosmetic-blocking:

- **Outbound HTTP** (attachment downloads, exchange rates, Yelp) goes through
  `fetchWithTimeout()` in `src/utils/http.ts`, which aborts after 30s. Node's global
  `fetch` has no default timeout, so an unbounded call can hang a Discord event
  handler forever — with no error, no reply, and nothing in the logs.
- **Anthropic requests** use the SDK's own `timeout` (120s for receipt scans, 60s for
  recommendations) with 2 retries.
- **Progress reactions** (⏳ while scanning, ✅ when done) are fire-and-forget. Discord's
  per-user reaction sublimit returns `429`s on this route, and a stalled reaction request
  previously blocked the entire receipt pipeline because it was `await`ed before any
  parsing work. Reactions now run detached via `addReaction()` / `replaceReaction()` /
  `clearReactions()` in `src/utils/discord.ts`: failures are logged and swallowed, and
  ops are chained per message so ⏳ → ✅ still applies in order. A missing reaction never
  means a receipt failed to parse.

Receipt scans log a line on start, success (with duration, item count, and estimated
cost), and failure, so a stall is visible in `railway logs` rather than silent.

## How Tax and Tip Are Calculated

Each user's share is proportional to their claimed items relative to the receipt subtotal:

```
userShare    = userItemsTotal / receiptSubtotal
userTax      = taxAmount  × userShare
userTip      = tipAmount  × userShare
userTotal    = userItemsTotal + userTax + userTip   (rounded to nearest cent)
```

For split items, each user's portion is `itemPrice / numberOfUsers` (or the percentage given). Any discount is applied at the item level before shares are computed, so it flows through to every user.

Rounding may cause the sum of all user totals to differ from the receipt total by 1–2 cents.

For a `JPY` receipt, `tipAmount` is 0 and `taxAmount` is 0 unless the receipt adds tax on top of the subtotal (see [Setting Tip & Discount](#setting-tip--discount-primary-user-only)), so on a tax-inclusive receipt each user pays exactly their items.
```
