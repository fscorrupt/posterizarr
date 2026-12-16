# What Posterizarr Can Do

<div class="pz-capabilities-intro">
	<p class="pz-kicker">A COMPLETE ALL-IN-ONE ARTWORK WORKFLOW</p>
	<p class="pz-capabilities-lead">Set the look you want for each artwork type. Posterizarr generates your artwork, composites native Dynamic Overlays in memory, and cleans up old Plex uploads — replacing Kometa Overlays and ImageMaid faster in a single app.</p>
</div>

<figure class="pz-capabilities-banner">
	<img src="images/posterizarr_banner.jpg" alt="Posterizarr artwork for movies, shows, seasons, collections, titlecards, and backgrounds">
	<figcaption>Examples of artwork created or managed with Posterizarr.</figcaption>
</figure>

Everyday setup and operation happen in the Web UI. Choose the media server and
libraries, set the artwork style you want, and use the UI to test, run, review,
and automate. **You do not need a command line for everyday use.**

## Set up the artwork style once

Choose how posters, season posters, backgrounds, and titlecards should look.
Posterizarr applies your provider order, language preferences, image-quality
rules, text, logos, borders, and templates to the asset types you enable. You
can tune each type or library independently, reuse local assets, and choose a
Blueprint when you want a ready-made setup.

<div class="pz-capability-gallery pz-capability-gallery--posters" markdown="1">
<figure><img src="images/artwork/native-movie-poster.jpg" alt="Movie poster example from the Posterizarr artwork collection"><figcaption>Movie poster</figcaption></figure>
<figure><img src="images/artwork/native-show-poster.jpg" alt="Show poster example from the Posterizarr artwork collection"><figcaption>Show poster</figcaption></figure>
<figure><img src="images/artwork/native-season-poster.jpg" alt="Season poster example from the Posterizarr artwork collection"><figcaption>Season poster</figcaption></figure>
</div>

[Explore the artwork showcase](showcase.md) ·
[Configure artwork preferences](configuration.md) ·
[Browse Blueprints and recipes](blueprints.md)

## Add Dynamic Overlays on top (Replaces Kometa Overlays)

The native Dynamic Overlays builder completely replaces **Kometa Overlays** for supported metadata badges on posters,
season artwork, titlecards, and backgrounds — and runs faster inside the same Web UI. Set rules per library and artwork
type, arrange badges in the visual editor, and preview or Dry Run before
uploading. Overlay compositing happens in memory with Pillow (`PIL`), assisted by a SQLite change-detection fingerprint cache that skips unchanged items, so clean source artwork stays
unchanged on disk. Separate Kometa Overlays or ImageMaid containers are not required.

![Dynamic Overlays editor with Configure, Design, and Apply & Maintain areas](images/10-dynamic-overlays.png)

*Navigate to **Builders > Dynamic Overlays** in the sidebar to configure rules, preview badges, or run a sync.*

[Open the Dynamic Overlays guide](dynamic_overlays.md) ·
[Browse the artwork gallery](showcase.md) ·
[Read about optional Kometa compatibility](kometaintegration.md)

## Keep IMDb Lookups Local

Import IMDb's official ratings, episode, and title dumps into a local database.
Posterizarr can fill missing IMDb ratings from that index, match episodes
conservatively, and let you correct episode IDs or season numbering locally.
Successful local lookups avoid per-item provider requests; other sources and
unresolved items can still need external providers.

![Ratings Cache & Refresh with Local IMDb Dataset and provider/status filters](images/ui-ratings-cache-imdb.png)

*Navigate to **Builders > Dynamic Overlays > Sync & Maintenance > Ratings Cache**, then choose **Browse Ratings** to open **Ratings Cache & Refresh**, manage the local IMDb dataset, and filter cached provider scores.*

[Set up the local IMDb dataset](dynamic_overlays_reference.md#local-imdb-dataset).
The datasets are optional, require disk space for indexing, and are licensed by
IMDb for non-commercial use only.

## Manage and automate from the Web UI

Use the dashboard to monitor runs, the Action Center to review assets, and
Testing Mode to check sample output before changing a live library. The Web UI
also includes manual asset creation, backups and restores, logs, scheduled
runs, and supported Tautulli or Sonarr/Radarr webhooks.

![Posterizarr dashboard and main navigation](images/01-dashboard-overview.png)

*Navigate to **Dashboard** in the sidebar to check status, schedules, configuration, recent assets, and logs.*

[See all Run Modes](modes.md) · [Review assets in Action Center](action_center.md) ·
[Set up your first run](getting_started.md)

![Run Modes page showing quick actions and manual asset controls](images/02-run-modes.png)

*Navigate to **Run Modes** to test, run, back up, restore, sync, or create one asset manually.*

## Configure each artwork type

The Web UI groups settings by purpose instead of presenting one giant form:
system, providers, media servers, global visuals, posters, seasons, backgrounds,
title cards, and collections. Search by setting name or value, open a settings
card for its controls, then save changes in the UI.

![Configuration page with Media Servers selected](images/06-configuration-media-servers.png)

*Navigate to **Configuration** and choose a settings group; use the search field to find a specific option.*

[Open the configuration guide](configuration.md)

## Use your preferred media server

Posterizarr supports Plex, Jellyfin, and Emby for its main artwork workflows.
Silo support is **experimental** and does not yet have full feature parity.
Optional plugins and integrations extend how local assets or server events are
handled. Select only the workflows you use; Kometa, Agregarr, and the media
server plugins are optional.

[Jellyfin Plugin](jellyfin_plugin.md) · [Emby Plugin](emby_plugin.md) ·
[Agregarr Integration](agregarrintegration.md)

## More useful tools

- **Choose artwork sources and quality:** provider priority, language order,
	minimum image sizes, automatic resizing, and handling for multiple media
	versions.
- **Shape each asset type:** text, logos, borders, gradients, RTL fonts,
	title-card fallbacks, and title line-break rules.
- **Reuse local work:** manual asset preference, Season/Episode templates, and
	existing assets instead of downloading a new source.
- **Protect and maintain libraries:** exclusions, `skip_posterizarr` tags,
	change detection, **Asset Title Review** for renamed titles, backups/restores,
	and optional cleanup of obsolete assets (including scheduled **[Plex Image Cleanup](plex_image_cleanup.md)**).
- **Review and diagnose:** Action Center, Insights analytics with a read-only
	**System Database Browser**, searchable logs, sanitized one-click
	**Support Bundles**, redesigned **About** page with inline changelogs and
	post-update **"What's New"** notes, and notifications through Discord, Apprise,
	or Uptime Kuma.
- **Automate and integrate:** schedules, **AniMetaFill** anime classification,
	Tautulli and Sonarr/Radarr webhooks, Plex sync, opt-in **External Provider APIs**,
	and optional Agregarr, Jellyfin/Emby plugins, or Kometa workflows.

## Full feature reference

<details markdown="1">
<summary>Show the full capability list</summary>


| **Feature**                              | **Description**                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Native Dynamic Overlays (Replaces Kometa Overlays)** | - Faster, native replacement for **Kometa Overlays**: preview and render supported metadata-driven badges for posters, season artwork, titlecards, and backgrounds in memory with SQLite fingerprint caching.<br>- Upload directly to **Plex, Jellyfin, or Emby** while preserving clean source artwork.<br>- Use per-library rules, visual controls, readiness checks, Dry Run, targeted sync, and cache inspection. See the **[Dynamic Overlays Guide](dynamic_overlays.md)**. |
| **Direct Upload to Media Servers**       | - Posterizarr uploads generated artwork directly to **Plex**, **Jellyfin**, and **Emby**. No separate artwork or overlay application is required for supported native workflows. |
| **Upload Existing Assets**               | - Configure whether to **upload pre-existing assets** to Plex, Jellyfin, or Emby, saving time by skipping redundant uploads for libraries with complete artwork.                                                                                                                                                                                                                                                                               |
| **Backup Functionality**                 | - Downloads artwork from **Plex** to a configured **backup share**, using an organized library/title layout for local storage and restore workflows. |
| **Manual Asset Path (Local Assets)**     | - **Local Asset Preference**: Prioritizes assets from a **manual asset path** if present. Skips download if local assets are available.<br>- **Path Configuration**: Specify the folder structure in the configuration, saving time and bandwidth by using pre-existing images.                                                                                                                                                                |
| **Resizing**                             | - Automatically resizes all **poster images** to **2000x3000** for optimized media server use.                                                                                                                                                                                                                                                                                                                                                 |
| **Preferred Language Selection**         | - Configure **language preferences** for media metadata, supporting multi-language ordering.<br> &nbsp; - **Season-specific language preferences** allow finer control over metadata for localized season information.                                                                                                                                                                                                                         |
| **Poster and Background Minimum Size**   | - Set minimum dimensions for **posters** (2000x3000) and **backgrounds/title cards** (3840x2160), ensuring only high-quality images are used.                                                                                                                                                                                                                                                                                                  |
| **Overlay Effects**                      | - Applies optional **overlays** to downloaded images:<br> &nbsp; - **Borders**: Adds polished framing.<br> &nbsp; - **Text**: Customizable title text.<br> &nbsp; - **Gradient Overlay**: Stylish gradient effect (custom options via **[gradient pack](https://raw.githubusercontent.com/fscorrupt/posterizarr/refs/heads/main/Overlayfiles/gradient_background_poster_overlays.zip)**).                                                                                                                                           |
| **Automatic Library Search**             | - Autonomously scans **Plex**, **Jellyfin**, or **Emby** server for libraries, simplifying setup.                                                                                                                                                                                                                                                                                                                                              |
| **Handling Multiple Versions**           | - Manages **multiple versions** of movies/shows (e.g., theatrical cuts, director’s cuts), ensuring complete coverage for all available versions.                                                                                                                                                                                                                                                                                               |
| **CSV Export**                           | - Generates a **CSV file** with queried movie/show data:<br> &nbsp; - **Plex**: `$ScriptRoot\logs\PlexLibexport.csv`<br> &nbsp; - **Other Media Servers (Jellyfin/Emby)**: `$ScriptRoot\logs\OtherMediaServerLibExport.csv`                                                                                                                                                                                                                    |
| **Logging Capabilities**                 | - Creates logs for **troubleshooting** and **analysis**:<br> &nbsp; - General script log: `$ScriptRoot\logs\Scriptlog.log`<br> &nbsp; - ImageMagick commands log: `$ScriptRoot\logs\ImageMagickCommands.log`<br> &nbsp; - Choices log: `ImageChoices.csv`                                                                                                                                                                                      |
| **Uptime-Kuma**                          | - Sends notifications to Uptime Kuma to monitor script activity for success and failure.                                                                                                                                                                                                                                                                                                                                                       |
| **Notifications**                        | - Sends notifications about script activity using **Apprise** or **Discord**.<br>- **Configuration**: See notification settings in the **[Configuration Guide](configuration.md#notification)**. |
| **Cross-Platform Compatibility**         | - Runs on **Linux**, **Docker**, and **Windows** (Plex, Jellyfin, and Emby compatible), ensuring versatile usage in various environments.                                                                                                                                                                                                                                                                                                      |
| **Poster/Background/TitleCard/Square Art Creation** | - Searches for high-quality artwork from **Fanart**, **TMDb**, **TVDb**, **Plex** (fallback: **IMDb**).<br>- Resizes to:<br> &nbsp; - **3840x2160** for backgrounds and title cards.<br> &nbsp; - **2000x3000** for posters.<br> &nbsp; - **2000x2000** for optional Square Art (1:1 for Plex 1.43+ `squareArts` & Kometa; `SquareArt = false` by default, supporting native Fanart/TVDB square art or 1:1 Backdrop/Poster crops with full ImageMagick overlays, borders, logos, and typography). |
| **Library Exclusions**                   | - Specify libraries to **exclude from processing** on Plex, Jellyfin, and Emby servers, helping to avoid unnecessary processing for selected content categories (e.g., YouTube, Audiobooks).                                                                                                                                                                                                                                                   |
| **Clearlogo Management**                 | - Browse libraries and search for clearlogos by title or ID (TMDB/TVDB) directly from the WebUI.<br>- Fetch clearlogos from Fanart, TMDB, or TVDB and seamlessly push them directly into the connected media server.                                                                                                                                                                                           |
| **Skip Items in Libraries**              | - Exclude items from processing by adding the **"skip_posterizarr"** label/tag to any item, preventing downloads and uploads for those items.                                                                                                                                                                                                                                                                                                  |
| **Manual Asset Template**              | - Place `SeasonTemplate.ext` or `EpisodeTemplate.ext` in your `ManualAssets/Show` directory, and the script will use this template file for all season and episode images during a posterizarr run.                                                                                                                                                                                                                                                                                                 |
| **Auto-Update Options**                  | - Supports **auto-update settings** for both Posterizarr and ImageMagick, keeping tools up to date with minimal manual intervention. (Not on Docker)                                                                                                                                                                                                                                                                                           |
| **Asset Cleanup**                        | - Automatic asset cleanup removes Posterizarr-created assets when corresponding media is deleted from the media server, ensuring storage efficiency.                                                                                                                                                                                                                                                                                           |
| **RTL (Right-to-Left) Font Support**     | - Supports **right-to-left (RTL) fonts** for media titles, making it more accessible for non-Latin-based languages such as Arabic or Hebrew.                                                                                                                                                                                                                                                                                                   |
| **New Line on Specific Symbols**         | - Automatically adds a **new line on specific symbols** (e.g., hyphen or colon) within text to enhance visual aesthetics on overlays.                                                                                                                                                                                                                                                                                                          |
| **Fallback Options for Title Cards**     | - Uses **background images as title cards** if title-specific artwork is unavailable.                                                                                                                                                                                                                                                                                                                                                          |
| **Tag-Driven Title Card Spoiler Blur**   | - Permanently blur episode title card backgrounds per show using Plex **Labels** or Jellyfin/Emby **Tags** (e.g. `blur_titlecards`, `spoilable`) without watched-state polling.<br>- Supports TitleCardMaker-compatible blur strength (`0x60` default), optional grayscale desaturation, optional episode title hiding, and automatic skipping of Dynamic Overlays on blurred title cards while keeping borders, overlays, and episode numbers sharp. |
| **Overlay Reset**                        | - Select a supported movie or TV library in the **Reset Posters** modal to reset all posters in that library to the media server default.                                                                                                                                                                                                                                                                                                                                                        |
| **Plex Collection Diff & Sync**          | - Visual diffing of local collection artwork (Assets/Collections/) against Plex server collections in real-time.<br>- Displays status badges (In Sync, Update Ready, Missing on Plex, No Local Asset).<br>- Allows interactive Local vs Server artwork inspection, 1-click single-collection push, and batch pushing.                                           |
| **Plex Asset Sync Scheduler**            | - Lightweight, pure Python background sync engine for Plex.<br>- Selectively push artwork (collections, posters, seasons, title cards, backgrounds) directly to Plex on a schedule without running full image generation scripts.<br>- Built-in SQLite change tracking prevents duplicate uploads.                                                                              |
| **AniMetaFill**                          | - Scans anime episodes for **Canon**, **Filler**, and **Mixed** status with provider matching and manual overrides.<br>- Supports toggleable overlay categories, per-show thresholds, and optional titlecard badges rendered through Dynamic Overlays. |
| **Asset Title Review**                   | - Standalone view under **Asset Management** (`/asset-title-review`) that works without enabling Dynamic Overlays.<br>- Compares existing text-enabled movies, shows, seasons, and episode titlecards against current media-server titles.<br>- Supports bulk dismissal (**Hide selected**), queued rebuilds, **Fast: Normal Run**, and optional automatic regeneration with configurable standalone direct upload vs. asset-folder-only mode (e.g. for Kometa), or automatic overlay re-sync when Dynamic Overlays is active. See **[Asset Title Review](asset_title_review.md)**. |
| **Plex Image Cleanup (Replaces ImageMaid)** | - Completely replaces standalone **ImageMaid** for unselected Plex metadata upload cleanup inside the same Web UI and coordinated scheduler.<br>- Scans Plex metadata directories on a schedule or on demand to locate old, unselected uploaded artwork.<br>- Starts in **Read Only (Report)** mode by default with an optional **Quarantine** gallery for review before deletion. See the **[Plex Image Cleanup Guide](plex_image_cleanup.md)**. |
| **Insights & System Database Browser**   | - Date-filtered runtime history (`24H`–`ALL`), aspect-aware asset thumbnails, and Sample Telemetry Preview.<br>- Includes a read-only, searchable, sortable **System Database Browser** covering Posterizarr SQLite databases (excluding `config.db` for security). |
| **External Provider APIs**               | - Opt-in API-key-protected endpoints allowing external tools to fetch or generate isolated artwork (`/api/provider/v1/asset`) or query cached ratings (`/api/provider/v1/ratings`). See the **[External Provider API Docs](endpoints.md#external-provider-api)**. |
| **About & Post-Update Release Notes**    | - Displays live runtime environment details, one-click sanitized **Copy System Info**, inline expandable GitHub release changelogs, and a one-time **"What's New"** dialog after updating to a new stable release. |
| **Optional External Asset Compatibility** | - Existing external tools can consume the local library/title artwork layout.<br>- **[Optional Kometa compatibility](kometaintegration.md)** remains documented for users who choose to keep a separate Kometa installation; it is not required by the native overlay engine. |
</details>
