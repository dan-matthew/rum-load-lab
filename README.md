# RUM Load Lab

<img width="3456" height="3052" alt="image" src="https://github.com/user-attachments/assets/ed7aed6f-7c84-43b1-bb47-243e412ca691" />

RUM Load Lab is a locally run internal tool for generating controlled, low-volume traffic against **authorized** Iterable HTTPS endpoints. It approximates multiple users interacting with different parts of the application at the same time.

> **Warning:** You must have authorization to test every configured endpoint. Do not use this tool against third-party or unauthorized systems.

## Architecture

- `packages/web` — React (Vite) UI served in production by the Node server
- `packages/server` — Hono API, scheduler, request executor, SSE streaming, safety enforcement, experiment sessions (SQLite)
- `packages/shared` — shared validation helpers, redaction utilities, traffic math

The browser stores credentials in `sessionStorage` only. The server receives credentials per run or experiment start, constructs auth headers/cookies, and never persists or logs them. Experiment history (latencies, selected response fields, timestamps) is stored in local SQLite at `.data/rum-load-lab.sqlite` — never cookies or XSRF.

## Requirements

- Node.js **24+**
- npm 11+

## Installation

```bash
npm install
```

## Commands

```bash
npm start      # build + start production server + open browser
npm run dev    # hot-reload web + server
npm test       # unit + integration tests
npm run build  # production build
npm run secret-scan
```

Production URL: `http://127.0.0.1:3747`

## Security model

- Localhost binding by default (`HOST=127.0.0.1`)
- HTTPS targets only
- Hostname allowlist (default `app.iterable.com,boss.prd-itbl.co`)
- Server-enforced combined rate cap (default 500 req/hr via `MAX_REQUESTS_PER_HOUR`)
- Experiments count every prelude and scenario step toward that hourly cap
- Max 5 in-flight requests for load runs; experiment rounds run all arms together
- Protected headers (`Cookie`, `Host`, `X-XSRF-TOKEN`, etc.) cannot be overridden from the UI
- Centralized secret redaction in logs/errors/exports

## Credentials

Configure in the UI:

1. `ITERABLE_SESSION` — sent as cookie
2. Default `X-XSRF-TOKEN` — sent as header and `XSRF-TOKEN` cookie

**Account credential pairs** (Advanced on an endpoint): add one or more
`ITERABLE_SESSION` + `X-XSRF-TOKEN` pairs (optional label). At run start each
pair expands into its own endpoint sharing the same URL/method/body, with
weight split evenly. When every enabled endpoint has pairs, the global session
credentials are optional.

**Import JSON** (workspace Import panel):

1. Endpoints file — array of single endpoints or experiment scenario arms (schema below)
2. Credentials file — array of `{ label?, iterableSession, xsrfToken }` (harvest
   `sessions.json` works). Pairs attach to every loaded endpoint.

**Chained requests** (also called dependent or sequential requests): a prelude
HTTP call whose JSON response feeds the next call. The pair is scheduled and
timed as **one arm sample** while both outbound calls count toward the safety
cap. Example — Health table needs campaign IDs from
`campaigns-for-metrics` before `aggregate-highlevel-metrics`:

```json
{
	"name": "Health PAST_30_DAYS · table (chained)",
	"url": "https://app.iterable.com/analyticsv2/aggregate-highlevel-metrics?timeFilter=PAST_30_DAYS&requestedDuration=P31D&callType=table",
	"method": "POST",
	"body": { "campaignIds": [], "timeseries": false },
	"chain": {
		"url": "https://app.iterable.com/analyticsv2/campaigns-for-metrics?timeFilter=PAST_30_DAYS&requestedDuration=P31D&callType=campaigns",
		"method": "POST",
		"body": { "includeNoMetrics": false },
		"select": "campaignId",
		"assignTo": "campaignIds"
	}
}
```

`select` is a dotted path collected from the prelude JSON (for an array of
objects, `campaignId` gathers every item's id). `assignTo` is the field written
on this endpoint's JSON body.

### Experiment scenario-arm JSON

A scenario arm runs one optional `prelude`, then starts every named `steps`
request concurrently. Scenario endpoints are experiment-only: import them in
the normal endpoint Import panel, then create the experiment from **Sessions**.
Single endpoints and legacy `chain` endpoints remain supported.

```json
[
	{
		"name": "Control · high-level health",
		"slug": "control",
		"role": "control",
		"weight": 1,
		"enabled": true,
		"prelude": {
			"url": "https://boss.prd-itbl.co/analyticsv2/campaigns-for-metrics",
			"method": "POST",
			"body": {},
			"select": "campaignId",
			"assignTo": "campaignIds"
		},
		"steps": [
			{
				"name": "table",
				"url": "https://boss.prd-itbl.co/analyticsv2/aggregate-highlevel-metrics",
				"method": "POST",
				"body": { "campaignIds": [], "timeseries": false },
				"required": true
			}
		]
	}
]
```

Supported arm fields:

- `name` (required), `slug`/`armSlug` (required for experiments), and
  `role`/`armRole` (`control` or `variant`; exactly one enabled control)
- `weight` (positive number, default `1`) and `enabled` (default `true`)
- `prelude` (optional): `url`, `method` (default `POST`), optional JSON `body`,
  `select`, and `assignTo`
- `steps` (required, non-empty): unique `name`, HTTPS `url`, `method` (default
  `POST`), optional JSON `body`, and optional `required` (default `true`)
- Top-level `url`, `method`, and `body` are not required for a scenario arm.
  Custom top-level `headers` are shared by its prelude and every step.

The prelude executes once per arm/round/target. Its selected value is injected
at `assignTo` in every body-capable step. All steps then fan out concurrently
with the arm's one `Iterable-Client` value. Results persist wall-clock latency,
prelude latency, per-step status/latency/error, and selected values—never raw
response bodies or credentials.

Response selectors have `{ "label", "path", "step"? }`. Set `step` to a
scenario step name (for example `table`); when omitted, a scenario selector
reads the first step, preserving legacy primary-response behavior.

## A/B experiment sessions

Use the **Sessions** tab to group experiments under one Datadog dashboard and one
`Iterable-Client` prefix (`rum-load-lab-{prefix}-{armSlug}`). Play copies that
header onto APM `iterable.client` only when it is a 64-character slug.

1. Import `fixtures/endpoints/health-past-30-days-ab.json` (chained non-`-sc` control plus a few ANA-5763 `-sc` arms).
2. Create a session. Import `fixtures/datadog/rum-load-lab-session-compare.json` in Datadog by hand, then paste the dashboard URL onto the session.
3. Create an experiment from the enabled endpoints (slug + role on each arm), start it, and compare selected fields (default Total Sent) plus p50/p95 in the round grid.
4. History links open the dashboard and APM traces for `service:boss @iterable.client:rum-load-lab-{prefix}*` over the experiment window. AnalyticsV2 requests enter through Boss, which is the only service that sees the `Iterable-Client` header — the tag is not propagated downstream, so querying any other service returns nothing. Until a custom URL is saved, links fall back to [AnalyticsV2 Endpoints](https://app.datadoghq.com/dashboard/ix5-m56-idm).

### Randomized one-shot suites

Select several scenario JSON files in one **Import endpoint file(s)** action.
Each file becomes a benchmark group. A group may contain one isolated arm, or
one control plus variants for a lockstep comparison. The Sessions UI then
creates a one-round suite:

- With no harvested targets, all groups start together once as a dry run.
- With harvested targets, every target/group visit runs exactly once in seeded
  random order. Visits are spaced with randomized gaps around the configured
  physical requests/hour rate; arms within one visit remain lockstep.
- Singleton groups preserve their control/variant role but execute alone, which
  avoids cross-arm cache warming and database contention.
- Completed visits put the entire org (across projects) into the configured
  cache-cooling window. Another eligible org runs first; the suite sleeps only
  when every remaining visit is cooling.
- The preview shows physical request count and estimated duration. The 20
  isolated ANA-5751 high-level-health fixtures send 64 requests per target;
  the 69-accessible-org cohort sends 4,416.
- A 401 or 403 pauses the suite before another visit starts. Refresh the base
  token, re-harvest the same targets, and resume the existing experiment;
  completed visits are skipped and the rejected visit is retried.

To run the same arms across several Boss orgs/projects, configure credentials
for `boss.prd-itbl.co`, paste a JSON target list such as
`[{"orgId":123,"projectId":456}]`, and choose **Harvest targets** before creating
the experiment. The server discovers each org's admin email, forks the base
cookie jar, calls `viewAsUser`, changes project, and verifies both switches.
Harvested credential pairs remain in memory only; SQLite stores target labels
and IDs with results, never cookies or XSRF tokens. Targets execute sequentially
while arms execute together for each target.

Experiment sessions need the built-in `node:sqlite` module, so they require Node
24 (`nvm use` picks up `.nvmrc`). On older Node the server still starts and load
runs still work; session endpoints answer 503 explaining the version.

Load runs and experiments cannot run at the same time. Multi-org experiments
reuse one session prefix so all targets remain comparable in one dashboard.

Obtain values from your authorized Iterable browser session (developer tools → application/cookies and network request headers). Never commit real values.

## Traffic model

- Default target: **300 combined requests/hour** across all enabled endpoints
- Hard server cap: **500 combined requests/hour** (not per-endpoint)
- Normal experiment traffic counts every underlying request:
  **rounds × targets × Σ(prelude + steps per arm)**. Suite traffic uses one
  round and spaces target/group visits at its configured rate.
- Requests are spread across the run duration with optional jitter
- Endpoint weights are normalized automatically

## Environment variables

See `.env.example`:

| Variable                | Default                             | Description                 |
| ----------------------- | ----------------------------------- | --------------------------- |
| `PORT`                  | `3747`                              | Server port                 |
| `HOST`                  | `127.0.0.1`                         | Bind address                |
| `MAX_REQUESTS_PER_HOUR` | `500`                               | Hard combined rate cap      |
| `SQLITE_PATH`           | `.data/rum-load-lab.sqlite`         | Experiment session database |
| `ALLOWED_HOSTNAMES`     | `app.iterable.com,boss.prd-itbl.co` | Comma-separated allowlist   |

## Testing

```bash
npm test
```

Tests use invented fixtures and a local mock HTTP server. Production Iterable endpoints are never contacted in CI.

## Known limitations

- Single active load run or experiment at a time
- Load-run reports are in memory for the most recent completed run
- Experiment history persists in local SQLite across restarts
- Many orgs × many arms may need a higher cap or several experiment windows

## License

MIT
