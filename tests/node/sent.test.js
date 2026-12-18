// Reminders on emails you already sent, with a fake Thunderbird: the Remind
// button above an email, the right-click item and its window, setting,
// changing and removing a reminder, and replies that were already there.
process.env.TZ = "Europe/Berlin";
const assert = require("assert");
const { loadBackground } = require("./fake-thunderbird");

let n = 0;
const check = (name, cond) => {
  assert.ok(cond, name);
  n++;
};
const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0).getTime();
const WED_10 = local(2026, 12, 9, 10); // now
const MON_7 = local(2026, 12, 7, 17, 15); // when the emails went out
const MON_14_9 = local(2026, 12, 14, 9); // "In 3 days" from Wednesday, working days
const WED_16_9 = local(2026, 12, 16, 9); // "In 1 week" from Wednesday

const INBOX = { id: "account1://INBOX", name: "Inbox", path: "/INBOX", specialUse: ["inbox"], accountId: "account1" };
const SENT = { id: "account1://Sent", name: "Sent", path: "/Sent", specialUse: ["sent"], accountId: "account1" };
const CLIENTS = { id: "account1://Clients", name: "Clients", path: "/Clients", specialUse: [], accountId: "account1" };
const DRAFTS = { id: "account1://Drafts", name: "Drafts", path: "/Drafts", specialUse: ["drafts"], accountId: "account1" };
const OUTBOX = { id: "local://Outbox", name: "Outbox", path: "/Outbox", specialUse: ["outbox"], accountId: "local" };
const WORK_SENT = { id: "account2://Sent", name: "Sent", path: "/Sent", specialUse: ["sent"], accountId: "account2" };

const ANNA = "Anna Weber <anna.weber@example.com>";
const LUCIA = "Lucía Fernández <lucia.fernandez@example.com>";
const ME = "Me <me@example.com>";
const TAB = { id: 5, type: "mail", windowId: 1 };

let nextId = 100;

/** An email you sent. */
function sentEmail(messageId, { subject = "Photos for the brochure", folder = SENT, author = ME, to = [ANNA], cc = [], at = MON_7 } = {}) {
  return {
    id: nextId++,
    headerMessageId: messageId,
    folder,
    author,
    subject,
    date: new Date(at),
    recipients: to,
    ccList: cc,
    bccList: [],
    tags: [],
    headers: { from: [author], subject: [subject], "message-id": [`<${messageId}>`] },
  };
}

/** An email someone sends you. */
function email({ from = ANNA, subject = "Re: Photos for the brochure", folder = INBOX, at = WED_10 - 3600000, refs = [], headers = {}, junk = false } = {}) {
  const id = nextId++;
  const all = {
    from: [from],
    to: [ME],
    subject: [subject],
    "message-id": [`<m${id}@example.com>`],
    "content-type": ["text/plain; charset=UTF-8"],
    "return-path": [`<${/<([^>]+)>/.exec(from)?.[1] ?? from}>`],
  };
  if (refs.length) {
    all["in-reply-to"] = [`<${refs[refs.length - 1]}>`];
    all.references = [refs.map(r => `<${r}>`).join(" ")];
  }
  for (const [name, value] of Object.entries(headers)) {
    all[name.toLowerCase()] = [].concat(value);
  }
  return { id, headerMessageId: `m${id}@example.com`, folder, author: from, subject, date: new Date(at), junk, tags: [], recipients: [ME], headers: all };
}

/** The same email in another folder, as when a server rule moves it. */
const copyOf = (message, folder) => ({ ...structuredClone(message), id: nextId++, folder });

async function newMail(bg, folder, ...messages) {
  for (const message of messages) {
    if (!bg.store.messages.includes(message)) {
      bg.store.add(message);
    }
  }
  await bg.messenger.messages.onNewMailReceived.fire(folder, bg.store.listOf(...messages.map(m => m.id)));
}

const stored = async (bg, id) => (await bg.messenger.storage.local.get(`r:${id}`))[`r:${id}`];
const active = async bg => (await bg.send({ type: "list" })).reminders;
const alarm = (bg, name) => bg.messenger.alarms.onAlarm.fire({ name, scheduledTime: bg.clock.now });
const rightClick = (bg, ...ids) => bg.messenger.menus.onShown.fire({ contexts: ["message_list"], menuIds: [], selectedMessages: bg.store.listOf(...ids) }, TAB);
const clickItem = (bg, ...ids) => bg.messenger.menus.onClicked.fire({ menuItemId: "remind-sent", selectedMessages: bg.store.listOf(...ids) }, TAB);

(async () => {
  // ---------------------------------------------------------------------------
  // The Remind button above an email: only for emails you sent
  {
    const mine = sentEmail("s1@example.com");
    const theirs = email({ subject: "Hello" });
    const draft = sentEmail("d1@example.com", { folder: DRAFTS });
    const waiting = sentEmail("o1@example.com", { folder: OUTBOX });
    const oldAddress = sentEmail("s2@example.com", { author: "Me <old.me@example.com>" });
    const filed = sentEmail("s3@example.com", { folder: CLIENTS });
    const bg = loadBackground({ now: WED_10, mail: [mine, theirs, draft, waiting, oldAddress, filed], tabs: [TAB] });
    check("the Remind button above emails starts off", bg.display.all.enabled === false);

    await bg.showEmails(5, mine.id);
    check("it's on above an email you sent", bg.button(5).enabled === true);
    check("...and just says Remind", bg.button(5).label === "Remind" && bg.button(5).title === "Remind me if nobody replies");

    await bg.showEmails(5, theirs.id);
    check("it's on above an email someone sent you too", bg.button(5).enabled === true);
    check("...for a reminder about it", bg.button(5).title === "Remind me about this email" && bg.button(5).label === "Remind");

    await bg.showEmails(5, draft.id);
    check("it's off for a draft", bg.button(5).enabled === false);
    check("...and its tooltip says why", bg.button(5).title === "Drafts and emails waiting to go out can't have reminders");
    await bg.showEmails(5, waiting.id);
    check("it's off for an email still in the Outbox", bg.button(5).enabled === false);
    await bg.showEmails(5, oldAddress.id);
    check("it's on for an email in Sent from an address that's no longer an identity", bg.button(5).enabled === true);
    await bg.showEmails(5, filed.id);
    check("it's on for an email you sent that was moved to another folder", bg.button(5).enabled === true);
    await bg.showEmails(5, mine.id, filed.id);
    check("it's off when several emails are shown", bg.button(5).enabled === false);
    await bg.showEmails(5);
    check("it's off when no email is shown", bg.button(5).enabled === false);
  }

  // ---------------------------------------------------------------------------
  // Setting a reminder from the button, changing it, and removing it
  {
    const mine = sentEmail("s1@example.com");
    const bg = loadBackground({ now: WED_10, mail: [mine], tabs: [TAB] });
    await bg.showEmails(5, mine.id);

    const state = await bg.send({ type: "emailState", tabId: 5 });
    check("the popup gets the email shown in the tab", state.emails.length === 1 && state.emails[0].id === mine.id);
    const [shown] = state.emails;
    check("...with its subject and when it was sent", shown.subject === "Photos for the brochure" && shown.sentAt === MON_7);
    check("...and who it went to", shown.to.length === 1 && shown.to[0].name === "Anna Weber" && shown.to[0].email === "anna.weber@example.com");
    check("...and no reminder yet", shown.reminder === null);
    check("...and the settings", state.settings.dateFormat === "d-mon" && Array.isArray(state.settings.choices));

    const result = await bg.send({
      type: "setSent",
      messageIds: [mine.id],
      choice: { n: 3, u: "d" },
      note: "  Waiting for the photos ",
      earlierReplies: { [mine.id]: [] },
    });
    check("setting a reminder works", result.ok === true);
    let [r] = await active(bg);
    check("it counts from now, not from when the email was sent", r.dueAt === MON_14_9);
    check("it keeps when the email was sent", r.sentAt === MON_7);
    check("it's marked as set on a sent email", r.mode === "sent" && r.createdAt === WED_10 && r.status === "waiting");
    check("it knows the email's folder and Message-ID", r.copyFolderId === SENT.id && r.messageId === "s1@example.com");
    check("it knows the identity the email came from", r.identityId === "id1");
    check(`…and the address it went out from (${JSON.stringify(r.from)})`, r.from?.name === "Me" && r.from.email === "me@example.com");
    check("it has the recipients", r.to[0].email === "anna.weber@example.com");
    check("it has the note", r.note === "Waiting for the photos");
    check("no replies were there", Array.isArray(r.earlierReplies) && r.earlierReplies.length === 0);
    check("the button shows the day", bg.button(5).label === "Remind · Mon 14");
    check("...and the time in its tooltip", bg.button(5).title === "Reminds you Mon 14 Dec, 09:00 if nobody has replied");
    check("the next alarm is set for it", bg.alarms["next-due"]?.when === MON_14_9);

    const again = await bg.send({ type: "emailState", tabId: 5 });
    check("the popup shows the reminder when opened again", again.emails[0].reminder?.id === r.id);

    await bg.send({ type: "noteSent", id: r.id, note: "  Photos and the invoice  " });
    check("the note is saved as you type", (await stored(bg, r.id)).note === "Photos and the invoice");
    check("an unknown reminder's note isn't saved", (await bg.send({ type: "noteSent", id: "nope", note: "x" })).ok === false);

    const friday = local(2026, 12, 11, 15, 30);
    await bg.send({ type: "setSent", messageIds: [mine.id], choice: { at: friday }, note: "Photos and the invoice" });
    let list = await active(bg);
    check("changing the reminder keeps one reminder", list.length === 1 && list[0].id === r.id);
    check("...with the new time", list[0].dueAt === friday && list[0].choice.at === friday);
    check("the button follows", bg.button(5).label === "Remind · Fri 11");

    const past = await bg.send({ type: "setSent", messageIds: [mine.id], choice: { at: WED_10 - 60000 } });
    check("a time that has passed is refused", past.ok === false && past.past === true);
    check("...and changes nothing", (await stored(bg, r.id)).dueAt === friday);
    check("a choice that isn't one is refused", (await bg.send({ type: "setSent", messageIds: [mine.id], choice: { n: -1, u: "x" } })).ok === false);

    bg.clock.now = friday + 1000;
    await alarm(bg, "next-due");
    r = await stored(bg, r.id);
    check("it becomes due when nobody replies", r.status === "due" && r.reason === "time");
    check("the button says it's due", bg.button(5).label === "Remind · due" && bg.button(5).title === "Nobody has replied yet: this reminder is due");
    check("your email gets the No reply tag", mine.tags.includes("rr_noreply"));
    const due = await bg.send({ type: "emailState", tabId: 5 });
    check("the popup shows it as due", due.emails[0].reminder?.status === "due");

    await bg.send({ type: "setSent", messageIds: [mine.id], choice: { n: 1, u: "d" } });
    r = await stored(bg, r.id);
    check("setting it again makes it wait again", r.status === "waiting" && r.dueSince === null && r.reason === null);
    check("...counted from now", r.dueAt === MON_14_9);
    check("...keeping the note when none is given", r.note === "Photos and the invoice");
    check("...and the No reply tag comes off", !mine.tags.includes("rr_noreply"));
    check("the button shows the new day", bg.button(5).label === "Remind · Mon 14");

    await bg.send({ type: "clearSent", ids: [r.id] });
    check("Don't remind me removes it", (await active(bg)).length === 0 && !(await stored(bg, r.id)));
    check("the button is back to plain Remind", bg.button(5).label === "Remind" && bg.button(5).enabled === true);
    check("no alarm is left", !("next-due" in bg.alarms));
    check("removing nothing is fine", (await bg.send({ type: "clearSent", ids: ["gone"] })).ok === true);

    // Thunderbird restarts while the email is shown: the button is set again.
    await bg.send({ type: "setSent", messageIds: [mine.id], choice: { n: 3, u: "d" } });
    bg.display.tabs = {};
    await bg.messenger.runtime.onStartup.fire();
    check("after a restart the button shows the day again", bg.button(5).enabled === true && bg.button(5).label === "Remind · Wed 16");
  }

  // ---------------------------------------------------------------------------
  // Thunderbird never answers changes to the button while the email's header
  // is hidden (several emails selected): nothing waits for that answer
  {
    const a = sentEmail("h1@example.com");
    const b = sentEmail("h2@example.com", { subject: "Invoice 2026-118" });
    const bg = loadBackground({ now: WED_10, mail: [a, b], tabs: [TAB], headerHidden: true });
    const within = (promise, ms = 2000) => Promise.race([promise.then(() => true), new Promise(resolve => setTimeout(resolve, ms, false))]);
    check("showing several emails doesn't hang", await within(bg.showEmails(5, a.id, b.id)));
    check("...and the button is off", bg.button(5).enabled === false);
    check("setting reminders while the header is hidden answers", await within(bg.send({ type: "setSent", messageIds: [a.id, b.id], choice: { n: 3, u: "d" } })));
    const reply = email({ refs: ["h1@example.com"], at: WED_10 + 60000 });
    bg.clock.now = WED_10 + 120000;
    check("new mail is still checked afterwards", await within(newMail(bg, INBOX, reply)));
    check("...and the reply ends its reminder", (await active(bg)).filter(r => r.status === "waiting").length === 1);
    bg.header.hidden = false;
    await bg.showEmails(5, b.id);
    check("once one email is shown again, its button shows its reminder", bg.button(5).enabled === true && bg.button(5).label === "Remind · Mon 14");
  }

  // ---------------------------------------------------------------------------
  // Emails that aren't yours, and the identity an email came from
  {
    const theirs = email({ subject: "Hello" });
    const work = sentEmail("w1@example.com", { folder: WORK_SENT });
    const identities = [
      { id: "id1", accountId: "account1", email: "me@example.com", name: "Me" },
      { id: "id7", accountId: "account2", email: "me@example.com", name: "Me at work" },
    ];
    const bg = loadBackground({ now: WED_10, mail: [theirs, work], identities });
    const refused = await bg.send({ type: "setSent", messageIds: [theirs.id], choice: { n: 3, u: "d" } });
    check("no reminder on an email someone sent you", refused.ok === false && (await active(bg)).length === 0);
    const state = await bg.send({ type: "emailState", messageIds: [work.id, theirs.id, 99999] });
    check("the popup gets emails of the first one's kind, and none that are gone", state.emails.length === 1 && state.emails[0].id === work.id && state.emails[0].kind === "sent");
    const received = await bg.send({ type: "emailState", messageIds: [theirs.id, work.id] });
    check("...emails you received, when that's the first", received.emails.length === 1 && received.emails[0].kind === "received");
    await bg.send({ type: "setSent", messageIds: [work.id], choice: { n: 3, u: "d" } });
    check("the identity is the one of the email's account", (await active(bg))[0].identityId === "id7");
  }

  // ---------------------------------------------------------------------------
  // Replies that are already there
  {
    const SUBJECT = "Meeting notes, Dec 3";
    const mine = sentEmail("notes@example.com", { subject: SUBJECT, to: [LUCIA], at: local(2026, 12, 3, 18, 5) });
    const first = email({ from: LUCIA, subject: `Re: ${SUBJECT}`, refs: ["notes@example.com"], at: local(2026, 12, 4, 9) });
    const second = email({ from: LUCIA, subject: `Re: ${SUBJECT}`, folder: CLIENTS, refs: ["notes@example.com"], at: local(2026, 12, 8, 11) });
    const automatic = email({ from: ANNA, subject: `Automatic reply: ${SUBJECT}`, refs: ["notes@example.com"], headers: { "auto-submitted": "auto-replied" } });
    const yours = email({ from: ME, subject: `Re: ${SUBJECT}`, refs: ["notes@example.com"] });
    const junk = email({ from: LUCIA, subject: `Re: ${SUBJECT}`, refs: ["notes@example.com"], junk: true });
    const otherThread = email({ from: LUCIA, subject: `Re: ${SUBJECT}`, refs: ["other@example.com"] });
    const bg = loadBackground({ now: WED_10, mail: [mine, first, second, automatic, yours, junk, otherThread] });

    const { results } = await bg.send({ type: "repliedCheck", messageIds: [mine.id] });
    const found = results[mine.id];
    check("the check finds the replies that are there, in any folder", found.replies.length === 2);
    check("...by their Message-IDs", found.replies.includes(first.headerMessageId) && found.replies.includes(second.headerMessageId));
    check("...and says who replied last, and when", found.latest.name === "Lucía Fernández" && found.latest.at === local(2026, 12, 8, 11));
    check("automatic replies, your own emails, junk and other conversations don't count", !found.replies.some(id => [automatic, yours, junk, otherThread].some(m => m.headerMessageId === id)));
    const none = sentEmail("quiet@example.com", { subject: "Nothing yet" });
    bg.store.add(none);
    const quiet = (await bg.send({ type: "repliedCheck", messageIds: [none.id] })).results[none.id];
    check("an email without replies has none", quiet.replies.length === 0 && quiet.latest === null);

    await bg.send({ type: "setSent", messageIds: [mine.id], choice: { n: 3, u: "d" }, earlierReplies: { [mine.id]: found.replies } });
    let [r] = await active(bg);
    check("the replies that were there are kept with the reminder", r.earlierReplies.length === 2);

    await newMail(bg, CLIENTS, copyOf(first, CLIENTS));
    check("one of those replies moved by a server rule doesn't end it", (await stored(bg, r.id)).status === "waiting");

    bg.clock.now = MON_14_9 + 1000;
    await alarm(bg, "next-due");
    r = await stored(bg, r.id);
    check("it becomes due even though those replies are there", r.status === "due");

    const third = email({ from: LUCIA, subject: `Re: ${SUBJECT}`, refs: ["notes@example.com", second.headerMessageId], at: MON_14_9 + 2000 });
    bg.clock.now = MON_14_9 + 3000;
    await newMail(bg, INBOX, third);
    r = await stored(bg, r.id);
    check("a new reply ends it", r.status === "replied" && r.replyFrom.email === "lucia.fernandez@example.com");
  }

  // ---------------------------------------------------------------------------
  // When the check for replies didn't get to finish: replies dated before the
  // reminder count as already there
  {
    const mine = sentEmail("s1@example.com");
    const before = email({ refs: ["s1@example.com"], at: WED_10 - 3600000 });
    const bg = loadBackground({ now: WED_10, mail: [mine, before] });
    await bg.send({ type: "setSent", messageIds: [mine.id], choice: { n: 3, u: "d" } });
    let [r] = await active(bg);
    check("without the check, the reminder says so", r.earlierReplies === null);
    await newMail(bg, CLIENTS, copyOf(before, CLIENTS));
    check("a reply from before the reminder doesn't end it", (await stored(bg, r.id)).status === "waiting");
    bg.clock.now = MON_14_9 + 1000;
    await alarm(bg, "next-due");
    check("...not even in the last search before it's due", (await stored(bg, r.id)).status === "due");
    const after = email({ refs: ["s1@example.com"], at: MON_14_9 + 2000 });
    bg.clock.now = MON_14_9 + 3000;
    await newMail(bg, INBOX, after);
    r = await stored(bg, r.id);
    check("a reply from after it does", r.status === "replied");
  }

  // ---------------------------------------------------------------------------
  // Reminders set while writing aren't affected: any reply ends them
  {
    const sent = sentEmail("c1@example.com", { at: WED_10 });
    const bg = loadBackground({ now: WED_10, mail: [sent] });
    await bg.send({ type: "setChoice", tabId: 7, choice: { n: 3, u: "d" } });
    await bg.messenger.compose.onAfterSend.fire(
      { id: 7 },
      { mode: "sendNow", headerMessageId: "c1@example.com", details: { identityId: "id1", subject: sent.subject, to: [ANNA] }, messages: [sent] }
    );
    const [r] = await active(bg);
    // A reply whose clock is behind: dated before your email went out.
    await newMail(bg, INBOX, email({ refs: ["c1@example.com"], at: WED_10 - 600000 }));
    check("a reply ends a reminder set while writing, whatever its date", (await stored(bg, r.id)).status === "replied");
  }

  // ---------------------------------------------------------------------------
  // The right-click item and its window, and several emails at once
  {
    const a = sentEmail("a@example.com", { subject: "Invoice 2026-118" });
    const b = sentEmail("b@example.com", { subject: "Quote request: print run" });
    const c = sentEmail("c@example.com", { subject: "Offer for the new website", folder: CLIENTS });
    const theirs = email({ subject: "Hello" });
    const bg = loadBackground({ now: WED_10, mail: [a, b, c, theirs], tabs: [TAB] });
    await bg.messenger.runtime.onInstalled.fire({ reason: "install" });
    const item = () => bg.menu.items.get("remind-sent");
    check("installing adds the right-click item", item()?.title === "Remind me if no reply…" && item().contexts.join() === "message_list");
    check("...hidden until you right-click emails you sent", item().visible === false);

    await rightClick(bg, a.id, b.id, c.id);
    check("it shows when you right-click emails you sent", item().visible === true && bg.menu.refreshes === 1);
    check("...and the add-on doesn't keep the selection open", bg.store.openLists() === 0);
    await bg.messenger.menus.onHidden.fire();
    check("it's hidden again when the menu closes", item().visible === false);
    await rightClick(bg, a.id, theirs.id);
    check("it doesn't show for a mix of yours and others'", item().visible === false);
    await rightClick(bg, theirs.id);
    check(`for an email someone sent you: ${item().title}`, item().visible === true && item().title === "Remind me about this email…");
    await rightClick(bg, a.id);
    check("...and for yours again: Remind me if no reply…", item().visible === true && item().title === "Remind me if no reply…");
    const refreshes = bg.menu.refreshes;
    await bg.messenger.menus.onShown.fire({ contexts: ["folder_pane"], menuIds: [] }, TAB);
    check("other menus are left alone", bg.menu.refreshes === refreshes);

    await clickItem(bg, a.id, b.id, c.id, theirs.id);
    const [win] = bg.createdWindows;
    check("clicking it opens a small window", win?.type === "popup" && win.allowScriptsToClose === true);
    check("...for your emails only", win.url === `moz-extension://email-reminder/display/popup.html?ids=${a.id},${b.id},${c.id}&total=3`);
    check("...centred on the main window", win.width === 380 && win.left === 100 + (1200 - 380) / 2 && win.top === 50 + 120);
    await clickItem(bg, a.id);
    check("one such window at a time", bg.removedWindows.join() === String(win.id) && bg.createdWindows.length === 2);

    await bg.send({ type: "setSent", messageIds: [a.id, b.id, c.id], choice: { n: 1, u: "w" }, note: "Chase all three" });
    let list = await active(bg);
    check("one reminder for each email", list.length === 3);
    check("...each due in a week", list.every(r => r.dueAt === WED_16_9));
    check("...with the note", list.every(r => r.note === "Chase all three"));
    check("...in each email's own folder", list.find(r => r.messageId === "c@example.com").copyFolderId === CLIENTS.id);
    check("...with no check for replies passed on", list.every(r => r.earlierReplies === null));

    await bg.send({ type: "setSent", messageIds: [a.id, b.id], choice: { n: 2, u: "d" } });
    list = await active(bg);
    check("changing some of them without a note keeps their notes", list.every(r => r.note === "Chase all three"));
    check("...and changes only those", list.filter(r => r.dueAt === WED_16_9).length === 1);

    const state = await bg.send({ type: "emailState", messageIds: [a.id, b.id, c.id] });
    check("the popup sees their reminders", state.emails.every(e => e.reminder));
    await bg.send({ type: "clearSent", ids: state.emails.slice(0, 2).map(e => e.reminder.id) });
    check("Don't remind me removes the reminders of the emails in the popup", (await active(bg)).length === 1);

    const many = [];
    for (let i = 0; i < 101; i++) {
      many.push(bg.store.add(sentEmail(`many${i}@example.com`)));
    }
    await clickItem(bg, ...many.map(m => m.id));
    const last = bg.createdWindows[bg.createdWindows.length - 1];
    const url = new URL(last.url);
    check("a right-click on more than 100 emails takes the first 100", url.searchParams.get("ids").split(",").length === 100);
    check("...and says how many there were", url.searchParams.get("total") === "101");
  }

  console.log(`all ${n} checks passed`);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
