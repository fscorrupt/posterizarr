# Posterizarr Wrapped

Generates a self-contained, animated year-in-review story web app for Posterizarr at `docs/wrapped/` (deployed to `/wrapped/` on GitHub Pages and `/preview/wrapped/` on dev previews).

## Regenerate Locally

```bash
python docs/tools/build_wrapped.py
```

Then open `docs/wrapped/index.html` directly in your browser (`file://` works with no local server required) or serve `docs/wrapped/`.

The summary slide includes both **Download Animated GIF (Fireworks)** and **PNG Card** exports, generated 100% client-side with no external CDN dependencies.

### CLI Options

- `--output <dir>` — Target output folder (default: `docs/wrapped`)
- `--ref <git-ref>` — Git ref to analyze (default: `HEAD`)
- `--repo <owner/name>` — GitHub repository for stars, releases, PRs & issues (default: `fscorrupt/posterizarr`)
- `--skip-github` — Skip live GitHub API calls and reuse `docs/tools/wrapped/github_cache.json`
- `--refresh-github` — Force refresh `docs/tools/wrapped/github_cache.json`
- `--telemetry-csv <path>` — Optional Telemetry Worker dashboard CSV export (auto-detects `docs/tools/wrapped/telemetry_snapshot.csv` if present)
- `--telemetry-json <path>` — Optional aggregate telemetry JSON exported from the Telemetry Worker's `/api/stats` endpoint

> Tip: Set `GITHUB_TOKEN` in your environment before running to avoid unauthenticated GitHub API rate limits (60 req/hr). GHCR container pull stats for `ghcr.io/fscorrupt/posterizarr` are fetched automatically.

## Future Years (2027+)

`build_wrapped.py` automatically discovers all years present in Git history and creates comparison series across every year.

To customize the Era title, subtitle, or curated milestone cards for a new year, add an entry under `"years"` in `docs/tools/wrapped/highlights.json`. If a year has no manual entry, the generator automatically builds highlights from GitHub Releases and commit themes.

## Optional Community Fleet Slide

Yearly aggregated telemetry stats (such as `2026`'s `targets`, `platforms`, `majorVersions`, and `topCountries`) are stored directly inside `docs/tools/wrapped/highlights.json` under each year's `"telemetry"` block — no CSV file needs to be committed to the repository.

If you ever want to override it temporarily at build time, pass `--telemetry-csv <path>` or `--telemetry-json <path>`.
