/* Reply Reminder – dates and times, shared by the popups and the background script.
 *
 * A reminder choice is either
 *   { n: 3, u: "d" }   3 days after the email goes out (working days, if only those count)
 *   { n: 1, u: "w" }   1 week after the email goes out (calendar weeks)
 *   { at: <ms> }       a date and time you picked
 * Days and weeks end at the time of day from the settings (08:00 unless
 * changed), or, with timeMode "same", at the time of day they started counting.
 */
"use strict";

var ReminderTime = (() => {
  const MINUTE = 60 * 1000;
  // Never set a reminder for less than this far ahead.
  const MIN_LEAD_MS = MINUTE;

  function atTime(base, hours, minutes = 0) {
    const d = new Date(base);
    d.setHours(hours, minutes, 0, 0);
    return d;
  }

  function addDays(base, days) {
    const d = new Date(base);
    d.setDate(d.getDate() + days);
    return d;
  }

  function startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  /** "09:30" → { hour: 9, minute: 30 }. Anything else gives 08:00, the default. */
  function parseClock(value) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? ""));
    if (match && Number(match[1]) <= 23 && Number(match[2]) <= 59) {
      return { hour: Number(match[1]), minute: Number(match[2]) };
    }
    return { hour: 8, minute: 0 };
  }

  /** The days that count (0 = Sunday … 6 = Saturday), or null if every day counts. */
  function countedDays(settings) {
    if (!settings?.workingDaysOnly) {
      return null;
    }
    const days = (settings.workDays || []).filter(d => Number.isInteger(d) && d >= 0 && d <= 6);
    // With no working day at all, counting only working days would never end.
    return days.length ? new Set(days) : null;
  }

  /** Whether `choice` is one this file understands. */
  function isChoice(choice) {
    if (!choice || typeof choice !== "object") {
      return false;
    }
    if ("at" in choice) {
      return Number.isFinite(choice.at);
    }
    return Number.isInteger(choice.n) && choice.n >= 1 && choice.n <= 99 && (choice.u === "d" || choice.u === "w");
  }

  function sameChoice(a, b) {
    if (!isChoice(a) || !isChoice(b)) {
      return false;
    }
    return "at" in a || "at" in b ? a.at === b.at : a.n === b.n && a.u === b.u;
  }

  /**
   * When a reminder becomes due, counting from `from` (when the email went out).
   * With only working days counting, "Tomorrow" on a Friday is Monday, and a
   * week that ends on a day off moves to the next working day. The time of day
   * is the one from the settings, or `from`'s own (timeMode "same").
   */
  function dueFor(choice, from, settings = {}) {
    if (choice && "at" in choice) {
      return new Date(choice.at);
    }
    const start = new Date(from);
    const n = Math.max(1, Math.floor(Number(choice?.n) || 1));
    const weeks = choice?.u === "w";
    if (settings.testMode) {
      // Test mode: a day is a minute (so a week is seven minutes).
      return new Date(start.getTime() + (weeks ? 7 * n : n) * MINUTE);
    }
    const counted = countedDays(settings);
    let day = startOfDay(start);
    if (weeks) {
      day = addDays(day, 7 * n);
      while (counted && !counted.has(day.getDay())) {
        day = addDays(day, 1);
      }
    } else if (counted) {
      for (let found = 0; found < n; ) {
        day = addDays(day, 1);
        if (counted.has(day.getDay())) {
          found++;
        }
      }
    } else {
      day = addDays(day, n);
    }
    const { hour, minute } = settings.timeMode === "same" ? { hour: start.getHours(), minute: start.getMinutes() } : parseClock(settings.time);
    return atTime(day, hour, minute);
  }

  /** A picked "YYYY-MM-DD" + "HH:MM" (local time) as a Date, or null. */
  function picked(dateStr, timeStr) {
    const [y, m, d] = String(dateStr).split("-").map(Number);
    const [hh, mm] = String(timeStr).split(":").map(Number);
    if (![y, m, d, hh, mm].every(Number.isFinite)) {
      return null;
    }
    return new Date(y, m - 1, d, hh, mm, 0, 0);
  }

  function isFarEnoughAhead(date, now = new Date()) {
    return date.getTime() - now.getTime() >= MIN_LEAD_MS;
  }

  /** "YYYY-MM-DD" for a local date. */
  function toDateInput(date) {
    const pad = n => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  /** "HH:MM" (24 h) for an hour + minute. */
  function toTimeValue(hour, minute) {
    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  }

  // Time formats: "24h" (14:30) or "12h" (2:30 PM). Until chosen, they
  // follow Thunderbird's language, like Schedule Send.
  const TIME_FORMATS = ["24h", "12h"];

  function defaultTimeFormat() {
    try {
      return new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ? "12h" : "24h";
    } catch (e) {
      return "24h";
    }
  }

  let timeFormat = defaultTimeFormat();

  function setTimeFormat(id) {
    timeFormat = TIME_FORMATS.includes(id) ? id : defaultTimeFormat();
  }

  function formatTime(date, format = timeFormat) {
    if (format === "24h") {
      return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    }
    return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
  }

  /** "09:00" or "9:00 AM" for an hour + minute. */
  function formatHM(hour, minute) {
    return formatTime(new Date(2000, 0, 1, hour, minute));
  }

  // Date formats, the same as Schedule Send's.
  const DATE_FORMATS = ["d-mon", "mon-d", "dd.mm.yyyy", "dd/mm/yyyy", "mm/dd/yyyy", "yyyy-mm-dd"];

  /** Until chosen: "Fri, Nov 20" for US-style languages, else "Fri 20 Nov". */
  function defaultDateFormat() {
    try {
      const parts = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).formatToParts(new Date(2026, 10, 20));
      return parts.findIndex(p => p.type === "month") < parts.findIndex(p => p.type === "day") ? "mon-d" : "d-mon";
    } catch (e) {
      return "d-mon";
    }
  }

  let dateFormat = defaultDateFormat();

  function setDateFormat(id) {
    dateFormat = DATE_FORMATS.includes(id) ? id : defaultDateFormat();
  }

  /** A day in the chosen format: "Thu 19 Nov", "Thu, Nov 19", "Thu 19.11.2026", … */
  function formatDayDate(date, now = new Date(), format = dateFormat) {
    const weekday = date.toLocaleDateString(undefined, { weekday: "short" });
    const month = date.toLocaleDateString(undefined, { month: "short" });
    const pad = n => String(n).padStart(2, "0");
    const [d, m, y] = [date.getDate(), date.getMonth() + 1, date.getFullYear()];
    const otherYear = y !== now.getFullYear();
    switch (format) {
      case "d-mon":
        return `${weekday} ${d} ${month}${otherYear ? ` ${y}` : ""}`;
      case "mon-d":
        return `${weekday}, ${month} ${d}${otherYear ? `, ${y}` : ""}`;
      case "dd.mm.yyyy":
        return `${weekday} ${pad(d)}.${pad(m)}.${y}`;
      case "dd/mm/yyyy":
        return `${weekday} ${pad(d)}/${pad(m)}/${y}`;
      case "mm/dd/yyyy":
        return `${weekday} ${pad(m)}/${pad(d)}/${y}`;
      case "yyyy-mm-dd":
        return `${weekday} ${y}-${pad(m)}-${pad(d)}`;
      default:
        return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
    }
  }

  /** "Thu 10 Dec, 09:00" (date in the chosen format). */
  function formatDateTime(date, now = new Date()) {
    return `${formatDayDate(date, now)}, ${formatTime(date)}`;
  }

  /** "Mon 14": weekday and day of the month, for the button label. */
  function shortDay(date) {
    return `${date.toLocaleDateString(undefined, { weekday: "short" })} ${date.getDate()}`;
  }

  /**
   * Parse a typed time: "14:30", "14.30", "1430", "930", "9", "2pm",
   * "2:30 pm", "12am". Returns { hour, minute } or null.
   */
  function parseTime(input) {
    const s = String(input ?? "")
      .replace(/[  ]/g, " ")
      .trim()
      .toLowerCase();
    const match = s.match(/^(\d{1,2})(?:[:.h]?(\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?|a|p)?$/);
    if (!match) {
      return null;
    }
    let hour = Number(match[1]);
    const minute = match[2] === undefined ? 0 : Number(match[2]);
    if (minute > 59) {
      return null;
    }
    if (match[3]) {
      if (hour < 1 || hour > 12) {
        return null;
      }
      hour = (hour % 12) + (match[3][0] === "p" ? 12 : 0);
    } else if (hour > 23) {
      return null;
    }
    return { hour, minute };
  }

  /** First day of the week for the user's language: 0 = Sunday … 6 = Saturday. */
  function firstDayOfWeek(locale = undefined) {
    try {
      const loc = new Intl.Locale(locale ?? Intl.DateTimeFormat().resolvedOptions().locale);
      const info = typeof loc.getWeekInfo === "function" ? loc.getWeekInfo() : loc.weekInfo;
      if (info?.firstDay) {
        return info.firstDay % 7;
      }
      const sundayRegions = ["US", "CA", "MX", "BR", "JP", "IL", "PH", "KR", "TW", "HK", "IN", "ZA", "AU"];
      return sundayRegions.includes(loc.maximize().region) ? 0 : 1;
    } catch (e) {
      return 1;
    }
  }

  // Snooze offers these, and Pick date & time.
  const SNOOZE_CHOICES = Object.freeze([
    Object.freeze({ n: 1, u: "d" }),
    Object.freeze({ n: 3, u: "d" }),
    Object.freeze({ n: 1, u: "w" }),
  ]);

  return {
    MIN_LEAD_MS,
    SNOOZE_CHOICES,
    TIME_FORMATS,
    DATE_FORMATS,
    addDays,
    startOfDay,
    sameDay,
    parseClock,
    isChoice,
    sameChoice,
    dueFor,
    picked,
    isFarEnoughAhead,
    toDateInput,
    toTimeValue,
    setTimeFormat,
    formatTime,
    formatHM,
    setDateFormat,
    formatDayDate,
    formatDateTime,
    shortDay,
    parseTime,
    firstDayOfWeek,
  };
})();

if (typeof module !== "undefined") {
  module.exports = ReminderTime;
}
