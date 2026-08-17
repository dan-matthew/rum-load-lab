# RUM Load Lab

<img width="3456" height="3052" alt="image" src="https://github.com/user-attachments/assets/ed7aed6f-7c84-43b1-bb47-243e412ca691" />

RUM Load Lab is a locally run internal tool for generating controlled, low-volume traffic against **authorized** Iterable HTTPS endpoints. It approximates multiple users interacting with different parts of the application at the same time.

> **Warning:** You must have authorization to test every configured endpoint. Do not use this tool against third-party or unauthorized systems.

## Architecture

- `packages/web` — React (Vite) UI served in production by the Node server
- `packages/server` — Hono API, scheduler, request executor, SSE streaming, safety enforcement
- `packages/shared` — shared validation helpers, redaction utilities, traffic math

The browser stores credentials in `sessionStorage` only. The server receives credentials per run request, constructs auth headers/cookies, and never persists or logs them.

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
- Max 5 in-flight requests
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

1. Endpoints file — array of `{ name, url, method, body?, weight?, enabled? }`
2. Credentials file — array of `{ label?, iterableSession, xsrfToken }` (harvest
   `sessions.json` works). Pairs attach to every loaded endpoint.

Obtain values from your authorized Iterable browser session (developer tools → application/cookies and network request headers). Never commit real values.

## Traffic model

- Default target: **300 combined requests/hour** across all enabled endpoints
- Hard server cap: **500 combined requests/hour** (not per-endpoint)
- Requests are spread across the run duration with optional jitter
- Endpoint weights are normalized automatically

## Environment variables

See `.env.example`:

| Variable                | Default            | Description               |
| ----------------------- | ------------------ | ------------------------- |
| `PORT`                  | `3747`             | Server port               |
| `HOST`                  | `127.0.0.1`        | Bind address              |
| `MAX_REQUESTS_PER_HOUR` | `500`              | Hard combined rate cap    |
| `ALLOWED_HOSTNAMES`     | `app.iterable.com,boss.prd-itbl.co` | Comma-separated allowlist |

## Testing

```bash
npm test
```

Tests use invented fixtures and a local mock HTTP server. Production Iterable endpoints are never contacted in CI.

## Known limitations

- Single active run at a time
- Reports are available for the most recent completed run in memory
- No persistent run history across server restarts

## License

MIT
