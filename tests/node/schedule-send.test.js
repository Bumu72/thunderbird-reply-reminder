// Step 5 with a fake Thunderbird: reminders on emails scheduled with
// Schedule Send (1.8 or newer). The reminder waits with the scheduled email
// and starts when it goes out: sent by Thunderbird, or by your server (its
// new script keeps the Message-ID, an older one doesn't). Reopened, changed,
// rescheduled, cancelled, and Schedule Send missing.
process.env.TZ = "Europe/Berlin";
const assert = require("assert");
const { TEST_SETTINGS, loadBackground } = require("./fake-thunderbird");

let n = 0;
const check = (name, cond) => {
  assert.ok(cond, name);
  n++;
};
const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0).getTime();
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WED_10 = local(2026, 12, 9, 10);
const FRI_8 = local(2026, 12, 11, 8); // When the email is scheduled to go out
const MON_8 = local(2026, 12, 14, 8);
const WED16_9 = local(2026, 12, 16, 9); // "In 3 days" from Friday, working days
const THU17_9 = local(2026, 12, 17, 9); // "In 3 days" from Monday

const SS = "{0a290503-a759-4cb6-88a9-3ae89045dbe5}";
const INBOX = { id: "account1://INBOX", name: "Inbox", path: "/INBOX", specialUse: ["inbox"] };
const SENT = { id: "account1://Sent", name: "Sent", path: "/Sent", specialUse: ["sent"] };
const DRAFTS = { id: "account1://Drafts", name: "Drafts", path: "/Drafts", specialUse: ["drafts"] };
const SCHEDULED = { id: "account1://Drafts/Scheduled", name: "Scheduled", path: "/Drafts/Scheduled", specialUse: [] };

const SUBJECT = "Quote for the new website";
const ANNA = "Anna Weber <anna.weber@example.com>";
const SOFIA = '"Marin, Sofia" <sofia.marin@example.com>';
const SETTINGS = { ...TEST_SETTINGS, dateFormat: "d-mon", timeFormat: "24h" };
// What Schedule Send tells about the scheduled copy.
const FACTS = { subject: SUBJECT, to: [ANNA], cc: [SOFIA], bcc: [], identityId: "id1" };

let nextId = 700;

/** A copy of your email in a folder. */
function copyIn(folder, messageId, { subject = SUBJECT, at = WED_10, to = [ANNA], cc = [SOFIA], refs = [] } = {}) {
  const headers = { from: ["Me <me@example.com>"], subject: [subject], "message-id": [`<${messageId}>`] };
  if (refs.length) {
    headers["in-reply-to"] = [`<${refs[refs.length - 1]}>`];
    headers.references = [refs.map(r => `<${r}>`).join(" ")];
  }
  return {
    id: nextId++,
    headerMessageId: messageId,
    folder,
    author: "Me <me@example.com>",
    subject,
    date: new Date(at),
    recipients: to,
    ccList: cc,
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

async function newMail(bg, folder, ...messages) {
  for (const message of messages) {
    if (!bg.store.messages.includes(message)) {
      bg.store.add(message);
    }
  }
  await bg.messenger.messages.onNewMailReceived.fire(folder, bg.store.listOf(...messages.map(m => m.id)));
}

/** A message from Schedule Send. Returns the answer. */
const ss = (bg, message) => bg.fromAddon(SS, { v: 1, ...message });
const scheduled = async bg => (await bg.messenger.storage.local.get("scheduledEmails")).scheduledEmails ?? [];
const stored = async (bg, id) => (await bg.messenger.storage.local.get(`r:${id}`))[`r:${id}`];
const listAll = async bg => (await bg.send({ type: "listAll" })).reminders;
const alarm = bg => bg.messenger.alarms.onAlarm.fire({ name: "next-due", scheduledTime: bg.clock.now });
const regular = bg => bg.messenger.alarms.onAlarm.fire({ name: "check", scheduledTime: bg.clock.now });
const pendingOf = async (bg, tabId) => (await bg.send({ type: "composeState", tabId })).pending;

async function close(bg, tab) {
  await bg.messenger.tabs.onRemoved.fire(tab.id, { windowId: tab.windowId, isWindowClosing: true });
  bg.closeTab(tab.id);
}

/** Writes an email with Remind set as `choice` (or off), and schedules it. Returns the compose tab. */
async function schedule(bg, messageId, { choice = { n: 3, u: "d" }, note = "", sendAt = FRI_8, sender = "server", facts = FACTS } = {}) {
  const tab = await bg.openCompose();
  if (choice) {
    await bg.send({ type: "setChoice", tabId: tab.id, choice, note });
  }
  const answer = await ss(bg, { type: "scheduled", tabId: tab.id, messageId: `<${messageId}>`, replaces: [], sendAt, sender, email: facts });
  await close(bg, tab);
  return { tab, answer };
}

/** Schedule Send, answering questions about its scheduled emails. */
function scheduleSend({ scheduledIds = [], openIds = [], version = "1.8.0" } = {}) {
  const asked = [];
  const addon = async message => {
    asked.push(message);
    if (message.type === "hello") {
      return { ok: true, version };
    }
    if (message.type === "status") {
      const wanted = new Set(message.messageIds);
      return { ok: true, scheduled: scheduledIds.filter(id => wanted.has(id)), open: openIds.filter(id => wanted.has(id)) };
    }
    return undefined;
  };
  return { addon, asked, scheduledIds, openIds };
}

(async () => {
  // ---------------------------------------------------------------------------
  // Thunderbird sends it
  {
    const bg = loadBackground({ now: WED_10, settings: SETTINGS });
    const tab = await bg.openCompose();
    await bg.send({ type: "setChoice", tabId: tab.id, choice: { n: 3, u: "d" }, note: "Waiting for the quote" });
    const answer = await ss(bg, { type: "scheduled", tabId: tab.id, messageId: "<s1@example.com>", replaces: [], sendAt: FRI_8, sender: "local", email: FACTS });
    check(`Schedule Send's message is answered (${JSON.stringify(answer)})`, answer?.ok === true && answer.reminder === true);
    const [record] = await scheduled(bg);
    check(
      `the reminder waits with the scheduled email (${JSON.stringify(record)})`,
      record?.messageId === "s1@example.com" && record.sendAt === FRI_8 && record.sender === "local" && record.choice.n === 3 && record.note === "Waiting for the quote"
    );
    check(
      "…with its subject, recipients and identity",
      record.subject === SUBJECT && record.to[0].email === "anna.weber@example.com" && record.cc[0].email === "sofia.marin@example.com" && record.identityId === "id1"
    );
    check("the compose window no longer holds it", (await pendingOf(bg, tab.id)) == null);
    check("it's not in the list: the email hasn't gone out", (await listAll(bg)).length === 0);
    await close(bg, tab);
    check("closing the window keeps it", (await scheduled(bg)).length === 1);
    check("no check is planned for an email Thunderbird sends", !bg.alarms["next-due"]);

    // Friday 8:00: Schedule Send opens a window to send it.
    bg.clock.now = FRI_8;
    const sender = await bg.openCompose("draft");
    const sending = await ss(bg, { type: "sending", tabId: sender.id, messageIds: ["s1@example.com"] });
    const pending = await pendingOf(bg, sender.id);
    check(`the window that sends it gets the reminder (${JSON.stringify(pending)})`, sending.ok && sending.reminder === true && pending.choice.n === 3 && pending.note === "Waiting for the quote");
    // Thunderbird gives the email a new Message-ID as it sends it.
    await sendFrom(bg, sender.id, copyIn(SENT, "t1@example.com", { at: FRI_8 }));
    const [reminder] = await listAll(bg);
    check(
      `sent: the reminder starts, on the email that went out (${JSON.stringify(reminder)})`,
      reminder?.messageId === "t1@example.com" && reminder.status === "waiting" && reminder.sentAt === FRI_8 && reminder.dueAt === WED16_9 && reminder.note === "Waiting for the quote"
    );
    check("…and no longer waits with the scheduled email", (await scheduled(bg)).length === 0);
  }

  // Sending fails: the window closes, and Schedule Send tries again later.
  {
    const bg = loadBackground({ now: WED_10, settings: SETTINGS });
    await schedule(bg, "f1@example.com", { sender: "local" });
    bg.clock.now = FRI_8;
    const first = await bg.openCompose("draft");
    await ss(bg, { type: "sending", tabId: first.id, messageIds: ["f1@example.com"] });
    await close(bg, first);
    check("a send that failed keeps the reminder waiting", (await scheduled(bg)).length === 1 && (await listAll(bg)).length === 0);
    bg.clock.now = FRI_8 + 10 * MINUTE;
    const again = await bg.openCompose("draft");
    await ss(bg, { type: "sending", tabId: again.id, messageIds: ["f1@example.com"] });
    await sendFrom(bg, again.id, copyIn(SENT, "t2@example.com", { at: bg.clock.now }));
    const [reminder] = await listAll(bg);
    check("…and it starts when the email goes out after all", reminder?.messageId === "t2@example.com" && reminder.sentAt === FRI_8 + 10 * MINUTE);
  }

  // Remind on for every new email: the window Schedule Send opens to send an
  // email scheduled without a reminder doesn't give it one.
  {
    const bg = loadBackground({ now: WED_10, settings: { ...SETTINGS, remindByDefault: true } });
    const tab = await bg.openCompose();
    check("(Remind is on for the new email)", (await pendingOf(bg, tab.id))?.byDefault === true);
    await bg.send({ type: "clearChoice", tabId: tab.id });
    const answer = await ss(bg, { type: "scheduled", tabId: tab.id, messageId: "d1@example.com", sendAt: FRI_8, sender: "local", email: FACTS });
    await close(bg, tab);
    check("scheduled with Remind turned off: nothing waits", answer.ok && answer.reminder === false && (await scheduled(bg)).length === 0);
    bg.clock.now = FRI_8;
    const sender = await bg.openCompose("draft");
    check("(the window that sends it first gets Remind, as every new email does)", (await pendingOf(bg, sender.id))?.byDefault === true);
    const sending = await ss(bg, { type: "sending", tabId: sender.id, messageIds: ["d1@example.com"] });
    check("…until Schedule Send says which email it is: Remind goes off", sending.reminder === false && !(await pendingOf(bg, sender.id)).choice);
    await sendFrom(bg, sender.id, copyIn(SENT, "t3@example.com", { at: FRI_8 }));
    check("sent without a reminder, as it was scheduled", (await listAll(bg)).length === 0);
  }

  // ---------------------------------------------------------------------------
  // Opened again to edit it
  {
    const bg = loadBackground({ now: WED_10, settings: SETTINGS });
    await schedule(bg, "e1@example.com");
    const [first] = await scheduled(bg);
    bg.clock.now = WED_10 + HOUR;
    const edit = await bg.openCompose("draft");
    const opened = await ss(bg, { type: "opened", tabId: edit.id, messageIds: ["e1@example.com"], sendAt: FRI_8, sender: "server", email: FACTS });
    const state = await bg.send({ type: "composeState", tabId: edit.id });
    check(`opened again: Remind shows its reminder (${JSON.stringify(state.pending)})`, opened.ok && opened.reminder === true && state.pending.choice.n === 3);
    check("…counted from when it goes out", state.startsAt === FRI_8);
    check(`…on its button too (${bg.labels[edit.id]})`, bg.labels[edit.id] === "Remind · Wed 16");

    const early = await bg.send({ type: "setChoice", tabId: edit.id, choice: { at: FRI_8 - HOUR } });
    check(`a reminder time before the email goes out is refused (${JSON.stringify(early)})`, early.ok === false && early.beforeSend === FRI_8);
    await bg.send({ type: "setChoice", tabId: edit.id, choice: { n: 1, u: "w" }, note: "Ask about the date" });
    check("changing the reminder keeps it a scheduled email", (await pendingOf(bg, edit.id)).schedule?.messageIds?.[0] === "e1@example.com");
    await close(bg, edit);
    let [record] = await scheduled(bg);
    check(
      `closed without scheduling it again: the email keeps the changed reminder (${JSON.stringify(record)})`,
      record.id === first.id && record.choice.u === "w" && record.note === "Ask about the date" && record.messageId === "e1@example.com"
    );

    // Rescheduled for Monday: Schedule Send files a new copy.
    const edit2 = await bg.openCompose("draft");
    await ss(bg, { type: "opened", tabId: edit2.id, messageIds: ["e1@example.com"], sendAt: FRI_8, sender: "server", email: FACTS });
    await bg.send({ type: "setChoice", tabId: edit2.id, choice: { n: 3, u: "d" } });
    const re = await ss(bg, { type: "scheduled", tabId: edit2.id, messageId: "e2@example.com", replaces: ["e1@example.com"], sendAt: MON_8, sender: "server", email: FACTS });
    await close(bg, edit2);
    const list = await scheduled(bg);
    check(
      `rescheduled: one reminder, on the new copy (${JSON.stringify(list)})`,
      re.ok && list.length === 1 && list[0].id === first.id && list[0].messageId === "e2@example.com" && list[0].sendAt === MON_8 && list[0].choice.n === 3
    );
    check("…and its note stays", list[0].note === "Ask about the date");

    // Edited and saved: Schedule Send files it again, under a new Message-ID.
    await ss(bg, { type: "refiled", messageIds: ["e2@example.com"], messageId: "<e3@example.com>", sendAt: MON_8, email: { ...FACTS, subject: "Quote, updated" } });
    [record] = await scheduled(bg);
    check(`filed again: the reminder follows the new copy (${JSON.stringify(record)})`, record.messageId === "e3@example.com" && record.subject === "Quote, updated" && record.sendAt === MON_8);

    // Turned off in the window, then closed.
    const edit3 = await bg.openCompose("draft");
    await ss(bg, { type: "opened", tabId: edit3.id, messageIds: ["e3@example.com"], sendAt: MON_8, sender: "server", email: FACTS });
    await bg.send({ type: "clearChoice", tabId: edit3.id });
    check("Remind turned off: still a scheduled email", (await pendingOf(bg, edit3.id)).schedule?.messageIds?.[0] === "e3@example.com");
    await close(bg, edit3);
    check("…closed: no reminder waits", (await scheduled(bg)).length === 0);

    // Turned on again later.
    const edit4 = await bg.openCompose("draft");
    const off = await ss(bg, { type: "opened", tabId: edit4.id, messageIds: ["e3@example.com"], sendAt: MON_8, sender: "server", email: FACTS });
    check("opened with no reminder: Remind is off", off.reminder === false && !(await pendingOf(bg, edit4.id)).choice);
    await bg.send({ type: "setChoice", tabId: edit4.id, choice: { n: 3, u: "d" } });
    await close(bg, edit4);
    [record] = await scheduled(bg);
    check(
      `…turned on and closed: the reminder waits with the email (${JSON.stringify(record)})`,
      record?.messageId === "e3@example.com" && record.sendAt === MON_8 && record.sender === "server" && record.to[0].email === "anna.weber@example.com"
    );

    // Moved out of Scheduled.
    await ss(bg, { type: "cancelled", messageIds: ["e3@example.com"] });
    check("cancelled: the reminder goes", (await scheduled(bg)).length === 0);
    check("no check planned any more", !bg.alarms["next-due"]);

    // Opened and sent right away, from the window.
    await schedule(bg, "e5@example.com");
    const edit5 = await bg.openCompose("draft");
    await ss(bg, { type: "opened", tabId: edit5.id, messageIds: ["e5@example.com"], sendAt: FRI_8, sender: "server", email: FACTS });
    bg.clock.now = WED_10 + 2 * HOUR;
    await sendFrom(bg, edit5.id, copyIn(SENT, "e6@example.com", { at: bg.clock.now }));
    const sent = (await listAll(bg)).find(r => r.messageId === "e6@example.com");
    check("sent right away instead: the reminder starts now", sent?.sentAt === WED_10 + 2 * HOUR && sent.dueAt === local(2026, 12, 14, 9));
    check("…and no longer waits with the scheduled email", (await scheduled(bg)).length === 0);
  }

  // ---------------------------------------------------------------------------
  // Your server sends it, with Schedule Send 1.8's script (same Message-ID)
  {
    const bg = loadBackground({ now: WED_10, settings: SETTINGS });
    await schedule(bg, "v1@example.com", { note: "Call if no answer" });
    check(`a check is planned for when your server has sent it (${JSON.stringify(bg.alarms["next-due"])})`, bg.alarms["next-due"]?.when === FRI_8 + 2 * MINUTE);
    bg.store.add(copyIn(SENT, "v1@example.com", { at: FRI_8 + 20 * 1000 }));
    bg.clock.now = FRI_8 + MINUTE;
    await alarm(bg);
    check("not before the server has had two minutes", (await scheduled(bg)).length === 1 && (await listAll(bg)).length === 0);
    bg.clock.now = FRI_8 + 2 * MINUTE;
    await alarm(bg);
    const [reminder] = await listAll(bg);
    check(
      `then it starts, counted from the scheduled time (${JSON.stringify(reminder)})`,
      reminder?.messageId === "v1@example.com" && reminder.status === "waiting" && reminder.sentAt === FRI_8 && reminder.dueAt === WED16_9 && reminder.mode === "server"
    );
    check("…with its note, subject and recipients", reminder.note === "Call if no answer" && reminder.subject === SUBJECT && reminder.to[0].email === "anna.weber@example.com");
    check("…knowing its copy in Sent", reminder.copyFolderId === SENT.id && !reminder.lookForCopy);
    check(`…and the address it went out from (${JSON.stringify(reminder.from)})`, reminder.from?.email === "me@example.com");
    check("…and no longer waits with the scheduled email", (await scheduled(bg)).length === 0);
    check("the next check is when it's due", bg.alarms["next-due"]?.when === WED16_9);
    bg.clock.now = FRI_8 + 3 * HOUR;
    await newMail(bg, INBOX, email({ at: bg.clock.now, refs: ["v1@example.com"] }));
    check("a reply ends it", (await stored(bg, reminder.id)).status === "replied");
  }

  // An older server script: the email goes out with a new Message-ID.
  {
    const bg = loadBackground({ now: WED_10, settings: SETTINGS });
    await schedule(bg, "o1@example.com");
    // Thunderbird still lists the scheduled copy until it looks at the folder again.
    bg.store.add(copyIn(SCHEDULED, "o1@example.com", { at: WED_10 }));
    bg.clock.now = FRI_8 + 2 * MINUTE;
    await alarm(bg);
    const [reminder] = await listAll(bg);
    check(`its reminder starts all the same, looking for the copy in Sent (${JSON.stringify(reminder)})`, reminder?.messageId === "o1@example.com" && reminder.sentAt === FRI_8 && reminder.lookForCopy);
    // Someone else's email with that subject, and your own to other people, aren't it.
    await newMail(bg, SENT, copyIn(SENT, "other@example.com", { at: FRI_8 + 30 * 1000, to: ["Lucía Fernández <lucia@example.com>"] }));
    check("a sent email to other people isn't its copy", (await stored(bg, reminder.id)).lookForCopy);
    const copy = copyIn(SENT, "server-123@example.com", { at: FRI_8 + 30 * 1000 });
    await newMail(bg, SENT, copy);
    const found = await stored(bg, reminder.id);
    check(
      `its copy turns up in Sent: the reminder takes its Message-ID (${JSON.stringify(found)})`,
      found.messageId === "server-123@example.com" && found.alsoIds.includes("o1@example.com") && !found.lookForCopy && found.copyFolderId === SENT.id
    );
    bg.clock.now = FRI_8 + 3 * HOUR;
    await newMail(bg, INBOX, email({ at: bg.clock.now, refs: ["server-123@example.com"] }));
    check("a reply to the email that went out ends it", (await stored(bg, reminder.id)).status === "replied");
  }

  // An older server script, with the copy already in Sent at the start, and one never found.
  {
    const bg = loadBackground({ now: WED_10, settings: SETTINGS });
    await schedule(bg, "p1@example.com", { facts: { ...FACTS, subject: `Re: ${SUBJECT}` } });
    bg.store.add(copyIn(SENT, "server-456@example.com", { subject: `Re: ${SUBJECT}`, at: FRI_8 + 40 * 1000 }));
    await schedule(bg, "p2@example.com", { facts: { ...FACTS, subject: "Invoice 42" } });
    bg.clock.now = FRI_8 + 2 * MINUTE;
    await alarm(bg);
    const all = await listAll(bg);
    const reply = all.find(r => r.subject === `Re: ${SUBJECT}`);
    const invoice = all.find(r => r.subject === "Invoice 42");
    check(`a reply's copy is found by its subject without "Re:" (${JSON.stringify(reply)})`, reply?.messageId === "server-456@example.com" && !reply.lookForCopy);
    check("an email whose copy isn't there yet keeps looking", invoice?.lookForCopy && invoice.messageId === "p2@example.com");
    bg.clock.now = FRI_8 + 3 * DAY + HOUR;
    await regular(bg);
    check("…for three days, then stops", !(await stored(bg, invoice.id)).lookForCopy && (await stored(bg, invoice.id)).messageId === "p2@example.com");
  }

  // Cancelled: moved back to Drafts, or open for editing at the scheduled time.
  {
    const app = scheduleSend({ openIds: ["c2@example.com"] });
    const bg = loadBackground({ now: WED_10, settings: SETTINGS, addons: { [SS]: app.addon } });
    await schedule(bg, "c1@example.com");
    await schedule(bg, "c2@example.com");
    bg.store.add(copyIn(DRAFTS, "c1@example.com", { at: WED_10 }));
    bg.store.add(copyIn(DRAFTS, "c2@example.com", { at: WED_10 }));
    bg.clock.now = FRI_8 + 2 * MINUTE;
    await alarm(bg);
    const left = await scheduled(bg);
    check(`moved back to Drafts: its reminder goes, no reminder starts (${JSON.stringify(left)})`, !left.some(r => r.messageId === "c1@example.com") && (await listAll(bg)).length === 0);
    check("…after asking Schedule Send", app.asked.some(m => m.type === "status" && m.messageIds.includes("c1@example.com")));
    const kept = left.find(r => r.messageId === "c2@example.com");
    check("one Schedule Send has open for editing waits", kept && kept.checkAt === FRI_8 + 7 * MINUTE);
    // Saved again ten minutes later, with the scheduled time passed: it goes out now.
    bg.clock.now = FRI_8 + 10 * MINUTE;
    await ss(bg, { type: "refiled", messageIds: ["c2@example.com"], messageId: "c3@example.com", sendAt: FRI_8 });
    const [refiled] = await scheduled(bg);
    check("filed again after its time: it goes out now", refiled.messageId === "c3@example.com" && refiled.startAt === FRI_8 + 10 * MINUTE && !refiled.checkAt);
    bg.store.add(copyIn(SENT, "c3@example.com", { at: FRI_8 + 11 * MINUTE }));
    bg.clock.now = FRI_8 + 12 * MINUTE;
    await alarm(bg);
    const [started] = await listAll(bg);
    check(`…and its reminder counts from then (${JSON.stringify(started)})`, started?.messageId === "c3@example.com" && started.sentAt === FRI_8 + 10 * MINUTE);
  }

  // Open for editing in this Thunderbird at the scheduled time.
  {
    const bg = loadBackground({ now: WED_10, settings: SETTINGS });
    await schedule(bg, "w1@example.com");
    bg.clock.now = FRI_8 - MINUTE;
    const edit = await bg.openCompose("draft");
    await ss(bg, { type: "opened", tabId: edit.id, messageIds: ["w1@example.com"], sendAt: FRI_8, sender: "server", email: FACTS });
    bg.store.add(copyIn(DRAFTS, "w1@example.com", { at: WED_10 }));
    bg.clock.now = FRI_8 + 2 * MINUTE;
    await alarm(bg);
    check("its reminder waits while it's open", (await scheduled(bg))[0]?.checkAt === FRI_8 + 7 * MINUTE && (await listAll(bg)).length === 0);
  }

  // A follow-up scheduled with Remind off still ends the earlier reminder when it goes out.
  {
    const bg = loadBackground({ now: WED_10, settings: SETTINGS });
    const first = await bg.openCompose();
    await bg.send({ type: "setChoice", tabId: first.id, choice: { n: 1, u: "d" } });
    await sendFrom(bg, first.id, copyIn(SENT, "q1@example.com", { at: WED_10 }));
    const [earlier] = await listAll(bg);
    await bg.send({ type: "followUp", id: earlier.id });
    const tab = bg.replies[0].tabId;
    await bg.send({ type: "clearChoice", tabId: tab });
    await ss(bg, { type: "scheduled", tabId: tab, messageId: "q2@example.com", sendAt: FRI_8, sender: "server", email: { ...FACTS, subject: `Re: ${SUBJECT}` } });
    const [record] = await scheduled(bg);
    check(`a follow-up with Remind off still waits (${JSON.stringify(record)})`, record?.choice === null && record.followUpOf === earlier.id);
    bg.store.add(copyIn(SENT, "q2@example.com", { subject: `Re: ${SUBJECT}`, at: FRI_8 + 10 * 1000, refs: ["q1@example.com"] }));
    bg.clock.now = FRI_8 + 2 * MINUTE;
    await alarm(bg);
    const after = await stored(bg, earlier.id);
    check(`sent: the earlier reminder ends as followed up (${JSON.stringify(after)})`, after.status === "done" && after.followedUpAt === FRI_8);
    check("…and the follow-up has no reminder of its own", (await listAll(bg)).length === 1 && (await scheduled(bg)).length === 0);
  }

  // A scheduled follow-up with a reminder: it moves there when it goes out.
  {
    const bg = loadBackground({ now: WED_10, settings: SETTINGS });
    const first = await bg.openCompose();
    await bg.send({ type: "setChoice", tabId: first.id, choice: { n: 1, u: "d" }, note: "Signed quote" });
    await sendFrom(bg, first.id, copyIn(SENT, "r1@example.com", { at: WED_10 }));
    const [earlier] = await listAll(bg);
    await bg.send({ type: "followUp", id: earlier.id });
    const tab = bg.replies[0].tabId;
    await ss(bg, { type: "scheduled", tabId: tab, messageId: "r2@example.com", sendAt: MON_8, sender: "local", email: { ...FACTS, subject: `Re: ${SUBJECT}` } });
    check("scheduling a follow-up: no longer \"Follow-up open\"", (await bg.send({ type: "list" })).followUps.length === 0);
    bg.clock.now = MON_8;
    const sender = await bg.openCompose("draft");
    await ss(bg, { type: "sending", tabId: sender.id, messageIds: ["r2@example.com"] });
    await sendFrom(bg, sender.id, copyIn(SENT, "r3@example.com", { subject: `Re: ${SUBJECT}`, at: MON_8, refs: ["r1@example.com"] }));
    const moved = (await listAll(bg)).find(r => r.messageId === "r3@example.com");
    check(
      `sent: the reminder moves to the follow-up (${JSON.stringify(moved)})`,
      moved?.followUpOf === earlier.id && moved.note === "Signed quote" && moved.alsoIds.includes("r1@example.com") && moved.dueAt === local(2026, 12, 15, 9)
    );
    check("…and the earlier one ends", (await stored(bg, earlier.id)).status === "done");
  }

  // Schedule Send no longer has a scheduled email Thunderbird was to send.
  {
    const app = scheduleSend({ scheduledIds: ["l2@example.com"] });
    const bg = loadBackground({ now: WED_10, settings: SETTINGS, addons: { [SS]: app.addon } });
    await schedule(bg, "l1@example.com", { sender: "local" });
    await schedule(bg, "l2@example.com", { sender: "local" });
    bg.clock.now = FRI_8 + 2 * HOUR;
    await regular(bg);
    check("a scheduled email just past its time isn't questioned", (await scheduled(bg)).length === 2 && !app.asked.length);
    bg.clock.now = FRI_8 + DAY + HOUR;
    await regular(bg);
    const left = (await scheduled(bg)).map(r => r.messageId);
    check(`a day later: one Schedule Send no longer has goes, one it still has stays (${left})`, left.join() === "l2@example.com");

    const silent = loadBackground({ now: WED_10, settings: SETTINGS });
    await schedule(silent, "l3@example.com", { sender: "local" });
    silent.clock.now = FRI_8 + 2 * DAY;
    await regular(silent);
    check("Schedule Send not answering: it stays", (await scheduled(silent)).length === 1);
    silent.clock.now = FRI_8 + 31 * DAY;
    await regular(silent);
    check("…for a month", (await scheduled(silent)).length === 0);
  }

  // ---------------------------------------------------------------------------
  // Only Schedule Send, and only what it can say
  {
    const app = scheduleSend();
    const bg = loadBackground({ now: WED_10, settings: SETTINGS, addons: { [SS]: app.addon } });
    const tab = await bg.openCompose();
    await bg.send({ type: "setChoice", tabId: tab.id, choice: { n: 3, u: "d" } });
    const other = await bg.fromAddon("{11111111-2222-3333-4444-555555555555}", { v: 1, type: "scheduled", tabId: tab.id, messageId: "x1@example.com", sendAt: FRI_8 });
    check("another add-on's message isn't answered", other === undefined && (await scheduled(bg)).length === 0);
    check("…nor an unknown one from Schedule Send", (await ss(bg, { type: "toString" })) === undefined && (await ss(bg, { type: "status" })) === undefined);
    const bad = await ss(bg, { type: "scheduled", tabId: "7", messageId: "x1@example.com", sendAt: FRI_8 });
    check("a message missing what it needs changes nothing", bad.ok === false && (await scheduled(bg)).length === 0 && (await pendingOf(bg, tab.id)).choice);
    check("the settings page sees Schedule Send", JSON.stringify(await bg.send({ type: "scheduleSend" })) === JSON.stringify({ connected: true, version: "1.8.0" }));
    check("…asked with a hello", bg.externalMessages.some(m => m.to === SS && m.message.type === "hello" && m.message.v === 1));
    const none = loadBackground({ now: WED_10, settings: SETTINGS });
    check("without Schedule Send: not connected", (await none.send({ type: "scheduleSend" })).connected === false);
  }

  // Thunderbird restarted with scheduled emails waiting: the check is planned again.
  {
    const bg = loadBackground({ now: WED_10, settings: SETTINGS });
    await schedule(bg, "z1@example.com");
    delete bg.alarms["next-due"];
    await bg.messenger.runtime.onStartup.fire();
    await new Promise(resolve => setTimeout(resolve, 20));
    check(`after a restart, the check for the server's send is planned again (${JSON.stringify(bg.alarms["next-due"])})`, bg.alarms["next-due"]?.when === FRI_8 + 2 * MINUTE);
  }

  console.log(`schedule-send: ${n} checks passed`);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
