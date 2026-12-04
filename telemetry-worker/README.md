# Posterizarr Telemetry Cloudflare Worker

This directory contains the self-contained Cloudflare Worker script (`worker.js`) that receives, validates, aggregates, and visualizes anonymous telemetry pings from Posterizarr instances.

## Features
- **Deduplicated unique installations**: Overwrites entries based on the random `InstanceId`, tracking `firstSeen`, `lastSeen`, and `pings` count while preserving legacy records.
- **Zero PII**: Never stores IP addresses, file paths, library names, URLs, tokens, or API keys in KV.
- **In-memory burst protection**: Limits rapid bursts of brand-new `InstanceId`s using a salted SHA-256 hash stored only in ephemeral isolate memory (never persisted to KV).
- **1-hour write deduplication**: Skips redundant KV writes when an existing installation sends an identical payload within 1 hour.
- **Server-side aggregation & caching**: Aggregates KV records into compact buckets, 16-week activity/new-install timelines, and feature adoption counts, cached for 5 minutes via `caches.default` (bypass with `?refresh=1`).
- **Signed cookie authentication**: Protects `GET /` and `GET /api/stats` with `DASHBOARD_PASSWORD`, HMAC-SHA256 `HttpOnly` session cookies (`POST /login`, `POST /logout`), constant-time password checks, and `Referrer-Policy: no-referrer`.

## API & Routes
- `POST /` — Accepts telemetry JSON (`InstanceId`, `appVersion`, `os`, `distribution`, `architecture`, `target`, plus optional anonymous product signals `runMode`, `psVersion`, `assets`, `features`, `providerMode`, `favProvider`, `integrations`, `deliveryMode`, `primaryLang`, `ratingSources`, `parallelBucket`, `firstSeenMonth`).
- `GET /` — Renders the login page when unauthenticated, or the interactive telemetry dashboard when authenticated. Visiting `/?pass=YOUR_PASSWORD` exchanges the secret for a session cookie and redirects to `/` to keep the password out of browser history.
- `POST /login` / `POST /logout` — Creates or clears the signed session cookie.
- `GET /api/stats` — Authenticated JSON endpoint returning aggregated stats (`?refresh=1` bypasses the 5-minute cache).

## KV Metadata Schema
Each key `inst:<InstanceId>` stores an empty value and compact JSON metadata (well under Cloudflare KV's 1024-byte limit):
- Core: `v` (version), `o` (OS), `d` (distro), `a` (arch), `t` (target(s)), `c` (country), `lastSeen`, `firstSeen`, `pings`
- Optional extended signals: `rm` (runMode), `ps` (PowerShell version), `as` (assets), `ft` (features), `pm` (providerMode), `fp` (favProvider), `ig` (integrations), `dm` (deliveryMode), `lg` (primaryLang), `rs` (ratingSources), `pb` (parallelBucket), `fs` (firstSeenMonth)

## Prerequisites
- A free [Cloudflare](https://dash.cloudflare.com/) account.
- The Cloudflare `wrangler` CLI (or you can use the Cloudflare Web Dashboard directly).

---

## Setup Instructions (Web Dashboard)

If you do not want to use the CLI, you can set this up entirely from your browser:

1. **Create a KV Namespace (Optional but recommended for tracking instances):**
   - In the Cloudflare Dashboard, go to **Workers & Pages** -> **KV**.
   - Click **Create a namespace**, name it something like `POSTERIZARR_TELEMETRY`.

2. **Create the Worker:**
   - Go to **Workers & Pages** -> **Overview**.
   - Click **Create application** -> **Create Worker**.
   - Name your worker (e.g., `posterizarr-telemetry`) and click **Deploy**.

3. **Add the Code:**
   - Click **Edit Code** on your newly created worker.
   - Copy the entire contents of `worker.js` and paste it into the editor, replacing the default code.
   - Click **Save and Deploy**.

4. **Bind the KV Namespace:**
   - Go back to your worker's **Settings** tab.
   - Navigate to **Variables** -> **KV Namespace Bindings**.
   - Click **Add binding**.
   - Variable name: `TELEMETRY_KV`.
   - KV namespace: Select the `POSTERIZARR_TELEMETRY` namespace you created in step 1.
   - Click **Deploy**.

5. **Protect the dashboard:**
    - In the Worker's **Settings** tab, open **Variables** -> **Secrets**.
    - Add a non-empty secret named `DASHBOARD_PASSWORD` and deploy the change.
    - Dashboard requests are disabled (`503`) until this secret is set. Open the Worker URL and sign in via the login form (or use `?pass=YOUR_PASSWORD`, which redirects to `/` after setting a session cookie).

6. **Configure the telemetry endpoint:**
    - Posterizarr currently posts telemetry to
       `https://telemetry.posterizarr-stats.workers.dev/` from
       `modules/functions/Notifications.ps1`.
    - If you deploy your own Worker, change that endpoint in your Posterizarr fork
       to the deployed Worker URL. Do not put the dashboard password in this URL.

---

## Setup Instructions (Wrangler CLI)

If you prefer using the command line:

1. Install wrangler: `npm install -g wrangler`
2. Login to Cloudflare: `wrangler login`
3. Create a KV namespace: `wrangler kv:namespace create "TELEMETRY_KV"`
4. Create a `wrangler.toml` file in this directory with the following contents (replace the `id` with the ID outputted by the command above):
   ```toml
   name = "posterizarr-telemetry"
   main = "worker.js"
   compatibility_date = "2024-03-01"

   [[kv_namespaces]]
   binding = "TELEMETRY_KV"
   id = "YOUR_KV_NAMESPACE_ID"
   ```
5. Add a non-empty `DASHBOARD_PASSWORD` secret: `wrangler secret put DASHBOARD_PASSWORD`.
6. Deploy: `wrangler deploy`
7. If using this Worker with your own Posterizarr fork, update the POST endpoint
   in `modules/functions/Notifications.ps1` to the deployed Worker URL.
