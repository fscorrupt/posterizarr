# Telemetry & Privacy

<div class="pz-telemetry-hero">
  <p class="pz-kicker">OPTIONAL · AGGREGATED · OPT-OUT</p>
  <h2>Small signals, no media details.</h2>
  <p>Telemetry helps guide development across operating systems and media servers. It is not required for Posterizarr to work, and you can turn it off at any time.</p>
</div>

## What Posterizarr sends

When telemetry is enabled, Posterizarr sends a small JSON request containing strictly anonymous environment and feature flags:

| Field | Example | Why it is used |
|---|---|---|
| Installation ID | Random UUID | Counts one installation once and updates its latest record. Stored locally in `database/telemetry.state.json` (automatically migrated from `Cache/telemetry.cache.json`). |
| App version | `4.0.7` | Shows which versions are in use. |
| Operating system | `Windows`, `Linux`, `macOS`, or `Docker` | Identifies the operating system or container runtime. |
| Linux distribution | `alpine`, `debian`, `ubuntu`, or `NotApplicable` | Helps prioritize Linux distribution support. In a container, this is the container image distribution. |
| Architecture | `x64`, `arm64`, or another runtime architecture label | Helps identify CPU architecture support, including ARM devices. |
| Media-server target | `Plex`, `Jellyfin`, `Emby`, `Silo`, `Plex+Jellyfin`, or `NotConfigured` | Shows which media-server integrations are enabled (including multi-server setups). |
| Run mode | `webui`, `headless`, or `cli` | Shows whether Posterizarr runs with the Web UI enabled or headless/CLI. |
| PowerShell version | `7.6` | Helps ensure runtime compatibility before bumping minimum PowerShell requirements. |
| Enabled asset types | `posters+seasons+backgrounds+titlecards` or `none` | Shows which artwork pipelines are actively used. |
| Enabled feature flags | `logo+overlay+resoverlay+dynoverlay+dynbackdrop+animetafill+uischeduler+plexcleanup+liboverrides+webuiauth+rawonly+origtitle+autoupdate` or `none` | Measures adoption of core features, modules, and UI Basic Auth without sending settings values, library names, or templates. |
| Delivery workflow | `upload+folders`, `upload`, `folders`, or `flat` | Shows whether Posterizarr uploads directly to media servers, prepares asset folders (e.g. for Kometa), or both. |
| Primary poster language | `xx` (textless), `en`, `de`, `fr`, …, or `other` | Only the first entry of `PreferredLanguageOrder`, guiding textless/font and i18n priorities. |
| Dynamic overlay rating sources | `imdb+tmdb+tomatoes` or `none` | Sent only when Dynamic Overlays is enabled; shows which rating sources are used (never API keys). |
| Parallel jobs bucket | `1`, `2-4`, `5-8`, or `9+` | Coarse concurrency bucket to help optimize CPU/RAM behavior across NAS vs. server hardware. |
| Provider mode & favorite | `Simple` / `Advanced`, `tmdb` / `tvdb` / `fanart` / `plex` | Guides provider priority improvements. |
| Integrations (boolean flags) | `discord+apprise+uptimekuma+agregarr` or `none` | Shows which notification/trigger integrations are enabled (never URLs, webhooks, or API keys). |
| First-seen month | `2026-04` | Year-month when the local state file was created, helping distinguish new vs. long-term installations. |

The Worker derives a two-letter country code from Cloudflare request metadata;
the client does not send a country, IP address, or location. For each random
installation ID, Cloudflare KV stores the latest normalized fields, `firstSeen`,
`lastSeen`, and a `pings` counter. Repeated pings update that same record rather
than adding another installation.

The installation ID is pseudonymous, not a credential: it does not encode your
identity, but it does let the Worker recognize the same installation between
updates.

## What is not stored by the Worker

- IP addresses, filenames, library names, titles, artwork, or playback history.
- Media-server URLs, hostnames, tokens, API keys, webhook URLs, or notification targets.
- User accounts or personal profiles.

Cloudflare processes the network request and provides the country code to the
Worker. The Worker stores the country code, not the raw IP address. In-memory
burst protection against misconfigured crash-looping containers uses a salted
hash only inside short-lived Worker isolate memory and never writes IPs or hashes
to KV.

## When it runs

Telemetry is enabled by default. Posterizarr sends a ping when any of the
reported fields changes, or once every **14 days** as a periodic heartbeat so
active installations remain distinguishable from abandoned ones.
If `database/telemetry.state.json` cannot be created or written (for example on
a read-only or broken mount), Posterizarr skips sending telemetry so broken
containers do not generate duplicate IDs.
It does not send a ping for each artwork item or every scheduled run. Failed
requests time out quickly and do not stop artwork generation.

## Turn telemetry off

In the Web UI, open **Configuration > System > System Settings**, turn off
**Telemetry**, and save. If editing `config.json` directly, set:

```json
{
  "PrerequisitePart": {
    "telemetry": "false"
  }
}
```

Disabling telemetry stops future pings. It does not automatically delete the
installation's existing aggregate record from the Worker KV store.

## Private analytics dashboard

The Worker dashboard aggregates unique installations with activity window filters
(`All time`, `90d`, `30d`, `7d`), weekly activity & adoption trends, feature
adoption charts, interactive cross-filtering, and CSV export. Configure a
non-empty `DASHBOARD_PASSWORD` Worker secret before exposing the dashboard.
Signing in via the login form (or `?pass=` which immediately redirects to `/`)
sets an `HttpOnly` signed session cookie so passwords do not remain in the URL.
Deployment and KV setup are documented in the
[telemetry Worker README](https://github.com/fscorrupt/posterizarr/blob/main/telemetry-worker/README.md).
