(() => {
  "use strict";

  const DATA = window.POSTERIZARR_WRAPPED_DATA;
  const stageEl = document.getElementById("stage");
  const slidesEl = document.getElementById("slides");
  const progressEl = document.getElementById("progress");
  const yearSwitcherEl = document.getElementById("year-switcher");
  const playToggleEl = document.getElementById("play-toggle");
  const fxTriggerEl = document.getElementById("fx-trigger");
  const jumpSummaryEl = document.getElementById("jump-summary");
  const slideCounterEl = document.getElementById("slide-counter");
  const hintTextEl = document.getElementById("hint-text");
  const navPrevEl = document.getElementById("nav-prev");
  const navNextEl = document.getElementById("nav-next");

  const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  const PALETTES = {
    intro: ["#ff880d", "#7c2d12"],
    velocity: ["#ff922b", "#5c1d0c"],
    months: ["#ffa94d", "#9a3412"],
    rhythm: ["#f59e0b", "#451a03"],
    architecture: ["#fb923c", "#7c2d12"],
    releases: ["#ff880d", "#431407"],
    milestones: ["#f97316", "#6b2108"],
    evolution: ["#fdba74", "#78350f"],
    community: ["#fbbf24", "#7c2d12"],
    docker: ["#38bdf8", "#0c4a6e"],
    telemetry: ["#fb923c", "#1e3a5f"],
    years: ["#ff880d", "#9a3412"],
    summary: ["#ff880d", "#431407"],
  };

  const COUNTRY_FLAGS = {
    "United States": "🇺🇸",
    Germany: "🇩🇪",
    France: "🇫🇷",
    "United Kingdom": "🇬🇧",
    Canada: "🇨🇦",
    Australia: "🇦🇺",
    Netherlands: "🇳🇱",
    Bulgaria: "🇧🇬",
    Switzerland: "🇨🇭",
    Sweden: "🇸🇪",
    Austria: "🇦🇹",
    Denmark: "🇩🇰",
    Spain: "🇪🇸",
    Norway: "🇳🇴",
    Belgium: "🇧🇪",
    Italy: "🇮🇹",
    Poland: "🇵🇱",
    "New Zealand": "🇳🇿",
    Brazil: "🇧🇷",
    Finland: "🇫🇮",
    Portugal: "🇵🇹",
    India: "🇮🇳",
    Singapore: "🇸🇬",
    Japan: "🇯🇵",
    Ireland: "🇮🇪",
  };

  if (!DATA || !DATA.years || !DATA.yearsAvailable || !DATA.yearsAvailable.length) {
    slidesEl.innerHTML = `<article class="slide active"><p class="eyebrow">Error</p><h1 class="title">No Wrapped data found</h1><p class="subtitle">Run <code>python docs/tools/build_wrapped.py</code> first.</p></article>`;
    return;
  }

  let currentYear = pickInitialYear();
  let activeSlides = [];
  let slideIndex = 0;
  let autoPlay = true;
  let stepTimers = [];
  let slideAutoTimer = null;
  let progressRaf = null;
  let touchStartX = null;
  let touchStartY = null;

  function pickInitialYear() {
    const params = new URLSearchParams(window.location.search);
    const req = params.get("year");
    if (req && DATA.years[req]) return req;
    return DATA.defaultYear || DATA.yearsAvailable[DATA.yearsAvailable.length - 1];
  }

  function esc(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtNum(n) {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return "—";
    return Number(n).toLocaleString("en-US");
  }

  function fmtCompact(n) {
    const num = Number(n);
    if (!Number.isFinite(num)) return "—";
    if (Math.abs(num) >= 1000000) return `${(num / 1000000).toFixed(1)}M`;
    if (Math.abs(num) >= 10000) return `${Math.round(num / 1000)}k`;
    return num.toLocaleString("en-US");
  }

  function fmtDeltaPill(pct, label) {
    if (pct === null || pct === undefined) return "";
    const sign = pct > 0 ? "+" : "";
    const cls = pct > 0 ? "up" : pct < 0 ? "down" : "";
    return `<span class="pill ${cls}">${sign}${pct}% ${esc(label)}</span>`;
  }

  function clearTimers() {
    stepTimers.forEach((t) => clearTimeout(t));
    stepTimers = [];
    clearTimeout(slideAutoTimer);
    slideAutoTimer = null;
    if (progressRaf) {
      cancelAnimationFrame(progressRaf);
      progressRaf = null;
    }
  }

  function animateCountUps(container) {
    const nodes = container.querySelectorAll("[data-count]");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    nodes.forEach((node) => {
      const target = Number(node.dataset.count);
      const prefix = node.dataset.prefix || "";
      const suffix = node.dataset.suffix || "";
      if (!Number.isFinite(target)) return;
      if (reduced) {
        node.textContent = `${prefix}${fmtNum(target)}${suffix}`;
        return;
      }
      const duration = 850;
      const start = performance.now();
      const stepFn = (now) => {
        const t = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        const val = Math.round(target * eased);
        node.textContent = `${prefix}${fmtNum(val)}${suffix}`;
        if (t < 1) requestAnimationFrame(stepFn);
      };
      requestAnimationFrame(stepFn);
    });
  }

  function buildMonthlySvg(monthlyCommits, prevMonthlyCommits, peakIdx) {
    const width = 320;
    const height = 138;
    const padTop = 18;
    const padBottom = 22;
    const plotH = height - padTop - padBottom;
    const maxVal = Math.max(
      1,
      ...monthlyCommits,
      ...(Array.isArray(prevMonthlyCommits) ? prevMonthlyCommits : [0])
    );
    const colW = width / 12;
    const barW = colW * 0.62;

    let bars = "";
    let labels = "";
    const prevPoints = [];

    for (let i = 0; i < 12; i += 1) {
      const val = monthlyCommits[i] || 0;
      const barH = Math.max(val > 0 ? 4 : 1, (val / maxVal) * plotH);
      const x = i * colW + (colW - barW) / 2;
      const y = padTop + (plotH - barH);
      const isPeak = i === peakIdx;
      bars += `<rect class="bar-rect ${isPeak ? "peak" : ""}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="3" style="transform-origin:${(x + barW / 2).toFixed(1)}px ${(padTop + plotH).toFixed(1)}px" />`;
      if (val > 0 && (isPeak || i % 2 === 0)) {
        bars += `<text class="chart-val" x="${(x + barW / 2).toFixed(1)}" y="${(y - 4).toFixed(1)}">${val}</text>`;
      }
      labels += `<text class="chart-lbl" x="${(x + barW / 2).toFixed(1)}" y="${height - 6}">${MONTH_SHORT[i]}</text>`;

      if (Array.isArray(prevMonthlyCommits)) {
        const pv = prevMonthlyCommits[i] || 0;
        const py = padTop + (plotH - (pv / maxVal) * plotH);
        prevPoints.push(`${(x + barW / 2).toFixed(1)},${py.toFixed(1)}`);
      }
    }

    const prevLine = prevPoints.length
      ? `<polyline class="prev-line" points="${prevPoints.join(" ")}" />`
      : "";

    return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Monthly commits bar chart">${bars}${prevLine}${labels}</svg>`;
  }

  function buildDailyPullsSvg(dailyPulls, peakDate) {
    const width = 320;
    const height = 104;
    const padTop = 14;
    const padBottom = 18;
    const plotH = height - padTop - padBottom;
    const n = dailyPulls.length || 1;
    const maxVal = Math.max(1, ...dailyPulls.map((d) => d.pulls));
    const colW = width / n;
    const barW = Math.max(4, colW * 0.68);
    let bars = "";
    let labels = "";

    dailyPulls.forEach((d, i) => {
      const barH = Math.max(d.pulls > 0 ? 4 : 1, (d.pulls / maxVal) * plotH);
      const x = i * colW + (colW - barW) / 2;
      const y = padTop + (plotH - barH);
      const isPeak = peakDate && d.date === peakDate;
      bars += `<rect class="bar-rect ${isPeak ? "peak" : ""}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="2.5" style="transform-origin:${(x + barW / 2).toFixed(1)}px ${(padTop + plotH).toFixed(1)}px" />`;
      if (isPeak) {
        bars += `<text class="chart-val" x="${(x + barW / 2).toFixed(1)}" y="${(y - 4).toFixed(1)}">${fmtCompact(d.pulls)}</text>`;
      }
      if (i === 0 || i === Math.floor(n / 2) || i === n - 1) {
        labels += `<text class="chart-lbl" x="${(x + barW / 2).toFixed(1)}" y="${height - 4}">${esc(d.date.slice(5))}</text>`;
      }
    });

    return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Daily GHCR Docker pulls">${bars}${labels}</svg>`;
  }

  function buildMiniReleasesSvg(monthlyReleases) {
    const width = 320;
    const height = 84;
    const padTop = 10;
    const padBottom = 16;
    const plotH = height - padTop - padBottom;
    const maxVal = Math.max(1, ...monthlyReleases);
    const colW = width / 12;
    const barW = colW * 0.6;
    const peakIdx = monthlyReleases.indexOf(maxVal);
    let bars = "";
    let labels = "";
    for (let i = 0; i < 12; i += 1) {
      const val = monthlyReleases[i] || 0;
      const barH = Math.max(val > 0 ? 3 : 1, (val / maxVal) * plotH);
      const x = i * colW + (colW - barW) / 2;
      const y = padTop + (plotH - barH);
      bars += `<rect class="bar-rect ${i === peakIdx ? "peak" : ""}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="2.5" style="transform-origin:${(x + barW / 2).toFixed(1)}px ${(padTop + plotH).toFixed(1)}px" />`;
      if (i % 2 === 0) {
        labels += `<text class="chart-lbl" x="${(x + barW / 2).toFixed(1)}" y="${height - 3}">${MONTH_SHORT[i]}</text>`;
      }
    }
    return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Monthly releases chart">${bars}${labels}</svg>`;
  }

  function buildSlidesForYear(year) {
    const yData = DATA.years[year];
    const g = yData.git;
    const rel = yData.releases;
    const gh = yData.github || {};
    const vs = yData.vsPrevYear;
    const overview = DATA.repoOverview || {};
    const slides = [];

    // 1. Intro
    const tagSpan = rel.firstTag && rel.lastTag
      ? `${rel.firstTag} → ${rel.lastTag}`
      : `${year} Snapshot`;
    slides.push({
      id: "intro",
      duration: 6200,
      html: `
        <div class="intro-poster-deco" aria-hidden="true"><span></span><span></span><span></span></div>
        <div class="slide-split">
          <div class="slide-col">
            <div class="step"><span class="intro-badge">${esc(yData.era)}</span></div>
            <div class="step">
              <div class="intro-year">${esc(year)}</div>
              <h1 class="title">Posterizarr Wrapped</h1>
            </div>
            <p class="subtitle step">${esc(yData.subtitle)}</p>
            <div class="pill-row step">
              <span class="pill accent">${esc(tagSpan)}</span>
              <span class="pill">${fmtNum(g.humanCommits)} commits</span>
              ${rel.count ? `<span class="pill">${fmtNum(rel.count)} releases</span>` : ""}
              ${overview.stars >= 1000 && year === DATA.defaultYear ? `<span class="pill up">★ ${fmtNum(overview.stars)} Stars</span>` : ""}
              ${DATA.docker && DATA.docker.totalPulls && year === DATA.defaultYear ? `<span class="pill accent">🐳 ${esc(DATA.docker.totalPullsFormatted || fmtCompact(DATA.docker.totalPulls))} Docker pulls</span>` : ""}
            </div>
          </div>
          <div class="slide-col">
            <div class="poster-fan step" aria-hidden="true">
              <div class="poster-card">
                <span class="poster-card-k">Velocity</span>
                <span class="poster-card-v">${fmtNum(g.humanCommits)}</span>
                <span class="poster-card-s">human commits</span>
              </div>
              <div class="poster-card">
                <span class="poster-card-k">Latest Tag</span>
                <span class="poster-card-v">v${esc((rel.lastTag || year).replace(/^v/, ""))}</span>
                <span class="poster-card-s">${fmtNum(rel.count)} releases</span>
              </div>
              <div class="poster-card">
                <span class="poster-card-k">${DATA.docker && year === DATA.defaultYear ? "GHCR Pulls" : "Contributors"}</span>
                <span class="poster-card-v">${DATA.docker && year === DATA.defaultYear ? esc(DATA.docker.totalPullsFormatted || fmtCompact(DATA.docker.totalPulls)) : fmtNum(g.contributors.total)}</span>
                <span class="poster-card-s">${DATA.docker && year === DATA.defaultYear ? "total pulls" : "builders"}</span>
              </div>
            </div>
          </div>
        </div>
      `,
    });

    // 2. Velocity
    const botNote = g.botCommits > 0
      ? `Plus ${fmtNum(g.botCommits)} automated CI/manifest commits kept separate.`
      : "100% hand-crafted commits.";
    const avgPerActiveDay = g.activeDays ? (g.humanCommits / g.activeDays).toFixed(1) : "—";
    slides.push({
      id: "velocity",
      duration: 7200,
      html: `
        <div class="slide-split">
          <div class="slide-col">
            <div class="step"><p class="eyebrow">Development Velocity</p></div>
            <div class="step">
              <div class="hero-num" data-count="${g.humanCommits}">0</div>
              <div class="hero-unit">human commits shipped in ${esc(year)}</div>
            </div>
            ${vs ? `<div class="pill-row step">${fmtDeltaPill(vs.commitsDeltaPct, `vs ${vs.prevYear}`)} ${fmtDeltaPill(vs.linesDeltaPct, "code added")}</div>` : ""}
            <p class="muted-note step">${esc(botNote)}</p>
          </div>
          <div class="slide-col">
            <div class="stat-grid step">
              <div class="card featured">
                <div class="card-k">Lines Added</div>
                <div class="card-v">+${fmtCompact(g.linesAdded)}</div>
                <div class="card-s">-${fmtCompact(g.linesDeleted)} removed</div>
              </div>
              <div class="card">
                <div class="card-k">Active Coding Days</div>
                <div class="card-v">${fmtNum(g.activeDays)}</div>
                <div class="card-s">${esc(avgPerActiveDay)} commits / active day</div>
              </div>
              <div class="card">
                <div class="card-k">Files Touched</div>
                <div class="card-v">${fmtNum(g.filesTouched)}</div>
                <div class="card-s">unique paths modified</div>
              </div>
              <div class="card">
                <div class="card-k">Net Growth</div>
                <div class="card-v">${g.netLines >= 0 ? "+" : ""}${fmtCompact(g.netLines)}</div>
                <div class="card-s">net lines in ${esc(year)}</div>
              </div>
            </div>
          </div>
        </div>
      `,
    });

    // 3. Months
    const peak = g.peakMonth;
    slides.push({
      id: "months",
      duration: 7500,
      html: `
        <div class="slide-split">
          <div class="slide-col">
            <div class="step"><p class="eyebrow">Monthly Momentum</p><h2 class="title">${esc(peak.monthName)} was peak Posterizarr</h2></div>
            <div class="card featured step">
              <div class="card-k">Peak Month</div>
              <div class="card-v">${esc(peak.monthName)} · ${fmtNum(peak.commits)} commits</div>
              <div class="card-s">${rel.busiestReleaseMonth ? `Busiest release month: ${esc(rel.busiestReleaseMonth)}` : "Steady shipping across the calendar"}</div>
            </div>
          </div>
          <div class="slide-col">
            <div class="chart-box step">
              ${buildMonthlySvg(g.monthlyCommits, vs ? vs.prevMonthlyCommits : null, peak.monthIndex)}
              <div class="legend-row">
                <span><i class="legend-swatch"></i>${esc(year)} commits</span>
                ${vs ? `<span><i class="legend-swatch dashed"></i>${esc(vs.prevYear)} pace</span>` : ""}
              </div>
            </div>
          </div>
        </div>
      `,
    });

    // 4. Rhythm
    const maxWeek = Math.max(1, ...g.weekdayCommits);
    const peakWeekIdx = g.weekdayCommits.indexOf(maxWeek);
    const peakHrLabel = `${String(g.peakHour).padStart(2, "0")}:00`;
    const maxHour = Math.max(1, ...(g.hourlyCommits || [1]));
    slides.push({
      id: "rhythm",
      duration: 7500,
      html: `
        <div class="slide-split">
          <div class="slide-col">
            <div class="step"><p class="eyebrow">Builder Rhythm</p><h2 class="title">${esc(g.codingPersona)}</h2></div>
            <div class="stat-grid step">
              <div class="card featured">
                <div class="card-k">Longest Streak</div>
                <div class="card-v"><span data-count="${g.longestStreak.days}">0</span> days</div>
                <div class="card-s">${esc(g.longestStreak.startDate || "")} → ${esc(g.longestStreak.endDate || "")}</div>
              </div>
              <div class="card">
                <div class="card-k">Peak Hour</div>
                <div class="card-v">${esc(peakHrLabel)}</div>
                <div class="card-s">${g.nightOwlPct}% late-night (21:00–05:00)</div>
              </div>
            </div>
            ${g.busiestDay && g.busiestDay.date ? `
              <div class="card step">
                <div class="card-k">Busiest Single Day · ${esc(g.busiestDay.date)}</div>
                <div class="card-v">${fmtNum(g.busiestDay.commits)} commits</div>
                <div class="card-s">${esc(g.busiestDay.sampleSubject || "")}</div>
              </div>
            ` : ""}
          </div>
          <div class="slide-col">
            <div class="card step">
              <div class="card-k" style="margin-bottom:0.45em">Commits by Weekday · ${g.weekendSharePct}% on weekends</div>
              <div class="week-strip">
                ${g.weekdayCommits.map((cnt, i) => `
                  <div class="week-col">
                    <div class="week-bar-wrap">
                      <div class="week-bar ${i === peakWeekIdx ? "peak" : ""}" style="--h:${Math.max(8, Math.round((cnt / maxWeek) * 100))}%"></div>
                    </div>
                    <span class="week-lbl">${WEEKDAY_SHORT[i]}</span>
                  </div>
                `).join("")}
              </div>
            </div>
            ${g.hourlyCommits ? `
              <div class="card step">
                <div class="card-k" style="margin-bottom:0.4em">24-Hour Clock (00:00 → 23:00)</div>
                <div class="hour-strip">
                  ${g.hourlyCommits.map((cnt, hr) => `<div class="hour-bar ${hr === g.peakHour ? "peak" : ""}" style="--h:${Math.max(8, Math.round((cnt / maxHour) * 100))}%" title="${String(hr).padStart(2, "0")}:00 — ${cnt} commits"></div>`).join("")}
                </div>
              </div>
            ` : ""}
          </div>
        </div>
      `,
    });

    // 5. Posterizarr Architecture / Subsystems
    if (g.subsystems && g.subsystems.length) {
      const topSub = g.subsystems[0];
      const maxShare = Math.max(1, ...g.subsystems.map((s) => s.sharePct));
      const prevSubMap = vs ? vs.prevSubsystems || {} : {};
      slides.push({
        id: "architecture",
        duration: 8000,
        html: `
          <div class="slide-split">
            <div class="slide-col">
              <div class="step"><p class="eyebrow">Where The Work Went</p><h2 class="title">${esc(topSub.label)} led the year</h2></div>
              <div class="card featured step">
                <div class="card-k">Primary Layer</div>
                <div class="card-v">${topSub.sharePct}% of file touches</div>
                <div class="card-s">+${fmtCompact(topSub.linesAdded)} lines added in this layer</div>
              </div>
              ${vs ? `<p class="muted-note step">White tick marks show ${esc(vs.prevYear)}'s share for each Posterizarr subsystem.</p>` : ""}
            </div>
            <div class="slide-col">
              <div class="bars-list step">
                ${g.subsystems.slice(0, 6).map((s) => {
                  const prevShare = prevSubMap[s.id];
                  const prevMarker = prevShare !== undefined
                    ? `<span class="hbar-prev" style="--pw:${Math.min(100, (prevShare / maxShare) * 100).toFixed(1)}%" title="${esc(vs.prevYear)}: ${prevShare}%"></span>`
                    : "";
                  const prevTxt = prevShare !== undefined ? ` (was ${prevShare}%)` : "";
                  return `
                    <div>
                      <div class="hbar-head">
                        <span class="hbar-name">${esc(s.label)}</span>
                        <span class="hbar-meta">${s.sharePct}%${esc(prevTxt)}</span>
                      </div>
                      <div class="hbar-track">
                        <div class="hbar-fill" style="--w:${Math.max(5, (s.sharePct / maxShare) * 100).toFixed(1)}%"></div>
                        ${prevMarker}
                      </div>
                    </div>
                  `;
                }).join("")}
              </div>
            </div>
          </div>
        `,
      });
    }

    // 6. Releases
    if (rel.count > 0) {
      const majors = (rel.majorMinorTags || []).slice(0, 8);
      slides.push({
        id: "releases",
        duration: 7200,
        html: `
          <div class="slide-split">
            <div class="slide-col">
              <div class="step"><p class="eyebrow">Release Train</p></div>
              <div class="step">
                <div class="hero-num" data-count="${rel.count}">0</div>
                <div class="hero-unit">versions tagged in ${esc(year)}</div>
              </div>
              <div class="stat-grid step">
                <div class="card featured">
                  <div class="card-k">Version Journey</div>
                  <div class="card-v" style="font-size:1.12em">${esc(rel.firstTag)} → ${esc(rel.lastTag)}</div>
                  <div class="card-s">${vs && vs.releasesDeltaPct !== null ? `${vs.releasesDeltaPct > 0 ? "+" : ""}${vs.releasesDeltaPct}% vs ${vs.prevYear}` : "Continuous delivery"}</div>
                </div>
                <div class="card">
                  <div class="card-k">Release Cadence</div>
                  <div class="card-v">${rel.avgDaysBetweenReleases ? `${rel.avgDaysBetweenReleases}d` : "—"}</div>
                  <div class="card-s">avg days between releases</div>
                </div>
              </div>
            </div>
            <div class="slide-col">
              ${majors.length ? `
                <div class="card step">
                  <div class="card-k" style="margin-bottom:0.45em">Major & Minor Milestones</div>
                  <div class="pill-row">${majors.map((tag) => `<span class="pill accent">v${esc(tag.replace(/^v/, ""))}</span>`).join("")}</div>
                </div>
              ` : ""}
              ${rel.monthlyReleases ? `
                <div class="chart-box step">
                  ${buildMiniReleasesSvg(rel.monthlyReleases)}
                  <div class="legend-row"><span><i class="legend-swatch"></i>Releases per month</span></div>
                </div>
              ` : ""}
            </div>
          </div>
        `,
      });
    }

    // 7. Milestones & Themes
    const highlights = (yData.highlights || []).slice(0, 4);
    const themes = (g.themes || []).slice(0, 6);
    if (highlights.length || themes.length) {
      slides.push({
        id: "milestones",
        duration: 8200,
        scrollFit: true,
        html: `
          <div class="slide-split">
            <div class="slide-col">
              <div class="step"><p class="eyebrow">Posterizarr Milestones</p><h2 class="title">What defined ${esc(year)}</h2></div>
              ${themes.length ? `
                <div class="step">
                  <div class="card-k" style="margin-bottom:0.4em">Top Focus Areas</div>
                  <div class="pill-row">
                    ${themes.map((t) => `<span class="pill accent">${esc(t.label)} · ${t.commits}</span>`).join("")}
                  </div>
                </div>
              ` : ""}
            </div>
            <div class="slide-col">
              <div class="milestone-list step">
                ${highlights.map((h) => `
                  <div class="milestone-item">
                    <div class="milestone-top">
                      <span class="milestone-title">${esc(h.title)}</span>
                      <span class="milestone-tag">${esc(h.tag || year)}</span>
                    </div>
                    <p class="milestone-detail">${esc(h.detail)}</p>
                  </div>
                `).join("")}
              </div>
            </div>
          </div>
        `,
      });
    }

    // 8. Codebase Evolution
    const snap = g.codebaseSnapshot;
    const prevSnap = vs ? vs.prevCodebaseSnapshot : null;
    if (snap) {
      const diffLine = (curr, prev, label) => {
        if (!prev) return label;
        const d = curr - prev;
        if (d === 0) return `same as ${vs.prevYear}`;
        return `${d > 0 ? "+" : ""}${d} vs ${vs.prevYear}`;
      };
      slides.push({
        id: "evolution",
        duration: 7200,
        html: `
          <div class="slide-split">
            <div class="slide-col">
              <div class="step"><p class="eyebrow">Codebase Footprint</p><h2 class="title">How Posterizarr grew</h2></div>
              <p class="subtitle step">From a single PowerShell script in early 2024 to a modular core engine, React WebUI, FastAPI backend, and Zensical docs platform.</p>
            </div>
            <div class="slide-col">
              <div class="stat-grid step">
                <div class="card featured">
                  <div class="card-k">Tracked Files</div>
                  <div class="card-v" data-count="${snap.totalFiles}">0</div>
                  <div class="card-s">${diffLine(snap.totalFiles, prevSnap && prevSnap.totalFiles, "at year end")}</div>
                </div>
                <div class="card">
                  <div class="card-k">PowerShell Modules</div>
                  <div class="card-v" data-count="${snap.psModules}">0</div>
                  <div class="card-s">${diffLine(snap.psModules, prevSnap && prevSnap.psModules, "under modules/")}</div>
                </div>
                <div class="card">
                  <div class="card-k">WebUI Source Files</div>
                  <div class="card-v" data-count="${snap.frontendComponents}">0</div>
                  <div class="card-s">${diffLine(snap.frontendComponents, prevSnap && prevSnap.frontendComponents, "React components")}</div>
                </div>
                <div class="card">
                  <div class="card-k">Docs Pages</div>
                  <div class="card-v" data-count="${snap.docPages}">0</div>
                  <div class="card-s">${diffLine(snap.docPages, prevSnap && prevSnap.docPages, "Markdown guides")}</div>
                </div>
              </div>
            </div>
          </div>
        `,
      });
    }

    // 9. Community & GitHub
    const contrib = g.contributors;
    const topContribs = (contrib.topContributors || []).slice(0, 5);
    const hasGhNumbers = gh.starsGained != null || gh.mergedPRs != null || gh.closedIssues != null || overview.stars != null;
    slides.push({
      id: "community",
      duration: 8000,
      scrollFit: true,
      html: `
        <div class="slide-split">
          <div class="slide-col">
            <div class="step"><p class="eyebrow">Community & Contributors</p><h2 class="title">${contrib.total} human contributors</h2></div>
            <div class="pill-row step">
              ${contrib.newContributors > 0 ? `<span class="pill up">+${contrib.newContributors} new in ${esc(year)}</span>` : ""}
              ${overview.stars ? `<span class="pill accent">★ ${fmtNum(overview.stars)} total stars</span>` : ""}
              ${overview.forks ? `<span class="pill">${fmtNum(overview.forks)} forks</span>` : ""}
            </div>
            ${hasGhNumbers ? `
              <div class="stat-grid cols-3 step">
                <div class="card">
                  <div class="card-k">Stars Gained</div>
                  <div class="card-v">${gh.starsGained != null ? `+${fmtNum(gh.starsGained)}` : "—"}</div>
                </div>
                <div class="card">
                  <div class="card-k">Merged PRs</div>
                  <div class="card-v">${gh.mergedPRs != null ? fmtNum(gh.mergedPRs) : "—"}</div>
                </div>
                <div class="card">
                  <div class="card-k">Closed Issues</div>
                  <div class="card-v">${gh.closedIssues != null ? fmtNum(gh.closedIssues) : "—"}</div>
                </div>
              </div>
            ` : ""}
          </div>
          <div class="slide-col">
            <div class="bars-list step">
              ${topContribs.map((c, idx) => {
                const rankBadge = idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `#${idx + 1}`;
                return `
                <div class="contrib-row ${idx === 0 ? "top1" : ""}">
                  <span class="contrib-rank">${rankBadge}</span>
                  <span class="contrib-name">
                    <span>${esc(c.name)}</span>
                    ${c.isNew ? `<em class="new-badge">NEW</em>` : ""}
                  </span>
                  <span class="contrib-val">${fmtNum(c.commits)} (${c.sharePct}%)</span>
                </div>
              `;
              }).join("")}
            </div>
          </div>
        </div>
      `,
    });

    // 10. Container Adoption (GHCR Docker Pulls)
    if (DATA.docker && DATA.docker.totalPulls) {
      const dk = DATA.docker;
      const daily = dk.dailyPulls || [];
      const peakDate = dk.peakDay && dk.peakDay.date ? dk.peakDay.date : null;
      slides.push({
        id: "docker",
        duration: 7800,
        html: `
          <div class="slide-split">
            <div class="slide-col">
              <div class="step"><p class="eyebrow">Container Adoption · GHCR</p></div>
              <div class="step">
                <div class="hero-num" data-count="${dk.totalPulls}">0</div>
                <div class="hero-unit">total container pulls (${esc(dk.image || "ghcr.io/fscorrupt/posterizarr")})</div>
              </div>
              <div class="stat-grid step">
                <div class="card featured">
                  <div class="card-k">Recent (${dk.last30dDays || 30}d)</div>
                  <div class="card-v">${fmtCompact(dk.last30dPulls)}</div>
                  <div class="card-s">${dk.avgDailyPulls ? `~${fmtNum(dk.avgDailyPulls)} pulls / day` : "Active daily pulls"}</div>
                </div>
                <div class="card">
                  <div class="card-k">Peak Pull Day</div>
                  <div class="card-v">${dk.peakDay ? fmtNum(dk.peakDay.pulls) : "—"}</div>
                  <div class="card-s">${dk.peakDay ? esc(dk.peakDay.date) : "Recent window"}</div>
                </div>
              </div>
            </div>
            <div class="slide-col">
              ${daily.length ? `
                <div class="chart-box step">
                  ${buildDailyPullsSvg(daily, peakDate)}
                  <div class="legend-row"><span><i class="legend-swatch"></i>Daily GHCR pulls (last ${daily.length}d)</span></div>
                </div>
              ` : ""}
            </div>
          </div>
        `,
      });
    }

    // 11. Live Community Fleet (Per-year hardcoded or optional CLI telemetry snapshot)
    const tel = yData.telemetry || (year === DATA.defaultYear ? DATA.telemetry : null);
    if (tel && tel.totalInstances) {
      const maxTarget = Math.max(1, ...(tel.targets || []).map((t) => t.count));
      const topPlat = tel.platforms && tel.platforms[0] ? tel.platforms[0] : null;
      const topArch = tel.architectures && tel.architectures[0] ? tel.architectures[0] : null;
      const majorVers = (tel.majorVersions || []).slice(0, 3);
      const countries = (tel.topCountries || []).slice(0, 6);
      slides.push({
        id: "telemetry",
        duration: 8400,
        scrollFit: true,
        html: `
          <div class="slide-split">
            <div class="slide-col">
              <div class="step"><p class="eyebrow">Live Community Fleet · Opt-In Telemetry</p></div>
              <div class="step">
                <div class="hero-num" data-count="${tel.totalInstances}">0</div>
                <div class="hero-unit">active instances reporting${tel.countryCount ? ` across ${tel.countryCount} countries` : ""}</div>
              </div>
              <div class="pill-row step">
                ${topPlat ? `<span class="pill accent">${esc(topPlat.name)}${topPlat.sharePct != null ? ` ${topPlat.sharePct}%` : ""}</span>` : ""}
                ${topArch ? `<span class="pill">${esc(topArch.name)}${topArch.sharePct != null ? ` ${topArch.sharePct}%` : ""}</span>` : ""}
                ${tel.active30d ? `<span class="pill up">${fmtNum(tel.active30d)} active (30d)</span>` : ""}
              </div>
              ${majorVers.length ? `
                <div class="step">
                  <div class="card-k" style="margin-bottom:0.32em">Version Adoption</div>
                  <div class="pill-row">
                    ${majorVers.map((v) => `<span class="pill ${v.name === "v4.x" ? "accent" : ""}">${esc(v.name)} · ${v.sharePct}%</span>`).join("")}
                  </div>
                </div>
              ` : ""}
            </div>
            <div class="slide-col">
              <div class="bars-list step">
                ${(tel.targets || []).slice(0, 4).map((t) => `
                  <div>
                    <div class="hbar-head">
                      <span class="hbar-name">${esc(t.name)}</span>
                      <span class="hbar-meta">${fmtNum(t.count)}${t.sharePct != null ? ` · ${t.sharePct}%` : ""}</span>
                    </div>
                    <div class="hbar-track"><div class="hbar-fill" style="--w:${Math.max(8, (t.count / maxTarget) * 100).toFixed(1)}%"></div></div>
                  </div>
                `).join("")}
              </div>
              ${countries.length ? `
                <div class="step">
                  <div class="card-k" style="margin-bottom:0.32em">Top Countries</div>
                  <div class="pill-row">
                    ${countries.map((c) => `<span class="pill country-pill">${COUNTRY_FLAGS[c.name] || "🌍"} ${esc(c.name)} · ${fmtNum(c.count)}</span>`).join("")}
                  </div>
                </div>
              ` : ""}
            </div>
          </div>
        `,
      });
    }

    // 12. Year-by-Year Comparison
    if (DATA.yearComparison && DATA.yearComparison.length > 1) {
      const rows = DATA.yearComparison;
      const metricBlock = (label, key, formatter = fmtNum) => {
        const vals = rows.map((r) => Number(r[key]) || 0);
        const maxV = Math.max(1, ...vals);
        if (vals.every((v) => v === 0)) return "";
        return `
          <div class="yoy-metric">
            <div class="yoy-metric-title">${esc(label)}</div>
            <div class="yoy-bars">
              ${rows.map((r) => {
                const v = Number(r[key]) || 0;
                const isCur = r.year === year;
                return `
                  <div class="yoy-row">
                    <span class="yoy-yr ${isCur ? "current" : ""}">${esc(r.year)}</span>
                    <div class="yoy-track"><div class="yoy-fill ${isCur ? "current" : ""}" style="--w:${Math.max(v > 0 ? 4 : 0, (v / maxV) * 100).toFixed(1)}%"></div></div>
                    <span class="yoy-num">${formatter(v)}</span>
                  </div>
                `;
              }).join("")}
            </div>
          </div>
        `;
      };
      slides.push({
        id: "years",
        duration: 8500,
        scrollFit: true,
        html: `
          <div class="slide-split">
            <div class="slide-col">
              <div class="step"><p class="eyebrow">Year by Year</p><h2 class="title">Posterizarr over time</h2></div>
              <p class="subtitle step">Comparing every year from the initial 2024 script release to the WebUI launch in 2025 and the modular v4 platform in 2026.</p>
            </div>
            <div class="slide-col">
              <div class="yoy-table step">
                ${metricBlock("Human Commits", "humanCommits")}
                ${metricBlock("Releases Tagged", "releases")}
                ${metricBlock("Contributors", "contributors")}
                ${metricBlock("Codebase Files", "totalFiles")}
              </div>
            </div>
          </div>
        `,
      });
    }

    // 13. Summary & Share
    const topSubLabel = g.subsystems && g.subsystems[0] ? g.subsystems[0].label : "Core Engine";
    const otherYears = DATA.yearsAvailable.filter((y) => y !== year);
    slides.push({
      id: "summary",
      duration: 0,
      scrollFit: true,
      html: `
        <div class="slide-split">
          <div class="slide-col">
            <div class="step"><p class="eyebrow">Posterizarr Wrapped ${esc(year)}</p><h2 class="title">${esc(yData.era)}</h2></div>
            <div class="stat-grid step">
              <div class="card featured">
                <div class="card-k">Human Commits</div>
                <div class="card-v">${fmtNum(g.humanCommits)}</div>
                <div class="card-s">${vs && vs.commitsDeltaPct !== null ? `${vs.commitsDeltaPct > 0 ? "+" : ""}${vs.commitsDeltaPct}% YoY` : "Year 1"}</div>
              </div>
              <div class="card">
                <div class="card-k">Releases</div>
                <div class="card-v">${fmtNum(rel.count)}</div>
                <div class="card-s">${esc(rel.lastTag || "—")}</div>
              </div>
              <div class="card">
                <div class="card-k">Contributors</div>
                <div class="card-v">${fmtNum(contrib.total)}</div>
                <div class="card-s">+${fmtNum(contrib.newContributors)} new</div>
              </div>
              <div class="card">
                <div class="card-k">Top Focus</div>
                <div class="card-v" style="font-size:1.0em">${esc(topSubLabel)}</div>
                <div class="card-s">${overview.stars ? `★ ${fmtNum(overview.stars)} repo stars` : `${fmtNum(g.activeDays)} active days`}</div>
              </div>
            </div>
            ${(DATA.docker && DATA.docker.totalPulls && year === DATA.defaultYear) || (tel && tel.totalInstances) ? `
              <div class="pill-row step">
                ${DATA.docker && DATA.docker.totalPulls && year === DATA.defaultYear ? `<span class="pill accent">🐳 ${esc(DATA.docker.totalPullsFormatted || fmtCompact(DATA.docker.totalPulls))} Docker pulls</span>` : ""}
                ${tel && tel.totalInstances ? `<span class="pill">🌍 ${fmtNum(tel.totalInstances)} fleet${tel.countryCount ? ` · ${tel.countryCount} countries` : ""}</span>` : ""}
              </div>
            ` : ""}
          </div>
          <div class="slide-col">
            <div class="share-panel summary-actions interactive-safe step">
              <div class="card-k">Keep Exploring</div>
              <div class="btn-row">
                <button type="button" class="btn-primary" id="btn-replay">Replay Story</button>
                <button type="button" class="btn-secondary" id="btn-celebrate-again">Fireworks 🎉</button>
              </div>
              ${otherYears.length ? `
                <div class="pill-row" style="justify-content:center; margin-top:0.25em">
                  ${otherYears.map((oy) => `<button type="button" class="yr-btn interactive-safe" data-switch-year="${esc(oy)}" style="border:1px solid rgba(255,255,255,0.14)">View ${esc(oy)}</button>`).join("")}
                </div>
              ` : ""}
            </div>
          </div>
        </div>
      `,
    });

    return slides;
  }

  function renderYearSwitcher() {
    yearSwitcherEl.innerHTML = DATA.yearsAvailable
      .map((y) => `<button type="button" class="yr-btn ${y === currentYear ? "active" : ""}" data-year="${esc(y)}">${esc(y)}</button>`)
      .join("");
    yearSwitcherEl.querySelectorAll("[data-year]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        switchYear(btn.dataset.year);
      });
    });
  }

  function renderSlides() {
    activeSlides = buildSlidesForYear(currentYear);
    progressEl.innerHTML = activeSlides
      .map((s, idx) => `<button type="button" class="prog-seg" data-idx="${idx}" aria-label="Slide ${idx + 1}: ${esc(s.id)}"><b></b></button>`)
      .join("");
    progressEl.querySelectorAll(".prog-seg").forEach((seg) => {
      seg.addEventListener("click", (e) => {
        e.stopPropagation();
        goToSlide(Number(seg.dataset.idx));
      });
    });

    slidesEl.innerHTML = activeSlides
      .map((s) => `<article class="slide ${s.scrollFit ? "scroll-fit" : ""}" data-id="${esc(s.id)}">${s.html}</article>`)
      .join("");

    bindSummaryActions();
  }

  function bindSummaryActions() {
    const replayBtn = document.getElementById("btn-replay");
    const fxBtn = document.getElementById("btn-celebrate-again");
    if (replayBtn) replayBtn.addEventListener("click", (e) => { e.stopPropagation(); goToSlide(0); });
    if (fxBtn) fxBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (window.PosterizarrFX) window.PosterizarrFX.celebrate("finale");
    });
    slidesEl.querySelectorAll("[data-switch-year]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        switchYear(btn.dataset.switchYear);
      });
    });
  }

  function updatePalette(slideId) {
    const [a, b] = PALETTES[slideId] || ["#ff880d", "#7c2d12"];
    document.documentElement.style.setProperty("--a", a);
    document.documentElement.style.setProperty("--b", b);
  }

  function goToSlide(index) {
    clearTimers();
    if (window.PosterizarrFX) window.PosterizarrFX.clearBursts();
    slideIndex = Math.max(0, Math.min(activeSlides.length - 1, index));

    const slideNodes = slidesEl.querySelectorAll(".slide");
    slideNodes.forEach((el, idx) => {
      el.classList.toggle("active", idx === slideIndex);
      el.classList.toggle("on-summary", idx === slideIndex && activeSlides[idx].id === "summary");
      el.querySelectorAll(".step").forEach((st) => st.classList.remove("in"));
    });

    const segs = progressEl.querySelectorAll(".prog-seg");
    segs.forEach((seg, idx) => {
      seg.classList.toggle("done", idx < slideIndex);
      seg.classList.toggle("active", idx === slideIndex);
      const fill = seg.querySelector("b");
      fill.style.width = idx < slideIndex ? "100%" : "0%";
    });

    const curSlide = activeSlides[slideIndex];
    const activeEl = slideNodes[slideIndex];
    updatePalette(curSlide.id);

    slideCounterEl.textContent = `${slideIndex + 1} / ${activeSlides.length}`;
    if (hintTextEl) {
      hintTextEl.textContent = curSlide.id === "summary" ? "Replay or switch years" : "← → keys · F fireworks";
    }
    navPrevEl.disabled = slideIndex === 0;
    navNextEl.disabled = slideIndex === activeSlides.length - 1;

    // Stagger step reveals
    const steps = Array.from(activeEl.querySelectorAll(".step"));
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    steps.forEach((st, i) => {
      const delay = reduced ? 0 : i * 240;
      const t = setTimeout(() => {
        st.classList.add("in");
        animateCountUps(st);
      }, delay);
      stepTimers.push(t);
    });

    // Slide celebrations
    if (!reduced && window.PosterizarrFX) {
      const celebrationDelay = {
        intro: 350,
        velocity: 720,
        releases: 520,
        community: 580,
        docker: 500,
        telemetry: 550,
        years: 620,
        summary: 320,
      };
      const fxPreset = curSlide.id === "summary"
        ? "finale"
        : curSlide.id === "docker"
          ? "releases"
          : curSlide.id === "telemetry"
            ? "community"
            : curSlide.id;
      if (Object.prototype.hasOwnProperty.call(celebrationDelay, curSlide.id)) {
        const fxTimer = setTimeout(() => {
          window.PosterizarrFX.celebrate(fxPreset);
        }, celebrationDelay[curSlide.id]);
        stepTimers.push(fxTimer);
      }
    }

    // Progress bar & auto-advance
    if (autoPlay && curSlide.duration > 0 && slideIndex < activeSlides.length - 1) {
      const fillEl = segs[slideIndex].querySelector("b");
      const start = performance.now();
      const dur = curSlide.duration;
      const tick = (now) => {
        if (!autoPlay) return;
        const pct = Math.min(100, ((now - start) / dur) * 100);
        fillEl.style.width = `${pct.toFixed(2)}%`;
        if (pct < 100) {
          progressRaf = requestAnimationFrame(tick);
        }
      };
      progressRaf = requestAnimationFrame(tick);
      slideAutoTimer = setTimeout(() => goToSlide(slideIndex + 1), dur);
    } else if (curSlide.duration === 0) {
      segs[slideIndex].querySelector("b").style.width = "100%";
    }
  }

  function revealAllStepsOrNext() {
    const activeEl = slidesEl.querySelectorAll(".slide")[slideIndex];
    if (!activeEl) return;
    const pending = Array.from(activeEl.querySelectorAll(".step:not(.in)"));
    if (pending.length > 0) {
      stepTimers.forEach((t) => clearTimeout(t));
      stepTimers = [];
      pending.forEach((st) => {
        st.classList.add("in");
        animateCountUps(st);
      });
      return;
    }
    if (slideIndex < activeSlides.length - 1) {
      goToSlide(slideIndex + 1);
    }
  }

  function toggleAutoPlay() {
    autoPlay = !autoPlay;
    playToggleEl.classList.toggle("paused", !autoPlay);
    playToggleEl.setAttribute("aria-label", autoPlay ? "Pause auto-advance" : "Resume auto-advance");
    if (!autoPlay) {
      clearTimeout(slideAutoTimer);
      if (progressRaf) cancelAnimationFrame(progressRaf);
    } else {
      goToSlide(slideIndex);
    }
  }

  function switchYear(year) {
    if (!DATA.years[year] || year === currentYear) return;
    currentYear = year;
    const url = new URL(window.location.href);
    url.searchParams.set("year", year);
    window.history.replaceState(null, "", url.toString());
    renderYearSwitcher();
    renderSlides();
    goToSlide(0);
  }

  // Event listeners — smart non-blocking navigation on slides
  slidesEl.addEventListener("click", (e) => {
    if (e.target.closest("button, a, input, select, textarea, [role='button'], .interactive-safe, .summary-actions, .share-panel")) {
      return;
    }
    if (activeSlides[slideIndex] && activeSlides[slideIndex].id === "summary") {
      return;
    }
    const rect = stageEl.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (relX < 0.26) {
      if (slideIndex > 0) goToSlide(slideIndex - 1);
    } else {
      revealAllStepsOrNext();
    }
  });

  navPrevEl.addEventListener("click", () => {
    if (slideIndex > 0) goToSlide(slideIndex - 1);
  });
  navNextEl.addEventListener("click", () => revealAllStepsOrNext());
  playToggleEl.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleAutoPlay();
  });
  if (fxTriggerEl) {
    fxTriggerEl.addEventListener("click", (e) => {
      e.stopPropagation();
      if (window.PosterizarrFX) window.PosterizarrFX.celebrate("party");
    });
  }
  jumpSummaryEl.addEventListener("click", (e) => {
    e.stopPropagation();
    goToSlide(activeSlides.length - 1);
  });

  stageEl.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1) return;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }, { passive: true });

  stageEl.addEventListener("touchend", (e) => {
    if (touchStartX === null || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    touchStartX = null;
    touchStartY = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      if (dx < 0 && slideIndex < activeSlides.length - 1) goToSlide(slideIndex + 1);
      else if (dx > 0 && slideIndex > 0) goToSlide(slideIndex - 1);
    }
  }, { passive: true });

  document.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === " ") {
      e.preventDefault();
      revealAllStepsOrNext();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (slideIndex > 0) goToSlide(slideIndex - 1);
    } else if (e.key === "p" || e.key === "P") {
      toggleAutoPlay();
    } else if (e.key === "f" || e.key === "F") {
      if (window.PosterizarrFX) window.PosterizarrFX.celebrate("party");
    } else if (e.key === "Home") {
      goToSlide(0);
    } else if (e.key === "End") {
      goToSlide(activeSlides.length - 1);
    } else if (/^[1-9]$/.test(e.key)) {
      const idx = Number(e.key) - 1;
      if (idx < activeSlides.length) goToSlide(idx);
    }
  });

  // Boot
  if (window.PosterizarrFX) window.PosterizarrFX.init();
  renderYearSwitcher();
  renderSlides();
  goToSlide(0);
})();
