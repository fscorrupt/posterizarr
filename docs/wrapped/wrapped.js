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
  const footActionEl = document.getElementById("foot-action");
  const navPrevEl = document.getElementById("nav-prev");
  const navNextEl = document.getElementById("nav-next");
  const toastEl = document.getElementById("toast");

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
  let isEncodingGif = false;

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

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.remove("show"), 2200);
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
              <div class="card-k">Share &amp; Export</div>
              <button type="button" class="btn-primary btn-gif" id="btn-download-gif">Download Full Story (GIF)</button>
              <div class="btn-row">
                <button type="button" class="btn-secondary" id="btn-download-png">PNG Card</button>
                <button type="button" class="btn-secondary" id="btn-copy-discord">Copy Summary</button>
              </div>
              <div class="btn-row">
                <button type="button" class="btn-secondary" id="btn-replay">Replay Story</button>
                <button type="button" class="btn-secondary" id="btn-celebrate-again">Fireworks 🎉</button>
              </div>
              ${otherYears.length ? `
                <div class="pill-row" style="justify-content:center; margin-top:0.15em">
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
    const gifBtn = document.getElementById("btn-download-gif");
    const dlBtn = document.getElementById("btn-download-png");
    const copyBtn = document.getElementById("btn-copy-discord");
    const replayBtn = document.getElementById("btn-replay");
    const fxBtn = document.getElementById("btn-celebrate-again");
    if (gifBtn) gifBtn.addEventListener("click", (e) => { e.stopPropagation(); downloadAnimatedGif(); });
    if (dlBtn) dlBtn.addEventListener("click", (e) => { e.stopPropagation(); downloadShareCardPng(); });
    if (copyBtn) copyBtn.addEventListener("click", (e) => { e.stopPropagation(); copyDiscordSummary(); });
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
      hintTextEl.textContent = curSlide.id === "summary" ? "Download GIF/PNG or switch years" : "← → keys · F fireworks";
    }
    if (footActionEl) {
      footActionEl.textContent = curSlide.id === "summary" ? "Copy Summary" : "Share & Export ↗";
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

  function copyDiscordSummary() {
    const yData = DATA.years[currentYear];
    const g = yData.git;
    const rel = yData.releases;
    const vs = yData.vsPrevYear;
    const overview = DATA.repoOverview || {};
    const tel = yData.telemetry || (currentYear === DATA.defaultYear ? DATA.telemetry : null);
    const topSub = g.subsystems && g.subsystems[0] ? g.subsystems[0].label : "Core Engine";
    const lines = [
      `**Posterizarr Wrapped ${currentYear}** — *${yData.era}*`,
      `• **Commits:** ${fmtNum(g.humanCommits)} human commits${vs && vs.commitsDeltaPct !== null ? ` (${vs.commitsDeltaPct > 0 ? "+" : ""}${vs.commitsDeltaPct}% vs ${vs.prevYear})` : ""}`,
      `• **Releases:** ${fmtNum(rel.count)} (${rel.firstTag || "—"} → ${rel.lastTag || "—"})`,
      `• **Contributors:** ${fmtNum(g.contributors.total)} (+${fmtNum(g.contributors.newContributors)} new)`,
      `• **Top Focus:** ${topSub} · Peak Month: ${g.peakMonth.monthName} (${g.peakMonth.commits})`,
      overview.stars ? `• **GitHub Stars:** ${fmtNum(overview.stars)} ★` : null,
      DATA.docker && DATA.docker.totalPulls && currentYear === DATA.defaultYear ? `• **Docker Pulls (GHCR):** ${fmtNum(DATA.docker.totalPulls)} (${DATA.docker.totalPullsFormatted || ""})` : null,
      tel && tel.totalInstances ? `• **Community Fleet:** ${fmtNum(tel.totalInstances)} active instances${tel.countryCount ? ` across ${tel.countryCount} countries` : ""}` : null,
      `https://fscorrupt.github.io/posterizarr/wrapped/?year=${currentYear}`,
    ].filter(Boolean);

    const text = lines.join("\n");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        () => showToast("Summary copied to clipboard!"),
        () => showToast("Clipboard blocked by browser")
      );
    } else {
      showToast("Clipboard unavailable");
    }
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function setFittedFont(ctx, text, maxWidth, startPx, minPx = 11, weight = 800) {
    let size = startPx;
    const str = String(text ?? "");
    while (size > minPx) {
      ctx.font = `${weight} ${size}px system-ui, -apple-system, sans-serif`;
      if (ctx.measureText(str).width <= maxWidth) return size;
      size -= 1;
    }
    ctx.font = `${weight} ${minPx}px system-ui, -apple-system, sans-serif`;
    return minPx;
  }

  function drawWrappedLines(ctx, text, x, y, maxWidth, lineHeight, maxLines = 2) {
    const words = String(text ?? "").trim().split(/\s+/).filter(Boolean);
    if (!words.length) return y;
    const lines = [];
    let current = "";
    for (let i = 0; i < words.length; i += 1) {
      const candidate = current ? `${current} ${words[i]}` : words[i];
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = words[i];
        if (lines.length === maxLines - 1) {
          // Pack remaining words onto last line with ellipsis if needed
          const rest = words.slice(i).join(" ");
          let clipped = rest;
          while (clipped.length > 3 && ctx.measureText(`${clipped}…`).width > maxWidth) {
            clipped = clipped.slice(0, -1).trimEnd();
          }
          lines.push(ctx.measureText(rest).width <= maxWidth ? rest : `${clipped}…`);
          current = "";
          break;
        }
      }
    }
    if (current && lines.length < maxLines) lines.push(current);
    lines.forEach((ln, idx) => ctx.fillText(ln, x, y + idx * lineHeight));
    return y + lines.length * lineHeight;
  }

  function drawCanvasFirework(ctx, cx, cy, bt, sparks, gravity = 46) {
    if (bt < 0 || bt > 1) return;
    if (bt < 0.25) {
      const flashA = (1 - bt / 0.25) * 0.85;
      const rad = 22 + bt * 150;
      const fg = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      fg.addColorStop(0, `rgba(255, 248, 220, ${flashA})`);
      fg.addColorStop(0.5, `rgba(255, 160, 40, ${flashA * 0.45})`);
      fg.addColorStop(1, "rgba(255, 136, 13, 0)");
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    const alpha = Math.pow(1 - bt, 1.25);
    const tailT = Math.max(0, bt - 0.16);
    const drag = 1 - bt * 0.34;
    const tailDrag = 1 - tailT * 0.34;
    ctx.lineCap = "round";

    for (const sp of sparks) {
      const sx = cx + Math.cos(sp.ang) * sp.spd * bt * drag;
      const sy = cy + Math.sin(sp.ang) * sp.spd * bt * drag + gravity * bt * bt;
      const tx = cx + Math.cos(sp.ang) * sp.spd * tailT * tailDrag;
      const ty = cy + Math.sin(sp.ang) * sp.spd * tailT * tailDrag + gravity * tailT * tailT;

      ctx.globalAlpha = alpha * 0.65;
      ctx.strokeStyle = sp.color;
      ctx.lineWidth = Math.max(1.1, sp.size * 0.9);
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(sx, sy);
      ctx.stroke();

      ctx.globalAlpha = alpha;
      ctx.fillStyle = bt < 0.35 ? "#fff8dc" : sp.color;
      ctx.beginPath();
      ctx.arc(sx, sy, sp.size * (1 - bt * 0.35), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function downloadShareCardPng() {
    const yData = DATA.years[currentYear];
    const g = yData.git;
    const rel = yData.releases;
    const vs = yData.vsPrevYear;
    const overview = DATA.repoOverview || {};
    const topSub = g.subsystems && g.subsystems[0] ? g.subsystems[0].label : "Core Engine";

    const W = 1080;
    const H = 1350;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");

    // Background gradient (pure vector/procedural so canvas is never tainted on file://)
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#1c130d");
    bg.addColorStop(0.45, "#0c0b0a");
    bg.addColorStop(1, "#180d07");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const glow1 = ctx.createRadialGradient(180, 120, 20, 180, 120, 540);
    glow1.addColorStop(0, "rgba(255, 136, 13, 0.34)");
    glow1.addColorStop(1, "rgba(255, 136, 13, 0)");
    ctx.fillStyle = glow1;
    ctx.fillRect(0, 0, W, H);

    const glow2 = ctx.createRadialGradient(920, 1220, 20, 920, 1220, 520);
    glow2.addColorStop(0, "rgba(178, 76, 12, 0.36)");
    glow2.addColorStop(1, "rgba(178, 76, 12, 0)");
    ctx.fillStyle = glow2;
    ctx.fillRect(0, 0, W, H);

    // Decorative golden firework burst with radial comet rays in hero corner
    const fxRng = mulberry32(Number(currentYear) * 7919 + 7);
    const fxCx = 860;
    const fxCy = 278;
    const pngRays = Array.from({ length: 42 }, (_, i) => ({
      ang: (Math.PI * 2 * i) / 42 + (fxRng() - 0.5) * 0.14,
      spd: 90 + fxRng() * 140,
      size: 2.2 + fxRng() * 2.8,
      color: i % 3 === 0 ? "#ffd43b" : i % 3 === 1 ? "#ff880d" : "#fff3bf",
    }));
    drawCanvasFirework(ctx, fxCx, fxCy, 0.42, pngRays, 18);

    // Header brand + badge
    ctx.fillStyle = "#ff880d";
    drawRoundedRect(ctx, 76, 78, 12, 52, 6);
    ctx.fill();

    ctx.fillStyle = "#f6f3ee";
    ctx.font = "800 44px system-ui, -apple-system, sans-serif";
    ctx.fillText("POSTERIZARR", 108, 118);

    ctx.fillStyle = "rgba(255, 136, 13, 0.18)";
    drawRoundedRect(ctx, 740, 76, 264, 54, 27);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 179, 109, 0.5)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "#ffb36d";
    ctx.font = "700 24px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`WRAPPED ${currentYear}`, 872, 111);
    ctx.textAlign = "left";

    // Hero Year & Era
    ctx.fillStyle = "#ffb36d";
    ctx.font = "700 26px system-ui, -apple-system, sans-serif";
    ctx.fillText(yData.era.toUpperCase(), 76, 232);

    ctx.fillStyle = "#ffffff";
    ctx.font = "900 132px system-ui, -apple-system, sans-serif";
    ctx.fillText(String(currentYear), 74, 358);

    ctx.fillStyle = "rgba(246, 243, 238, 0.78)";
    ctx.font = "500 30px system-ui, -apple-system, sans-serif";
    drawWrappedLines(ctx, yData.subtitle, 76, 404, 690, 36, 2);

    // 2x2 Stat Cards
    const cards = [
      {
        k: "HUMAN COMMITS",
        v: fmtNum(g.humanCommits),
        s: vs && vs.commitsDeltaPct !== null ? `${vs.commitsDeltaPct > 0 ? "+" : ""}${vs.commitsDeltaPct}% vs ${vs.prevYear}` : "Year 1",
      },
      {
        k: "RELEASES TAGGED",
        v: fmtNum(rel.count),
        s: `${rel.firstTag || "—"} → ${rel.lastTag || "—"}`,
      },
      {
        k: "CONTRIBUTORS",
        v: fmtNum(g.contributors.total),
        s: `+${fmtNum(g.contributors.newContributors)} new builders`,
      },
      {
        k: "TOP SUBSYSTEM",
        v: topSub.split(" (")[0],
        s: `Peak month: ${g.peakMonth.monthName} (${g.peakMonth.commits})`,
      },
    ];

    cards.forEach((c, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 76 + col * 476;
      const y = 486 + row * 236;
      ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
      drawRoundedRect(ctx, x, y, 452, 208, 24);
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = "rgba(246, 243, 238, 0.55)";
      ctx.font = "700 22px system-ui, -apple-system, sans-serif";
      ctx.fillText(c.k, x + 32, y + 52);

      ctx.fillStyle = "#ffffff";
      setFittedFont(ctx, c.v, 388, 56, 24, 800);
      ctx.fillText(c.v, x + 32, y + 126);

      ctx.fillStyle = "#ffb36d";
      setFittedFont(ctx, c.s, 388, 24, 16, 600);
      ctx.fillText(c.s, x + 32, y + 174);
    });

    // YoY Bar Strip
    ctx.fillStyle = "rgba(255, 255, 255, 0.05)";
    drawRoundedRect(ctx, 76, 976, 928, 244, 24);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
    ctx.stroke();

    ctx.fillStyle = "rgba(246, 243, 238, 0.65)";
    ctx.font = "700 22px system-ui, -apple-system, sans-serif";
    ctx.fillText("YEAR BY YEAR · HUMAN COMMITS", 108, 1024);

    const rows = DATA.yearComparison || [];
    const maxC = Math.max(1, ...rows.map((r) => r.humanCommits || 0));
    rows.slice(-4).forEach((r, idx) => {
      const ry = 1068 + idx * 42;
      const isCur = r.year === currentYear;
      ctx.fillStyle = isCur ? "#ffb36d" : "rgba(246, 243, 238, 0.72)";
      ctx.font = "800 24px system-ui, -apple-system, sans-serif";
      ctx.fillText(r.year, 108, ry);

      ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
      drawRoundedRect(ctx, 200, ry - 18, 620, 18, 9);
      ctx.fill();

      const bw = Math.max(16, (r.humanCommits / maxC) * 620);
      ctx.fillStyle = isCur ? "#ff880d" : "rgba(255, 255, 255, 0.36)";
      drawRoundedRect(ctx, 200, ry - 18, bw, 18, 9);
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "right";
      ctx.fillText(fmtNum(r.humanCommits), 968, ry);
      ctx.textAlign = "left";
    });

    // Footer
    ctx.fillStyle = "rgba(246, 243, 238, 0.56)";
    ctx.font = "600 22px system-ui, -apple-system, sans-serif";
    const pngTel = yData.telemetry || (currentYear === DATA.defaultYear ? DATA.telemetry : null);
    const footParts = [`github.com/${DATA.repo}`];
    if (overview.stars) footParts.push(`★ ${fmtNum(overview.stars)}`);
    if (DATA.docker && DATA.docker.totalPulls && currentYear === DATA.defaultYear) footParts.push(`${DATA.docker.totalPullsFormatted || fmtCompact(DATA.docker.totalPulls)} pulls`);
    if (pngTel && pngTel.totalInstances) footParts.push(`${fmtNum(pngTel.totalInstances)} fleet`);
    ctx.fillText(footParts.join("  ·  "), 76, 1286);

    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `posterizarr-wrapped-${currentYear}.png`;
    a.click();
    showToast("Share card downloaded!");
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function easeOutCubic(x) {
    const c = Math.max(0, Math.min(1, x));
    return 1 - Math.pow(1 - c, 3);
  }

  function easeOutBack(x) {
    const c = Math.max(0, Math.min(1, x));
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2);
  }

  async function downloadAnimatedGif() {
    if (isEncodingGif) return;
    if (!window.PosterizarrGifEncoder) {
      showToast("GIF encoder unavailable");
      return;
    }

    const gifBtn = document.getElementById("btn-download-gif");
    const origLabel = gifBtn ? gifBtn.textContent : "";
    isEncodingGif = true;
    if (gifBtn) {
      gifBtn.disabled = true;
      gifBtn.textContent = "Rendering Reel… 0%";
    }

    try {
      const yData = DATA.years[currentYear];
      const g = yData.git;
      const rel = yData.releases;
      const vs = yData.vsPrevYear;
      const overview = DATA.repoOverview || {};
      const dk = DATA.docker || null;
      const tel = yData.telemetry || (currentYear === DATA.defaultYear ? DATA.telemetry : null);
      const topSub = g.subsystems && g.subsystems[0] ? g.subsystems[0].label : "Core Engine";

      const W = 720;
      const H = 450;
      const DELAY_CS = 9; // ~11 fps

      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const encoder = window.PosterizarrGifEncoder.createGifEncoder(W, H, { loop: 0, delayCs: DELAY_CS });

      const rng = mulberry32(Number(currentYear) * 9973 + 42);
      const makeBurstSparks = (count, colors, minSpd = 65, maxSpd = 155) => (
        Array.from({ length: count }, (_, idx) => ({
          ang: (Math.PI * 2 * idx) / count + (rng() - 0.5) * 0.16,
          spd: minSpd + rng() * (maxSpd - minSpd),
          size: 1.6 + rng() * 1.9,
          color: colors[Math.floor(rng() * colors.length)],
        }))
      );

      const embers = Array.from({ length: 30 }, () => ({
        x: rng() * W,
        y: rng() * H,
        r: 1.0 + rng() * 1.7,
        speed: 140 + rng() * 180,
        phase: rng() * Math.PI * 2,
        color: rng() < 0.5 ? "#ffb36d" : "#ffd43b",
      }));

      const confettiColors = ["#ff880d", "#ffd43b", "#4ade80", "#38bdf8", "#fb7185", "#ffffff"];
      const confetti = Array.from({ length: 56 }, () => ({
        x: 24 + rng() * (W - 48),
        y0: -18 - rng() * 130,
        vx: (rng() - 0.5) * 90,
        vy: 230 + rng() * 190,
        w: 5 + rng() * 5,
        h: 3 + rng() * 3.5,
        rot0: rng() * Math.PI * 2,
        vRot: (rng() - 0.5) * 10,
        color: confettiColors[Math.floor(rng() * confettiColors.length)],
        delay: rng() * 0.35,
      }));

      const introSparks1 = makeBurstSparks(38, ["#ff880d", "#ffd43b", "#fff3bf", "#ffffff"], 75, 165);
      const introSparks2 = makeBurstSparks(34, ["#ffb36d", "#ffd43b", "#38bdf8", "#ffffff"], 65, 145);
      const relSparks = makeBurstSparks(36, ["#ff880d", "#ffd43b", "#fb7185", "#ffffff"], 65, 145);
      const finaleSparks1 = makeBurstSparks(42, ["#ff880d", "#ffd43b", "#fff3bf", "#ffffff"], 80, 175);
      const finaleSparks2 = makeBurstSparks(38, ["#38bdf8", "#4ade80", "#ffd43b", "#ffffff"], 70, 160);
      const finaleSparks3 = makeBurstSparks(38, ["#fb7185", "#ffb36d", "#ffd43b", "#ffffff"], 70, 155);

      const scenes = activeSlides.map((s) => ({
        id: s.id,
        frames: s.id === "summary" ? 16 : 10,
        holdCs: s.id === "summary" ? 150 : 110,
      }));
      const totalFrames = scenes.reduce((acc, s) => acc + s.frames, 0);

      const yoyRows = (DATA.yearComparison || []).slice(-4);
      const maxCommitRow = Math.max(1, ...yoyRows.map((r) => r.humanCommits || 0));
      const maxRelRow = Math.max(1, ...yoyRows.map((r) => r.releases || 0));
      const maxContribRow = Math.max(1, ...yoyRows.map((r) => r.contributors || 0));
      const maxFilesRow = Math.max(1, ...yoyRows.map((r) => r.totalFiles || 0));

      let globalFrame = 0;

      for (let sIdx = 0; sIdx < scenes.length; sIdx += 1) {
        const sc = scenes[sIdx];
        for (let lf = 0; lf < sc.frames; lf += 1) {
          const st = sc.frames > 1 ? lf / (sc.frames - 1) : 1;
          const gt = totalFrames > 1 ? globalFrame / (totalFrames - 1) : 1;
          const enter = easeOutCubic(Math.min(1, st / 0.3));
          const animP = easeOutCubic(Math.min(1, st / 0.7));

          // Background
          const bg = ctx.createLinearGradient(0, 0, W, H);
          bg.addColorStop(0, "#19120d");
          bg.addColorStop(0.5, "#0a0908");
          bg.addColorStop(1, "#140c07");
          ctx.fillStyle = bg;
          ctx.fillRect(0, 0, W, H);

          const isCool = sc.id === "docker" || sc.id === "telemetry";
          const ox1 = 120 + Math.sin(gt * Math.PI * 2) * 45;
          const oy1 = 75 + Math.cos(gt * Math.PI * 2) * 28;
          const glow1 = ctx.createRadialGradient(ox1, oy1, 10, ox1, oy1, 320);
          glow1.addColorStop(0, isCool ? "rgba(56, 189, 248, 0.28)" : "rgba(255, 136, 13, 0.34)");
          glow1.addColorStop(1, "rgba(0, 0, 0, 0)");
          ctx.fillStyle = glow1;
          ctx.fillRect(0, 0, W, H);

          const ox2 = W - 110 + Math.cos(gt * Math.PI * 2) * 40;
          const oy2 = H - 70 + Math.sin(gt * Math.PI * 2) * 25;
          const glow2 = ctx.createRadialGradient(ox2, oy2, 10, ox2, oy2, 290);
          glow2.addColorStop(0, isCool ? "rgba(12, 74, 110, 0.42)" : "rgba(178, 76, 12, 0.34)");
          glow2.addColorStop(1, "rgba(0, 0, 0, 0)");
          ctx.fillStyle = glow2;
          ctx.fillRect(0, 0, W, H);

          // Floating embers
          for (const e of embers) {
            const ey = ((e.y - gt * e.speed) % H + H) % H;
            const ex = e.x + Math.sin(gt * Math.PI * 8 + e.phase) * 7;
            ctx.globalAlpha = 0.25 + 0.28 * Math.sin(gt * Math.PI * 10 + e.phase);
            ctx.fillStyle = e.color;
            ctx.beginPath();
            ctx.arc(ex, ey, e.r, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = 1;

          // Segmented top progress bar matching exact activeSlides count
          const segGap = 4;
          const segW = (W - 64 - segGap * (scenes.length - 1)) / scenes.length;
          for (let pIdx = 0; pIdx < scenes.length; pIdx += 1) {
            const sx = 32 + pIdx * (segW + segGap);
            ctx.fillStyle = "rgba(255, 255, 255, 0.18)";
            drawRoundedRect(ctx, sx, 16, segW, 3.5, 2);
            ctx.fill();
            const fillPct = pIdx < sIdx ? 1 : pIdx === sIdx ? st : 0;
            if (fillPct > 0) {
              ctx.fillStyle = pIdx === sIdx ? "#ffb36d" : "#f6f3ee";
              drawRoundedRect(ctx, sx, 16, Math.max(2, segW * fillPct), 3.5, 2);
              ctx.fill();
            }
          }

          // Brand header
          ctx.fillStyle = "#ff880d";
          drawRoundedRect(ctx, 32, 32, 6, 22, 3);
          ctx.fill();
          ctx.fillStyle = "#f6f3ee";
          ctx.font = "800 18px system-ui, -apple-system, sans-serif";
          ctx.fillText("POSTERIZARR", 46, 50);

          ctx.fillStyle = "rgba(255, 136, 13, 0.2)";
          drawRoundedRect(ctx, W - 160, 31, 128, 25, 12.5);
          ctx.fill();
          ctx.strokeStyle = "rgba(255, 179, 109, 0.55)";
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.fillStyle = "#ffb36d";
          ctx.font = "700 11.5px system-ui, -apple-system, sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(`WRAPPED ${currentYear}`, W - 96, 47.5);
          ctx.textAlign = "left";

          // Scene content
          ctx.save();
          if (sc.id === "intro") {
            drawCanvasFirework(ctx, 560, 125, st / 0.72, introSparks1, 42);
            drawCanvasFirework(ctx, 430, 295, (st - 0.22) / 0.72, introSparks2, 38);

            const pop = easeOutBack(Math.min(1, st / 0.35));
            ctx.globalAlpha = enter;

            // Era badge
            ctx.fillStyle = "rgba(255, 136, 13, 0.2)";
            const eraTxt = yData.era.toUpperCase();
            ctx.font = "700 11px system-ui, -apple-system, sans-serif";
            const eraW = Math.min(280, ctx.measureText(eraTxt).width + 26);
            drawRoundedRect(ctx, 36, 86, eraW, 24, 12);
            ctx.fill();
            ctx.strokeStyle = "rgba(255, 179, 109, 0.5)";
            ctx.stroke();
            ctx.fillStyle = "#ffb36d";
            ctx.fillText(eraTxt, 49, 102);

            ctx.save();
            ctx.translate(36, 186);
            ctx.scale(0.84 + 0.16 * pop, 0.84 + 0.16 * pop);
            ctx.fillStyle = "#ffffff";
            ctx.font = "900 76px system-ui, -apple-system, sans-serif";
            ctx.fillText(String(currentYear), -2, 0);
            ctx.restore();

            ctx.fillStyle = "#f6f3ee";
            ctx.font = "700 28px Georgia, serif";
            ctx.fillText("Posterizarr Wrapped", 36, 224);

            ctx.fillStyle = "rgba(246, 243, 238, 0.82)";
            ctx.font = "500 14.5px system-ui, -apple-system, sans-serif";
            drawWrappedLines(ctx, yData.subtitle, 36, 254, 310, 20, 2);

            // Right: 3 tilted showcase cards
            const fanCards = [
              { k: "COMMITS", v: fmtNum(g.humanCommits), s: "human commits", ang: -0.07, x: 376, y: 124 },
              { k: "LATEST TAG", v: `v${(rel.lastTag || currentYear).replace(/^v/, "")}`, s: `${fmtNum(rel.count)} releases`, ang: 0.0, x: 482, y: 112, hi: true },
              { k: dk && currentYear === DATA.defaultYear ? "GHCR PULLS" : "BUILDERS", v: dk && currentYear === DATA.defaultYear ? (dk.totalPullsFormatted || fmtCompact(dk.totalPulls)) : fmtNum(g.contributors.total), s: dk && currentYear === DATA.defaultYear ? "total pulls" : "contributors", ang: 0.07, x: 588, y: 124 },
            ];
            fanCards.forEach((fc, idx) => {
              const cp = easeOutCubic((st - idx * 0.08) / 0.35);
              if (cp <= 0) return;
              ctx.save();
              ctx.globalAlpha = cp;
              ctx.translate(fc.x + 48, fc.y + 72 + (1 - cp) * 16);
              ctx.rotate(fc.ang);
              ctx.fillStyle = fc.hi ? "rgba(255, 136, 13, 0.22)" : "rgba(255, 255, 255, 0.08)";
              drawRoundedRect(ctx, -48, -72, 96, 144, 12);
              ctx.fill();
              ctx.strokeStyle = fc.hi ? "rgba(255, 212, 59, 0.65)" : "rgba(255, 179, 109, 0.35)";
              ctx.lineWidth = 1.4;
              ctx.stroke();

              ctx.fillStyle = "#ffb36d";
              ctx.font = "700 9px system-ui, -apple-system, sans-serif";
              ctx.fillText(fc.k, -38, -46);

              ctx.fillStyle = "#ffffff";
              setFittedFont(ctx, fc.v, 76, 22, 13, 900);
              ctx.fillText(fc.v, -38, 6);

              ctx.fillStyle = "rgba(246, 243, 238, 0.78)";
              setFittedFont(ctx, fc.s, 76, 10.5, 8.5, 600);
              ctx.fillText(fc.s, -38, 48);
              ctx.restore();
            });
          } else if (sc.id === "velocity") {
            ctx.globalAlpha = enter;
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 11px system-ui, -apple-system, sans-serif";
            ctx.fillText("DEVELOPMENT VELOCITY", 36, 92);

            ctx.fillStyle = "#ffffff";
            ctx.font = "900 66px system-ui, -apple-system, sans-serif";
            ctx.fillText(fmtNum(Math.round(g.humanCommits * animP)), 36, 162);

            ctx.fillStyle = "rgba(246, 243, 238, 0.84)";
            ctx.font = "500 15px system-ui, -apple-system, sans-serif";
            ctx.fillText(`human commits shipped in ${currentYear}`, 36, 190);

            if (vs && vs.commitsDeltaPct !== null) {
              const sign = vs.commitsDeltaPct > 0 ? "+" : "";
              const pillTxt = `${sign}${vs.commitsDeltaPct}% vs ${vs.prevYear}`;
              ctx.fillStyle = "rgba(74, 222, 128, 0.16)";
              ctx.font = "700 11.5px system-ui, -apple-system, sans-serif";
              const pw = ctx.measureText(pillTxt).width + 22;
              drawRoundedRect(ctx, 36, 210, pw, 24, 12);
              ctx.fill();
              ctx.strokeStyle = "rgba(74, 222, 128, 0.45)";
              ctx.stroke();
              ctx.fillStyle = "#86efac";
              ctx.fillText(pillTxt, 47, 226);
            }

            const avgDay = g.activeDays ? (g.humanCommits / g.activeDays).toFixed(1) : "—";
            const vCards = [
              { k: "LINES ADDED", v: `+${fmtCompact(Math.round(g.linesAdded * animP))}`, s: `-${fmtCompact(g.linesDeleted)} removed` },
              { k: "ACTIVE CODING DAYS", v: fmtNum(Math.round(g.activeDays * animP)), s: `${avgDay} commits / day` },
              { k: "FILES TOUCHED", v: fmtNum(Math.round(g.filesTouched * animP)), s: "unique paths modified" },
              { k: "NET GROWTH", v: `${g.netLines >= 0 ? "+" : ""}${fmtCompact(Math.round(g.netLines * animP))}`, s: `net lines in ${currentYear}` },
            ];
            vCards.forEach((vc, idx) => {
              const x = 356 + (idx % 2) * 168;
              const y = 96 + Math.floor(idx / 2) * 136;
              ctx.fillStyle = "rgba(255, 255, 255, 0.065)";
              drawRoundedRect(ctx, x, y, 156, 122, 12);
              ctx.fill();
              ctx.strokeStyle = idx === 0 ? "rgba(255, 179, 109, 0.48)" : "rgba(255, 255, 255, 0.14)";
              ctx.stroke();
              ctx.fillStyle = "rgba(246, 243, 238, 0.58)";
              ctx.font = "700 10px system-ui, -apple-system, sans-serif";
              ctx.fillText(vc.k, x + 14, y + 26);
              ctx.fillStyle = "#ffffff";
              setFittedFont(ctx, vc.v, 128, 30, 14, 800);
              ctx.fillText(vc.v, x + 14, y + 72);
              ctx.fillStyle = "#ffb36d";
              setFittedFont(ctx, vc.s, 128, 11.5, 9, 600);
              ctx.fillText(vc.s, x + 14, y + 102);
            });
          } else if (sc.id === "months") {
            ctx.globalAlpha = enter;
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 11px system-ui, -apple-system, sans-serif";
            ctx.fillText("MONTHLY MOMENTUM", 36, 92);
            ctx.fillStyle = "#ffffff";
            ctx.font = "700 32px Georgia, serif";
            drawWrappedLines(ctx, `${g.peakMonth.monthName} was peak Posterizarr`, 36, 134, 290, 38, 2);

            ctx.fillStyle = "rgba(255, 136, 13, 0.14)";
            drawRoundedRect(ctx, 36, 230, 290, 118, 14);
            ctx.fill();
            ctx.strokeStyle = "rgba(255, 179, 109, 0.45)";
            ctx.stroke();
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 10px system-ui, -apple-system, sans-serif";
            ctx.fillText("PEAK MONTH", 52, 256);
            ctx.fillStyle = "#ffffff";
            setFittedFont(ctx, `${g.peakMonth.monthName} · ${fmtNum(g.peakMonth.commits)} commits`, 258, 23, 14, 800);
            ctx.fillText(`${g.peakMonth.monthName} · ${fmtNum(g.peakMonth.commits)} commits`, 52, 292);
            ctx.fillStyle = "rgba(246, 243, 238, 0.78)";
            setFittedFont(ctx, rel.busiestReleaseMonth ? `Busiest release month: ${rel.busiestReleaseMonth}` : "Steady shipping across the year", 258, 12, 9.5, 500);
            ctx.fillText(rel.busiestReleaseMonth ? `Busiest release month: ${rel.busiestReleaseMonth}` : "Steady shipping across the year", 52, 324);

            ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
            drawRoundedRect(ctx, 348, 86, 336, 286, 14);
            ctx.fill();
            ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
            ctx.stroke();

            const prevM = vs && Array.isArray(vs.prevMonthlyCommits) ? vs.prevMonthlyCommits : null;
            const mMax = Math.max(1, ...g.monthlyCommits, ...(prevM || [0]));
            const prevPts = [];
            for (let m = 0; m < 12; m += 1) {
              const val = g.monthlyCommits[m] || 0;
              const bx = 366 + m * 25.5;
              const bh = Math.max(val > 0 ? 4 : 1, (val / mMax) * 195 * animP);
              const by = 326 - bh;
              const isPk = m === g.peakMonth.monthIndex;
              ctx.fillStyle = isPk ? "#ff880d" : "rgba(255, 255, 255, 0.28)";
              drawRoundedRect(ctx, bx, by, 17, bh, 4);
              ctx.fill();
              if (isPk || m % 2 === 0) {
                ctx.fillStyle = isPk ? "#ffb36d" : "rgba(246, 243, 238, 0.75)";
                ctx.font = "700 9px system-ui, -apple-system, sans-serif";
                ctx.textAlign = "center";
                ctx.fillText(String(Math.round(val * animP)), bx + 8.5, by - 5);
              }
              ctx.fillStyle = "rgba(246, 243, 238, 0.58)";
              ctx.font = "600 9px system-ui, -apple-system, sans-serif";
              ctx.textAlign = "center";
              ctx.fillText(MONTH_SHORT[m][0], bx + 8.5, 344);
              ctx.textAlign = "left";
              if (prevM) {
                const pv = prevM[m] || 0;
                prevPts.push([bx + 8.5, 326 - (pv / mMax) * 195]);
              }
            }
            if (prevPts.length) {
              ctx.save();
              ctx.globalAlpha = animP * 0.82;
              ctx.strokeStyle = "#ffb36d";
              ctx.lineWidth = 2;
              ctx.setLineDash([4, 3]);
              ctx.beginPath();
              prevPts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
              ctx.stroke();
              ctx.restore();
            }
            ctx.fillStyle = "rgba(246, 243, 238, 0.65)";
            ctx.font = "600 10px system-ui, -apple-system, sans-serif";
            ctx.fillText(`${currentYear} bars${prevM ? ` · ${vs.prevYear} dashed` : ""}`, 366, 362);
          } else if (sc.id === "rhythm") {
            ctx.globalAlpha = enter;
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 11px system-ui, -apple-system, sans-serif";
            ctx.fillText("BUILDER RHYTHM", 36, 90);
            ctx.fillStyle = "#ffffff";
            ctx.font = "700 30px Georgia, serif";
            drawWrappedLines(ctx, g.codingPersona, 36, 128, 290, 34, 2);

            const peakHr = `${String(g.peakHour).padStart(2, "0")}:00`;
            const rLeft = [
              { k: "LONGEST STREAK", v: `${Math.round(g.longestStreak.days * animP)} days`, s: `${g.longestStreak.startDate || ""} → ${g.longestStreak.endDate || ""}` },
              { k: "PEAK HOUR", v: peakHr, s: `${g.nightOwlPct}% late-night (21:00–05:00)` },
            ];
            rLeft.forEach((rc, idx) => {
              const x = 36 + idx * 150;
              ctx.fillStyle = "rgba(255, 255, 255, 0.065)";
              drawRoundedRect(ctx, x, 174, 140, 90, 12);
              ctx.fill();
              ctx.strokeStyle = idx === 0 ? "rgba(255, 179, 109, 0.45)" : "rgba(255, 255, 255, 0.14)";
              ctx.stroke();
              ctx.fillStyle = "rgba(246, 243, 238, 0.56)";
              ctx.font = "700 9.5px system-ui, -apple-system, sans-serif";
              ctx.fillText(rc.k, x + 12, 196);
              ctx.fillStyle = "#ffffff";
              setFittedFont(ctx, rc.v, 116, 22, 13, 800);
              ctx.fillText(rc.v, x + 12, 226);
              ctx.fillStyle = "#ffb36d";
              setFittedFont(ctx, rc.s, 116, 10, 8, 600);
              ctx.fillText(rc.s, x + 12, 248);
            });

            if (g.busiestDay && g.busiestDay.date) {
              ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
              drawRoundedRect(ctx, 36, 276, 290, 92, 12);
              ctx.fill();
              ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
              ctx.stroke();
              ctx.fillStyle = "rgba(246, 243, 238, 0.56)";
              ctx.font = "700 9.5px system-ui, -apple-system, sans-serif";
              ctx.fillText(`BUSIEST DAY · ${g.busiestDay.date}`, 48, 298);
              ctx.fillStyle = "#ffffff";
              ctx.font = "800 22px system-ui, -apple-system, sans-serif";
              ctx.fillText(`${fmtNum(g.busiestDay.commits)} commits`, 48, 326);
              ctx.fillStyle = "#ffb36d";
              setFittedFont(ctx, g.busiestDay.sampleSubject || "", 264, 11, 8.5, 500);
              ctx.fillText(g.busiestDay.sampleSubject || "", 48, 350);
            }

            ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
            drawRoundedRect(ctx, 352, 86, 332, 148, 12);
            ctx.fill();
            ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
            ctx.stroke();
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 10px system-ui, -apple-system, sans-serif";
            ctx.fillText(`WEEKDAYS · ${g.weekendSharePct}% ON WEEKENDS`, 368, 108);
            const maxWk = Math.max(1, ...g.weekdayCommits);
            const pkWk = g.weekdayCommits.indexOf(maxWk);
            g.weekdayCommits.forEach((cnt, idx) => {
              const wx = 368 + idx * 44;
              const bh = Math.max(6, (cnt / maxWk) * 76 * animP);
              ctx.fillStyle = idx === pkWk ? "#ff880d" : "rgba(255, 255, 255, 0.28)";
              drawRoundedRect(ctx, wx, 204 - bh, 32, bh, 5);
              ctx.fill();
              ctx.fillStyle = "rgba(246, 243, 238, 0.65)";
              ctx.font = "700 9.5px system-ui, -apple-system, sans-serif";
              ctx.textAlign = "center";
              ctx.fillText(WEEKDAY_SHORT[idx], wx + 16, 222);
              ctx.textAlign = "left";
            });

            ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
            drawRoundedRect(ctx, 352, 246, 332, 122, 12);
            ctx.fill();
            ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
            ctx.stroke();
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 10px system-ui, -apple-system, sans-serif";
            ctx.fillText("24-HOUR CLOCK (00:00 → 23:00)", 368, 268);
            const hrs = g.hourlyCommits || new Array(24).fill(0);
            const maxHr = Math.max(1, ...hrs);
            hrs.forEach((cnt, hr) => {
              const hx = 368 + hr * 12.6;
              const bh = Math.max(4, (cnt / maxHr) * 66 * animP);
              ctx.fillStyle = hr === g.peakHour ? "#ff880d" : "rgba(255, 255, 255, 0.26)";
              drawRoundedRect(ctx, hx, 350 - bh, 9.5, bh, 2.5);
              ctx.fill();
            });
          } else if (sc.id === "architecture") {
            ctx.globalAlpha = enter;
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 11px system-ui, -apple-system, sans-serif";
            ctx.fillText("WHERE THE WORK WENT", 36, 92);
            ctx.fillStyle = "#ffffff";
            ctx.font = "700 28px Georgia, serif";
            drawWrappedLines(ctx, `${topSub} led the year`, 36, 130, 290, 34, 2);

            const topObj = (g.subsystems && g.subsystems[0]) || { sharePct: 0, linesAdded: 0 };
            ctx.fillStyle = "rgba(255, 136, 13, 0.15)";
            drawRoundedRect(ctx, 36, 218, 290, 114, 14);
            ctx.fill();
            ctx.strokeStyle = "rgba(255, 179, 109, 0.45)";
            ctx.stroke();
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 10px system-ui, -apple-system, sans-serif";
            ctx.fillText("PRIMARY LAYER", 52, 244);
            ctx.fillStyle = "#ffffff";
            ctx.font = "800 28px system-ui, -apple-system, sans-serif";
            ctx.fillText(`${topObj.sharePct}% of touches`, 52, 282);
            ctx.fillStyle = "#ffb36d";
            ctx.font = "600 12px system-ui, -apple-system, sans-serif";
            ctx.fillText(`+${fmtCompact(topObj.linesAdded)} lines added`, 52, 310);

            ctx.fillStyle = "rgba(255, 255, 255, 0.055)";
            drawRoundedRect(ctx, 352, 86, 332, 286, 14);
            ctx.fill();
            ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
            ctx.stroke();
            const subs = (g.subsystems || []).slice(0, 6);
            const maxS = Math.max(1, ...subs.map((s) => s.sharePct));
            const prevSubMap = vs ? vs.prevSubsystems || {} : {};
            subs.forEach((s, idx) => {
              const sy = 108 + idx * 42;
              ctx.fillStyle = "#f6f3ee";
              setFittedFont(ctx, s.label, 200, 12, 9.5, 700);
              ctx.fillText(s.label, 370, sy + 12);
              const prevS = prevSubMap[s.id];
              const meta = prevS !== undefined ? `${(s.sharePct * animP).toFixed(1)}% (was ${prevS}%)` : `${(s.sharePct * animP).toFixed(1)}%`;
              ctx.fillStyle = "#ffb36d";
              ctx.font = "700 11px system-ui, -apple-system, sans-serif";
              ctx.textAlign = "right";
              ctx.fillText(meta, 666, sy + 12);
              ctx.textAlign = "left";
              ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
              drawRoundedRect(ctx, 370, sy + 20, 296, 8, 4);
              ctx.fill();
              ctx.fillStyle = idx === 0 ? "#ff880d" : "rgba(255, 179, 109, 0.68)";
              drawRoundedRect(ctx, 370, sy + 20, Math.max(6, (s.sharePct / maxS) * 296 * animP), 8, 4);
              ctx.fill();
              if (prevS !== undefined) {
                const px = 370 + Math.min(294, (prevS / maxS) * 296);
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(px, sy + 19, 2, 10);
              }
            });
          } else if (sc.id === "releases") {
            drawCanvasFirework(ctx, 270, 118, (st - 0.1) / 0.85, relSparks, 38);
            ctx.globalAlpha = enter;
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 11px system-ui, -apple-system, sans-serif";
            ctx.fillText("RELEASE TRAIN", 36, 90);
            ctx.fillStyle = "#ffffff";
            ctx.font = "900 62px system-ui, -apple-system, sans-serif";
            ctx.fillText(fmtNum(Math.round(rel.count * animP)), 36, 156);
            ctx.fillStyle = "rgba(246, 243, 238, 0.84)";
            ctx.font = "500 15px system-ui, -apple-system, sans-serif";
            ctx.fillText(`versions tagged in ${currentYear}`, 36, 184);

            const rCards = [
              { k: "VERSION JOURNEY", v: `${rel.firstTag || "—"} → ${rel.lastTag || "—"}`, s: vs && vs.releasesDeltaPct !== null ? `${vs.releasesDeltaPct > 0 ? "+" : ""}${vs.releasesDeltaPct}% vs ${vs.prevYear}` : "Continuous delivery" },
              { k: "RELEASE CADENCE", v: rel.avgDaysBetweenReleases ? `${rel.avgDaysBetweenReleases}d` : "—", s: "avg days between releases" },
            ];
            rCards.forEach((rc, idx) => {
              const x = 36 + idx * 150;
              ctx.fillStyle = "rgba(255, 255, 255, 0.065)";
              drawRoundedRect(ctx, x, 212, 140, 102, 12);
              ctx.fill();
              ctx.strokeStyle = idx === 0 ? "rgba(255, 179, 109, 0.48)" : "rgba(255, 255, 255, 0.14)";
              ctx.stroke();
              ctx.fillStyle = "rgba(246, 243, 238, 0.56)";
              ctx.font = "700 9.5px system-ui, -apple-system, sans-serif";
              ctx.fillText(rc.k, x + 12, 236);
              ctx.fillStyle = "#ffffff";
              setFittedFont(ctx, rc.v, 116, 22, 12, 800);
              ctx.fillText(rc.v, x + 12, 268);
              ctx.fillStyle = "#ffb36d";
              setFittedFont(ctx, rc.s, 116, 10.5, 8.5, 600);
              ctx.fillText(rc.s, x + 12, 294);
            });

            ctx.fillStyle = "rgba(255, 255, 255, 0.055)";
            drawRoundedRect(ctx, 352, 86, 332, 124, 12);
            ctx.fill();
            ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
            ctx.stroke();
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 10px system-ui, -apple-system, sans-serif";
            ctx.fillText("MAJOR & MINOR MILESTONES", 368, 108);
            const majors = (rel.majorMinorTags || []).slice(0, 8);
            let px = 368;
            let py = 124;
            majors.forEach((tag) => {
              const lbl = `v${tag.replace(/^v/, "")}`;
              ctx.font = "700 11px system-ui, -apple-system, sans-serif";
              const pw = ctx.measureText(lbl).width + 18;
              if (px + pw > 668) { px = 368; py += 28; }
              ctx.fillStyle = "rgba(255, 136, 13, 0.2)";
              drawRoundedRect(ctx, px, py, pw, 22, 11);
              ctx.fill();
              ctx.strokeStyle = "rgba(255, 179, 109, 0.5)";
              ctx.stroke();
              ctx.fillStyle = "#ffb36d";
              ctx.fillText(lbl, px + 9, py + 15);
              px += pw + 6;
            });

            const mRel = rel.monthlyReleases || new Array(12).fill(0);
            const mRelMax = Math.max(1, ...mRel);
            const pkRelIdx = mRel.indexOf(mRelMax);
            ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
            drawRoundedRect(ctx, 352, 222, 332, 150, 12);
            ctx.fill();
            ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
            ctx.stroke();
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 10px system-ui, -apple-system, sans-serif";
            ctx.fillText("RELEASES PER MONTH", 368, 244);
            for (let m = 0; m < 12; m += 1) {
              const rv = mRel[m] || 0;
              const bx = 368 + m * 25.2;
              const bh = Math.max(rv > 0 ? 4 : 1, (rv / mRelMax) * 86 * animP);
              ctx.fillStyle = m === pkRelIdx ? "#ff880d" : "rgba(255, 255, 255, 0.28)";
              drawRoundedRect(ctx, bx, 344 - bh, 17, bh, 3.5);
              ctx.fill();
              ctx.fillStyle = "rgba(246, 243, 238, 0.58)";
              ctx.font = "600 9px system-ui, -apple-system, sans-serif";
              ctx.textAlign = "center";
              ctx.fillText(MONTH_SHORT[m][0], bx + 8.5, 360);
              ctx.textAlign = "left";
            }
          } else if (sc.id === "milestones") {
            ctx.globalAlpha = enter;
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 11px system-ui, -apple-system, sans-serif";
            ctx.fillText("POSTERIZARR MILESTONES", 36, 90);
            ctx.fillStyle = "#ffffff";
            ctx.font = "700 30px Georgia, serif";
            ctx.fillText(`What defined ${currentYear}`, 36, 128);

            const themes = (g.themes || []).slice(0, 6);
            let tx = 36;
            let ty = 158;
            themes.forEach((th) => {
              const lbl = `${th.label} · ${th.commits}`;
              ctx.font = "700 10.5px system-ui, -apple-system, sans-serif";
              const pw = Math.min(280, ctx.measureText(lbl).width + 18);
              if (tx + pw > 316) { tx = 36; ty += 28; }
              ctx.fillStyle = "rgba(255, 136, 13, 0.18)";
              drawRoundedRect(ctx, tx, ty, pw, 22, 11);
              ctx.fill();
              ctx.strokeStyle = "rgba(255, 179, 109, 0.45)";
              ctx.stroke();
              ctx.fillStyle = "#ffb36d";
              ctx.fillText(lbl, tx + 9, ty + 15);
              tx += pw + 6;
            });

            const hls = (yData.highlights || []).slice(0, 4);
            hls.forEach((hl, idx) => {
              const hx = 340 + (idx % 2) * 176;
              const hy = 86 + Math.floor(idx / 2) * 144;
              ctx.fillStyle = "rgba(255, 255, 255, 0.065)";
              drawRoundedRect(ctx, hx, hy, 166, 132, 12);
              ctx.fill();
              ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
              ctx.stroke();
              ctx.fillStyle = "#ff880d";
              ctx.fillRect(hx, hy + 10, 3.5, 112);

              ctx.fillStyle = "#ffb36d";
              ctx.font = "700 9.5px system-ui, -apple-system, sans-serif";
              ctx.fillText((hl.tag || currentYear).toUpperCase(), hx + 12, hy + 22);

              ctx.fillStyle = "#ffffff";
              ctx.font = "700 12.5px system-ui, -apple-system, sans-serif";
              drawWrappedLines(ctx, hl.title, hx + 12, hy + 42, 142, 15, 2);

              ctx.fillStyle = "rgba(246, 243, 238, 0.78)";
              ctx.font = "500 10.5px system-ui, -apple-system, sans-serif";
              drawWrappedLines(ctx, hl.detail, hx + 12, hy + 80, 142, 13.5, 3);
            });
          } else if (sc.id === "evolution") {
            ctx.globalAlpha = enter;
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 11px system-ui, -apple-system, sans-serif";
            ctx.fillText("CODEBASE FOOTPRINT", 36, 92);
            ctx.fillStyle = "#ffffff";
            ctx.font = "700 32px Georgia, serif";
            drawWrappedLines(ctx, "How Posterizarr grew", 36, 132, 280, 36, 2);
            ctx.fillStyle = "rgba(246, 243, 238, 0.8)";
            ctx.font = "500 13.5px system-ui, -apple-system, sans-serif";
            drawWrappedLines(ctx, "From a single PowerShell script in 2024 to a modular core engine, React WebUI, FastAPI backend, and Zensical docs.", 36, 206, 280, 19, 4);

            const snap = g.codebaseSnapshot || { totalFiles: 0, psModules: 0, frontendComponents: 0, docPages: 0 };
            const prevSnap = vs ? vs.prevCodebaseSnapshot : null;
            const diffTxt = (curr, prev, fb) => {
              if (!prev) return fb;
              const d = curr - prev;
              return d === 0 ? `same as ${vs.prevYear}` : `${d > 0 ? "+" : ""}${d} vs ${vs.prevYear}`;
            };
            const eCards = [
              { k: "TRACKED FILES", v: fmtNum(Math.round(snap.totalFiles * animP)), s: diffTxt(snap.totalFiles, prevSnap && prevSnap.totalFiles, "at year end") },
              { k: "POWERSHELL MODULES", v: fmtNum(Math.round(snap.psModules * animP)), s: diffTxt(snap.psModules, prevSnap && prevSnap.psModules, "under modules/") },
              { k: "WEBUI SOURCE FILES", v: fmtNum(Math.round(snap.frontendComponents * animP)), s: diffTxt(snap.frontendComponents, prevSnap && prevSnap.frontendComponents, "React components") },
              { k: "DOCS PAGES", v: fmtNum(Math.round(snap.docPages * animP)), s: diffTxt(snap.docPages, prevSnap && prevSnap.docPages, "Markdown guides") },
            ];
            eCards.forEach((ec, idx) => {
              const x = 356 + (idx % 2) * 168;
              const y = 96 + Math.floor(idx / 2) * 136;
              ctx.fillStyle = "rgba(255, 255, 255, 0.065)";
              drawRoundedRect(ctx, x, y, 156, 122, 12);
              ctx.fill();
              ctx.strokeStyle = idx === 0 ? "rgba(255, 179, 109, 0.48)" : "rgba(255, 255, 255, 0.14)";
              ctx.stroke();
              ctx.fillStyle = "rgba(246, 243, 238, 0.58)";
              ctx.font = "700 9.5px system-ui, -apple-system, sans-serif";
              ctx.fillText(ec.k, x + 14, y + 26);
              ctx.fillStyle = "#ffffff";
              setFittedFont(ctx, ec.v, 128, 34, 16, 800);
              ctx.fillText(ec.v, x + 14, y + 72);
              ctx.fillStyle = "#ffb36d";
              setFittedFont(ctx, ec.s, 128, 11, 8.5, 600);
              ctx.fillText(ec.s, x + 14, y + 102);
            });
          } else if (sc.id === "community") {
            drawCanvasFirework(ctx, 210, 106, (st - 0.1) / 0.85, introSparks2, 36);
            ctx.globalAlpha = enter;
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 11px system-ui, -apple-system, sans-serif";
            ctx.fillText("COMMUNITY & CONTRIBUTORS", 36, 92);
            ctx.fillStyle = "#ffffff";
            ctx.font = "700 32px Georgia, serif";
            drawWrappedLines(ctx, `${g.contributors.total} human contributors`, 36, 132, 290, 36, 2);

            const gh = yData.github || {};
            const cCards = [
              { k: "NEW IN " + currentYear, v: `+${g.contributors.newContributors}` },
              { k: "MERGED PRS", v: gh.mergedPRs != null ? fmtNum(gh.mergedPRs) : "—" },
              { k: "CLOSED ISSUES", v: gh.closedIssues != null ? fmtNum(gh.closedIssues) : "—" },
            ];
            cCards.forEach((cc, idx) => {
              const x = 36 + idx * 100;
              ctx.fillStyle = "rgba(255, 255, 255, 0.065)";
              drawRoundedRect(ctx, x, 218, 92, 84, 10);
              ctx.fill();
              ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
              ctx.stroke();
              ctx.fillStyle = "rgba(246, 243, 238, 0.56)";
              ctx.font = "700 8.5px system-ui, -apple-system, sans-serif";
              ctx.fillText(cc.k, x + 10, 238);
              ctx.fillStyle = "#ffffff";
              setFittedFont(ctx, cc.v, 72, 22, 12, 800);
              ctx.fillText(cc.v, x + 10, 276);
            });
            if (overview.stars) {
              ctx.fillStyle = "#ffd43b";
              ctx.font = "700 13px system-ui, -apple-system, sans-serif";
              ctx.fillText(`★ ${fmtNum(overview.stars)} total stars · ${fmtNum(overview.forks || 0)} forks`, 36, 332);
            }

            (g.contributors.topContributors || []).slice(0, 5).forEach((c, idx) => {
              const cy = 96 + idx * 54;
              ctx.fillStyle = idx === 0 ? "rgba(255, 136, 13, 0.2)" : "rgba(255, 255, 255, 0.06)";
              drawRoundedRect(ctx, 356, cy, 328, 44, 10);
              ctx.fill();
              ctx.strokeStyle = idx === 0 ? "rgba(255, 179, 109, 0.48)" : "rgba(255, 255, 255, 0.1)";
              ctx.stroke();
              ctx.fillStyle = "#ffb36d";
              ctx.font = "800 13px system-ui, -apple-system, sans-serif";
              ctx.fillText(`#${idx + 1}`, 372, cy + 27);
              ctx.fillStyle = "#ffffff";
              setFittedFont(ctx, c.name, 165, 13.5, 10, 700);
              ctx.fillText(c.name, 404, cy + 27);
              ctx.fillStyle = "rgba(246, 243, 238, 0.82)";
              ctx.font = "600 12px system-ui, -apple-system, sans-serif";
              ctx.textAlign = "right";
              ctx.fillText(`${fmtNum(c.commits)} (${c.sharePct}%)`, 670, cy + 27);
              ctx.textAlign = "left";
            });
          } else if (sc.id === "docker") {
            ctx.globalAlpha = enter;
            ctx.fillStyle = "#7dd3fc";
            ctx.font = "700 11px system-ui, -apple-system, sans-serif";
            ctx.fillText("CONTAINER ADOPTION · GHCR", 36, 92);

            if (dk && dk.totalPulls) {
              ctx.fillStyle = "#ffffff";
              setFittedFont(ctx, fmtNum(dk.totalPulls), 296, 52, 28, 900);
              ctx.fillText(fmtNum(Math.round(dk.totalPulls * animP)), 36, 154);
              ctx.fillStyle = "rgba(246, 243, 238, 0.82)";
              ctx.font = "500 13px system-ui, -apple-system, sans-serif";
              ctx.fillText(`total pulls (${dk.image || "ghcr.io/fscorrupt/posterizarr"})`, 36, 180);

              const dCards = [
                { k: `RECENT (${dk.last30dDays || 30}D)`, v: fmtCompact(dk.last30dPulls), s: dk.avgDailyPulls ? `~${fmtNum(dk.avgDailyPulls)} / day` : "" },
                { k: "PEAK PULL DAY", v: dk.peakDay ? fmtNum(dk.peakDay.pulls) : "—", s: dk.peakDay ? dk.peakDay.date : "" },
              ];
              dCards.forEach((dc, idx) => {
                const x = 36 + idx * 150;
                ctx.fillStyle = "rgba(255, 255, 255, 0.065)";
                drawRoundedRect(ctx, x, 212, 140, 102, 12);
                ctx.fill();
                ctx.strokeStyle = idx === 0 ? "rgba(56, 189, 248, 0.45)" : "rgba(255, 255, 255, 0.14)";
                ctx.stroke();
                ctx.fillStyle = "rgba(246, 243, 238, 0.56)";
                ctx.font = "700 9.5px system-ui, -apple-system, sans-serif";
                ctx.fillText(dc.k, x + 12, 236);
                ctx.fillStyle = "#ffffff";
                setFittedFont(ctx, dc.v, 116, 24, 13, 800);
                ctx.fillText(dc.v, x + 12, 270);
                ctx.fillStyle = "#7dd3fc";
                setFittedFont(ctx, dc.s, 116, 10.5, 8.5, 600);
                ctx.fillText(dc.s, x + 12, 296);
              });

              const daily = dk.dailyPulls || [];
              if (daily.length) {
                ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
                drawRoundedRect(ctx, 352, 86, 332, 286, 14);
                ctx.fill();
                ctx.strokeStyle = "rgba(56, 189, 248, 0.26)";
                ctx.stroke();
                ctx.fillStyle = "#7dd3fc";
                ctx.font = "700 10.5px system-ui, -apple-system, sans-serif";
                ctx.fillText(`DAILY GHCR PULLS (LAST ${daily.length}D)`, 370, 112);

                const dMax = Math.max(1, ...daily.map((d) => d.pulls));
                const stepW = 296 / daily.length;
                daily.forEach((d, idx) => {
                  const bh = Math.max(4, (d.pulls / dMax) * 198 * animP);
                  const bx = 370 + idx * stepW;
                  const isPk = dk.peakDay && d.date === dk.peakDay.date;
                  ctx.fillStyle = isPk ? "#ff880d" : "rgba(56, 189, 248, 0.65)";
                  drawRoundedRect(ctx, bx, 334 - bh, Math.max(4, stepW * 0.68), bh, 3);
                  ctx.fill();
                  if (isPk) {
                    ctx.fillStyle = "#ffb36d";
                    ctx.font = "700 9.5px system-ui, -apple-system, sans-serif";
                    ctx.textAlign = "center";
                    ctx.fillText(fmtCompact(d.pulls), bx + stepW * 0.34, 334 - bh - 6);
                    ctx.textAlign = "left";
                  }
                });
                ctx.fillStyle = "rgba(246, 243, 238, 0.6)";
                ctx.font = "600 9.5px system-ui, -apple-system, sans-serif";
                ctx.fillText(daily[0].date.slice(5), 370, 354);
                ctx.textAlign = "right";
                ctx.fillText(daily[daily.length - 1].date.slice(5), 666, 354);
                ctx.textAlign = "left";
              }
            }
          } else if (sc.id === "telemetry") {
            ctx.globalAlpha = enter;
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 11px system-ui, -apple-system, sans-serif";
            ctx.fillText("LIVE COMMUNITY FLEET", 36, 92);

            if (tel && tel.totalInstances) {
              ctx.fillStyle = "#ffffff";
              ctx.font = "900 60px system-ui, -apple-system, sans-serif";
              ctx.fillText(fmtNum(Math.round(tel.totalInstances * animP)), 36, 156);
              ctx.fillStyle = "rgba(246, 243, 238, 0.82)";
              ctx.font = "500 14px system-ui, -apple-system, sans-serif";
              ctx.fillText(`active instances across ${tel.countryCount || "70+"} countries`, 36, 182);

              const topPlat = tel.platforms && tel.platforms[0] ? `${tel.platforms[0].name} ${tel.platforms[0].sharePct}%` : "";
              const topArch = tel.architectures && tel.architectures[0] ? `${tel.architectures[0].name} ${tel.architectures[0].sharePct}%` : "";
              const mVers = (tel.majorVersions || []).slice(0, 3).map((v) => `${v.name} ${v.sharePct}%`);
              const pills = [topPlat, topArch, ...mVers].filter(Boolean);
              let px = 36;
              let py = 206;
              pills.forEach((pl, idx) => {
                ctx.font = "700 10.5px system-ui, -apple-system, sans-serif";
                const pw = ctx.measureText(pl).width + 18;
                if (px + pw > 326) { px = 36; py += 28; }
                ctx.fillStyle = idx === 0 || pl.startsWith("v4") ? "rgba(255, 136, 13, 0.2)" : "rgba(255, 255, 255, 0.08)";
                drawRoundedRect(ctx, px, py, pw, 22, 11);
                ctx.fill();
                ctx.strokeStyle = idx === 0 || pl.startsWith("v4") ? "rgba(255, 179, 109, 0.5)" : "rgba(255, 255, 255, 0.16)";
                ctx.stroke();
                ctx.fillStyle = idx === 0 || pl.startsWith("v4") ? "#ffb36d" : "#f6f3ee";
                ctx.fillText(pl, px + 9, py + 15);
                px += pw + 6;
              });

              ctx.fillStyle = "rgba(255, 255, 255, 0.055)";
              drawRoundedRect(ctx, 352, 86, 332, 286, 14);
              ctx.fill();
              ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
              ctx.stroke();
              const tMax = Math.max(1, ...(tel.targets || []).map((t) => t.count));
              (tel.targets || []).slice(0, 4).forEach((tg, idx) => {
                const ty = 104 + idx * 38;
                ctx.fillStyle = "#f6f3ee";
                ctx.font = "700 12px system-ui, -apple-system, sans-serif";
                ctx.fillText(tg.name, 370, ty + 12);
                ctx.fillStyle = "#ffb36d";
                ctx.textAlign = "right";
                ctx.fillText(`${fmtNum(Math.round(tg.count * animP))} (${tg.sharePct}%)`, 666, ty + 12);
                ctx.textAlign = "left";
                ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
                drawRoundedRect(ctx, 370, ty + 19, 296, 8, 4);
                ctx.fill();
                ctx.fillStyle = idx === 0 ? "#ff880d" : "rgba(255, 179, 109, 0.68)";
                drawRoundedRect(ctx, 370, ty + 19, Math.max(6, (tg.count / tMax) * 296 * animP), 8, 4);
                ctx.fill();
              });

              const cList = (tel.topCountries || []).slice(0, 6);
              if (cList.length) {
                ctx.fillStyle = "rgba(246, 243, 238, 0.58)";
                ctx.font = "700 9.5px system-ui, -apple-system, sans-serif";
                ctx.fillText("TOP COUNTRIES", 370, 276);
                let cx = 370;
                let cy = 288;
                cList.forEach((c) => {
                  const lbl = `${c.name} ${c.count}`;
                  ctx.font = "600 10px system-ui, -apple-system, sans-serif";
                  const cw = ctx.measureText(lbl).width + 16;
                  if (cx + cw > 668) { cx = 370; cy += 26; }
                  if (cy <= 342) {
                    ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
                    drawRoundedRect(ctx, cx, cy, cw, 20, 10);
                    ctx.fill();
                    ctx.fillStyle = "#f6f3ee";
                    ctx.fillText(lbl, cx + 8, cy + 14);
                    cx += cw + 6;
                  }
                });
              }
            }
          } else if (sc.id === "years") {
            ctx.globalAlpha = enter;
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 11px system-ui, -apple-system, sans-serif";
            ctx.fillText("YEAR BY YEAR · POSTERIZARR OVER TIME", 36, 84);

            const blocks = [
              { title: "HUMAN COMMITS", key: "humanCommits", maxV: maxCommitRow },
              { title: "RELEASES TAGGED", key: "releases", maxV: maxRelRow },
              { title: "CONTRIBUTORS", key: "contributors", maxV: maxContribRow },
              { title: "CODEBASE FILES", key: "totalFiles", maxV: maxFilesRow },
            ];
            blocks.forEach((blk, bIdx) => {
              const bx = 36 + (bIdx % 2) * 332;
              const by = 104 + Math.floor(bIdx / 2) * 140;
              ctx.fillStyle = "rgba(255, 255, 255, 0.055)";
              drawRoundedRect(ctx, bx, by, 316, 126, 12);
              ctx.fill();
              ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
              ctx.stroke();

              ctx.fillStyle = "rgba(246, 243, 238, 0.62)";
              ctx.font = "700 10.5px system-ui, -apple-system, sans-serif";
              ctx.fillText(blk.title, bx + 14, by + 22);

              yoyRows.forEach((r, rIdx) => {
                const ry = by + 46 + rIdx * 24;
                const val = Number(r[blk.key]) || 0;
                const isCur = r.year === currentYear;
                ctx.fillStyle = isCur ? "#ffb36d" : "rgba(246, 243, 238, 0.72)";
                ctx.font = "800 11.5px system-ui, -apple-system, sans-serif";
                ctx.fillText(r.year, bx + 14, ry);

                ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
                drawRoundedRect(ctx, bx + 54, ry - 8.5, 194, 8, 4);
                ctx.fill();

                const bw = Math.max(6, (val / blk.maxV) * 194 * animP);
                ctx.fillStyle = isCur ? "#ff880d" : "rgba(255, 255, 255, 0.36)";
                drawRoundedRect(ctx, bx + 54, ry - 8.5, bw, 8, 4);
                ctx.fill();

                ctx.fillStyle = "#ffffff";
                ctx.font = "700 11.5px system-ui, -apple-system, sans-serif";
                ctx.textAlign = "right";
                ctx.fillText(fmtNum(Math.round(val * animP)), bx + 302, ry);
                ctx.textAlign = "left";
              });
            });
          } else {
            // Scene 6: Grand Finale Summary + Fireworks & Confetti
            drawCanvasFirework(ctx, 185, 108, st / 0.68, finaleSparks1, 44);
            drawCanvasFirework(ctx, 565, 118, (st - 0.12) / 0.68, finaleSparks2, 42);
            drawCanvasFirework(ctx, 370, 92, (st - 0.28) / 0.66, finaleSparks3, 40);

            ctx.globalAlpha = enter;
            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 11px system-ui, -apple-system, sans-serif";
            ctx.fillText(yData.era.toUpperCase(), 36, 86);

            ctx.fillStyle = "#ffffff";
            ctx.font = "900 44px system-ui, -apple-system, sans-serif";
            ctx.fillText(`Wrapped ${currentYear}`, 36, 132);

            const sumCards = [
              { k: "HUMAN COMMITS", v: fmtNum(g.humanCommits), s: vs && vs.commitsDeltaPct !== null ? `${vs.commitsDeltaPct > 0 ? "+" : ""}${vs.commitsDeltaPct}% vs ${vs.prevYear}` : "Year 1" },
              { k: "RELEASES TAGGED", v: fmtNum(rel.count), s: `${rel.firstTag || "—"} → ${rel.lastTag || "—"}` },
              { k: "CONTRIBUTORS", v: fmtNum(g.contributors.total), s: `+${fmtNum(g.contributors.newContributors)} new builders` },
              { k: "TOP FOCUS", v: topSub.split(" (")[0], s: `Peak: ${g.peakMonth.monthName} (${g.peakMonth.commits})` },
            ];
            sumCards.forEach((c, idx) => {
              const x = 36 + (idx % 2) * 166;
              const y = 152 + Math.floor(idx / 2) * 112;
              ctx.fillStyle = "rgba(255, 255, 255, 0.075)";
              drawRoundedRect(ctx, x, y, 156, 100, 12);
              ctx.fill();
              ctx.strokeStyle = idx === 0 ? "rgba(255, 179, 109, 0.52)" : "rgba(255, 255, 255, 0.15)";
              ctx.lineWidth = 1.2;
              ctx.stroke();

              ctx.fillStyle = "rgba(246, 243, 238, 0.6)";
              ctx.font = "700 9.5px system-ui, -apple-system, sans-serif";
              ctx.fillText(c.k, x + 12, y + 22);

              ctx.fillStyle = "#ffffff";
              setFittedFont(ctx, c.v, 132, 26, 12, 800);
              ctx.fillText(c.v, x + 12, y + 56);

              ctx.fillStyle = "#ffb36d";
              setFittedFont(ctx, c.s, 132, 11, 8.5, 600);
              ctx.fillText(c.s, x + 12, y + 82);
            });

            // Right: YoY card + Global reach badge
            ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
            drawRoundedRect(ctx, 376, 152, 308, 212, 14);
            ctx.fill();
            ctx.strokeStyle = "rgba(255, 179, 109, 0.28)";
            ctx.stroke();

            ctx.fillStyle = "#ffb36d";
            ctx.font = "700 10.5px system-ui, -apple-system, sans-serif";
            ctx.fillText("YEAR BY YEAR · HUMAN COMMITS", 392, 178);

            yoyRows.forEach((r, rIdx) => {
              const ry = 206 + rIdx * 28;
              const isCur = r.year === currentYear;
              ctx.fillStyle = isCur ? "#ffb36d" : "rgba(246, 243, 238, 0.74)";
              ctx.font = "800 12px system-ui, -apple-system, sans-serif";
              ctx.fillText(r.year, 392, ry);

              ctx.fillStyle = "rgba(255, 255, 255, 0.1)";
              drawRoundedRect(ctx, 434, ry - 9, 176, 9, 4.5);
              ctx.fill();

              const bw = Math.max(8, (r.humanCommits / maxCommitRow) * 176);
              ctx.fillStyle = isCur ? "#ff880d" : "rgba(255, 255, 255, 0.36)";
              drawRoundedRect(ctx, 434, ry - 9, bw, 9, 4.5);
              ctx.fill();

              ctx.fillStyle = "#ffffff";
              ctx.textAlign = "right";
              ctx.fillText(fmtNum(r.humanCommits), 668, ry);
              ctx.textAlign = "left";
            });

            const reachParts = [];
            if (overview.stars) reachParts.push(`★ ${fmtNum(overview.stars)} Stars`);
            if (dk && dk.totalPulls && currentYear === DATA.defaultYear) reachParts.push(`${dk.totalPullsFormatted || fmtCompact(dk.totalPulls)} Pulls`);
            if (tel && tel.totalInstances) reachParts.push(`${fmtNum(tel.totalInstances)} Fleet`);
            if (reachParts.length) {
              ctx.fillStyle = "rgba(255, 136, 13, 0.18)";
              drawRoundedRect(ctx, 392, 316, 276, 32, 10);
              ctx.fill();
              ctx.fillStyle = "#ffd43b";
              setFittedFont(ctx, reachParts.join("  ·  "), 256, 12, 9.5, 700);
              ctx.textAlign = "center";
              ctx.fillText(reachParts.join("  ·  "), 530, 336);
              ctx.textAlign = "left";
            }

            // Confetti shower
            for (const cf of confetti) {
              if (st < cf.delay) continue;
              const ct = st - cf.delay;
              const cy = cf.y0 + cf.vy * ct * 1.45;
              if (cy < -12 || cy > H + 12) continue;
              const cx = cf.x + cf.vx * ct + Math.sin(ct * 14 + cf.rot0) * 9;
              ctx.save();
              ctx.translate(cx, cy);
              ctx.rotate(cf.rot0 + cf.vRot * ct);
              ctx.scale(1, Math.cos(ct * 18 + cf.rot0));
              ctx.globalAlpha = 0.92;
              ctx.fillStyle = cf.color;
              ctx.fillRect(-cf.w / 2, -cf.h / 2, cf.w, cf.h);
              ctx.restore();
            }
          }
          ctx.restore();

          // Footer
          ctx.fillStyle = "rgba(246, 243, 238, 0.6)";
          const footParts = [`github.com/${DATA.repo}`];
          if (overview.stars) footParts.push(`★ ${fmtNum(overview.stars)}`);
          if (dk && dk.totalPulls && currentYear === DATA.defaultYear) footParts.push(`${dk.totalPullsFormatted || fmtCompact(dk.totalPulls)} pulls`);
          if (tel && tel.totalInstances) footParts.push(`${fmtNum(tel.totalInstances)} fleet`);
          const footTxt = footParts.join("  ·  ");
          setFittedFont(ctx, footTxt, W - 72, 11, 9, 600);
          ctx.fillText(footTxt, 36, H - 18);

          const imgData = ctx.getImageData(0, 0, W, H);
          const isSceneLast = lf === sc.frames - 1;
          encoder.addFrame(imgData.data, isSceneLast ? sc.holdCs : DELAY_CS);

          globalFrame += 1;
          if (globalFrame % 2 === 0) {
            if (gifBtn) {
              gifBtn.textContent = `Rendering Slide ${sIdx + 1}/${scenes.length}… ${Math.round((globalFrame / totalFrames) * 100)}%`;
            }
            await new Promise((r) => setTimeout(r, 0));
          }
        }
      }

      const bytes = encoder.finish();
      const blob = new Blob([bytes], { type: "image/gif" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `posterizarr-wrapped-${currentYear}.gif`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      showToast("Full story GIF downloaded!");
    } catch (err) {
      console.error(err);
      showToast("GIF export failed");
    } finally {
      isEncodingGif = false;
      if (gifBtn) {
        gifBtn.disabled = false;
        gifBtn.textContent = origLabel || "Download Full Story (GIF)";
      }
    }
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

  if (footActionEl) {
    footActionEl.addEventListener("click", (e) => {
      e.stopPropagation();
      if (activeSlides[slideIndex] && activeSlides[slideIndex].id === "summary") {
        copyDiscordSummary();
      } else {
        goToSlide(activeSlides.length - 1);
      }
    });
  }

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
