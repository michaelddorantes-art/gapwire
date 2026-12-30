# Gapwire

Gapwire is an educational LLM trading agent for the strategy **Small-Cap Momentum Gap-and-Go with Historical Resistance Levels**.

It can find small-cap gappers on its own during the premarket, or scan a small list of US tickers you type. For each candidate it marks the previous-day and historical level map, checks momentum and risk rules, and writes a structured trade plan. It has **no brokerage connection and cannot place orders**. A simple manual paper-trade log records simulated entries and exits, and saves only in the current browser.

![Gapwire dashboard](screens/desktop.png)

## Run it

Requirements: Node.js 20.6 or newer. There are no npm dependencies to install.

```bash
cp .env.example .env   # optional, only for the LLM writer
npm start
```

Open [http://localhost:3000](http://localhost:3000).

The hosted app runs at [gapwire-jfn68f.freebuff.site](https://gapwire-jfn68f.freebuff.site) on Cloudflare Workers. The Worker code is in `worker/index.js` and `freebuff-site.json`.

Without an LLM key, Gapwire runs in **rules-only mode**. Scanning, the chart, level analysis, scoring, the trade plan, and position sizing all work. The written read comes from the rules engine.

## Enable the LLM writer

The agent calls an OpenAI-compatible chat completions endpoint through Baseten Model APIs.

1. Create a Baseten account and get a Model API key.
2. Set these values in `.env` or in Freebuff under **Settings → Project settings → Secrets**:

| Variable | Required | Purpose |
| --- | --- | --- |
| `BASETEN_API_KEY` | Yes | Bearer token for the model endpoint. |
| `BASETEN_MODEL_ID` | Yes | Model ID served by Baseten Model APIs. |
| `BASETEN_API_URL` | No | Full endpoint or base URL. Default: `https://inference.baseten.co/v1/chat/completions`. |

3. Restart the app. The header pill changes to **LLM linked**.

Keys stay on the server. They never reach the browser. Any OpenAI-compatible endpoint can be used by changing `BASETEN_API_URL` and `BASETEN_MODEL_ID`.

When the LLM is unavailable or returns invalid JSON, Gapwire falls back to the rules-based read and says so in the UI.

## What the agent does

1. **Discover gappers (Discovery mode).** Gapwire queries TradingView's public screener for US-listed stocks with a premarket gap of at least 4%, premarket volume of at least 50,000, price from $1 to $30, and market cap from $50M to $3B. It rejects stale premarket rows, ranks the matches locally, and sends the top 6 through the full flow below. Discovery is live only from 4:00 AM ET on a weekday when the screener's premarket timestamp is for that same ET date. Before then, or on weekends, it shows the last completed session and does not invent a live gap.
2. **Fetch market data.** Quotes, 1-minute extended-hours bars, and daily bars come from CNBC public endpoints. Recent ticker headlines come from Google News RSS. Noise such as option-contract and quote pages is filtered out.
3. **Build the level map.**
   - Previous-day high (`PDH`), low (`PDL`), close (`PDC`).
   - Premarket high (`PMH`) and low (`PML`).
   - Session VWAP from regular-hours bars (not shown as live before the open).
   - Swing highs and lows from the last 30 sessions, clustered into levels.
   - Recent breakout and rejection points.
   - Levels below current price are marked as support or **flipped support** when a prior resistance level was broken.
4. **Score the setup out of 100.**

   | Part | Max points |
   | --- | ---: |
   | Premarket gap | 25 |
   | Relative volume | 20 |
   | Catalyst | 20 |
   | Float (feed or manual input) | 15 |
   | Level structure | 20 |

5. **Classify the setup.** `Gap-and-Go`, `Micro Pullback`, `Flat-Top Breakout`, `High-of-Day Breakout`, `Next-session prep`, or `No setup`.
6. **Build a risk plan.** Entry trigger, hard stop, two targets, reward-risk, and position size. The default risk cap is 1% of the account, and position value is capped at 25% of the account.
7. **Ask the LLM writer.** The model gets a compact JSON evidence pack and the baseline rules plan. It writes the verdict, thesis, checklist, catalyst read, risks, and management rules. It may adjust the price plan only inside hard guardrails.
8. **Track paper trades manually.** Record a simulated entry with ticker, side, shares, and entry price. Open positions wait for you to enter an exit price. Closed trades show simulated profit or loss and the total realized simulated P/L. The log is saved in browser `localStorage` and is not connected to a broker.

## Guardrails

The deterministic code owns the numbers and the hard rules:

- Recent dilution or offering headline → `AVOID`.
- Price below $1 → `AVOID`.
- No live premarket data (closed market or premarket not started) → verdict cannot be `SETUP`; the entry is a **watch level only**.
- Gap under 3% → cannot be `SETUP`.
- Setup score under 55 → cannot be `SETUP`.
- An LLM price plan is rejected and replaced by the rules plan when it breaks the order, range, stop-distance, or reward-risk limits.
- If the model is missing, slow, or returns bad JSON, the rules read is returned.
- Level 2 and time-and-sales are **not provided**. The checklist tells the user to confirm them live.

The LLM is prompted to use only supplied evidence and never invent float, volume, news, or prices.

## Data limits and safety

- **No order execution.** There is no brokerage integration and no auto-trading. The paper-trade log is manual, simulated, and stored only in the current browser.
- **Not financial advice.** The app shows a disclaimer in the UI and in its guide.
- **Float comes from the feed when it can.** Discovery passes TradingView's float shares through to the agent. A manual value in millions overrides it. When no feed value exists, enter float in millions in the agent panel and run the agent again. The app never treats shares outstanding or market cap as float.
- **Market caps and quotes can be wrong or delayed.** TradingView's screener, CNBC public endpoints, and Google News RSS are unofficial public feeds and can change or rate-limit. No API key is needed for them.
- **Closed-market behavior.** Before premarket starts, the chart shows the last completed session and levels are prepared for the next session. The scanner does not invent a gap when none exists. Discovery returns no live rows until the 4:00 AM ET premarket window opens on a trading day.
- **Daily feed lag.** If the daily feed is missing the latest completed session, Gapwire builds that daily candle from the regular-session 1-minute bars.
- **Premarket timestamps.** CNBC intraday bars can include overnight prints. Before 4:00 AM ET, those prints are not treated as a live premarket gap.

## API

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/status` | Shows whether the LLM is configured, the model name, data source, and disclaimer. |
| `GET` | `/api/discover?limit=6&minGapPct=4&accountSize=25000&riskPct=1` | Finds live premarket gappers, then runs the top results through the full flow. Returns discovery metadata plus snapshots, rules, plans, sizing, and chart bars. |
| `GET` | `/api/scan?symbols=SOUN,BBAI&accountSize=25000&riskPct=1` | Scans up to 8 tickers with the rules engine. Returns snapshots, rules, plans, sizing, and chart bars. |
| `POST` | `/api/analyze` | Body: `{ "symbol": "SOUN", "floatM": 12, "feedFloatShares": 8000000, "accountSize": 25000, "riskPct": 1, "useLlm": true }`. Runs the agent for one ticker. Manual `floatM` overrides `feedFloatShares`. |
| `GET` | `/api/live-check` | Runs discovery and validates the live premarket result. Returns HTTP 200 with `status: "PASS"` or HTTP 503 with `status: "FAIL"` and a failure list. |

Market data is cached in memory for 25 seconds.

## Tests

```bash
npm test
```

The tests use synthetic market data and cover a premarket Gap-and-Go setup, dilution avoidance, closed-market behavior, daily-feed repair, LLM guardrails, position sizing, catalyst classification, and the live premarket Gap-and-Go flow from mocked screener discovery through the final `SETUP`. They also check that stale premarket rows are not shown as live.

## Scheduled live check

`scripts/live-discovery-check.js` checks a running Gapwire server by calling `GET /api/discover?limit=6`. It checks that the premarket window is open, discovery is live, the session date is today in ET, and every candidate matches the filters. It exits with code 1 on a failure.

Run it by hand:

```bash
npm run check:live
```

Script settings:

| Variable | Required | Purpose |
| --- | --- | --- |
| `GAPWIRE_URL` | No | Gapwire URL. Default: `http://localhost:3000`. |
| `ALERT_WEBHOOK_URL` | No | Slack incoming webhook URL. The script sends the report to Slack. |
| `CHECK_REPORT_PATH` | No | File path for a JSON copy of the report. |

### GitHub Actions

`.github/workflows/live-discovery-check.yml` runs the tests and the live check at 09:10 UTC on weekdays. That is 4:10 AM ET in winter and 5:10 AM ET in summer, both during premarket. Add these repository secrets:

- `GAPWIRE_URL`: public URL of the running Gapwire app.
- `ALERT_WEBHOOK_URL` (optional): Slack incoming webhook for the report.

You can also start the workflow from the **Actions** tab.

### Always-on server

Install `deploy/gapwire-live-check.service` and `deploy/gapwire-live-check.timer` with systemd. Update `/opt/gapwire` if the app lives elsewhere. The timer runs at 4:10 AM and 9:35 AM ET on weekdays. `deploy/crontab.example` shows the same job for cron.

When a scheduled run fails, the GitHub Actions workflow opens a GitHub issue with the failure list and the run link. Later failures add a comment to that open issue.

The scheduled check tests the API and data flow. It does not click through the browser UI. There is no holiday calendar, so a holiday run can report that no live rows matched.

The hosted app also exposes `GET https://gapwire-jfn68f.freebuff.site/api/live-check`. It returns HTTP 200 on a valid live premarket result and HTTP 503 on a failure. You can point a weekday 4:10 AM ET uptime monitor at that URL to get email or Slack alerts without running this repository's workflow. But the Cloudflare site host does not run scheduled code itself, so the monitor or GitHub Actions workflow is still the timer.

## Project layout

```text
server.js                    HTTP server, static files, and API routes
src/discovery.js             TradingView screener client, filters, ranking, and staleness checks
src/marketData.js            CNBC chart/quote client and Google News RSS parser
src/strategy.js              Snapshot, levels, scoring, plans, sizing, LLM result guardrails
src/agent.js                 LLM client, orchestration, discovery, scan, and analyze entry points
public/index.html            Dashboard markup
public/styles.css            Dashboard styles
public/app.js                Discovery and scanner UI, SVG chart, agent panel, interactions
tests/engine.test.js         Rules-engine and guardrail tests
tests/premarket-flow.test.js Mocked live premarket discovery and Gap-and-Go flow tests
src/liveCheck.js              Shared live-check validation and report text
worker/index.js              Cloudflare Worker routes and static asset serving
freebuff-site.json           Cloudflare Sites manifest
scripts/live-discovery-check.js Scheduled live discovery API check
.github/workflows/live-discovery-check.yml GitHub Actions schedule for the live check
deploy/                      Site ID, systemd timer, and cron examples
.env.example                 Optional LLM settings
```
