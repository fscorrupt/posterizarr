(() => {
  "use strict";

  const PALETTES = {
    gold: ["#ff880d", "#ffb36d", "#ffd43b", "#fff3bf", "#ff5722"],
    festival: ["#ff880d", "#ffd43b", "#4ade80", "#38bdf8", "#fb7185", "#ffffff"],
    starlight: ["#ffd700", "#fff3bf", "#ffb36d", "#ffffff", "#fb923c"],
  };

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  class PosterizarrFXEngine {
    constructor() {
      this.canvas = null;
      this.ctx = null;
      this.width = 0;
      this.height = 0;
      this.dpr = 1;
      this.rafId = null;
      this.lastTs = 0;
      this.reduced = false;
      this.embers = [];
      this.rockets = [];
      this.sparks = [];
      this.confetti = [];
      this.sparkles = [];
      this.scheduledTimers = [];
      this.resizeObserver = null;
    }

    init(canvasEl) {
      this.canvas = canvasEl || document.getElementById("fx-canvas");
      if (!this.canvas) return;
      this.ctx = this.canvas.getContext("2d");
      this.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      this.resize();

      if (typeof ResizeObserver !== "undefined" && this.canvas.parentElement) {
        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(this.canvas.parentElement);
      } else {
        window.addEventListener("resize", () => this.resize());
      }

      if (this.reduced) return;

      this.seedEmbers();
      this.lastTs = performance.now();
      const loop = (ts) => {
        const dt = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
        this.lastTs = ts;
        this.update(dt, ts);
        this.draw(ts);
        this.rafId = requestAnimationFrame(loop);
      };
      this.rafId = requestAnimationFrame(loop);
    }

    resize() {
      if (!this.canvas) return;
      const rect = this.canvas.getBoundingClientRect();
      this.width = Math.max(1, rect.width || this.canvas.clientWidth || 360);
      this.height = Math.max(1, rect.height || this.canvas.clientHeight || 640);
      this.dpr = Math.min(2, window.devicePixelRatio || 1);
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
    }

    seedEmbers() {
      this.embers = [];
      for (let i = 0; i < 24; i += 1) {
        this.embers.push({
          x: rand(0, this.width),
          y: rand(0, this.height),
          r: rand(0.9, 2.2),
          vy: rand(-16, -6),
          driftPhase: rand(0, Math.PI * 2),
          driftAmp: rand(6, 16),
          alpha: rand(0.18, 0.55),
          color: pick(["#ff880d", "#ffb36d", "#ffd43b"]),
        });
      }
    }

    clearBursts() {
      this.scheduledTimers.forEach((id) => clearTimeout(id));
      this.scheduledTimers = [];
      this.rockets = [];
      this.sparks = [];
      this.confetti = [];
      this.sparkles = [];
    }

    schedule(delayMs, fn) {
      const id = setTimeout(fn, delayMs);
      this.scheduledTimers.push(id);
    }

    launchFirework(xFrac = 0.5, targetYFrac = 0.28, paletteName = "gold") {
      if (this.reduced || !this.canvas) return;
      const x = this.width * xFrac;
      const targetY = this.height * targetYFrac;
      const palette = PALETTES[paletteName] || PALETTES.gold;
      this.rockets.push({
        x,
        y: this.height * 0.96,
        vx: rand(-22, 22),
        vy: -Math.sqrt(2 * 340 * Math.max(80, this.height * 0.96 - targetY)),
        targetY,
        palette,
        color: pick(palette),
        trail: [],
      });
    }

    explode(x, y, palette, count = 46) {
      // Soft halo flash
      this.sparkles.push({
        x,
        y,
        size: rand(22, 34),
        life: 0,
        maxLife: 0.35,
        color: "#fff3bf",
        isFlash: true,
      });

      for (let i = 0; i < count; i += 1) {
        const angle = (Math.PI * 2 * i) / count + rand(-0.14, 0.14);
        const speed = rand(65, 225) * (0.7 + 0.3 * Math.random());
        this.sparks.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: rand(1.6, 3.1),
          life: 0,
          maxLife: rand(0.75, 1.35),
          color: pick(palette),
          twinkle: Math.random() < 0.55,
          trail: [],
        });
      }
    }

    confettiBurst(count = 42, originYFrac = 0.12) {
      if (this.reduced || !this.canvas) return;
      const palette = PALETTES.festival;
      for (let i = 0; i < count; i += 1) {
        this.confetti.push({
          x: rand(this.width * 0.08, this.width * 0.92),
          y: this.height * originYFrac + rand(-25, 25),
          vx: rand(-95, 95),
          vy: rand(-140, 45),
          w: rand(5, 9),
          h: rand(3, 5.5),
          rot: rand(0, Math.PI * 2),
          vRot: rand(-8, 8),
          spin: rand(0, Math.PI * 2),
          vSpin: rand(5, 11),
          life: 0,
          maxLife: rand(1.9, 3.1),
          color: pick(palette),
        });
      }
    }

    sparkleBurst(xFrac = 0.5, yFrac = 0.4, count = 16, paletteName = "starlight") {
      if (this.reduced || !this.canvas) return;
      const cx = this.width * xFrac;
      const cy = this.height * yFrac;
      const palette = PALETTES[paletteName] || PALETTES.starlight;
      for (let i = 0; i < count; i += 1) {
        const angle = rand(0, Math.PI * 2);
        const dist = rand(18, 125);
        this.sparkles.push({
          x: cx + Math.cos(angle) * dist,
          y: cy + Math.sin(angle) * dist,
          size: rand(6, 13),
          life: -rand(0, 0.25),
          maxLife: rand(0.55, 0.95),
          color: pick(palette),
          isFlash: false,
        });
      }
    }

    celebrate(preset = "party") {
      if (this.reduced || !this.canvas) return;
      switch (preset) {
        case "intro":
          this.launchFirework(0.28, 0.24, "gold");
          this.schedule(260, () => this.launchFirework(0.74, 0.28, "starlight"));
          this.schedule(460, () => this.confettiBurst(28, 0.14));
          break;
        case "velocity":
          this.sparkleBurst(0.5, 0.34, 18, "gold");
          break;
        case "releases":
          this.launchFirework(0.26, 0.25, "gold");
          this.schedule(220, () => this.launchFirework(0.76, 0.23, "festival"));
          break;
        case "community":
          this.launchFirework(0.52, 0.22, "starlight");
          this.schedule(240, () => this.sparkleBurst(0.5, 0.32, 18, "starlight"));
          break;
        case "years":
          this.confettiBurst(34, 0.1);
          this.schedule(180, () => this.launchFirework(0.3, 0.22, "gold"));
          this.schedule(380, () => this.launchFirework(0.72, 0.26, "festival"));
          break;
        case "finale":
          this.launchFirework(0.24, 0.22, "gold");
          this.schedule(240, () => this.launchFirework(0.76, 0.2, "festival"));
          this.schedule(480, () => this.confettiBurst(60, 0.08));
          this.schedule(700, () => this.launchFirework(0.5, 0.18, "starlight"));
          this.schedule(1050, () => this.launchFirework(0.34, 0.26, "festival"));
          break;
        case "party":
        default:
          this.launchFirework(rand(0.22, 0.45), rand(0.18, 0.3), "festival");
          this.schedule(180, () => this.launchFirework(rand(0.55, 0.8), rand(0.18, 0.32), "gold"));
          this.schedule(280, () => this.confettiBurst(44, 0.12));
          this.sparkleBurst(0.5, 0.38, 14, "starlight");
          break;
      }
    }

    update(dt, ts) {
      // Embers
      for (const e of this.embers) {
        e.y += e.vy * dt;
        e.x += Math.sin(ts * 0.001 + e.driftPhase) * e.driftAmp * dt;
        if (e.y < -10) {
          e.y = this.height + 10;
          e.x = rand(0, this.width);
        }
      }

      // Rockets
      for (let i = this.rockets.length - 1; i >= 0; i -= 1) {
        const r = this.rockets[i];
        r.trail.push({ x: r.x, y: r.y });
        if (r.trail.length > 7) r.trail.shift();
        r.vy += 340 * dt;
        r.x += r.vx * dt;
        r.y += r.vy * dt;
        if (r.vy >= -25 || r.y <= r.targetY) {
          this.explode(r.x, r.y, r.palette);
          this.rockets.splice(i, 1);
        }
      }

      // Sparks
      for (let i = this.sparks.length - 1; i >= 0; i -= 1) {
        const s = this.sparks[i];
        s.life += dt;
        if (s.life >= s.maxLife) {
          this.sparks.splice(i, 1);
          continue;
        }
        s.trail.push({ x: s.x, y: s.y });
        if (s.trail.length > 5) s.trail.shift();
        const drag = Math.pow(0.92, dt * 60);
        s.vx *= drag;
        s.vy = s.vy * drag + 165 * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
      }

      // Confetti
      for (let i = this.confetti.length - 1; i >= 0; i -= 1) {
        const c = this.confetti[i];
        c.life += dt;
        if (c.life >= c.maxLife || c.y > this.height + 24) {
          this.confetti.splice(i, 1);
          continue;
        }
        c.vx = c.vx * Math.pow(0.985, dt * 60) + Math.sin(c.life * 6 + c.spin) * 18 * dt;
        c.vy = Math.min(185, c.vy + 210 * dt);
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.rot += c.vRot * dt;
        c.spin += c.vSpin * dt;
      }

      // Sparkles
      for (let i = this.sparkles.length - 1; i >= 0; i -= 1) {
        const sp = this.sparkles[i];
        sp.life += dt;
        if (sp.life >= sp.maxLife) {
          this.sparkles.splice(i, 1);
        }
      }
    }

    draw(ts) {
      const ctx = this.ctx;
      if (!ctx) return;
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.width, this.height);

      // Embers
      for (const e of this.embers) {
        const pulse = 0.65 + 0.35 * Math.sin(ts * 0.004 + e.driftPhase);
        ctx.globalAlpha = e.alpha * pulse;
        ctx.fillStyle = e.color;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Rockets
      for (const r of this.rockets) {
        ctx.strokeStyle = r.color;
        ctx.lineWidth = 2.2;
        ctx.lineCap = "round";
        for (let j = 1; j < r.trail.length; j += 1) {
          ctx.globalAlpha = (j / r.trail.length) * 0.7;
          ctx.beginPath();
          ctx.moveTo(r.trail[j - 1].x, r.trail[j - 1].y);
          ctx.lineTo(r.trail[j].x, r.trail[j].y);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = "#fff8dc";
        ctx.beginPath();
        ctx.arc(r.x, r.y, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }

      // Sparks
      for (const s of this.sparks) {
        const p = s.life / s.maxLife;
        let alpha = Math.pow(1 - p, 1.5);
        if (s.twinkle && Math.sin(ts * 0.04 + s.x) < -0.2) {
          alpha *= 0.35;
        }
        if (s.trail.length > 1) {
          ctx.strokeStyle = s.color;
          ctx.lineWidth = s.size * 0.85;
          ctx.lineCap = "round";
          ctx.globalAlpha = alpha * 0.55;
          ctx.beginPath();
          ctx.moveTo(s.trail[0].x, s.trail[0].y);
          for (let j = 1; j < s.trail.length; j += 1) {
            ctx.lineTo(s.trail[j].x, s.trail[j].y);
          }
          ctx.lineTo(s.x, s.y);
          ctx.stroke();
        }
        ctx.globalAlpha = alpha;
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.size * (1 - p * 0.4), 0, Math.PI * 2);
        ctx.fill();
      }

      // Confetti
      for (const c of this.confetti) {
        const p = c.life / c.maxLife;
        const alpha = p > 0.72 ? (1 - p) / 0.28 : 0.95;
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.rotate(c.rot);
        ctx.scale(1, Math.cos(c.spin));
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.fillStyle = c.color;
        ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
        ctx.restore();
      }

      // Sparkles & flashes
      for (const sp of this.sparkles) {
        if (sp.life < 0) continue;
        const p = sp.life / sp.maxLife;
        if (sp.isFlash) {
          const rad = sp.size * (0.4 + p * 1.4);
          const g = ctx.createRadialGradient(sp.x, sp.y, 0, sp.x, sp.y, rad);
          g.addColorStop(0, `rgba(255, 248, 220, ${(1 - p) * 0.85})`);
          g.addColorStop(1, "rgba(255, 136, 13, 0)");
          ctx.globalAlpha = 1;
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, rad, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }
        const scale = Math.sin(p * Math.PI);
        const r = sp.size * scale;
        ctx.save();
        ctx.translate(sp.x, sp.y);
        ctx.globalAlpha = scale;
        ctx.fillStyle = sp.color;
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.quadraticCurveTo(0, 0, r, 0);
        ctx.quadraticCurveTo(0, 0, 0, r);
        ctx.quadraticCurveTo(0, 0, -r, 0);
        ctx.quadraticCurveTo(0, 0, 0, -r);
        ctx.fill();
        ctx.restore();
      }

      ctx.restore();
    }
  }

  window.PosterizarrFX = new PosterizarrFXEngine();
})();
