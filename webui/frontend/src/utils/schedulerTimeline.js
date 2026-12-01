/**
 * Pure timeline & matrix calculation helpers for SchedulerSettings and SchedulerTimeline.
 */

const MODE_ALIASES = {
  scheduled: "normal",
  overlaydefaults: "kometadefaults",
  overlay_defaults: "kometadefaults",
  kometa_defaults: "kometadefaults",
  dynamic_overlays: "dynamicoverlays",
  overlay_sync: "dynamicoverlays",
  overlaysync: "dynamicoverlays",
  anime: "animetafill",
};

const WEEKDAY_MAP = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export const canonicalizeMode = (mode) => {
  const normalized = String(mode || "normal").trim().toLowerCase();
  if (!normalized) return "normal";
  return MODE_ALIASES[normalized] || normalized;
};

export const formatDurationShort = (seconds) => {
  if (seconds === null || seconds === undefined || Number.isNaN(Number(seconds))) {
    return null;
  }
  const value = Math.max(0, Number(seconds));
  if (value > 0 && value < 1) return "<1s";
  const rounded = Math.round(value);
  if (rounded < 60) return `${rounded}s`;
  const hours = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return secs > 0 && mins < 10 ? `${mins}m ${secs}s` : `${mins}m`;
};

export const formatIntervalShort = (minutes) => {
  if (minutes === null || minutes === undefined || Number.isNaN(Number(minutes))) {
    return null;
  }
  const mins = Math.max(1, Math.round(Number(minutes)));
  if (mins >= 1440 && mins % 1440 === 0) {
    return `${mins / 1440}d`;
  }
  if (mins >= 60 && mins % 60 === 0) {
    return `${mins / 60}h`;
  }
  return `${mins}m`;
};

export const formatMinutesHHMM = (totalMinutes) => {
  const clamped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hh = Math.floor(clamped / 60);
  const mm = clamped % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
};

export const getDatePartsInTimezone = (date = new Date(), timezone = "Europe/Berlin") => {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) {
    return getDatePartsInTimezone(new Date(), timezone);
  }
  try {
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone || "Europe/Berlin",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      weekday: "short",
      hour: "numeric",
      minute: "numeric",
      hour12: false,
    });
    const parts = {};
    for (const part of formatter.formatToParts(d)) {
      parts[part.type] = part.value;
    }
    const weekdayShort = String(parts.weekday || "Mon").slice(0, 3).toLowerCase();
    const rawHour = Number(parts.hour);
    return {
      year: Number(parts.year),
      month: Number(parts.month), // 1..12
      day: Number(parts.day), // 1..31
      weekday: WEEKDAY_MAP[weekdayShort] ?? 1, // 0=Sun..6=Sat
      weekdayKey: WEEKDAY_KEYS[WEEKDAY_MAP[weekdayShort] ?? 1],
      hour: rawHour === 24 ? 0 : rawHour,
      minute: Number(parts.minute),
    };
  } catch {
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      weekday: d.getUTCDay(),
      weekdayKey: WEEKDAY_KEYS[d.getUTCDay()],
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
    };
  }
};

export const makeDateKey = (parts) =>
  `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;

export const createDateFromYMD = (year, month, day) =>
  new Date(Date.UTC(year, month - 1, day, 12, 0, 0));

export const shiftCalendarYMD = (parts, deltaDays) => {
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays, 12, 0, 0));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
    weekdayKey: WEEKDAY_KEYS[shifted.getUTCDay()],
  };
};

const parseHHMM = (timeStr) => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(timeStr || "").trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return hour * 60 + minute;
};

const matchesMonth = (monthSpec, targetMonth) => {
  const spec = String(monthSpec || "*").trim();
  if (!spec || spec === "*") return true;
  const allowed = spec.split(",").map((v) => Number(v.trim())).filter((n) => !Number.isNaN(n));
  return allowed.includes(targetMonth);
};

const matchesWeekday = (daySpec, targetWeekdayKey) => {
  const spec = String(daySpec || "*").trim().toLowerCase();
  if (!spec || spec === "*") return true;
  const allowed = spec.split(",").map((v) => v.trim().slice(0, 3));
  return allowed.includes(targetWeekdayKey);
};

const matchesMonthDay = (daySpec, targetDay) => {
  const spec = String(daySpec || "*").trim();
  if (!spec || spec === "*") return true;
  const allowed = spec.split(",").map((v) => Number(v.trim())).filter((n) => !Number.isNaN(n));
  return allowed.includes(targetDay);
};

const resolveDayTarget = (targetDate, timezone) => {
  if (targetDate && typeof targetDate === "object" && !(targetDate instanceof Date) && targetDate.year) {
    const d = createDateFromYMD(targetDate.year, targetDate.month, targetDate.day);
    return {
      year: targetDate.year,
      month: targetDate.month,
      day: targetDate.day,
      weekday: targetDate.weekday ?? d.getUTCDay(),
      weekdayKey: targetDate.weekdayKey ?? WEEKDAY_KEYS[d.getUTCDay()],
    };
  }
  return getDatePartsInTimezone(targetDate || new Date(), timezone);
};

export const getScheduleOccurrencesForDay = (
  schedules = [],
  targetDate = new Date(),
  timezone = "Europe/Berlin",
  modeMetrics = {},
  defaultDurationSeconds = 180
) => {
  const dayParts = resolveDayTarget(targetDate, timezone);
  const todayParts = getDatePartsInTimezone(new Date(), timezone);
  const targetUtcDay = Date.UTC(dayParts.year, dayParts.month - 1, dayParts.day);
  const todayUtcDay = Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day);
  const daysFromToday = Math.round((targetUtcDay - todayUtcDay) / 86400000);

  const occurrences = [];

  schedules.forEach((schedule, index) => {
    const mode = canonicalizeMode(schedule.mode || "normal");
    const metric = modeMetrics?.[mode] || modeMetrics?.[schedule.mode] || null;
    const avgSec = metric?.avg_duration_seconds ?? null;
    const lastSec = metric?.last_duration_seconds ?? schedule.last_duration_seconds ?? null;
    const effectiveSec = avgSec ?? lastSec ?? defaultDurationSeconds;
    const measuredDuration = avgSec !== null && avgSec !== undefined ? true : (lastSec !== null && lastSec !== undefined);
    const durationMin = Math.max(1, effectiveSec / 60);

    const frequency = schedule.frequency || "daily";
    const anchorMin = parseHHMM(schedule.time) ?? 0;

    if (!matchesMonth(schedule.month, dayParts.month)) {
      return;
    }

    const startMinutes = [];

    if (frequency === "daily") {
      if (parseHHMM(schedule.time) !== null) {
        startMinutes.push(anchorMin);
      }
    } else if (frequency === "weekly") {
      if (parseHHMM(schedule.time) !== null && matchesWeekday(schedule.day_of_week, dayParts.weekdayKey)) {
        startMinutes.push(anchorMin);
      }
    } else if (frequency === "monthly") {
      if (parseHHMM(schedule.time) !== null && matchesMonthDay(schedule.day, dayParts.day)) {
        startMinutes.push(anchorMin);
      }
    } else if (frequency === "interval") {
      const ival = Math.max(1, Number(schedule.interval_value || 1));
      const unit = schedule.interval_unit || "hours";
      if (unit === "hours") {
        const stepMin = ival * 60;
        const offsetFromDayStart = ((anchorMin - daysFromToday * 1440) % stepMin + stepMin) % stepMin;
        for (let m = offsetFromDayStart; m < 1440; m += stepMin) {
          startMinutes.push(m);
        }
      } else if (unit === "days") {
        const mod = ((daysFromToday % ival) + ival) % ival;
        if (mod === 0) {
          startMinutes.push(anchorMin);
        }
      } else if (unit === "weeks") {
        const stepDays = ival * 7;
        const mod = ((daysFromToday % stepDays) + stepDays) % stepDays;
        if (mod === 0) {
          startMinutes.push(anchorMin);
        }
      }
    }

    startMinutes.forEach((startMin, occIdx) => {
      const endMin = Math.min(1440, startMin + durationMin);
      occurrences.push({
        id: `sched_${index}_${occIdx}_${startMin}`,
        scheduleIndex: index,
        schedule,
        mode,
        startMin,
        endMin,
        durationMin,
        effectiveDurationSeconds: effectiveSec,
        avgDurationSeconds: avgSec,
        lastDurationSeconds: lastSec,
        runCount: metric?.run_count ?? 0,
        measuredDuration,
        timeLabel: formatMinutesHHMM(startMin),
      });
    });
  });

  occurrences.sort((a, b) => a.startMin - b.startMin || a.scheduleIndex - b.scheduleIndex);
  return occurrences;
};

export const getMonitorOccurrencesForDay = (
  monitors = [],
  targetDate = new Date(),
  timezone = "Europe/Berlin"
) => {
  const dayParts = resolveDayTarget(targetDate, timezone);
  const targetUtcDay = Date.UTC(dayParts.year, dayParts.month - 1, dayParts.day);
  const ticks = [];
  const bands = [];

  monitors.forEach((monitor) => {
    if (!monitor?.enabled || monitor.schedule_type !== "interval" || !monitor.interval_minutes) {
      return;
    }
    const intervalMin = Math.max(1, Number(monitor.interval_minutes));
    if (intervalMin < 30) {
      bands.push({
        isBand: true,
        id: `band_${monitor.id}`,
        monitor,
        intervalMinutes: intervalMin,
        countPerDay: Math.floor(1440 / intervalMin),
        avgDurationSeconds: monitor.avg_duration_seconds ?? null,
        lastDurationSeconds: monitor.last_duration_seconds ?? null,
      });
      return;
    }

    const anchorSource = monitor.next_run || monitor.last_run;
    let anchorMin = 0;
    let dayDiff = 0;
    if (anchorSource) {
      const anchorParts = getDatePartsInTimezone(anchorSource, timezone);
      anchorMin = anchorParts.hour * 60 + anchorParts.minute;
      const anchorUtcDay = Date.UTC(anchorParts.year, anchorParts.month - 1, anchorParts.day);
      dayDiff = Math.round((targetUtcDay - anchorUtcDay) / 86400000);
    }

    const offset = ((anchorMin - dayDiff * 1440) % intervalMin + intervalMin) % intervalMin;
    const durMin = Math.max(1, (monitor.avg_duration_seconds ?? monitor.last_duration_seconds ?? 30) / 60);

    for (let m = offset; m < 1440; m += intervalMin) {
      ticks.push({
        id: `mon_${monitor.id}_${m}`,
        monitor,
        startMin: m,
        endMin: Math.min(1440, m + durMin),
        durationMin: durMin,
        timeLabel: formatMinutesHHMM(m),
      });
    }
  });

  ticks.sort((a, b) => a.startMin - b.startMin);
  return { ticks, bands };
};

export const detectScheduleOverlaps = (occurrences = []) => {
  const sorted = [...occurrences].sort((a, b) => a.startMin - b.startMin || a.scheduleIndex - b.scheduleIndex);
  const overlaps = [];
  const overlappingIds = new Set();

  for (let i = 0; i < sorted.length; i += 1) {
    const a = sorted[i];
    const aEnd = Math.max(a.startMin + 1, a.endMin);
    for (let j = i + 1; j < sorted.length; j += 1) {
      const b = sorted[j];
      if (b.startMin >= aEnd) break;
      const overlapMinutes = Math.min(aEnd, Math.max(b.startMin + 1, b.endMin)) - b.startMin;
      overlaps.push({
        first: a,
        second: b,
        atMin: b.startMin,
        atLabel: formatMinutesHHMM(b.startMin),
        overlapMinutes: Math.max(1, Math.round(overlapMinutes)),
      });
      overlappingIds.add(a.id);
      overlappingIds.add(b.id);
    }
  }

  return { overlaps, overlappingIds };
};

export const assignSwimlanes = (occurrences = []) => {
  const sorted = [...occurrences].sort((a, b) => a.startMin - b.startMin || a.scheduleIndex - b.scheduleIndex);
  const laneEnds = [];
  const placed = sorted.map((item) => {
    const visualEnd = Math.max(item.startMin + 18, item.endMin); // Ensure short jobs don't collide visually
    let assignedLane = laneEnds.findIndex((endMin) => endMin <= item.startMin);
    if (assignedLane === -1) {
      assignedLane = laneEnds.length;
      laneEnds.push(visualEnd);
    } else {
      laneEnds[assignedLane] = visualEnd;
    }
    return { ...item, lane: assignedLane };
  });
  return { items: placed, laneCount: Math.max(1, laneEnds.length) };
};

export const buildWeekMatrix = (
  schedules = [],
  referenceDate = new Date(),
  timezone = "Europe/Berlin",
  modeMetrics = {},
  defaultDurationSeconds = 180
) => {
  const refParts = resolveDayTarget(referenceDate, timezone);
  const todayParts = getDatePartsInTimezone(new Date(), timezone);
  const todayKey = makeDateKey(todayParts);

  // Monday = 0 .. Sunday = 6
  const monOffset = (refParts.weekday + 6) % 7;
  const monday = shiftCalendarYMD(refParts, -monOffset);

  const days = [];
  for (let d = 0; d < 7; d += 1) {
    const dayParts = shiftCalendarYMD(monday, d);
    const dateKey = makeDateKey(dayParts);
    const occurrences = getScheduleOccurrencesForDay(
      schedules,
      dayParts,
      timezone,
      modeMetrics,
      defaultDurationSeconds
    );
    const { overlaps, overlappingIds } = detectScheduleOverlaps(occurrences);
    const hours = Array.from({ length: 24 }, (_, h) => ({
      hour: h,
      items: [],
      hasOverlap: false,
    }));

    occurrences.forEach((occ) => {
      const hourIdx = Math.min(23, Math.max(0, Math.floor(occ.startMin / 60)));
      hours[hourIdx].items.push(occ);
      if (overlappingIds.has(occ.id)) {
        hours[hourIdx].hasOverlap = true;
      }
    });

    const totalDurationSeconds = occurrences.reduce(
      (sum, occ) => sum + (occ.effectiveDurationSeconds || 0),
      0
    );

    days.push({
      dateParts: dayParts,
      dateKey,
      isToday: dateKey === todayKey,
      occurrences,
      hours,
      overlapCount: overlaps.length,
      overlaps,
      totalDurationSeconds,
    });
  }

  return days;
};

export const buildMonthMatrix = (
  schedules = [],
  year,
  monthIndex,
  timezone = "Europe/Berlin",
  modeMetrics = {},
  defaultDurationSeconds = 180
) => {
  const todayParts = getDatePartsInTimezone(new Date(), timezone);
  const todayKey = makeDateKey(todayParts);

  const month = monthIndex + 1; // 1..12
  const firstDay = {
    year,
    month,
    day: 1,
    weekday: new Date(Date.UTC(year, monthIndex, 1, 12, 0, 0)).getUTCDay(),
  };
  const leadingPad = (firstDay.weekday + 6) % 7; // Mon=0..Sun=6
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const totalCells = Math.ceil((leadingPad + daysInMonth) / 7) * 7;

  const cells = [];
  for (let i = 0; i < totalCells; i += 1) {
    const dayOffset = i - leadingPad;
    const cellParts = shiftCalendarYMD(firstDay, dayOffset);
    const inCurrentMonth = cellParts.month === month && cellParts.year === year;
    const dateKey = makeDateKey(cellParts);
    const occurrences = getScheduleOccurrencesForDay(
      schedules,
      cellParts,
      timezone,
      modeMetrics,
      defaultDurationSeconds
    );
    const { overlaps } = detectScheduleOverlaps(occurrences);
    const totalDurationSeconds = occurrences.reduce(
      (sum, occ) => sum + (occ.effectiveDurationSeconds || 0),
      0
    );

    let loadLevel = 0;
    if (occurrences.length > 0) {
      if (totalDurationSeconds >= 3600 || occurrences.length >= 5) loadLevel = 4;
      else if (totalDurationSeconds >= 1800 || occurrences.length >= 3) loadLevel = 3;
      else if (totalDurationSeconds >= 600 || occurrences.length >= 2) loadLevel = 2;
      else loadLevel = 1;
    }

    cells.push({
      dateParts: cellParts,
      dateKey,
      inCurrentMonth,
      isToday: dateKey === todayKey,
      occurrences,
      overlapCount: overlaps.length,
      overlaps,
      totalDurationSeconds,
      loadLevel,
    });
  }

  return cells;
};
