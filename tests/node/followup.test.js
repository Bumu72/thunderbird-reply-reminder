// Step 4b with a fake Thunderbird: Write follow-up (Reply All with the same
// reminder, which moves to the follow-up when it's sent), Remind on for every
// new email, and settings that take effect as soon as they're saved.
process.env.TZ = "Europe/Berlin";
const assert = require("assert");
const { TEST_SETTINGS, loadBackground } = require("./fake-thunderbird");

let n = 0;
const check = (name, cond) => {
  assert.ok(cond, name);
  n++;
};
const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0).getTime();
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const WED_10 = local(2026, 12, 9, 10);
const MON_9 = local(2026, 12, 14, 9); // "In 3 days" from Wednesday, working days

const INBOX = { id: "account1://INBOX", name: "Inbox", path: "/INBOX", specialUse: ["inbox"] };
const SENT = { id: "account1://Sent", name: "Sent", path: "/Sent", specialUse: ["sent"] };

const SUBJECT = "Quote for the new website";
const ANNA = "Anna Weber <anna.weber@example.com>";
const SOFIA = '"Marin, Sofia" <sofia.marin@example.com>';
const SETTINGS = { ...TEST_SETTINGS, dateFormat: "d-mon", timeFormat: "24h" };

let nextId = 500;

/** Your sent copy of an email. */
function sentCopy(messageId, { subject = SUBJECT, at = WED_10, refs = [] } = {}) {
  const headers = { from: ["Me <me@example.com>"], subject: [subject], "message-id": [`<${messageId}>`] };
  if (refs.length) {
    headers["in-reply-to"] = [`<${refs[refs.length - 1]}>`];
    headers.references = [refs.map(r => `<${r}>`).join(" ")];
  }
  return {
    id: nextId++,
    headerMessageId: messageId,
    folder: SENT,
    author: "Me <me@example.com>",
    subject,
    date: new Date(at),
    recipients: [ANNA],
    ccList: [SOFIA],
    bccList: [],
    tags: [],
    headers,
  };
}

/** An email someone sends you, answering the emails in `refs`. */
function email({ from = ANNA, subject = `Re: ${SUBJECT}`, at, refs = [] } = {}) {
  const id = nextId++;
  const headers = {
    from: [from],
    to: ["Me <me@example.com>"],
    subject: [subject],
    "message-id": [`<m${id}@example.com>`],
    "content-type": ["text/plain; charset=UTF-8"],
    "return-path": [`<${/<([^>]+)>/.exec(from)?.[1] ?? from}>`],
  };
  if (refs.length) {
    headers["in-reply-to"] = [`<${refs[refs.length - 1]}>`];
    headers.references = [refs.map(r => `<${r}>`).join(" ")];
  }
  return { id, headerMessageId: `m${id}@example.com`, folder: INBOX, author: from, subject, date: new Date(at), junk: false, tags: [], recipients: ["Me <me@example.com>"], headers };
}

/** Sends the email in compose tab `tab`, as Thunderbird reports it. */
async function sendFrom(bg, tab, copy) {
  if (!bg.store.messages.includes(copy)) {
    bg.store.add(copy);
  }
  await bg.messenger.compose.onAfterSend.fire(
    { id: tab },
    {
      mode: "sendNow",
      headerMessageId: copy.headerMessageId,
      details: { identityId: "id1", subject: copy.subject, to: [ANNA], cc: [SOFIA], bcc: [] },
      messages: [{ ...copy }],
    }
  );
}

/** Sends an email with a reminder. Returns the reminder. */
async function sendWithReminder(bg, { messageId = "first@example.com", choice = { n: 3, u: "d" }, note = "", tab = 7 } = {}) {
  const copy = sentCopy(messageId, { at: bg.clock.now });
  await bg.send({ type: "setChoice", tabId: tab, choice, note });
  await sendFrom(bg, tab, copy);
  const reminder = (await bg.send({ type: "list" })).reminders.find(r => r.messageId === messageId);
  return { reminder, copy };
}

async function newMail(bg, ...messages) {
  for (const message of messages) {
    if (!bg.store.messages.includes(message)) {
      bg.store.add(message);
    }
  }
  await bg.messenger.messages.onNewMailReceived.fire(INBOX, bg.store.listOf(...messages.map(m => m.id)));
}

const stored = async (bg, id) => (await bg.messenger.storage.local.get(`r:${id}`))[`r:${id}`];
const alarm = bg => bg.messenger.alarms.onAlarm.fire({ name: "next-due", scheduledTime: bg.clock.now });
const tagsOf = (bg, copy) => bg.store.get(copy.id).tags;
const pendingOf = async (bg, tabId) => (await bg.send({ type: "composeState", tabId })).pending;

/** Saves settings, then waits until the add-on has applied them. */
async function setSettings(bg, settings) {
  await bg.messenger.storage.local.set({ settings: { ...SETTINGS, ...settings } });
  await new Promise(resolve => setTimeout(resolve, 10));
  // Runs after the background's own work on the change.
  await bg.send({ type: "remove", ids: [] });
}

(async () => {
  // ---------------------------------------------------------------------------
  // Write follow-up
  {
    const bg = loadBackground({ now: WED_10 });
    const { reminder, copy } = await sendWithReminder(bg, { note: "Waiting for the signed quote" });
    bg.clock.now = MON_9 + HOUR;
    await alarm(bg);
    check("the reminder is due", (await stored(bg, reminder.id)).status === "due");
    check("…with the No reply tag on the email", tagsOf(bg, copy).includes("rr_noreply"));
    check("no follow-up being written yet", (await bg.send({ type: "list" })).followUps.length === 0);

    const started = await bg.send({ type: "followUp", id: reminder.id });
    const [reply] = bg.replies;
    check(`Write follow-up answers your own email with Reply All (${JSON.stringify(reply)})`, started.ok && bg.replies.length === 1 && reply.messageId === copy.id && reply.replyType === "replyToAll");
    const tab = reply.tabId;
    const pending = await pendingOf(bg, tab);
    check(`…with the reminder set the same way (${JSON.stringify(pending)})`, pending.choice.n === 3 && pending.choice.u === "d" && pending.followUpOf === reminder.id);
    check("…and the same note", pending.note === "Waiting for the signed quote");
    check(`…shown on its Remind button (${bg.labels[tab]})`, bg.labels[tab] === "Remind · Thu 17");
    check(`it says when it would remind you (${new Date(started.dueAt).toString()})`, started.dueAt === local(2026, 12, 17, 9));
    const state = await bg.send({ type: "composeState", tabId: tab });
    check("its Remind popup knows which email it follows up", state.followUpOf?.subject === SUBJECT && state.followUpOf.sentAt === reminder.sentAt);
    check("the popup and the list show it's being written", (await bg.send({ type: "list" })).followUps.join() === reminder.id && (await bg.send({ type: "listAll" })).followUps.join() === reminder.id);
    check("…and are told", bg.pageMessages.some(m => m.type === "changed"));

    const windowId = (await bg.messenger.tabs.get(tab)).windowId;
    const focusedBefore = bg.updatedWindows.length;
    const again = await bg.send({ type: "followUp", id: reminder.id });
    check("clicked again: the follow-up being written comes to the front", again.ok && again.existing && bg.replies.length === 1 && bg.updatedWindows.slice(focusedBefore).some(w => w.id === windowId && w.focused));

    // Closed without sending: nothing changes.
    await bg.messenger.tabs.onRemoved.fire(tab, { windowId, isWindowClosing: true });
    bg.closeTab(tab);
    check("closed without sending: no follow-up being written", (await bg.send({ type: "list" })).followUps.length === 0);
    check("…and the reminder is still due", (await stored(bg, reminder.id)).status === "due");

    // Written again, and sent.
    await bg.send({ type: "followUp", id: reminder.id });
    const tab2 = bg.replies[1].tabId;
    bg.clock.now += HOUR;
    const followCopy = sentCopy("second@example.com", { subject: `Re: ${SUBJECT}`, at: bg.clock.now, refs: ["first@example.com"] });
    await sendFrom(bg, tab2, followCopy);
    const before = await stored(bg, reminder.id);
    const all = await bg.send({ type: "listAll" });
    const moved = all.reminders.find(r => r.messageId === "second@example.com");
    check(`sent: the earlier reminder is done, as followed up (${JSON.stringify(before)})`, before.status === "done" && before.followedUpAt === bg.clock.now && before.followedUpBy === moved?.id);
    check(
      `…and the reminder is on the follow-up, with the same delay (${JSON.stringify(moved)})`,
      moved.status === "waiting" && moved.followUpOf === reminder.id && moved.dueAt === local(2026, 12, 17, 9) && moved.choice.n === 3
    );
    check("…its note too", moved.note === "Waiting for the signed quote");
    check("…and replies to the earlier email count for it", moved.alsoIds.join() === "first@example.com");
    check("the No reply tag comes off the earlier email", !tagsOf(bg, copy).includes("rr_noreply"));
    check("no follow-up being written any more", all.followUps.length === 0);
    check("one reminder active: the follow-up's", (await bg.send({ type: "list" })).reminders.map(r => r.id).join() === moved.id);

    // Anna answers the first email, not the follow-up: that's a reply too.
    bg.clock.now += 2 * HOUR;
    await newMail(bg, email({ at: bg.clock.now, refs: ["first@example.com"] }));
    const replied = await stored(bg, moved.id);
    check(`a reply to the earlier email ends the follow-up's reminder (${replied.status})`, replied.status === "replied" && replied.replyFrom.email === "anna.weber@example.com");
  }

  // A reply that was there before the follow-up went out doesn't end its reminder.
  {
    const bg = loadBackground({ now: WED_10 });
    const { reminder } = await sendWithReminder(bg, { messageId: "a1@example.com" });
    bg.clock.now = MON_9 + HOUR;
    await alarm(bg);
    // An automatic answer to the first email, read on another device, so the add-on never saw it arrive.
    bg.store.add(email({ at: MON_9 - 2 * HOUR, refs: ["a1@example.com"] }));
    await bg.send({ type: "followUp", id: reminder.id });
    await sendFrom(bg, bg.replies[0].tabId, sentCopy("a2@example.com", { subject: `Re: ${SUBJECT}`, at: bg.clock.now, refs: ["a1@example.com"] }));
    const moved = (await bg.send({ type: "list" })).reminders.find(r => r.messageId === "a2@example.com");
    bg.clock.now = local(2026, 12, 17, 9, 30);
    await alarm(bg);
    check("an answer to the earlier email from before the follow-up doesn't count", (await stored(bg, moved.id)).status === "due");

    // One to the follow-up itself does, even read on another device.
    const { reminder: other } = await sendWithReminder(bg, { messageId: "b1@example.com", tab: 9 });
    check("(another reminder)", other.status === "waiting");
    await bg.send({ type: "followUp", id: moved.id });
    const tab = bg.replies[1].tabId;
    bg.clock.now += HOUR;
    await sendFrom(bg, tab, sentCopy("a3@example.com", { subject: `Re: ${SUBJECT}`, at: bg.clock.now, refs: ["a1@example.com", "a2@example.com"] }));
    const third = (await bg.send({ type: "list" })).reminders.find(r => r.messageId === "a3@example.com");
    check("a follow-up to a follow-up answers to all three emails", third.alsoIds.join() === "a2@example.com,a1@example.com" || third.alsoIds.join() === "a1@example.com,a2@example.com");
    bg.store.add(email({ at: bg.clock.now + HOUR, refs: ["a1@example.com", "a2@example.com", "a3@example.com"] }));
    bg.clock.now = local(2026, 12, 22, 9, 30);
    await alarm(bg);
    check("a reply to the latest follow-up, found by the last search, ends its reminder", (await stored(bg, third.id)).status === "replied");
  }

  // Turning the reminder off for the follow-up: the earlier one still ends.
  {
    const bg = loadBackground({ now: WED_10 });
    const { reminder } = await sendWithReminder(bg, { messageId: "c1@example.com" });
    await bg.send({ type: "followUp", id: reminder.id });
    const tab = bg.replies[0].tabId;
    await bg.send({ type: "clearChoice", tabId: tab });
    const pending = await pendingOf(bg, tab);
    check("Don't remind me on a follow-up: no reminder, still a follow-up", pending.choice === null && pending.followUpOf === reminder.id && bg.labels[tab] === null);
    check("…still listed as being written", (await bg.send({ type: "list" })).followUps.join() === reminder.id);
    await bg.send({ type: "setChoice", tabId: tab, choice: { n: 1, u: "w" } });
    check("choosing again keeps it a follow-up", (await pendingOf(bg, tab)).followUpOf === reminder.id);
    await bg.send({ type: "clearChoice", tabId: tab });
    await sendFrom(bg, tab, sentCopy("c2@example.com", { subject: `Re: ${SUBJECT}`, refs: ["c1@example.com"] }));
    const all = (await bg.send({ type: "listAll" })).reminders;
    check("sent without a reminder: the earlier one ends as followed up", all.find(r => r.id === reminder.id).status === "done" && all.find(r => r.id === reminder.id).followedUpBy === null);
    check("…and no new reminder", !all.some(r => r.messageId === "c2@example.com"));
  }

  // A date you picked: the follow-up's reminder is as many days away.
  {
    const bg = loadBackground({ now: WED_10 });
    const { reminder } = await sendWithReminder(bg, { messageId: "d1@example.com", choice: { at: local(2026, 12, 11, 9) } });
    await bg.send({ type: "followUp", id: reminder.id });
    const pending = await pendingOf(bg, bg.replies[0].tabId);
    check(`a picked date (Friday 9:00, set Wednesday 10:00) becomes "In 2 days" (${JSON.stringify(pending.choice)})`, pending.choice.n === 2 && pending.choice.u === "d");

    // On an email you'd sent a month before: counted from when you set the
    // reminder, not from when you sent the email.
    const old = sentCopy("d3@example.com", { at: WED_10 - 30 * DAY });
    bg.store.add(old);
    const set = await bg.send({ type: "setSent", messageIds: [old.id], choice: { at: local(2026, 12, 11, 9) }, note: "" });
    const onOld = (await bg.send({ type: "list" })).reminders.find(r => r.messageId === "d3@example.com");
    await bg.send({ type: "followUp", id: onOld.id });
    const oldPending = await pendingOf(bg, bg.replies[bg.replies.length - 1].tabId);
    check(`…on an email sent a month ago, still "In 2 days" (${JSON.stringify(oldPending.choice)})`, set.ok && oldPending.choice.n === 2 && oldPending.choice.u === "d");

    check("Write follow-up for a reminder that's gone: refused", (await bg.send({ type: "followUp", id: "nope" })).reason === "missing");
    const { reminder: lost, copy } = await sendWithReminder(bg, { messageId: "d2@example.com", tab: 11 });
    bg.store.messages.splice(bg.store.messages.indexOf(copy), 1);
    const result = await bg.send({ type: "followUp", id: lost.id });
    check(`…for an email no longer in any folder: refused (${JSON.stringify(result)})`, !result.ok && result.reason === "missing" && bg.replies.length === 2);
  }

  // ---------------------------------------------------------------------------
  // Remind on for every new email
  {
    const bg = loadBackground({ now: WED_10 });
    let tab = await bg.openCompose();
    check("off by default: a new email starts without a reminder", (await pendingOf(bg, tab.id)) === null && !bg.labels[tab.id]);

    await setSettings(bg, { remindByDefault: true, defaultChoice: { n: 1, u: "w" } });
    tab = await bg.openCompose();
    await bg.send({ type: "remove", ids: [] });
    let pending = await pendingOf(bg, tab.id);
    check(`turned on: a new email starts with the reminder set (${JSON.stringify(pending)})`, pending?.choice.n === 1 && pending.choice.u === "w");
    check(`…shown on its Remind button (${bg.labels[tab.id]})`, bg.labels[tab.id] === "Remind · Wed 16");
    const copy = sentCopy("e1@example.com");
    await sendFrom(bg, tab.id, copy);
    check("…and sending it sets the reminder", (await bg.send({ type: "list" })).reminders.some(r => r.messageId === "e1@example.com" && r.choice.u === "w"));

    tab = await bg.openCompose("reply");
    check("a reply starts with it too", (await pendingOf(bg, tab.id))?.choice.n === 1);
    tab = await bg.openCompose("draft");
    check("a draft you open again too", (await pendingOf(bg, tab.id))?.choice.n === 1);
    tab = await bg.openCompose("redirect");
    check("a redirected email doesn't", (await pendingOf(bg, tab.id)) === null);

    // A follow-up keeps its own reminder.
    const { reminder } = await sendWithReminder(bg, { messageId: "e2@example.com", choice: { n: 2, u: "d" }, tab: 40 });
    await bg.send({ type: "followUp", id: reminder.id });
    pending = await pendingOf(bg, bg.replies[0].tabId);
    check(`a follow-up keeps the earlier reminder's delay (${JSON.stringify(pending)})`, pending.choice.n === 2 && pending.choice.u === "d" && pending.followUpOf === reminder.id);

    await setSettings(bg, { remindByDefault: true, choices: [{ n: 2, u: "d" }, { n: 4, u: "d" }], defaultChoice: { n: 1, u: "w" } });
    tab = await bg.openCompose();
    check("a default that's no longer a choice: the first choice", (await pendingOf(bg, tab.id))?.choice.n === 2);
  }

  // ---------------------------------------------------------------------------
  // Settings take effect right away
  {
    // Turned off and on again in Add-ons and Themes: Thunderbird starts the
    // background without onStartup or onInstalled, and has dropped its alarms.
    const bg = loadBackground({ now: WED_10, settings: { ...SETTINGS, clickOpens: "list" } });
    await new Promise(resolve => setTimeout(resolve, 20));
    check("turned on again: the regular check is back", "check" in bg.alarms);
    check("…and the Reminders button opens the full list, as set", bg.badge.popup === "");
  }
  {
    const bg = loadBackground({ now: WED_10 });
    await bg.messenger.runtime.onInstalled.fire({ reason: "install" });
    check("at start: clicking Reminders opens the popup", bg.badge.popup === "reminders/popup.html");

    await setSettings(bg, { clickOpens: "list" });
    check("set to the full list: the Reminders button has no popup", bg.badge.popup === "");
    await bg.messenger.action.onClicked.fire({ id: 1 }, {});
    await new Promise(resolve => setTimeout(resolve, 10));
    check("…so clicking it opens the full list", bg.createdWindows.some(w => w.url === "moz-extension://reply-reminder/reminders/list.html?in=window"));
    const popupsBefore = bg.popups.length;
    const windowsBefore = bg.updatedWindows.length;
    await bg.messenger.notifications.onClicked.fire("due");
    check("…and so does clicking the notification", bg.popups.length === popupsBefore && bg.updatedWindows.length > windowsBefore);
    await setSettings(bg, { clickOpens: "popup" });
    check("set back: the popup again", bg.badge.popup === "reminders/popup.html");

    await setSettings(bg, { clickOpens: "list" });
    await bg.messenger.runtime.onStartup.fire();
    await bg.send({ type: "remove", ids: [] });
    check("next time Thunderbird starts: the full list, as set", bg.badge.popup === "");
    await setSettings(bg, {});

    // The count and the tags.
    const { reminder, copy } = await sendWithReminder(bg, { messageId: "f1@example.com" });
    const { copy: waitingCopy } = await sendWithReminder(bg, { messageId: "f2@example.com", choice: { n: 2, u: "w" }, tab: 8 });
    bg.clock.now = MON_9 + HOUR;
    await alarm(bg);
    check("due: the count and the tag", bg.badge.text === "1" && tagsOf(bg, copy).includes("rr_noreply"));
    await setSettings(bg, { badge: false });
    check("count turned off: gone at once", bg.badge.text === "");
    await setSettings(bg, { badge: true, tagNoReply: false });
    check("count back on", bg.badge.text === "1");
    check("No reply tag turned off: taken off at once", !tagsOf(bg, copy).includes("rr_noreply"));
    await setSettings(bg, { tagNoReply: false, tagWaiting: true });
    check("No reply tag still off, and nothing else touched", !tagsOf(bg, copy).includes("rr_noreply"));
    check("Waiting for reply turned on: on the waiting email at once", tagsOf(bg, waitingCopy).includes("rr_waiting"));
    await setSettings(bg, {});
    check("both back to how they were", tagsOf(bg, copy).includes("rr_noreply") && !tagsOf(bg, waitingCopy).includes("rr_waiting"));
    check("(the due reminder is unchanged)", (await stored(bg, reminder.id)).status === "due");

    // A shorter history: the background says how many go, and deletes them at once.
    const now = bg.clock.now;
    const put = r => bg.messenger.storage.local.set({ [`r:${r.id}`]: r });
    const old = { messageId: "old@example.com", subject: "Old", to: [], cc: [], bcc: [], sentAt: now - 200 * DAY, dueAt: now - 190 * DAY, choice: { n: 1, u: "d" }, note: "" };
    await put({ ...old, id: "h1", status: "replied", repliedAt: now - 180 * DAY, endedAt: now - 180 * DAY });
    await put({ ...old, id: "h2", status: "done", doneAt: now - 60 * DAY, endedAt: now - 60 * DAY });
    await put({ ...old, id: "h3", status: "done", doneAt: now - 5 * DAY, endedAt: now - 5 * DAY });
    await bg.messenger.storage.local.set({ historyCleanedAt: now - HOUR });
    check("90 days would delete one", (await bg.send({ type: "historyOlderThan", days: 90 })).count === 1);
    check("30 days, two", (await bg.send({ type: "historyOlderThan", days: 30 })).count === 2);
    check("forever, or nonsense: none", (await bg.send({ type: "historyOlderThan", days: 0 })).count === 0 && (await bg.send({ type: "historyOlderThan", days: 45 })).count === 0);
    await setSettings(bg, { historyDays: 30 });
    const left = (await bg.send({ type: "listAll" })).reminders.map(r => r.id);
    check(`set to 30 days: older ones deleted at once, not tomorrow (${left})`, !left.includes("h1") && !left.includes("h2") && left.includes("h3"));
    check("…and the list is told", bg.pageMessages.filter(m => m.type === "changed").length > 0);
  }

  // ---------------------------------------------------------------------------
  // The settings page: in a window of its own, or a tab
  {
    const bg = loadBackground({ now: WED_10 });
    bg.context.screen = { availLeft: 0, availTop: 25, availWidth: 1440, availHeight: 875 };
    await bg.send({ type: "openSettings" });
    const win = bg.createdWindows.at(-1);
    check(
      `the settings open in a window of their own (${JSON.stringify(win)})`,
      win.type === "popup" && win.url === "moz-extension://reply-reminder/options/options.html?in=window" && win.width === 760 && win.height === 760
    );
    check("…remembered", (await bg.messenger.storage.session.get("settingsWindow")).settingsWindow === win.id);
    await bg.send({ type: "openSettings" });
    check("again: that window comes to the front", bg.createdWindows.length === 1 && bg.updatedWindows.some(w => w.id === win.id && w.focused));
    await bg.send({ type: "openList" });
    check("the list has a window of its own beside it", bg.createdWindows.length === 2 && bg.createdWindows[1].url.includes("reminders/list.html"));
    await bg.messenger.windows.remove(win.id);
    await bg.messenger.storage.local.set({ settingsBounds: { width: 600, height: 500, left: 50, top: 60 } });
    await bg.send({ type: "openSettings" });
    const next = bg.createdWindows.at(-1);
    check("reopened as you left it", next.width === 600 && next.height === 500 && next.left === 50 && next.top === 60);
    await bg.messenger.windows.remove(next.id);
    await setSettings(bg, { listOpensIn: "tab" });
    await bg.send({ type: "openSettings" });
    check("set to a tab: the settings open in a tab", bg.createdTabs.at(-1).url === "moz-extension://reply-reminder/options/options.html?in=tab");
    const tabsBefore = bg.createdTabs.length;
    await bg.send({ type: "openSettings" });
    check("…and come back to it", bg.createdTabs.length === tabsBefore);
  }

  console.log(`all ${n} checks passed`);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
