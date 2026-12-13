# Sipe Exchange

A play-money prediction market for Baby Sipe's arrival date, sex, and birth weight.

Live site: https://sipe.exchange

## Structure

- `index.html`: browser app (HTML/CSS/JavaScript)
- `style.css`: application styles
- `app-part*.js`: browser logic, split from the original inline script at top-level JavaScript statement boundaries
- `pricing.js`: LMSR market-maker pricing
- `api/`: Node.js serverless routes on Vercel
- `how-it-works/index.html`: explanation of market contracts

## Running and deploying

Requires Node.js 20+ and a PostgreSQL database. Install dependencies with `npm install`. Configure `POSTGRES_URL` or `DATABASE_URL` through Vercel environment settings. Never commit credentials.

The `vercel.json` configuration copies the static HTML, styles, and JavaScript into `public/` during builds, while keeping `api/` as serverless functions.

The current production deployment is managed separately until this Git repository is connected to the existing Vercel project.

## Email sign-in

Connect the Resend integration to the Vercel project and verify the sending domain in Resend. Production and Preview need `RESEND_API_KEY` and `RESEND_EMAIL_DOMAIN` (the domain only, such as `sipe.exchange`). Codes are sent from `Sipe Exchange <signin@your-domain>`. Missing configuration or a delivery error blocks sign-in; there is no email-only fallback.

Sign-in sends a six-digit code, then verifies it in the browser that requested it. New users add their name and relationship after verification. Codes expire after 10 minutes, allow five incorrect guesses, and are consumed atomically with account creation and session issuance. Request limits are shared in PostgreSQL: one per minute and five per hour per email, 20 per hour per IP, and 95 per UTC day across the app to stay below Resend's free daily limit. Failed sends count toward these limits. Browser challenges and sessions are bound to the requesting origin; Preview cannot reuse a Production session or code.

Visitors can browse live odds, trades, positions, and the leaderboard without signing in. The top-right Login button and buy/sell controls open email-code sign-in; both trading APIs require a verified session. Account emails stay server-side and are excluded from public and signed-in market responses through explicit response fields. Signing out keeps the live market visible.

Verified sessions expire after 30 days on the server and use Secure, HttpOnly, SameSite cookies with the `__Host-` prefix. The new `babymarket_sessions_verified` table deliberately excludes all old, unverified sessions. Existing players must verify their email once after release; their account, balances, positions, and history are preserved. Auth tables are created automatically without changing or deleting legacy session rows.

Run `npm ci && npm test` to exercise the API against an isolated in-memory PostgreSQL engine (PGlite), with email delivery intercepted locally. Tests never use production credentials or send real email. Before releasing, verify the Resend domain and both environment variables, then review and merge to `main` per `PREVIEW_TESTING.md`. Preview shares the live market database; do not register test users or place test trades there.

## Contract types

- ON OR BEFORE: includes the selected date and all earlier dates
- EXACT: selected date only
- ON OR AFTER: includes the selected date and all later dates

The weight market uses the same inclusive contract structure: OR LESS, EXACTLY, and OR MORE. Select 5 lb 8 oz through 10 lb 0 oz in one-ounce steps. Birth weight rounds to the nearest ounce; the full inventory retains all weights outside the selectable range. All weight contracts share a single LMSR inventory and appear in portfolios, activity, and settlement previews. Existing accounts receive zero weight holdings, preserving their balances and other positions.

Winning shares pay one Sipe Point (§) each.

This public repository contains application source, but not production database rows, player records, live trades, session tokens, or environment variables.

Weight odds start from a normal prior with mean **7 lb 2 oz (114 oz)** and standard deviation **1 lb 5 oz (21 oz)**. These are rounded approximations from the CDC [Births: Final Data for 2024, Table 11, all races and origins](https://www.cdc.gov/nchs/data/nvsr/nvsr75/nvsr75-02.pdf#page=38). Using the reported percentages at 500 g band midpoints (250, 750, …, 5,250 g, including representative midpoints for the open tails) gives about 3,244 g mean and 600 g standard deviation. This is a game starting prior, not an exact fit to the population distribution or a prediction for this particular baby.

The prior integrates the normal CDF over each rounded one-ounce interval, retaining the full distribution with open tail buckets below 4 lb and above 12 lb. LMSR starts at `q_i = b * log(p_i / max(p))`. Initialization runs once at the current liquidity, only for missing/flat inventory with no weight trades or holdings. Existing traded or non-flat markets keep their odds; balances, positions, and other markets are unchanged. Trades and supply-based liquidity adjustments continue normally afterward.

The selectable betting range is 5 lb 8 oz through 10 lb 0 oz. The lower bound approximates the [WHO 2,500 g low-birth-weight threshold](https://www.who.int/data/nutrition/nlis/info/low-birth-weight), rounded to whole ounces; the upper bound is a configured betting limit. These are not medical safety limits for an individual baby or mother. UI and API limit new buys to these endpoints; existing out-of-range positions remain sellable and settle under their original terms. The 131 inventory buckets, existing probabilities, and normal prior are unchanged.

## Credits

New accounts receive §1,500. Buy forms default to §500 or the available cash balance, whichever is lower, rounded down to cents. The historical supply baseline remains §1,000 per player; each new account adds the extra §500 to `additionalIssuedSP`, preserving legacy accounting and market odds.

The one-time baby-shower grant is in `migrations/baby-shower-2026-12-13.js`. Run its exported SQL explicitly against the intended market database. It locks the market state, credits each existing player §500, records the recipients and grant totals under `creditGrants`, and rebases market inventory while preserving odds, holdings, and trade history. Re-running it does nothing after the grant marker exists. It is never run automatically during builds or requests.
