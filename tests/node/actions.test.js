// Snooze, Done, Remove and Undo, the history and the full list, with a fake
// Thunderbird: what's stored, the tags, the count, the Remind button above an
// email, and the tab for the full list.
process.env.TZ = "Europe/Berlin";
const assert = require("assert");
const { TEST_SETTINGS, loadBackground } = require("./fake-thunderbird");
const ReminderSettings = require("../../shared/settings.js");

let n = 0;
const check = (name, cond) => {
  assert.ok(cond, name);
  n++;
};
const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0).getTime();
const DAY = 24 * 3600 * 1000;
const WED_10 = local(2026, 12, 9, 10);
const THU_9 = local(2026, 12, 10, 9);
const FRI_9 = local(2026, 12, 11, 9);
const MON_9 = local(2026, 12, 14, 9);
const THU_17_9 = local(2026, 12, 17, 9);

const INBOX = { id: "account1://INBOX", name: "Inbox", path: "/INBOX", specialUse: ["inbox"] };
const SENT = { id: "account1://Sent", name: "Sent", path: "/Sent", specialUse: ["sent"] };
const ANNA = "Anna Weber <anna.weber@example.com>";

let nextId = 100;

/** Your sent copy of an email. */
function sentCopy(messageId, subject) {
  return {
    id: nextId++,
    headerMessageId: messageId,
    folder: SENT,
    author: "Me <me@example.com>",
    subject,
    date: new Date(WED_10),
    recipients: [ANNA],
    ccList: [],
    bccList: [],
    tags: [],
    headers: { from: ["Me <me@example.com>"], subject: [subject], "message-id": [`<${messageId}>`] },
  };
}

/** A reply from Anna to one of your emails. */
function reply(messageId, subject, at) {
  const id = nextId++;
  return {
    id,
    headerMessageId: `m${id}@example.com`,
    folder: INBOX,
    author: ANNA,
    subject: `Re: ${subject}`,
    date: new Date(at),
    junk: false,
    tags: [],
    recipients: ["Me <me@example.com>"],
    headers: {
      from: [ANNA],
      to: ["Me <me@example.com>"],
      subject: [`Re: ${subject}`],
      "message-id": [`<m${id}@example.com>`],
      "content-type": ["text/plain; charset=UTF-8"],
      "in-reply-to": [`<${messageId}>`],
      references: [`<${messageId}>`],
    },
  };
}

/** Sends an email with a reminder, as in step 1. Returns its sent copy. */
async function sendWithReminder(bg, messageId, subject, choice, tab = 7) {
  const sent = sentCopy(messageId, subject);
  bg.store.add(sent);
  await bg.send({ type: "setChoice", tabId: tab, choice });
  await bg.messenger.compose.onAfterSend.fire(
    { id: tab },
    {
      mode: "sendNow",
      headerMessageId: messageId,
      details: { identityId: "id1", subject, to: [ANNA], cc: [], bcc: [] },
      messages: [sent],
    }
  );
  return sent;
}

const all = async bg => (await bg.send({ type: "listAll" })).reminders;
const byMessage = async (bg, messageId) => (await all(bg)).find(r => r.messageId === messageId);
const alarm = (bg, name) => bg.messenger.alarms.onAlarm.fire({ name, scheduledTime: bg.clock.now });
const tagged = copy => copy.tags.includes("rr_noreply");

async function main() {
  const bg = loadBackground({ now: WED_10, tabs: [{ id: 5, type: "mail", windowId: 1 }] });
  const copyA = await sendWithReminder(bg, "a@example.com", "Photos for the brochure", { n: 3, u: "d" }, 7);
  const copyB = await sendWithReminder(bg, "b@example.com", "Contract renewal 2027", { n: 1, u: "d" }, 8);
  const copyC = await sendWithReminder(bg, "c@example.com", "Translation of the catalogue", { n: 2, u: "d" }, 9);
  let a = await byMessage(bg, "a@example.com");
  let b = await byMessage(bg, "b@example.com");
  let c = await byMessage(bg, "c@example.com");
  check("three reminders, due Mon, Thu and Fri", a.dueAt === MON_9 && b.dueAt === THU_9 && c.dueAt === FRI_9);
  await bg.showEmails(5, copyB.id);
  check("the button above B shows its day", bg.button(5).label === "Remind · Thu 10");

  // B becomes due.
  bg.clock.now = THU_9 + 60 * 1000;
  await alarm(bg, "next-due");
  b = await byMessage(bg, "b@example.com");
  check("B is due", b.status === "due" && tagged(copyB) && bg.badge.text === "1");
  check("…and the button says so", bg.button(5).label === "Remind · due");

  // Snooze it until tomorrow.
  bg.clock.now = THU_9 + 5 * 60 * 1000;
  bg.pageMessages.length = 0;
  let res = await bg.send({ type: "snooze", ids: [b.id], choice: { n: 1, u: "d" } });
  check(`snooze answers with the new time and what it was (${JSON.stringify({ ok: res.ok, count: res.count })})`, res.ok && res.count === 1 && res.dueAt === FRI_9);
  check("…the reminder as it was, for Undo", res.before.length === 1 && res.before[0].status === "due" && res.before[0].dueAt === THU_9);
  let snoozed = await byMessage(bg, "b@example.com");
  check("snoozed: waiting until Friday 9:00", snoozed.status === "waiting" && snoozed.dueAt === FRI_9);
  check("…no longer due since, nor why", snoozed.dueSince === null && snoozed.reason === null && snoozed.snoozedAt === bg.clock.now);
  check("…the choice you made first stays", snoozed.choice.n === 1 && snoozed.choice.u === "d");
  check("…the No reply tag is gone, and the count", !tagged(copyB) && !bg.badge.text);
  check("…the button shows the new day", bg.button(5).label === "Remind · Fri 11");
  check("…the next alarm is Friday 9:00", bg.alarms["next-due"].when === FRI_9);
  check("…and open pages are told", bg.pageMessages.some(m => m.type === "changed"));

  // Undo brings back the due reminder, with its tag.
  res = await bg.send({ type: "restore", reminders: res.before });
  b = await byMessage(bg, "b@example.com");
  check("Undo: B is due again, as it was", res.ok && b.status === "due" && b.dueAt === THU_9 && b.dueSince === THU_9);
  check("…with the tag and the count", tagged(copyB) && bg.badge.text === "1");

  // Done.
  res = await bg.send({ type: "done", ids: [b.id] });
  const done = await byMessage(bg, "b@example.com");
  check("Done: kept in the history as done", res.ok && res.count === 1 && done.status === "done" && done.doneAt === bg.clock.now && done.endedAt === bg.clock.now);
  check("…no longer among the active ones", !(await bg.send({ type: "list" })).reminders.some(r => r.id === b.id));
  check("…the tag and the count are gone", !tagged(copyB) && !bg.badge.text);
  check("…the button above it is plain Remind again", bg.button(5).label === "Remind");
  res = await bg.send({ type: "restore", reminders: res.before });
  check("Undo: due again", res.ok && (await byMessage(bg, "b@example.com")).status === "due" && tagged(copyB));

  // What snooze and done refuse.
  check("a time in the past is refused", (await bg.send({ type: "snooze", ids: [b.id], choice: { at: bg.clock.now - 1000 } })).past === true);
  check("a broken choice is refused", (await bg.send({ type: "snooze", ids: [b.id], choice: { n: 0, u: "x" } })).ok === false);
  check("no reminders: nothing to do", (await bg.send({ type: "done", ids: [] })).ok === false);
  await bg.send({ type: "done", ids: [b.id] });
  check("a done reminder can't be snoozed", (await bg.send({ type: "snooze", ids: [b.id], choice: { n: 1, u: "d" } })).ok === false);
  check("…nor be done twice", (await bg.send({ type: "done", ids: [b.id] })).ok === false);

  // Several at once.
  res = await bg.send({ type: "snooze", ids: [a.id, c.id, b.id, "nope"], choice: { n: 1, u: "w" } });
  a = await byMessage(bg, "a@example.com");
  c = await byMessage(bg, "c@example.com");
  check("snoozing several: the active ones, a week from now", res.count === 2 && a.dueAt === THU_17_9 && c.dueAt === THU_17_9);
  res = await bg.send({ type: "snooze", ids: [a.id], choice: { at: local(2026, 12, 21, 15, 30) } });
  check("Pick date & time is exact", res.ok && (await byMessage(bg, "a@example.com")).dueAt === local(2026, 12, 21, 15, 30));
  res = await bg.send({ type: "remove", ids: [a.id, c.id] });
  check("removing several: gone for good", res.count === 2 && !(await byMessage(bg, "a@example.com")) && !(await byMessage(bg, "c@example.com")));
  res = await bg.send({ type: "restore", reminders: res.before });
  a = await byMessage(bg, "a@example.com");
  check("Undo: both back, as they were", res.count === 2 && a.dueAt === local(2026, 12, 21, 15, 30) && (await byMessage(bg, "c@example.com")).dueAt === THU_17_9);
  res = await bg.send({ type: "remove", id: c.id });
  check("removing one (the × in the popup)", res.count === 1 && res.before[0].id === c.id && !(await byMessage(bg, "c@example.com")));

  // A reply in the meantime wins over Undo.
  res = await bg.send({ type: "snooze", ids: [a.id], choice: { n: 1, u: "d" } });
  const answer = reply("a@example.com", "Photos for the brochure", bg.clock.now);
  bg.store.add(answer);
  await bg.messenger.messages.onNewMailReceived.fire(INBOX, bg.store.listOf(answer.id));
  check("a reply ends A", (await byMessage(bg, "a@example.com")).status === "replied");
  check("…and it joined the history now", (await byMessage(bg, "a@example.com")).endedAt === bg.clock.now);
  res = await bg.send({ type: "restore", reminders: res.before });
  check("Undo of the snooze before it doesn't bring A back", res.count === 0 && (await byMessage(bg, "a@example.com")).status === "replied");

  // Undo of a removed history item doesn't replace a new reminder for the same email.
  const old = await byMessage(bg, "b@example.com");
  check("B is in the history", old.status === "done");
  await bg.send({ type: "setSent", messageIds: [copyB.id], choice: { n: 2, u: "d" } });
  const fresh = (await all(bg)).find(r => r.messageId === "b@example.com" && r.status === "waiting");
  check("a new reminder on the same email doesn't touch the history", fresh && (await all(bg)).some(r => r.id === old.id && r.status === "done"));
  res = await bg.send({ type: "remove", ids: [old.id] });
  await bg.send({ type: "restore", reminders: res.before });
  const both = (await all(bg)).filter(r => r.messageId === "b@example.com");
  check("Undo brings the history item back, and the new reminder stays", both.length === 2 && both.some(r => r.id === fresh.id && r.status === "waiting"));
  check("Undo checks what it gets", (await bg.send({ type: "restore", reminders: [{ id: "x", messageId: "y", status: "deleted" }] })).ok === false);

  // The full list: everything, and what has become due first.
  bg.clock.now = local(2026, 12, 14, 9, 30);
  const list = await bg.send({ type: "listAll" });
  check("listAll gives history and active ones, with the settings", list.reminders.length === 3 && list.settings.historyDays === 365);
  check("…after checking what has become due (B's new reminder, Monday)", list.reminders.some(r => r.id === fresh.id && r.status === "due"));

  // Opening the full list: in a window of its own, by default.
  const SCREEN = { availLeft: 0, availTop: 25, availWidth: 1440, availHeight: 875 };
  bg.context.screen = SCREEN;
  await bg.send({ type: "openList" });
  const win = bg.createdWindows.at(-1);
  check(
    `Show all reminders opens the list in a window of its own (${JSON.stringify(win)})`,
    bg.createdWindows.length === 1 &&
      win.type === "popup" &&
      win.url === "moz-extension://reply-reminder/reminders/list.html?in=window" &&
      win.width === 1040 &&
      win.height === 720 &&
      !("left" in win) &&
      bg.createdTabs.length === 0
  );
  check("…and remembers which", (await bg.messenger.storage.session.get("listWindow")).listWindow === win.id);
  let focusedBefore = bg.updatedWindows.length;
  await bg.send({ type: "openList" });
  check("again: that window comes to the front", bg.createdWindows.length === 1 && bg.updatedWindows.slice(focusedBefore).some(w => w.id === win.id && w.focused === true));
  await bg.messenger.windows.remove(win.id);
  // The list notes its window's size and place as you leave it.
  await bg.messenger.storage.local.set({ listBounds: { width: 900, height: 600, left: 200, top: 100 } });
  await bg.send({ type: "openList" });
  const next = bg.createdWindows.at(-1);
  check(
    `once it's closed, a new window, as you left the last one (${JSON.stringify(next)})`,
    bg.createdWindows.length === 2 && next.width === 900 && next.height === 600 && next.left === 200 && next.top === 100
  );
  await bg.messenger.windows.remove(next.id);

  const bounds = (saved, screen) => JSON.stringify(bg.context.listWindowBounds(saved, screen));
  check("its size at first", bounds(undefined, SCREEN) === '{"width":1040,"height":720}');
  check("left on a screen that's gone: Thunderbird places it", bounds({ width: 900, height: 600, left: 2000, top: 100 }, SCREEN) === '{"width":900,"height":600}');
  check("…or partly off the screen", bounds({ width: 900, height: 600, left: 700, top: 100 }, SCREEN) === '{"width":900,"height":600}');
  check("too small or too big: fitted", bounds({ width: 100, height: 5000 }, SCREEN) === '{"width":560,"height":875}');
  check("nonsense: ignored", bounds({ width: "x", height: null, left: NaN, top: 3 }, SCREEN) === '{"width":1040,"height":720}');
  check("no screen known: the size only", bounds({ width: 900, height: 600, left: 10, top: 10 }, undefined) === '{"width":900,"height":600}');

  // In a tab, if you prefer.
  check("settings: the list opens in a window, or a tab", ReminderSettings.normalize({}).listOpensIn === "window" && ReminderSettings.normalize({ listOpensIn: "tab" }).listOpensIn === "tab" && ReminderSettings.normalize({ listOpensIn: "x" }).listOpensIn === "window");
  await bg.messenger.storage.local.set({ settings: { ...TEST_SETTINGS, dateFormat: "d-mon", timeFormat: "24h", listOpensIn: "tab" } });
  await bg.send({ type: "openList" });
  check("set to a tab: Show all reminders opens it in a tab", bg.createdTabs.length === 1 && bg.createdTabs[0].url === "moz-extension://reply-reminder/reminders/list.html?in=tab" && bg.createdWindows.length === 2);
  const tabId = bg.createdTabs[0].id;
  check("…and remembers which", (await bg.messenger.storage.session.get("listTab")).listTab === tabId);
  focusedBefore = bg.updatedWindows.length;
  await bg.send({ type: "openList" });
  check("again: the same tab comes to the front", bg.createdTabs.length === 1 && bg.updatedTabs.some(u => u.id === tabId && u.active === true));
  check("…in a window brought to the front", bg.updatedWindows.slice(focusedBefore).some(w => w.id === 1 && w.focused === true));
  bg.closeTab(tabId);
  await bg.send({ type: "openList" });
  check("once it's closed, a new tab", bg.createdTabs.length === 2);
  await bg.messenger.storage.local.set({ settings: { ...TEST_SETTINGS, dateFormat: "d-mon", timeFormat: "24h" } });

  // An email opened from the list: its window comes to the front, as the
  // list may have a window of its own.
  focusedBefore = bg.updatedWindows.length;
  const opened = await bg.send({ type: "open", id: fresh.id });
  check(`opening an email from the list brings its window to the front (${JSON.stringify(opened)})`, opened.ok && bg.updatedWindows.slice(focusedBefore).some(w => w.id === 1 && w.focused === true));

  // History: kept for a year here (forever by default), trimmed once a day.
  check(
    "settings: the history is kept for 30, 90, 365 days or forever (the default)",
    ReminderSettings.normalize({ historyDays: 45 }).historyDays === 0 && ReminderSettings.normalize({ historyDays: 365 }).historyDays === 365 && ReminderSettings.normalize(null).historyDays === 0
  );
  const now = bg.clock.now;
  const put = async r => bg.messenger.storage.local.set({ [`r:${r.id}`]: r });
  const base = { messageId: "h@example.com", subject: "Old", to: [], cc: [], bcc: [], sentAt: now - 400 * DAY, dueAt: now - 390 * DAY, choice: { n: 1, u: "d" }, note: "" };
  await put({ ...base, id: "h1", status: "replied", repliedAt: now - 380 * DAY, endedAt: now - 380 * DAY });
  await put({ ...base, id: "h2", status: "done", doneAt: now - 10 * DAY, endedAt: now - 10 * DAY });
  // From before the history: replied, without endedAt.
  await put({ ...base, id: "h3", status: "replied", repliedAt: now - 370 * DAY });
  await alarm(bg, "check");
  let ids = (await all(bg)).map(r => r.id);
  check("a year: older replied reminders go, recent ones stay", !ids.includes("h1") && !ids.includes("h3") && ids.includes("h2"));
  check("…the active ones aren't touched", ids.includes(fresh.id));
  check("…and open pages are told", bg.pageMessages.some(m => m.type === "changed"));
  await bg.messenger.storage.local.set({ settings: { ...TEST_SETTINGS, dateFormat: "d-mon", timeFormat: "24h", historyDays: 30 } });
  await put({ ...base, id: "h4", status: "done", doneAt: now - 40 * DAY, endedAt: now - 40 * DAY });
  await alarm(bg, "check");
  check("once a day: not again within the day", (await all(bg)).some(r => r.id === "h4"));
  bg.clock.now = now + DAY + 1000;
  await alarm(bg, "check");
  ids = (await all(bg)).map(r => r.id);
  check("30 days: a day later, older ones go", !ids.includes("h4") && ids.includes("h2"));
  await bg.messenger.storage.local.set({ settings: { ...TEST_SETTINGS, dateFormat: "d-mon", timeFormat: "24h", historyDays: 0 } });
  await put({ ...base, id: "h5", status: "done", doneAt: now - 900 * DAY, endedAt: now - 900 * DAY });
  bg.clock.now = now + 3 * DAY;
  await alarm(bg, "check");
  check("forever: nothing goes", (await all(bg)).some(r => r.id === "h5"));

  console.log(`all ${n} checks passed`);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
