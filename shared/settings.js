/* Reply Reminder – settings and their defaults. The settings page comes in a
 * later step; until then these defaults apply. */
"use strict";

var ReminderSettings = (() => {
  const MAX_CHOICES = 6;
  const HISTORY_DAYS = Object.freeze([30, 90, 365, 0]);

  const DEFAULTS = Object.freeze({
    // The choices in the Remind popup: days (d) or weeks (w).
    choices: Object.freeze([
      Object.freeze({ n: 1, u: "d" }),
      Object.freeze({ n: 2, u: "d" }),
      Object.freeze({ n: 3, u: "d" }),
      Object.freeze({ n: 1, u: "w" }),
      Object.freeze({ n: 2, u: "w" }),
    ]),
    // Count only working days (days, not weeks), and which days those are.
    workingDaysOnly: true,
    workDays: Object.freeze([1, 2, 3, 4, 5]),
    // When a reminder becomes due on its day.
    time: "09:00",
    // Date and time formats (null: follow Thunderbird's language).
    dateFormat: null,
    timeFormat: null,
    // When a reminder is due: the count on the Reminders button, the "No
    // reply" tag on your email, and a notification.
    badge: true,
    tagNoReply: true,
    notify: false,
    // The "Waiting for reply" tag while waiting.
    tagWaiting: false,
    // A bounce makes the reminder due right away.
    bounceDue: true,
    // How long replied and done reminders stay in the history, in days
    // (0: forever).
    historyDays: 365,
    // Where the full list opens: in a window of its own ("window"), or in a
    // tab ("tab"), where Thunderbird shows an address bar above it.
    listOpensIn: "window",
    // Test mode: each day counts as one minute.
    testMode: false,
  });

  /** Settings as stored, with anything missing or broken replaced by the default. */
  function normalize(raw) {
    const s = { ...DEFAULTS, ...(raw && typeof raw === "object" ? raw : {}) };
    const choices = (Array.isArray(s.choices) ? s.choices : [])
      .map(c => ({ n: Math.floor(Number(c?.n)), u: c?.u === "w" ? "w" : "d" }))
      .filter(c => c.n >= 1 && c.n <= 99)
      .slice(0, MAX_CHOICES);
    s.choices = choices.length ? choices : DEFAULTS.choices.map(c => ({ ...c }));
    s.workDays = Array.isArray(s.workDays)
      ? [...new Set(s.workDays.filter(d => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b)
      : [...DEFAULTS.workDays];
    s.time = /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time) ? s.time : DEFAULTS.time;
    s.historyDays = HISTORY_DAYS.includes(s.historyDays) ? s.historyDays : DEFAULTS.historyDays;
    s.listOpensIn = s.listOpensIn === "tab" ? "tab" : "window";
    // On unless turned off, or off unless turned on, like the defaults.
    for (const [key, value] of Object.entries(DEFAULTS)) {
      if (typeof value === "boolean") {
        s[key] = value ? s[key] !== false : s[key] === true;
      }
    }
    return s;
  }

  async function load() {
    try {
      const { settings } = await messenger.storage.local.get("settings");
      return normalize(settings);
    } catch (e) {
      console.error("Reply Reminder: could not read the settings", e);
      return normalize(null);
    }
  }

  return { MAX_CHOICES, HISTORY_DAYS, DEFAULTS, normalize, load };
})();

if (typeof module !== "undefined") {
  module.exports = ReminderSettings;
}
