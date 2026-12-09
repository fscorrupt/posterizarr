<div align="center">
  <a href="https://fscorrupt.github.io/posterizarr/">
    <img src="docs/images/logo_banner.png" alt="Posterizarr" width="340">
  </a>

  <h3>All-in-One Automated Artwork, Native Dynamic Overlays &amp; Plex Cleanup</h3>
  <p>
    <strong>Completely replace Kometa Overlays and ImageMaid in one faster app.</strong><br>
    Generate consistent posters, seasons, backgrounds, title cards, and collections, composite overlays in memory, and clean up unused Plex uploads — while keeping your clean source artwork untouched on disk.
  </p>

  <p>
    <a href="https://github.com/fscorrupt/posterizarr/releases"><img src="https://img.shields.io/github/v/release/fscorrupt/posterizarr?style=for-the-badge&label=Release&labelColor=27272A&color=F97316" alt="Latest Release"></a>&nbsp;
    <a href="https://github.com/fscorrupt/posterizarr/stargazers"><img src="https://img.shields.io/github/stars/fscorrupt/posterizarr?style=for-the-badge&label=Stars&labelColor=27272A&color=EA580C" alt="GitHub Stars"></a>&nbsp;
    <a href="LICENSE"><img src="https://img.shields.io/github/license/fscorrupt/posterizarr?style=for-the-badge&label=License&labelColor=27272A&color=10B981" alt="License"></a>&nbsp;
    <a href="https://discord.gg/fYyJQSGt54"><img src="https://img.shields.io/badge/Discord-Join-5865F2?style=for-the-badge&labelColor=27272A&logo=discord&logoColor=white" alt="Discord"></a>&nbsp;
    <a href="https://ko-fi.com/R6R81S6SC"><img src="https://img.shields.io/badge/Ko--fi-Support-FF5E5B?style=for-the-badge&labelColor=27272A&logo=kofi&logoColor=white" alt="Support on Ko-fi"></a>
  </p>

  <p>
    <a href="https://fscorrupt.github.io/posterizarr/"><strong>Documentation »</strong></a> &nbsp;·&nbsp;
    <a href="https://fscorrupt.github.io/posterizarr/installation/">Installation</a> &nbsp;·&nbsp;
    <a href="https://fscorrupt.github.io/posterizarr/dynamic_overlays/">Dynamic Overlays</a> &nbsp;·&nbsp;
    <a href="https://fscorrupt.github.io/posterizarr/showcase/">Artwork Showcase</a> &nbsp;·&nbsp;
    <a href="https://github.com/fscorrupt/posterizarr-community">Community Gallery</a>
  </p>

  <br>

  <a href="https://fscorrupt.github.io/posterizarr/showcase/">
    <img src="docs/images/posterizarr_banner.jpg" alt="Posterizarr artwork examples for posters, seasons, title cards, collections, and backgrounds" width="1000">
  </a>
</div>

<br>

<table width="100%">
  <tr>
    <td width="50%" valign="top">
      <strong>🎨 Automated Artwork</strong><br>
      Generate matching posters, seasons, title cards, backgrounds, collections, and clearlogos via TMDb, TheTVDB, Fanart.tv, and Plex.
    </td>
    <td width="50%" valign="top">
      <strong>✨ Native Dynamic Overlays (Replaces Kometa Overlays)</strong><br>
      A faster, drop-in replacement for <strong>Kometa Overlays</strong>: import Kometa-style YAML or <a href="https://github.com/fscorrupt/posterizarr-community">Community Gallery</a> bundles, preview badges live, and composite in memory with fingerprint caching that skips unchanged items — no extra container, clean sources untouched.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>📺 Plex, Jellyfin &amp; Emby + Plex Image Cleanup</strong><br>
      Direct sync, real-time WebSocket plugins with optional Plex Direct Sync, AniMetaFill, Asset Title Review, local IMDb ratings, and built-in <a href="https://fscorrupt.github.io/posterizarr/plex_image_cleanup/">Plex Image Cleanup</a> (replaces standalone <strong>ImageMaid</strong>). <em>(Silo: experimental)</em>
    </td>
    <td width="50%" valign="top">
      <strong>⚡ One Container, One Web UI</strong><br>
      All-in-one Web UI with guided setup, a single coordinated Scheduler (no container overwrite loops), native Tautulli, Sonarr, and Radarr webhooks, Testing Mode, and safe Dry Run.
    </td>
  </tr>
</table>

<br>

<div align="center">
  <h3>⚡ All-in-One: Replace Kometa Overlays &amp; ImageMaid</h3>
  <p>
    Stop juggling multiple containers, duplicate metadata scans, and competing upload schedules. Posterizarr combines artwork generation, overlays, and Plex upload cleanup in one faster stack.
  </p>
</div>

| Workflow | Traditional Multi-Container Stack | Posterizarr (All-in-One) |
|---|---|---|
| **Artwork + Overlays** | Separate artwork generator + Kometa Overlays container | **One app &amp; Web UI** — clean artwork + native Dynamic Overlays |
| **Speed &amp; Efficiency** | Full library scans, disk temp files, per-item API calls | **Faster** — in-memory `PIL` compositing, SQLite fingerprint cache (skips unchanged items), optional local IMDb dataset |
| **Plex Upload Cleanup** | Separate **ImageMaid** container &amp; schedule | **Built-in Plex Image Cleanup** with Read Only reports, Quarantine &amp; safe job locking |
| **Media Servers** | Plex-only for Kometa &amp; ImageMaid | **Plex, Jellyfin &amp; Emby** via direct REST APIs |
| **Scheduling &amp; Safety** | Risk of containers overwriting each other's artwork | **Single coordinated scheduler** — clean `/assets` preserved on disk |

> **Still using Kometa for Collections or Metadata builders?** Posterizarr keeps [optional Kometa compatibility](https://fscorrupt.github.io/posterizarr/kometaintegration/), so you only run Kometa if you need its non-overlay features.

<br>

<div align="center">
  <h3>🚀 Get Started</h3>
  <p>
    Docker Compose, Unraid, PowerShell guides, Web UI walkthroughs, and API references live on the dedicated docs site.
  </p>

  <p>
    <a href="https://fscorrupt.github.io/posterizarr/installation/">
      <img src="https://img.shields.io/badge/Documentation-Install%20%26%20Quick%20Start-F97316?style=for-the-badge&labelColor=27272A&logo=materialformkdocs&logoColor=white" alt="Read the Documentation">
    </a>
  </p>

  <p>
    <a href="https://fscorrupt.github.io/posterizarr/installation/"><img src="https://img.shields.io/static/v1?style=for-the-badge&logo=docker&logoColor=FFFFFF&message=Docker&color=2496ED&label=" alt="Docker"></a>&nbsp;
    <a href="https://fscorrupt.github.io/posterizarr/installation/"><img src="https://img.shields.io/static/v1?style=for-the-badge&logo=unraid&logoColor=FFFFFF&message=Unraid&color=F15A2C&label=" alt="Unraid"></a>&nbsp;
    <a href="https://fscorrupt.github.io/posterizarr/installation/"><img src="https://img.shields.io/static/v1?style=for-the-badge&logo=linux&logoColor=FFFFFF&message=Linux&color=334155&label=" alt="Linux"></a>&nbsp;
    <a href="https://fscorrupt.github.io/posterizarr/installation/"><img src="https://img.shields.io/static/v1?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0id2hpdGUiPjxwYXRoIGQ9Ik0wIDBoMTEuMzc3djExLjM3Mkgwem0xMi42MjMgMEgyNHYxMS4zNzJIMTIuNjIzek0wIDEyLjYyM2gxMS4zNzdWMjRIMHptMTIuNjIzIDBIMjRWMjRIMTIuNjIzeiIvPjwvc3ZnPg%3D%3D&message=Windows&color=0078D4&label=" alt="Windows"></a>&nbsp;
    <a href="https://fscorrupt.github.io/posterizarr/installation/"><img src="https://img.shields.io/static/v1?style=for-the-badge&logo=apple&logoColor=FFFFFF&message=macOS&color=3F3F46&label=" alt="macOS"></a>&nbsp;
    <a href="https://fscorrupt.github.io/posterizarr/installation/"><img src="https://img.shields.io/static/v1?style=for-the-badge&logo=arm&logoColor=FFFFFF&message=ARM64&color=0091BD&label=" alt="ARM64"></a>
  </p>

  <p>
    <a href="https://fscorrupt.github.io/posterizarr/getting_started/">First-Time Setup</a> &nbsp;·&nbsp;
    <a href="https://fscorrupt.github.io/posterizarr/ui_guide/">Web UI Guide</a> &nbsp;·&nbsp;
    <a href="https://fscorrupt.github.io/posterizarr/jellyfin_plugin/">Jellyfin</a> &amp; <a href="https://fscorrupt.github.io/posterizarr/emby_plugin/">Emby Plugins</a> &nbsp;·&nbsp;
    <a href="https://fscorrupt.github.io/posterizarr/plex_image_cleanup/">Plex Cleanup</a> &nbsp;·&nbsp;
    <a href="https://fscorrupt.github.io/posterizarr/endpoints/">API Docs</a> &nbsp;·&nbsp;
    <a href="https://fscorrupt.github.io/posterizarr/faqs/">FAQs</a>
  </p>

  <br>

  <h3>💖 Sponsors</h3>
  <p>
  Posterizarr is free, open source, and solo-developed, thank you to everyone supporting the project!
  </p>

  <!-- sponsors --><!-- sponsors -->

  <br>

  <h3>⭐ Star History</h3>
  <p>Star this repo if Posterizarr helps organize your media library!</p>

[![Star History of fscorrupt/posterizarr](https://starhistory.link/fscorrupt/posterizarr.svg?theme=amber&style=space)](https://starhistory.link/fscorrupt/posterizarr)

  <br>

  <h3>📦 Semantic Versioning</h3>
  <p>
    <img src="docs/images/versioning.jpg" alt="Version Management" width="350"><br>
    <em>Version synchronization is critical for update detection</em>
  </p>

  <br>
  <hr>
  Optional anonymous telemetry, disable anytime with <code>"telemetry": false</code> (<a href="https://fscorrupt.github.io/posterizarr/telemetry/">details</a> · <a href="telemetry-worker/worker.js">source</a>)<br>
  The project maintainer reviews and tests AI-assisted UI and web changes before they are committed.<br>
  Built by <a href="https://github.com/fscorrupt">fscorrupt</a> ·
  <a href="https://github.com/fscorrupt/posterizarr-community">Community Gallery</a> ·
  <a href=".github/CONTRIBUTING.md">Contributing</a> ·
  <a href="https://discord.gg/fYyJQSGt54">Discord</a> ·
  <a href="https://ko-fi.com/R6R81S6SC">Ko-fi</a>
</div>
