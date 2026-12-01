import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canonicalizeMode,
  formatDurationShort,
  formatIntervalShort,
  getScheduleOccurrencesForDay,
  getMonitorOccurrencesForDay,
  detectScheduleOverlaps,
  assignSwimlanes,
  buildWeekMatrix,
  buildMonthMatrix,
} from "./schedulerTimeline.js";

test("mode canonicalization and compact formatting", () => {
  assert.equal(canonicalizeMode("OverlayDefaults"), "kometadefaults");
  assert.equal(canonicalizeMode("dynamic_overlays"), "dynamicoverlays");
  assert.equal(canonicalizeMode("scheduled"), "normal");

  assert.equal(formatDurationShort(null), null);
  assert.equal(formatDurationShort(0.4), "<1s");
  assert.equal(formatDurationShort(42), "42s");
  assert.equal(formatDurationShort(255), "4m 15s");
  assert.equal(formatDurationShort(3720), "1h 2m");

  assert.equal(formatIntervalShort(10), "10m");
  assert.equal(formatIntervalShort(60), "1h");
  assert.equal(formatIntervalShort(1440), "1d");
});

test("daily, weekly, monthly, and interval schedule projection", () => {
  // 2026-12-01 is Tuesday
  const tuesday = { year: 2026, month: 12, day: 1, weekday: 2, weekdayKey: "tue" };
  const schedules = [
    { time: "02:00", mode: "normal", frequency: "daily" },
    { time: "03:00", mode: "backup", frequency: "weekly", day_of_week: "tue" },
    { time: "04:00", mode: "plexsync", frequency: "weekly", day_of_week: "mon" },
    { time: "05:00", mode: "logoupdater", frequency: "monthly", day: "1,15", month: "12" },
    { time: "01:00", mode: "dynamicoverlays", frequency: "interval", interval_value: 12, interval_unit: "hours" },
  ];

  const metrics = {
    normal: { avg_duration_seconds: 600, last_duration_seconds: 540, run_count: 5 },
  };

  const occs = getScheduleOccurrencesForDay(schedules, tuesday, "Europe/Berlin", metrics);
  const times = occs.map((o) => `${o.mode}@${o.timeLabel}`);
  assert.ok(times.includes("normal@02:00"));
  assert.ok(times.includes("backup@03:00"));
  assert.ok(!times.includes("plexsync@04:00")); // Monday only
  assert.ok(times.includes("logoupdater@05:00"));
  assert.ok(times.includes("dynamicoverlays@01:00"));
  assert.ok(times.includes("dynamicoverlays@13:00"));

  const normalOcc = occs.find((o) => o.mode === "normal");
  assert.equal(normalOcc.measuredDuration, true);
  assert.equal(normalOcc.durationMin, 10);
});

test("overlap detection and swimlane packing", () => {
  const day = { year: 2026, month: 12, day: 1, weekday: 2, weekdayKey: "tue" };
  const schedules = [
    { time: "02:00", mode: "normal", frequency: "daily" },
    { time: "02:05", mode: "plexsync", frequency: "daily" },
    { time: "06:00", mode: "backup", frequency: "daily" },
  ];
  const metrics = {
    normal: { avg_duration_seconds: 900 }, // 15m -> 02:00..02:15
    plexsync: { avg_duration_seconds: 300 }, // 5m -> 02:05..02:10
  };
  const occs = getScheduleOccurrencesForDay(schedules, day, "Europe/Berlin", metrics);
  const { overlaps, overlappingIds } = detectScheduleOverlaps(occs);
  assert.equal(overlaps.length, 1);
  assert.equal(overlaps[0].atLabel, "02:05");
  assert.equal(overlappingIds.size, 2);

  const { items, laneCount } = assignSwimlanes(occs);
  assert.equal(laneCount, 2);
  assert.notEqual(items[0].lane, items[1].lane);
  assert.equal(items[2].lane, 0);
});

test("monitor collapsing for sub-30m vs interval ticks", () => {
  const day = { year: 2026, month: 12, day: 1, weekday: 2, weekdayKey: "tue" };
  const monitors = [
    {
      id: "asset_cache_refresh",
      enabled: true,
      schedule_type: "interval",
      interval_minutes: 10,
    },
    {
      id: "overlay_change_detection",
      enabled: true,
      schedule_type: "interval",
      interval_minutes: 360,
      next_run: "2026-12-01T06:00:00+01:00",
    },
    {
      id: "asset_title_review",
      enabled: false,
      schedule_type: "interval",
      interval_minutes: 60,
    },
  ];
  const { ticks, bands } = getMonitorOccurrencesForDay(monitors, day, "Europe/Berlin");
  assert.equal(bands.length, 1);
  assert.equal(bands[0].countPerDay, 144);
  assert.equal(ticks.length, 4); // 00:00, 06:00, 12:00, 18:00
});

test("week and month matrix generation", () => {
  const tuesday = { year: 2026, month: 12, day: 1, weekday: 2, weekdayKey: "tue" };
  const schedules = [
    { time: "02:00", mode: "normal", frequency: "daily" },
    { time: "02:05", mode: "plexsync", frequency: "monthly", day: "1,15" },
  ];
  const metrics = { normal: { avg_duration_seconds: 600 } };

  const week = buildWeekMatrix(schedules, tuesday, "Europe/Berlin", metrics);
  assert.equal(week.length, 7);
  assert.equal(week[0].dateKey, "2026-11-30"); // Monday
  assert.equal(week[1].dateKey, "2026-12-01"); // Tuesday
  assert.equal(week[1].overlapCount, 1);

  const month = buildMonthMatrix(schedules, 2026, 11, "Europe/Berlin", metrics); // Dec 2026
  const dec1 = month.find((c) => c.dateKey === "2026-12-01");
  const dec15 = month.find((c) => c.dateKey === "2026-12-15");
  assert.equal(dec1.inCurrentMonth, true);
  assert.equal(dec1.occurrences.length, 2);
  assert.equal(dec1.overlapCount, 1);
  assert.equal(dec15.occurrences.length, 2);
});
