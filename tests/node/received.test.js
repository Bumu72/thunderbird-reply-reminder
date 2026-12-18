// Reminders on emails you received, with a fake Thunderbird: the Remind button
// above any email, the right-click item, setting and changing a reminder,
// becoming due with the Reminder tag and the notification, Reply, and ending
// when you reply (from Thunderbird, from another device, or found by the last
// search), but not when someone else does.
process.env.TZ = "Europe/Berlin";
const assert = require("assert");
const { TEST_SETTINGS, loadBackground } = require("./fake-thunderbird");

let n = 0;
const check = (name, cond) => {
  assert.ok(cond, name);
  n++;
};
const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0).getTime();
const HOUR = 3600000;
const WED_10 = local(2026, 12, 9, 10); // now
const TUE_16 = local(2026, 12, 8, 16, 20); // when Anna's email came
const MON_14_9 = local(2026, 12, 14, 9); // "In 3 days" from Wednesday, working days

const INBOX = { id: "account1://INBOX", name: "Inbox", path: "/INBOX", specialUse: ["inbox"], accountId: "account1" };
const SENT = { id: "account1://Sent", name: "Sent", path: "/Sent", specialUse: ["sent"], accountId: "account1" };
const DRAFTS = { id: "account1://Drafts", name: "Drafts", path: "/Drafts", specialUse: ["drafts"], accountId: "account1" };
const OFFICE_INBOX = { id: "account2://INBOX", name: "Inbox", path: "/INBOX", specialUse: ["inbox"], accountId: "account2" };

const ANNA = "Anna Weber <anna.weber@example.com>";
const LUCIA = "Lucía Fernández <lucia.fernandez@example.com>";
const ME = "Me <me@example.com>";
const OFFICE = "Me at the office <office@example.com>";
const IDENTITIES = [
  { id: "id1", accountId: "account1", email: "me@example.com", name: "Me" },
  { id: "id2", accountId: "account2", email: "office@example.com", name: "Me at the office" },
];
const TAB = { id: 5, type: "mail", windowId: 1 };
const SUBJECT = "Invoice for the brochure";

let nextId = 100;

/** An email: someone's to you, or yours (author ME). */
function email({ from = ANNA, to = [ME], subject = SUBJECT, folder = INBOX, at = TUE_16, refs = [], messageId, headers = {} } = {}) {
  const id = nextId++;
  const mid = messageId ?? `m${id}@example.com`;
  const all = { from: [from], to, subject: [subject], "message-id": [`<${mid}>`], "content-type": ["text/plain; charset=UTF-8"] };
  if (refs.length) {
    all["in-reply-to"] = [`<${refs[refs.length - 1]}>`];
    all.references = [refs.map(r => `<${r}>`).join(" ")];
  }
  for (const [name, value] of Object.entries(headers)) {
    all[name.toLowerCase()] = [].concat(value);
  }
  return { id, headerMessageId: mid, folder, author: from, subject, date: new Date(at), junk: false, tags: [], recipients: to, ccList: [], bccList: [], headers: all };
}

async function newMail(bg, folder, ...messages) {
  for (const message of messages) {
    if (!bg.store.messages.includes(message)) {
      bg.store.add(message);
    }
  }
  await bg.messenger.messages.onNewMailReceived.fire(folder, bg.store.listOf(...messages.map(m => m.id)));
}

const stored = async (bg, id) => (await bg.messenger.storage.local.get(`r:${id}`))[`r:${id}`];
const listed = async bg => (await bg.send({ type: "list" })).reminders;
const alarm = (bg, name = "next-due") => bg.messenger.alarms.onAlarm.fire({ name, scheduledTime: bg.clock.now });
const rightClick = (bg, ...ids) => bg.messenger.menus.onShown.fire({ contexts: ["message_list"], menuIds: [], selectedMessages: bg.store.listOf(...ids) }, TAB);
const clickItem = (bg, ...ids) => bg.messenger.menus.onClicked.fire({ menuItemId: "remind-sent", selectedMessages: bg.store.listOf(...ids) }, TAB);

/** Sends `message` (your email) from a compose window, as Thunderbird reports it. */
async function sendFromThunderbird(bg, message, details = {}) {
  bg.store.add(message);
  await bg.messenger.compose.onAfterSend.fire(
    { id: 70 + (nextId % 20) },
    { mode: "sendNow", headerMessageId: message.headerMessageId, details: { from: ME, subject: message.subject, to: [ANNA], ...details }, messages: [message] }
  );
}

/** A reminder set on `message`, the way the Remind popup sets it. */
async function remindAbout(bg, message, extra = {}) {
  const result = await bg.send({ type: "setReceived", messageIds: [message.id], choice: { n: 3, u: "d" }, note: "  Pay by Friday ", ...extra });
  return { result, reminder: (await listed(bg)).find(r => r.messageId === message.headerMessageId) };
}

(async () => {
  // ---------------------------------------------------------------------------
  // The Remind button above an email you received, and setting a reminder
  {
    const invoice = email();
    const bg = loadBackground({ now: WED_10, mail: [invoice], tabs: [TAB], identities: IDENTITIES, settings: { ...TEST_SETTINGS, dateFormat: "d-mon", timeFormat: "24h" } });
    await bg.showEmails(5, invoice.id);
    check("the Remind button is on above an email you received", bg.button(5).enabled === true);
    check("...offering a reminder about it", bg.button(5).title === "Remind me about this email" && bg.button(5).label === "Remind");

    const state = await bg.send({ type: "emailState", tabId: 5 });
    const [shown] = state.emails;
    check("the popup gets the email, as one you received", state.emails.length === 1 && shown.kind === "received" && shown.id === invoice.id);
    check("...who sent it, and when", shown.from.name === "Anna Weber" && shown.from.email === "anna.weber@example.com" && shown.sentAt === TUE_16);
    check("...and no reminder yet, with the settings", shown.reminder === null && state.settings.endOnReply === true);

    const { result, reminder: r } = await remindAbout(bg, invoice);
    check("setting it works", result.ok === true);
    check("it's a reminder on an email you received", r.kind === "received" && r.status === "waiting" && r.messageId === invoice.headerMessageId);
    check("...counted from now", r.dueAt === MON_14_9 && r.createdAt === WED_10 && r.sentAt === TUE_16);
    check("...knowing who sent it and to which of your addresses", r.from.email === "anna.weber@example.com" && r.identityId === "id1" && r.to[0].email === "me@example.com");
    check("...with the note and where the email is", r.note === "Pay by Friday" && r.copyFolderId === INBOX.id);
    check("...ending when you reply, as the settings say", r.endOnReply === true);
    check(`the button shows its day (${bg.button(5).label})`, bg.button(5).label === "Remind · Mon 14" && bg.button(5).title === "Reminds you Mon 14 Dec, 09:00");
    check("the pages learn which of your addresses it came to", r.you?.email === "me@example.com");

    const again = await bg.send({ type: "emailState", tabId: 5 });
    check("the popup shows it next time", again.emails[0].reminder?.id === r.id);
    await bg.send({ type: "setReceived", messageIds: [invoice.id], choice: { n: 1, u: "w" }, endOnReply: false });
    const changedOne = await stored(bg, r.id);
    check("changing it changes the same reminder", (await listed(bg)).length === 1 && changedOne.choice.n === 1 && changedOne.choice.u === "w" && changedOne.endOnReply === false);
    check("...keeping the note when none comes along", changedOne.note === "Pay by Friday");
    const toggled = await bg.send({ type: "setEndOnReply", id: r.id, endOnReply: true });
    check("End it when I reply can be changed on its own", toggled.ok && (await stored(bg, r.id)).endOnReply === true);
    check("...only for a reminder like this", !(await bg.send({ type: "setEndOnReply", id: "nobody", endOnReply: true })).ok);
    await bg.send({ type: "noteSent", id: r.id, note: "Pay by Monday" });
    check("its note can be changed as you type", (await stored(bg, r.id)).note === "Pay by Monday");

    const past = await bg.send({ type: "setReceived", messageIds: [invoice.id], choice: { at: WED_10 - HOUR } });
    check("a time in the past is refused", past.ok === false && past.past === true);
    const mine = email({ from: ME, to: [ANNA], folder: SENT, subject: "Your offer" });
    const draft = email({ from: ANNA, folder: DRAFTS, subject: "Draft" });
    bg.store.add(mine);
    bg.store.add(draft);
    const refused = await bg.send({ type: "setReceived", messageIds: [mine.id, draft.id], choice: { n: 3, u: "d" } });
    check("not on your own emails, nor on drafts", refused.ok === false && (await listed(bg)).length === 1);

    await bg.send({ type: "clearSent", ids: [r.id] });
    check("Don't remind me removes it", (await listed(bg)).length === 0 && bg.button(5).label === "Remind");
    await bg.showEmails(5, draft.id);
    check("the button is off above a draft", bg.button(5).enabled === false);
  }

  // ---------------------------------------------------------------------------
  // Which of your addresses it came to, and the right-click item
  {
    const office = email({ from: LUCIA, to: [OFFICE], folder: OFFICE_INBOX, subject: "Room booking" });
    const second = email({ from: ANNA, subject: "Contract" });
    const bg = loadBackground({ now: WED_10, mail: [office, second], tabs: [TAB], identities: IDENTITIES });
    await bg.messenger.runtime.onInstalled.fire({ reason: "install" });
    await rightClick(bg, office.id, second.id);
    const item = bg.menu.items.get("remind-sent");
    check(`right-clicking emails you received: ${item.title}`, item.visible === true && item.title === "Remind me about these emails…");
    await clickItem(bg, office.id, second.id);
    const [win] = bg.createdWindows;
    check("...opens the Remind window for them", win?.url === `moz-extension://email-reminder/display/popup.html?ids=${office.id},${second.id}&total=2`);
    await bg.send({ type: "setReceived", messageIds: [office.id, second.id], choice: { n: 3, u: "d" }, note: "" });
    const both = await listed(bg);
    check("one reminder for each", both.length === 2 && both.every(r => r.kind === "received"));
    const room = both.find(r => r.subject === "Room booking");
    check(`...knowing it came to your office address (${room.identityId})`, room.identityId === "id2" && room.you.email === "office@example.com");
    check("two addresses of yours: the pages show which", (await bg.send({ type: "list" })).showFrom === true);
  }

  // ---------------------------------------------------------------------------
  // Due: the Reminder tag, the count, the notification; others' emails don't end it
  {
    const invoice = email();
    const bg = loadBackground({ now: WED_10, mail: [invoice], identities: IDENTITIES, settings: { ...TEST_SETTINGS, dateFormat: "d-mon", timeFormat: "24h", tagWaiting: true, notify: true } });
    const { reminder } = await remindAbout(bg, invoice);
    check("no tag while it waits, even with Waiting for reply on", invoice.tags.length === 0);

    // Someone else's reply, an automatic reply, a separate email and a bounce don't end it.
    await newMail(bg, INBOX, email({ from: LUCIA, subject: `Re: ${SUBJECT}`, at: WED_10 + HOUR, refs: [invoice.headerMessageId] }));
    await newMail(bg, INBOX, email({ from: ANNA, subject: `Automatic reply: ${SUBJECT}`, at: WED_10 + HOUR, refs: [invoice.headerMessageId], headers: { "auto-submitted": "auto-replied" } }));
    await newMail(bg, INBOX, email({ from: ANNA, subject: "New phone number", at: WED_10 + 2 * HOUR }));
    let r = await stored(bg, reminder.id);
    check("someone else's reply doesn't end it", r.status === "waiting" && !r.repliedAt);
    check("...nor is anything noted on it", !r.autoReply && !r.separately);

    bg.clock.now = MON_14_9 + 1000;
    await alarm(bg);
    r = await stored(bg, reminder.id);
    check("on its day it's due", r.status === "due" && r.reason === "time");
    check(`...with the Reminder tag (${invoice.tags})`, invoice.tags.join() === "rr_reminder");
    check("...made orange, with its name", bg.tagList.some(t => t.key === "rr_reminder" && t.tag === "Reminder" && t.color === "#EA580C"));
    check("...counted on the Reminders button", bg.badge.text === "1");
    const note = bg.notifications.at(-1);
    check(`...and the notification says what it is (${note?.title})`, note?.title === "Reminder: email from Anna Weber");
    check(`...with the email's subject and when it came (${JSON.stringify(note?.message)})`, note?.message === `“${SUBJECT}”\nReceived Tue 8 Dec from anna.weber@example.com.\nClick to see your reminders.`);
    await bg.showEmails(5, invoice.id);
    check("the button above it says it's due", bg.button(5).label === "Remind · due" && bg.button(5).title === "This reminder is due");

    // Reply: Thunderbird's Reply to Anna.
    const reply = await bg.send({ type: "reply", id: reminder.id });
    check("Reply answers Anna", reply.ok && bg.replies.at(-1)?.messageId === invoice.id && bg.replies.at(-1)?.replyType === "replyToSender");
    await bg.send({ type: "followUp", id: reminder.id });
    check("...also when asked for a follow-up", bg.replies.at(-1)?.replyType === "replyToSender" && bg.replies.length === 2);

    const done = await bg.send({ type: "done", ids: [reminder.id] });
    check("Done ends it, and the tag comes off", done.ok && (await stored(bg, reminder.id)).status === "done" && invoice.tags.length === 0 && !bg.badge.text);
  }

  // ---------------------------------------------------------------------------
  // It ends when you reply
  {
    const invoice = email();
    const keep = email({ subject: "Keep this one" });
    const bg = loadBackground({ now: WED_10, mail: [invoice, keep], identities: IDENTITIES });
    const { reminder } = await remindAbout(bg, invoice);
    const { reminder: kept } = await remindAbout(bg, keep, { endOnReply: false });
    bg.clock.now = WED_10 + HOUR;

    // A forward isn't a reply.
    await sendFromThunderbird(bg, email({ from: ME, to: [LUCIA], folder: SENT, subject: `Fwd: ${SUBJECT}`, at: bg.clock.now }), { type: "forward", relatedMessageId: invoice.id });
    check("forwarding it doesn't end it", (await stored(bg, reminder.id)).status === "waiting");

    // Your reply from Thunderbird.
    await sendFromThunderbird(bg, email({ from: ME, to: [ANNA], folder: SENT, subject: `Re: ${SUBJECT}`, at: bg.clock.now }), { type: "reply", relatedMessageId: invoice.id });
    let r = await stored(bg, reminder.id);
    check("replying from Thunderbird ends it as it goes out", r.status === "replied" && r.repliedAt === bg.clock.now && r.endedAt === bg.clock.now);
    check("...noting it was you", r.replyFrom?.email === "me@example.com");

    await sendFromThunderbird(
      bg,
      email({ from: ME, to: [ANNA], folder: SENT, subject: "Re: Keep this one", at: bg.clock.now, refs: [keep.headerMessageId] }),
      { type: "reply", relatedMessageId: keep.id }
    );
    check("one set not to end when you reply stays", (await stored(bg, kept.id)).status === "waiting");
  }
  {
    // Your reply from another device: in Sent, as new mail, or found by the last search.
    const one = email({ subject: "Visit on Friday" });
    const two = email({ subject: "Price list" });
    const three = email({ subject: "Holiday plans" });
    const bg = loadBackground({ now: WED_10, mail: [one, two, three], identities: IDENTITIES });
    const { reminder: r1 } = await remindAbout(bg, one);
    const { reminder: r2 } = await remindAbout(bg, two);
    const { reminder: r3 } = await remindAbout(bg, three);

    await newMail(bg, SENT, email({ from: ME, to: [ANNA], folder: SENT, subject: "Re: Visit on Friday", at: WED_10 + HOUR, refs: [one.headerMessageId] }));
    check("a reply in Sent from another device ends it", (await stored(bg, r1.id)).status === "replied");

    // In Sent, but Thunderbird didn't report it; and one written before the reminder.
    bg.store.add(email({ from: ME, to: [ANNA], folder: SENT, subject: "Re: Price list", at: WED_10 + 2 * HOUR, refs: [two.headerMessageId] }));
    bg.store.add(email({ from: ME, to: [ANNA], folder: SENT, subject: "Re: Holiday plans", at: WED_10 - HOUR, refs: [three.headerMessageId] }));
    bg.store.add(email({ from: ME, to: [ANNA], folder: DRAFTS, subject: "Re: Holiday plans", at: WED_10 + 3 * HOUR, refs: [three.headerMessageId] }));
    bg.clock.now = MON_14_9 + 1000;
    await alarm(bg);
    check("the last search before it's due finds your reply: no reminder", (await stored(bg, r2.id)).status === "replied");
    check("a reply from before you set it, or a draft, doesn't count: due", (await stored(bg, r3.id)).status === "due");
  }

  console.log(`all ${n} checks passed`);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
