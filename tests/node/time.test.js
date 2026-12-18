// Working days, due times, formats and typed times (shared/time.js), and the
// settings defaults (shared/settings.js).
process.env.TZ = "Europe/Berlin";
const assert = require("assert");
const path = require("path");
const ADDON = path.resolve(__dirname, "..", "..");
const T = require(path.join(ADDON, "shared", "time.js"));
const S = require(path.join(ADDON, "shared", "settings.js"));

let n = 0;
const check = (name, cond) => {
  assert.ok(cond, name);
  n++;
};
const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0);
const same = (a, b) => a.getTime() === b.getTime();
const show = d => d.toString().slice(0, 21);
const defaults = S.normalize(null);
const due = (choice, from, settings = defaults) => T.dueFor(choice, from, settings);
const expect = (name, got, want) => check(`${name}: got ${show(got)}, want ${show(want)}`, same(got, want));

// Wednesday 9 Dec 2026, 10:00: the choices shown in the mockup.
const wed = local(2026, 12, 9, 10);
expect("Wed + tomorrow", due({ n: 1, u: "d" }, wed), local(2026, 12, 10, 8));
expect("Wed + 2 days", due({ n: 2, u: "d" }, wed), local(2026, 12, 11, 8));
expect("Wed + 3 days skips the weekend", due({ n: 3, u: "d" }, wed), local(2026, 12, 14, 8));
expect("Wed + 1 week", due({ n: 1, u: "w" }, wed), local(2026, 12, 16, 8));
expect("Wed + 2 weeks", due({ n: 2, u: "w" }, wed), local(2026, 12, 23, 8));

// Friday: "Tomorrow" is Monday.
const fri = local(2026, 12, 11, 15, 40);
expect("Fri + tomorrow", due({ n: 1, u: "d" }, fri), local(2026, 12, 14, 8));
expect("Fri + 2 days", due({ n: 2, u: "d" }, fri), local(2026, 12, 15, 8));
expect("Fri + 5 days", due({ n: 5, u: "d" }, fri), local(2026, 12, 18, 8));
expect("Fri + 1 week", due({ n: 1, u: "w" }, fri), local(2026, 12, 18, 8));

// Weekend: days start counting on Monday, weeks move to the next working day.
const sat = local(2026, 12, 12, 11);
const sun = local(2026, 12, 13, 23, 50);
expect("Sat + tomorrow", due({ n: 1, u: "d" }, sat), local(2026, 12, 14, 8));
expect("Sun late + tomorrow", due({ n: 1, u: "d" }, sun), local(2026, 12, 14, 8));
expect("Sat + 1 week moves to Monday", due({ n: 1, u: "w" }, sat), local(2026, 12, 21, 8));

// Just after midnight still counts the next day.
expect("Tue 00:10 + tomorrow", due({ n: 1, u: "d" }, local(2026, 12, 15, 0, 10)), local(2026, 12, 16, 8));

// Every day counts.
const allDays = S.normalize({ workingDaysOnly: false });
expect("Fri + tomorrow, every day counts", due({ n: 1, u: "d" }, fri, allDays), local(2026, 12, 12, 8));
expect("Sat + 1 week, every day counts", due({ n: 1, u: "w" }, sat, allDays), local(2026, 12, 19, 8));

// Other working days and another time of day.
const sixDays = S.normalize({ workDays: [1, 2, 3, 4, 5, 6], time: "17:30" });
expect("Fri + tomorrow, Saturday works", due({ n: 1, u: "d" }, fri, sixDays), local(2026, 12, 12, 17, 30));
const noWorkDays = { ...S.normalize(null), workDays: [] };
expect("no working days at all: every day counts", due({ n: 1, u: "d" }, fri, noWorkDays), local(2026, 12, 12, 8));

// Across the year end and a clock change (Germany: 28 Mar 2027 02:00 → 03:00).
expect("Thu 31 Dec + tomorrow", due({ n: 1, u: "d" }, local(2026, 12, 31, 12)), local(2027, 1, 1, 8));
const beforeDst = local(2027, 3, 26, 10);
const afterDst = due({ n: 1, u: "d" }, beforeDst);
expect("Fri before the clock change + tomorrow", afterDst, local(2027, 3, 29, 8));
check("still 08:00 after the clock change", afterDst.getHours() === 8);
check("1 week across the clock change is 08:00", due({ n: 1, u: "w" }, local(2027, 3, 24, 10)).getHours() === 8);

// At the time of day it started counting: sent at 15:40, due at 15:40.
const keep = S.normalize({ timeMode: "same" });
expect("same time: Wed 10:00 + 3 days", due({ n: 3, u: "d" }, wed, keep), local(2026, 12, 14, 10));
expect("same time: Fri 15:40 + tomorrow is Monday 15:40", due({ n: 1, u: "d" }, fri, keep), local(2026, 12, 14, 15, 40));
expect("same time: Sat 11:00 + 1 week moves to Monday, 11:00", due({ n: 1, u: "w" }, sat, keep), local(2026, 12, 21, 11));
expect("same time: across the clock change, still 10:00", due({ n: 1, u: "d" }, beforeDst, keep), local(2027, 3, 29, 10));
expect("same time: the set time doesn't count", due({ n: 1, u: "d" }, wed, { ...keep, time: "17:30" }), local(2026, 12, 10, 10));
expect("same time: a picked time stays as picked", due({ at: local(2026, 12, 17, 14, 30).getTime() }, wed, keep), local(2026, 12, 17, 14, 30));
expect("same time, test mode: still minutes", due({ n: 3, u: "d" }, wed, { ...keep, testMode: true }), new Date(wed.getTime() + 3 * 60000));
check("defaults: at a set time", defaults.timeMode === "set");
check("normalize: timeMode is set or same", S.normalize({ timeMode: "same" }).timeMode === "same" && S.normalize({ timeMode: "sent" }).timeMode === "set");

// Picked date and time, and test mode.
const at = local(2026, 12, 17, 14, 30).getTime();
expect("picked", due({ at }, wed), new Date(at));
const testMode = S.normalize({ testMode: true });
expect("test mode: 3 days are 3 minutes", due({ n: 3, u: "d" }, wed, testMode), new Date(wed.getTime() + 3 * 60000));
expect("test mode: 1 week is 7 minutes", due({ n: 1, u: "w" }, wed, testMode), new Date(wed.getTime() + 7 * 60000));

// Choices
check("isChoice days", T.isChoice({ n: 2, u: "d" }));
check("isChoice weeks", T.isChoice({ n: 1, u: "w" }));
check("isChoice at", T.isChoice({ at }));
check("isChoice rejects 0", !T.isChoice({ n: 0, u: "d" }));
check("isChoice rejects hours", !T.isChoice({ n: 2, u: "h" }));
check("isChoice rejects a text", !T.isChoice({ at: "tomorrow" }));
check("isChoice rejects null", !T.isChoice(null));
check("sameChoice", T.sameChoice({ n: 2, u: "d" }, { n: 2, u: "d" }));
check("sameChoice differs", !T.sameChoice({ n: 2, u: "d" }, { n: 2, u: "w" }));
check("sameChoice at", T.sameChoice({ at }, { at }));
check("sameChoice at vs days", !T.sameChoice({ at }, { n: 2, u: "d" }));

// Picked values and how far ahead they must be
check("picked", same(T.picked("2026-12-17", "14:30"), local(2026, 12, 17, 14, 30)));
check("picked invalid", T.picked("", "10:00") === null);
check("in the past is not far enough ahead", !T.isFarEnoughAhead(local(2026, 12, 9, 9), wed));
check("30 s ahead is not far enough ahead", !T.isFarEnoughAhead(new Date(wed.getTime() + 30000), wed));
check("2 min ahead is fine", T.isFarEnoughAhead(new Date(wed.getTime() + 120000), wed));

// Formats
T.setDateFormat("d-mon");
T.setTimeFormat("24h");
check(`formatDayDate d-mon ${T.formatDayDate(wed, wed)}`, T.formatDayDate(wed, wed) === "Wed 9 Dec");
check("formatDayDate other year", T.formatDayDate(local(2027, 1, 4), wed) === "Mon 4 Jan 2027");
check(`formatDateTime ${T.formatDateTime(local(2026, 12, 14, 9), wed)}`, T.formatDateTime(local(2026, 12, 14, 9), wed) === "Mon 14 Dec, 09:00");
check("shortDay", T.shortDay(local(2026, 12, 14, 9)) === "Mon 14");
T.setDateFormat("mon-d");
T.setTimeFormat("12h");
check(`formatDateTime US ${T.formatDateTime(local(2026, 12, 14, 9), wed)}`, T.formatDateTime(local(2026, 12, 14, 9), wed) === "Mon, Dec 14, 9:00 AM");
T.setDateFormat("dd.mm.yyyy");
check("formatDayDate dd.mm.yyyy", T.formatDayDate(local(2026, 12, 14), wed) === "Mon 14.12.2026");
T.setDateFormat("unknown");
T.setTimeFormat("24h");
check("formatHM", T.formatHM(9, 5) === "09:05");
check("parseClock", JSON.stringify(T.parseClock("17:30")) === '{"hour":17,"minute":30}');
check("parseClock falls back to 08:00, the default", JSON.stringify(T.parseClock("25:00")) === '{"hour":8,"minute":0}');

// Typed times
const P = s => JSON.stringify(T.parseTime(s));
const cases = {
  "14:30": { hour: 14, minute: 30 },
  "14.30": { hour: 14, minute: 30 },
  1430: { hour: 14, minute: 30 },
  930: { hour: 9, minute: 30 },
  9: { hour: 9, minute: 0 },
  "2pm": { hour: 14, minute: 0 },
  "2:30 pm": { hour: 14, minute: 30 },
  "2:30 P.M.": { hour: 14, minute: 30 },
  "12am": { hour: 0, minute: 0 },
  "12pm": { hour: 12, minute: 0 },
  "10:00 AM": { hour: 10, minute: 0 },
  " 7h15 ": { hour: 7, minute: 15 },
};
for (const [input, want] of Object.entries(cases)) {
  check(`parseTime(${JSON.stringify(input)}) = ${P(input)}`, P(input) === JSON.stringify(want));
}
for (const bad of ["", "24:00", "13pm", "9:60", "noon", "1:2"]) {
  check(`parseTime rejects ${JSON.stringify(bad)}`, T.parseTime(bad) === null);
}

// Settings
check(`defaults: In 3 days, In 1 week, In 2 weeks (${JSON.stringify(defaults.choices)})`, JSON.stringify(defaults.choices) === JSON.stringify([{ n: 3, u: "d" }, { n: 1, u: "w" }, { n: 2, u: "w" }]));
check("defaults: working days", defaults.workingDaysOnly && defaults.workDays.join() === "1,2,3,4,5");
check("defaults: 08:00", defaults.time === "08:00");
check("defaults: the history is kept forever", defaults.historyDays === 0);
const odd = S.normalize({
  choices: [{ n: 0, u: "d" }, { n: 4, u: "x" }, { n: "2", u: "w" }, ...Array(9).fill({ n: 1, u: "d" })],
  workDays: [5, 1, 1, 9, -1, "3"],
  time: "9:00",
  workingDaysOnly: "no",
  testMode: "yes",
});
check(
  "normalize drops bad and repeated choices, and puts them in order from the soonest",
  JSON.stringify(odd.choices) === JSON.stringify([{ n: 1, u: "d" }, { n: 4, u: "d" }, { n: 2, u: "w" }])
);
const many = S.normalize({ choices: [9, 8, 7, 6, 5, 4, 3, 2, 1].map(n => ({ n, u: "d" })).concat([{ n: 1, u: "w" }]) });
check("normalize keeps the first six choices", many.choices.map(c => c.n).join() === "4,5,6,7,8,9");
check("normalize: 7 days come before 1 week", S.normalize({ choices: [{ n: 1, u: "w" }, { n: 7, u: "d" }] }).choices[0].u === "d");
check("normalize working days", odd.workDays.join() === "1,5");
check("normalize time: one it can't read gives the default", odd.time === "08:00");
check("normalize: only false turns working days off", odd.workingDaysOnly === true);
check("normalize: only true turns test mode on", odd.testMode === false);

// What the Reminders button opens, Remind on by default, and the choice it starts with
check("defaults: clicking Reminders opens the popup", defaults.clickOpens === "popup");
check("defaults: Remind is off for new emails", defaults.remindByDefault === false);
check("defaults: new emails start with In 3 days", defaults.defaultChoice.n === 3 && defaults.defaultChoice.u === "d");
check("normalize: clickOpens is popup or list", S.normalize({ clickOpens: "list" }).clickOpens === "list" && S.normalize({ clickOpens: "tab" }).clickOpens === "popup");
check("normalize: only true turns Remind on for new emails", S.normalize({ remindByDefault: "yes" }).remindByDefault === false && S.normalize({ remindByDefault: true }).remindByDefault === true);
const twoWeeks = S.normalize({ defaultChoice: { n: 2, u: "w" } }).defaultChoice;
check("normalize keeps a default choice that is one of the choices", twoWeeks.n === 2 && twoWeeks.u === "w");
const gone = S.normalize({ choices: [{ n: 1, u: "d" }, { n: 2, u: "w" }], defaultChoice: { n: 5, u: "d" } }).defaultChoice;
check("…else the usual one if it's there, else the first", gone.n === 1 && gone.u === "d");
const usual = S.normalize({ choices: [{ n: 1, u: "d" }, { n: 3, u: "d" }], defaultChoice: { n: 9, u: "w" } }).defaultChoice;
check("…the usual one: In 3 days", usual.n === 3 && usual.u === "d");
const loose = S.normalize({ defaultChoice: { n: "1", u: "w" } }).defaultChoice;
check("…written loosely, it still counts", loose.n === 1 && loose.u === "w");
check("normalize: no choices left gives the defaults", S.normalize({ choices: [] }).choices.length === 3);
check(
  "defaults: count, No reply and Waiting for reply tags, bounce right away on; notification off",
  defaults.badge && defaults.tagNoReply && defaults.tagWaiting && defaults.bounceDue && !defaults.notify
);
const flipped = S.normalize({ badge: 0, tagNoReply: "no", notify: "yes", tagWaiting: 1, bounceDue: false });
check("only false turns an 'on' setting off", flipped.badge && flipped.tagNoReply && flipped.tagWaiting && !flipped.bounceDue);
check("only true turns an 'off' setting on", !flipped.notify && S.normalize({ tagWaiting: false }).tagWaiting === false);

console.log(`all ${n} checks passed`);
