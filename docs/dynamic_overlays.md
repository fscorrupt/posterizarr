# Dynamic Overlays (Replaces Kometa Overlays)

**Posterizarr's faster, native in-memory replacement for Kometa Overlays.**
It uses a Pillow (`PIL`) compositor, imports Kometa-style YAML or Community Gallery bundles directly, and runs inside the same container and Web UI as your artwork pipeline — no separate Kometa container required.

!!! tip "Just getting started? Need deep YAML or dataset specs?"
    - **First time?** Follow the **[5-Minute Quickstart](quickstart.md)** to go from a fresh install to your first live overlaid poster in minutes.
    - **Deep dive?** See **[Dynamic Overlays Reference](dynamic_overlays_reference.md)** for Overlay Bundles, Kometa YAML imports, Local IMDb Dataset, SIMKL/MAL anime ratings, OMDb guards, flag styles, cache internals, and security architecture.

---

## Overview

Kometa (formerly Plex Meta Manager) is a separate Plex-only application. Posterizarr's **Dynamic Overlays** completely replaces **Kometa Overlays** for supported overlay rules — faster, all-in-one, and without an extra container or competing upload schedules:

1. **Faster In-Memory Compositing (Clean Assets Preserved):**
   Clean posters, seasons, backgrounds, and titlecards stored in `/assets` remain **100% untouched and clean on disk**. Compositing happens directly in RAM via Pillow (`PIL`) before pushing to the media server API — avoiding intermediate disk re-renders or extra container overhead. *(Dynamic Overlays requires an existing clean base file in `/assets` for each item; items without a local base file are skipped.)*
2. **True Multi-Media Server Support:**
   Pushes overlaid artwork directly to **Plex**, **Jellyfin**, and **Emby** via their respective REST APIs (Kometa only supports Plex). See [Jellyfin / Emby Box Sets](dynamic_overlays_reference.md#jellyfin-emby-box-sets) for box-set discovery details.
3. **Change-Detection Fingerprint Cache & Local IMDb Lookups:**
   Tracks clean artwork, metadata, overlay recipes, and verified artwork identity in SQLite to skip unchanged items instead of re-processing entire libraries. Paired with the optional **Local IMDb Dataset**, IMDb rating lookups run locally without slow per-item API calls.
4. **Coordinated All-in-One Scheduling & Cleanup:**
   Because artwork generation, Dynamic Overlays, real-time webhooks, and **[Plex Image Cleanup](plex_image_cleanup.md)** (which replaces ImageMaid) live in one Web UI and scheduler, jobs never overwrite each other's uploads.
5. **Predictable File Layout:**
   Configurations, downloaded defaults, and custom overlay assets are stored under `Overlayfiles/dynamic_overlays/` in the writable application data directory (`/config/Overlayfiles/dynamic_overlays/` in Docker).

---

## Quick Start From the Web UI

The general first-run wizard includes an optional **Dynamic Overlays** step. If enabled there, Posterizarr saves Dynamic Overlays as enabled with **Dry Run** on, then opens the dedicated Setup Wizard after initial setup finishes. Leave it off if you prefer to configure overlays later from **Builders**.

![Dynamic Overlays workspace with Configure, Design, and Apply & Maintain areas](images/10-dynamic-overlays.png)

*Expand **Builders** and choose **Dynamic Overlays** in the sidebar to reach setup, configuration, preview, synchronization, and cache tools.*

![Dynamic Overlays Setup Wizard at Choose your setup](images/42-dynamic-overlays-setup-wizard.png)

*Choose **Setup Wizard** at the top of Dynamic Overlays. If the feature is off, **Turn On & Launch Setup Wizard** enables it and opens the guide.*

The four steps are:

| Step | What it covers | What happens |
|---|---|---|
| **How It Works** | Clean source artwork, in-memory compositing, supported servers, and turning overlays off later. | Information only. |
| **Choose your setup** | **Recommended Presets**, **Import Existing Files**, or **Community Gallery**. Presets cover movie ratings/runtime/age/resolution, show status/network, titlecard runtime/resolution, and background ratings. Import accepts multiple `.yml` / `.yaml` files such as `config.yml` and `overlays_movies.yml`. **Community Gallery** lets you preview and map sanitized community bundles directly to your libraries. | **Apply Presets** changes the overlay configuration immediately. Selecting or dropping YAML uploads those files immediately, extracts recognized API keys, and may translate `config.yml` into the visual configuration. **Community Gallery** opens the safe Library-Mapping preview dialog in **Dry Run**. None of these actions upload artwork. |
| **Customize** | Drag-and-drop placement, grid/alignment guides, sliders, and artwork formats. | Guidance only; edit and save layouts in **Visual Badges** or **Live Preview**. |
| **Send to Server** | **Changes Only** versus Full Sync and scheduled updates. | Guidance only. **Finish & Open Live Preview** closes the guide and opens the preview; it does not run a sync. |

You can reopen the guide from **Setup Wizard** at any time.

!!! warning "Preset and import actions take effect immediately"
    Do not click **Apply Presets** or upload YAML just to inspect the wizard.
    Presets update overlay rules immediately; YAML imports write files and may
    save API keys found in the YAML (creating `.bak` backups of overwritten
    files). Neither action uploads artwork — keep **Dry Run** enabled while
    testing.

After the wizard, use this safe setup path:

1. Keep **Dry Run** enabled. Confirm the **Master Switch** and which libraries
   and artwork formats are in scope before syncing.
2. In **Libraries & Rules** (and **Config & YAML Files**), review imported rules
   and fetch any required templates, fonts, or images via readiness checks.
3. Open **Visual Badges** or **Live Preview**, choose your library and format,
   and adjust badge styles or placement. Click **Save Layout** to persist
   changes (previewing alone does not upload artwork).
4. Run a dry-run sync under **Sync & Maintenance > Synchronize** and inspect
   the rendered results right inside **Dry-Run Previews** (and `DynamicOverlaysSync.log`)
   before pushing anything to your media server.
5. Test on a single item first with **Targeted Reapply** (make sure you have
   generated clean base artwork via **Run Modes > Normal Run** or **Manual Asset**
   first) rather than a full library. Only turn **Dry Run** off under **Media
   Changes** once previews and logs look right.

![Dynamic Overlays Live Preview](images/21-overlay-live-preview.png)

*Use **Live Preview** to inspect sample artwork, check asset title/border reservation guides, and drag badges into place.*

!!! warning "Replaces Kometa Overlays — not Kometa Collections or Metadata builders"
    Importing a syntactically valid Kometa configuration replaces Kometa's overlay
    workflow for supported rules, but Posterizarr does not implement Kometa's
    collection builders or metadata operations and does not start Kometa. Review
    imported rules and readiness before applying them (if you still use Kometa
    for Collections, see [Optional Kometa Compatibility](kometaintegration.md)).

---

## Supported Overlay Types

| Overlay Type | Target Level | Source Metadata | Description |
|---|---|---|---|
| **Resolution / Quality Banner** | Movie Posters, Show/Season Posters & Titlecards | Stream video resolution, HDR/Dolby Vision (`4K`, `1080p`, `720p`, `576p`, `480p`) | Portrait top ribbon banner or corner badge styles with configurable tier filtering (e.g., `4K` only) and HDR/DV variants. |
| **Audience Rating** | Movies & Shows | Audience / critic score (IMDb, TMDb, Rotten Tomatoes, Trakt, Metacritic, Letterboxd, SIMKL, MAL) | Color-tiered badge (High ≥ 6.5, Mid 4.5–6.4, Low < 4.5) or multi-provider score pills. |
| **Series Status** | Shows | Series status (`Airing`, `Returning`, `Ended`, `Canceled`) | Optical centered status banner with status colors (`Colus-Regular.ttf`). |
| **Runtime** | Movies & Titlecards | Stream duration (`RunTimeTicks` / `duration`) | Clean duration badge (e.g. `124 min`, `24 min`). |
| **Audio Languages** | Movies & Titlecards (plus optional Show/Season) | Audio streams present in media item | Square badges or flags (`round`, `square`, `half`) with uncapped flag limits (`>= 1`), bundled regional flags (`ca`, `ca-valencia`, `eu`, `gl`), and custom flag overrides in `assets/flag/custom/`. |
| **Subtitle Languages** | Movies & Titlecards | Subtitle streams reported by the media server | Reuses audio-language flag images with independent placement and language selection. |
| **Aspect Ratio** | Movies & Titlecards | Video display aspect ratio, or video width/height fallback | Kometa aspect badges such as `1.78` and `2.35`; unknown ratios receive no badge. |
| **Audio Codec** | Movies & Titlecards; Shows & Seasons with aggregation | Audio codec, stream profile, track title, filename | Dolby Atmos, TrueHD, DTS-HD MA, DTS:X, AAC, and other codec badges. |
| **Video Source** | Movies & Titlecards | Media filename/path | WEB-DL/WEBRip, Blu-ray, Remux, HDTV, DVD, and similar source labels. |
| **Studio Logos** | Movies & Shows | Studio metadata reported by the media server | Studio branding using `default: studio`. |
| **Streaming Services** | Movies & Shows; optionally Seasons & Titlecards | Regional TMDb / JustWatch availability | Subscription/availability service logos, separate from studios and networks. |
| **Anime Filler Tag** | Anime Episodes | `anime_overlays.yml` episode regex match | "Canon" (Green), "Filler" (Red), or "Mixed" (Orange) badge via **AniMetaFill**. |
| **Network Logos** | Seasons | Studio / TV Network | Official network logo (e.g., Netflix, HBO, Disney+, Apple TV+). |
| **Common Sense Media** | Movies | Common Sense Media age rating | Age rating badge (e.g., `10+`, `14+`, `18+`). |
| **Award / Chart Ribbon** | Movies & Shows | IMDb Charts, Kometa IMDb-Awards, and MDBList lists (`default: ribbon`) | Corner ribbons (`IMDb Top 250`, `Oscars`, `Emmys`, `Golden Globes`, `Rotten Tomatoes`, `Metacritic`, etc.) in `yellow`, `red`, `black`, or `gray` styles. |
| **Media Stinger** | Movies | TMDb keywords (`aftercreditsstinger`, `duringcreditsstinger`) via `default: mediastinger` | Post-/mid-credits scene indicator badge with configurable backdrop color and size. |
| **Custom PNG Images** | Any Library (Movies, Shows, Seasons, Titlecards, Backdrops) | Custom uploaded PNG/JPG/WebP or **Overlay Builder** PNGs | One-click per-library corner badge or full-poster frame via **+ Add Overlay > Custom PNG Image** without writing YAML. |

!!! note "Spoiler-blurred Title Cards"
    When `TitleCardOverlayPart.EnableSpoilerBlur` and `SpoilerBlurSkipDynamicOverlays` (default `true`) are enabled, Dynamic Overlays skips rendering overlay badges onto Title Cards for shows carrying a matching Spoiler Blur Plex **Label** or Jellyfin/Emby **Tag** while still syncing the clean blurred artwork to your media server (and automatically restores overlay badges once the tag is removed and the TitleCard is rebuilt unblurred). Show, season, and backdrop overlays for those series continue syncing normally.

---

## Web UI Features

Navigate to **Builders > Dynamic Overlays** in the Posterizarr Web UI:

### Sync & Maintenance Views

| View | Contents | Direct Link |
|---|---|---|
| **Synchronize** | Sync controls, automatic application to new media, Targeted Reapply, sync log | `/dynamic-overlays?tab=sync` |
| **Media Changes** | Metadata monitoring, detected changes, intervals, Dry Run | `/dynamic-overlays?tab=media-changes` |
| **Overlay Cache** | Cache statistics, browser, cleanup, recently updated artwork | `/dynamic-overlays?tab=overlay-cache` |
| **Ratings Cache** | Ratings cache, refresh controls, Local IMDb Dataset | `/dynamic-overlays?tab=ratings-cache` |

The selected view is retained in the URL and local preference. The legacy
`tab=cache` link opens Overlay Cache, and `tab=episode-titles` redirects to the
standalone **Asset Management > Asset Title Review** view (`/asset-title-review`).
Changing views does not stop running jobs.

![Dynamic Overlays Synchronize view with separate maintenance tabs](images/22-overlay-sync-cache.png)

*The Synchronize view contains sync controls, automatic application to new
media, Targeted Reapply, and the sync log.*

### Background Change Detection & Dry Run

![Media Changes view showing background checks, interval, and Dry Run](images/44-overlay-media-changes.png)

*Open **Sync & Maintenance > Media Changes** for Background Checking, its check
interval, Automatic Overlay Resync, and Dry Run. Title-change monitoring has its
own standalone page and settings under **Asset Management > Asset Title Review**
(`/asset-title-review`).*

- **Background Checking** controls whether media metadata is periodically checked for changes; it is enabled by default and checks hourly.
- **Automatic Overlay Resync** controls whether detected changes start the overlay render pipeline.
- **Dry Run** is enabled by default. Syncs still evaluate rules and render changed artwork into **Synchronize > Dry-Run Previews** (without writing into `/assets`), and never upload artwork to a media server or mark it synced in the cache.
- Turn off **Background Checking** as well to stop periodic change scans entirely.
- The **Master Switch** is the hard stop: when disabled, background detection and overlay sync processing do not run. Switching it off also stops the detector and cancels active sync work before any subsequent upload.

#### Recreate Artwork When Titles Change (Asset Title Review)

**Asset Management > Asset Title Review** (`/asset-title-review`) is a standalone
feature that works even when Dynamic Overlays is off, with its own check
interval, Dry Run switch, and standalone **Upload to media server** toggle
(enabled by default; disable for asset-folder-only / Kometa workflows). When
Dynamic Overlays is enabled, recreated artwork is automatically passed through
targeted overlay sync before upload. Read the full **[Asset Title Review
guide](asset_title_review.md)**.

### Target Language Upgrade Actions (Optional, Per Library)

Under **Change Detection**, I added optional **Target Language Upgrade Actions**
(disabled by default). For each library you enable, configure one or more
target ISO audio language codes (for example `de` — aliases such as `ger`,
`deu`, `de-DE`, and `German` are normalized automatically) and independently
enable any combination of:

- **Notification:** Sends a single grouped Discord or Apprise notification per
  sync run when a previously scanned item gains a target audio language.
- **Label / Tag:** Applies a customizable label/tag (default `Updated-{LANG}`)
  on Plex, Jellyfin, and Emby so you can build Smart Collections for recently
  upgraded titles. An optional expiry (days, `0` = never) removes the label
  automatically during later syncs or via **Clean Up Expired Labels**.
- **Bump DateCreated (Jellyfin / Emby only):** Opt-in REST API update that sets
  `DateCreated` to the current UTC timestamp so upgraded items reappear under
  *Recently Added*. (Skipped on Plex because the Plex HTTP API does not expose
  write access to `addedAt`.)

Upgrades are tracked in `database/overlay_cache.db` (deduplicated per server,
item, and target language), and the card includes a collapsible activity drawer
showing recent upgrades and active expiring labels.

### Silo Live Badge Integration (Collision Detection, Preview & Bundles)

When Silo is configured as the primary server (`UseSilo`) or enabled as an
additional Dynamic Overlays target (`additional_servers`), Posterizarr queries
`GET /api/v2/settings/overlay-config` to inspect Silo's globally enabled live
badges (`top-left`, `bottom-left`, `bottom-right`, `left-edge`, `right-edge`):

- **Collision Detection:** Highlights duplicate badge types (such as
  `resolution`, `hdr`, `rating_imdb`, `rating_rt_audience`, or `show_status`)
  and zone overlaps right above the Dynamic Overlays preview stage.
- **Preview Reference Toggle:** Use the **Silo live badges** checkbox next to
  **Asset boundaries** to show/hide Silo's live badges as a dashed reference
  layer inside the preview canvas (icons are served via the validated
  same-origin proxy `/api/dynamic-overlays/silo-overlay-image/{ref}`).
- **Custom Badge Importer (`/dynamic-overlays?tab=importer`):** When Silo is
  active, you can preview and download Silo's custom badge icons directly into
  `Overlayfiles/dynamic_overlays/images/silo/` via
  `POST /api/dynamic-overlays/silo-overlays/import-badges`.
- **Blueprint / Bundle Export & Import:** Exporting an overlay bundle while
  Silo is active automatically embeds `silo_overlays` and its referenced badge
  images. During import, an explicit opt-in checkbox warns that applying the
  included Silo settings overwrites the destination server's global Silo
  overlay configuration via `PUT /api/v2/admin/settings/{key}` and
  `POST /api/v2/admin/overlay-images`.
- **Silo Style Preset & Icon Mapping (`silo_icon_map`):** In the **Visual
  Badges** toolbar, **Silo Style Preset** applies a Silo-inspired layout to the
  currently selected library as standard, draggable Visual Badges (no parallel
  edge-band layer, so badges never double-render). Clicking **Import from Silo**
  downloads Silo's `valueImages` and rating icons into
  `Overlayfiles/dynamic_overlays/silo_overlay_images/` and saves `silo_icon_map`
  so standard `resolution` (including combined HDR/DV keys like
  `2160p DV HDR10+`) and `audio_codec` badges reuse those PNG/WebP files while
  staying fully editable and draggable in **Live Preview**.

### Overlay Cache & Ratings Cache

![Separate Overlay Cache view with cache statistics and recently updated artwork](images/46-overlay-cache.png)

*Open **Sync & Maintenance > Overlay Cache** to inspect cache statistics,
**Browse Cache**, and recently updated artwork. For offline IMDb scoring and
episode/season mapping, see [Local IMDb Dataset](dynamic_overlays_reference.md#local-imdb-dataset).*

---

## Advanced Topics & Reference

Everything beyond everyday setup lives in **[Dynamic Overlays Reference](dynamic_overlays_reference.md)**:

- [Share a Complete Overlay Bundle](dynamic_overlays_reference.md#share-a-complete-overlay-bundle) — portable ZIP export/import across servers and libraries
- [Importing an Existing Configuration](dynamic_overlays_reference.md#importing-an-existing-configuration) & [Folder Layout](dynamic_overlays_reference.md#folder-layout)
- [Provider Ratings and Score Layout](dynamic_overlays_reference.md#provider-ratings-and-score-layout), [SIMKL Catalog Ratings](dynamic_overlays_reference.md#simkl-catalog-ratings), [Local IMDb Dataset](dynamic_overlays_reference.md#local-imdb-dataset), and [Anime Season Ratings](dynamic_overlays_reference.md#anime-season-ratings)
- [OMDb Run Protection](dynamic_overlays_reference.md#omdb-run-protection) & [Automatic Retry Schedule](dynamic_overlays_reference.md#automatic-retry-schedule)
- [Rule Artwork Targets](dynamic_overlays_reference.md#rule-artwork-targets), [Episode Ratings](dynamic_overlays_reference.md#episode-ratings), [Language Priority and Parent Video Formats](dynamic_overlays_reference.md#language-priority-and-parent-video-formats), and [Jellyfin / Emby Box Sets](dynamic_overlays_reference.md#jellyfin-emby-box-sets)
- [Resolution Tier and Variant Filtering](dynamic_overlays_reference.md#resolution-tier-and-variant-filtering) & [External Builders for Ribbons and MediaStinger](dynamic_overlays_reference.md#external-builders-for-ribbons-and-mediastinger)
- [Live Preview, Template Variables, and Flag Styles](dynamic_overlays_reference.md#live-preview-template-variables-and-flag-styles) & [Detailed Web UI Controls & Technical Notes](dynamic_overlays_reference.md#detailed-web-ui-controls-technical-notes)
- [Security Architecture](dynamic_overlays_reference.md#security-architecture)

---

## Open Source Attribution & License

The coordinate placement and text/backdrop rendering algorithms in [`webui/backend/overlay_engine.py`](https://github.com/fscorrupt/posterizarr/blob/main/webui/backend/overlay_engine.py) are adapted from [Kometa's `modules/overlay.py`](https://github.com/Kometa-Team/Kometa/blob/master/modules/overlay.py), by **meisnate12** and the Kometa team, under the **MIT License**. See the complete source map in [Kometa Compatibility and Attribution](dynamic_overlays_reference.md#kometa-compatibility-and-attribution).

```text
MIT License
Copyright (c) 2026 meisnate12
```
