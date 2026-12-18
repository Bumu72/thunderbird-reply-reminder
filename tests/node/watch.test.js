// The background script watching your mail, with a fake Thunderbird: replies
// clear reminders (in any folder), automatic replies, receipts and junk don't,
// bounces and due times make reminders due, with the "No reply" tag, the count
// on the Reminders button and the notification.
process.env.TZ = "Europe/Berlin";
const assert = require("assert");
const { loadBackground } = require("./fake-thunderbird");

let n = 0;
const check = (name, cond) => {
  assert.ok(cond, name);
  n++;
};
const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0, 0).getTime();
const WED_10 = local(2026, 12, 9, 10);
const MON_9 = local(2026, 12, 14, 9); // "In 3 days" from Wednesday, working days

const INBOX = { id: "account1://INBOX", name: "Inbox", path: "/INBOX", specialUse: ["inbox"] };
const SENT = { id: "account1://Sent", name: "Sent", path: "/Sent", specialUse: ["sent"] };
const CLIENTS = { id: "account1://Clients", name: "Clients", path: "/Clients", specialUse: [] };
const ARCHIVE = { id: "account1://Archive", name: "Archive", path: "/Archive", specialUse: ["archives"] };
const JUNK = { id: "account1://Junk", name: "Junk", path: "/Junk", specialUse: ["junk"] };
const OUTBOX = { id: "local://Outbox", name: "Outbox", path: "/Outbox", specialUse: ["outbox"] };
const TRASH = { id: "account1://Trash", name: "Trash", path: "/Trash", specialUse: ["trash"] };
const DRAFTS = { id: "account1://Drafts", name: "Drafts", path: "/Drafts", specialUse: ["drafts"] };

const SUBJECT = "Offer for the spring catalogue";
const ANNA = "Anna Weber <anna.weber@example.com>";
const SOFIA = '"Marin, Sofia" <sofia.marin@example.com>';

let nextId = 100;

/** Your sent copy of an email. */
function sentCopy(messageId, { subject = SUBJECT, folder = SENT, to = [ANNA], cc = [SOFIA] } = {}) {
  return {
    id: nextId++,
    headerMessageId: messageId,
    folder,
    author: "Me <me@example.com>",
    subject,
    date: new Date(WED_10),
    recipients: to,
    ccList: cc,
    bccList: [],
    tags: [],
    headers: { from: ["Me <me@example.com>"], subject: [subject], "message-id": [`<${messageId}>`] },
  };
}

/** An email someone sends you. */
function email({ from = ANNA, subject = `Re: ${SUBJECT}`, folder = INBOX, at = WED_10 + 3600000, refs = [], headers = {}, raw, junk = false } = {}) {
  const id = nextId++;
  const all = {
    from: [from],
    to: ["Me <me@example.com>"],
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
  return { id, headerMessageId: `m${id}@example.com`, folder, author: from, subject, date: new Date(at), junk, tags: [], recipients: ["Me <me@example.com>"], headers: all, raw };
}

/** Sends an email with a reminder, as in step 1. Returns the reminder. */
async function sendWithReminder(bg, { messageId = "abc123@example.com", choice = { n: 3, u: "d" }, copy, subject = SUBJECT, tab = 7, mode = "sendNow" } = {}) {
  const sent = copy ?? sentCopy(messageId, { subject });
  if (!copy) {
    bg.store.add(sent);
  }
  await bg.send({ type: "setChoice", tabId: tab, choice });
  await bg.messenger.compose.onAfterSend.fire(
    { id: tab },
    {
      mode,
      headerMessageId: mode === "sendNow" ? messageId : undefined,
      details: { identityId: "id1", subject, to: [ANNA], cc: [SOFIA], bcc: [] },
      messages: [{ ...sent, folder: sent.folder }],
    }
  );
  const all = await bg.send({ type: "list" });
  return all.reminders.find(r => r.messageId === messageId);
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
const active = async bg => (await bg.send({ type: "list" })).reminders;
const alarm = (bg, name) => bg.messenger.alarms.onAlarm.fire({ name, scheduledTime: bg.clock.now });

function dsn(messageId, action = "failed", who = "anna.weber@example.com") {
  const raw = [
    "Return-Path: <>",
    "From: Mail Delivery System <MAILER-DAEMON@mx.example.com>",
    "Subject: Undelivered Mail Returned to Sender",
    'Content-Type: multipart/report; report-type=delivery-status; boundary="b"',
    "",
    "--b",
    "Content-Type: message/delivery-status",
    "",
    "Reporting-MTA: dns; mx.example.com",
    "",
    `Final-Recipient: rfc822; ${who}`,
    `Action: ${action}`,
    action === "failed" ? "Status: 5.1.1" : "Status: 4.4.1",
    "",
    "--b",
    "Content-Type: text/rfc822-headers",
    "",
    `Message-ID: <${messageId}>`,
    `Subject: ${SUBJECT}`,
    "",
    "--b--",
    "",
  ].join("\r\n");
  return email({
    from: "Mail Delivery System <MAILER-DAEMON@mx.example.com>",
    subject: "Undelivered Mail Returned to Sender",
    headers: { "content-type": 'multipart/report; report-type=delivery-status; boundary="b"', "return-path": "<>" },
    raw,
  });
}

(async () => {
  // ---------------------------------------------------------------------------
  // Sending sets the next alarm; new mail is watched in all folders
  {
    const bg = loadBackground({ now: WED_10 });
    check("new mail is watched in all folders", bg.messenger.messages.onNewMailReceived.extraArgs[0]?.[0] === true);
    const reminder = await sendWithReminder(bg);
    check("the reminder is waiting", reminder?.status === "waiting" && reminder.dueAt === MON_9);
    check("the folder of your copy is remembered", reminder.copyFolderId === SENT.id);
    check("an alarm for when it's due", bg.alarms["next-due"]?.when === MON_9);
    check("nothing due: no count", !bg.badge.text);
    check("no tag made while nothing is due", bg.tagList.length === 0);
  }

  // ---------------------------------------------------------------------------
  // A reply, filtered by the server into another folder
  {
    const bg = loadBackground({ now: WED_10 });
    const reminder = await sendWithReminder(bg);
    await newMail(bg, CLIENTS, email({ folder: CLIENTS, refs: ["older@example.com", "abc123@example.com"] }));
    const after = await stored(bg, reminder.id);
    check(`a reply in another folder clears it (${after.status})`, after.status === "replied");
    check("who replied is kept", after.replyFrom?.email === "anna.weber@example.com" && after.replyFrom.name === "Anna Weber");
    check("when they replied", after.repliedAt === WED_10 + 3600000);
    check("gone from the list", (await active(bg)).length === 0);
    check("no alarm left", !("next-due" in bg.alarms));
    check("no notification for a reply", bg.notifications.length === 0);
  }

  // A reply on the second page of new mail, after two other emails
  {
    const bg = loadBackground({ now: WED_10 });
    const reminder = await sendWithReminder(bg);
    await newMail(
      bg,
      INBOX,
      email({ from: "News <news@example.org>", subject: "Weekly news" }),
      email({ from: "Giulia Conti <giulia.conti@example.com>", subject: "Lunch?" }),
      email({ refs: ["abc123@example.com"] })
    );
    check("a reply on the second page is found", (await stored(bg, reminder.id)).status === "replied");
  }

  // ---------------------------------------------------------------------------
  // What doesn't count
  {
    const bg = loadBackground({ now: WED_10 });
    const reminder = await sendWithReminder(bg);
    const id = reminder.id;

    await newMail(bg, JUNK, email({ folder: JUNK, refs: ["abc123@example.com"] }));
    check("a reply in Junk doesn't count", (await stored(bg, id)).status === "waiting");
    await newMail(bg, INBOX, email({ refs: ["abc123@example.com"], junk: true }));
    check("an email marked as junk doesn't count", (await stored(bg, id)).status === "waiting");
    await newMail(bg, INBOX, email({ from: "Me <ME@example.com>", refs: ["abc123@example.com"] }));
    check("your own email in the conversation doesn't count", (await stored(bg, id)).status === "waiting");
    await newMail(bg, SENT, email({ folder: SENT, refs: ["abc123@example.com"] }));
    check("nothing in Sent counts", (await stored(bg, id)).status === "waiting");

    await newMail(
      bg,
      INBOX,
      email({
        subject: `Read: ${SUBJECT}`,
        refs: ["abc123@example.com"],
        headers: { "content-type": 'multipart/report; report-type=disposition-notification; boundary="r"' },
      })
    );
    let r = await stored(bg, id);
    check("a read receipt doesn't count, and isn't noted", r.status === "waiting" && !r.autoReply);

    await newMail(
      bg,
      INBOX,
      email({ subject: `Automatic reply: ${SUBJECT}`, refs: ["abc123@example.com"], headers: { "auto-submitted": "auto-replied" } })
    );
    r = await stored(bg, id);
    check("an out-of-office reply doesn't count…", r.status === "waiting");
    check("…but it's noted", r.autoReply?.email === "anna.weber@example.com");
    check("…and makes no 'wrote separately' note", !r.separately);

    await newMail(bg, INBOX, email({ subject: `Risposta automatica: ${SUBJECT}`, refs: ["abc123@example.com"] }));
    check("an Italian out-of-office by its subject doesn't count", (await stored(bg, id)).status === "waiting");

    await newMail(bg, INBOX, dsn("abc123@example.com", "delayed"));
    r = await stored(bg, id);
    check("a delay warning doesn't count", r.status === "waiting" && !r.bounced);

    await newMail(bg, INBOX, email({ from: "Giulia Conti <giulia.conti@example.com>", subject: "Hello", refs: ["other@example.com"] }));
    r = await stored(bg, id);
    check("someone else's email about something else is ignored", r.status === "waiting" && !r.separately);

    // An email that can't be read (deleted in the meantime) is skipped.
    const gone = email({ refs: ["abc123@example.com"] });
    bg.store.add(gone);
    const list = bg.store.listOf(gone.id);
    bg.store.remove(gone.id);
    await bg.messenger.messages.onNewMailReceived.fire(INBOX, list);
    check("an email that's gone is skipped", (await stored(bg, id)).status === "waiting");
  }

  // ---------------------------------------------------------------------------
  // A recipient writes separately
  {
    const bg = loadBackground({ now: WED_10 });
    const reminder = await sendWithReminder(bg);
    const sofia = email({ from: "Sofia Marin <Sofia.Marin@example.com>", subject: "New phone number", at: WED_10 + 7200000 });
    await newMail(bg, INBOX, sofia);
    const r = await stored(bg, reminder.id);
    check("a recipient's separate email doesn't clear it", r.status === "waiting");
    check(
      `…and is noted (${JSON.stringify(r.separately)})`,
      r.separately?.email === "Sofia.Marin@example.com" && r.separately.name === "Sofia Marin" && r.separately.subject === "New phone number" && r.separately.at === WED_10 + 7200000
    );
    await newMail(bg, INBOX, email({ subject: "Out of office", headers: { "auto-submitted": "auto-generated" } }));
    check("a recipient's automatic email isn't noted", (await stored(bg, reminder.id)).separately.email === "Sofia.Marin@example.com");
    await newMail(bg, INBOX, email({ subject: "Re: Lunch on Friday", refs: ["lunch@example.com"], at: WED_10 + 9000000 }));
    check("a recipient's reply in another conversation isn't noted", (await stored(bg, reminder.id)).separately.email === "Sofia.Marin@example.com");

    // Open this email.
    check(`…with which email it was (${JSON.stringify(r.separately)})`, r.separately.messageId === sofia.headerMessageId && r.separately.folderId === INBOX.id);
    let opened = await bg.send({ type: "openSeparate", id: reminder.id });
    check(`Open this email: opens it (${JSON.stringify(bg.opened.at(-1))})`, opened.ok && bg.opened.at(-1)?.messageId === sofia.id);
    const note = async separately => bg.messenger.storage.local.set({ [`r:${reminder.id}`]: { ...(await stored(bg, reminder.id)), separately } });
    await note({ name: "Sofia Marin", email: "Sofia.Marin@example.com", at: WED_10 + 7200000, subject: "New phone number" });
    const before = bg.opened.length;
    opened = await bg.send({ type: "openSeparate", id: reminder.id });
    check("…a note from before 0.5.2, without its Message-ID: found by sender and time", opened.ok && bg.opened.length === before + 1 && bg.opened.at(-1)?.messageId === sofia.id);
    await note({ name: "Sofia Marin", email: "Sofia.Marin@example.com", at: WED_10 - 86400000, subject: "Gone" });
    opened = await bg.send({ type: "openSeparate", id: reminder.id });
    check(`…and one that's gone: says so (${JSON.stringify(opened)})`, !opened.ok && opened.reason === "missing");
    opened = await bg.send({ type: "openSeparate", id: "nobody" });
    check("…or an unknown reminder", !opened.ok && opened.reason === "missing");
  }

  // ---------------------------------------------------------------------------
  // A bounce makes the reminder due right away, with the tag and the count
  {
    const bg = loadBackground({ now: WED_10 });
    const reminder = await sendWithReminder(bg);
    const copy = bg.store.messages.find(m => m.headerMessageId === "abc123@example.com");
    await newMail(bg, INBOX, dsn("abc123@example.com"));
    const r = await stored(bg, reminder.id);
    check(`a bounce makes it due (${r.status})`, r.status === "due" && r.reason === "bounced");
    check("for whom it bounced", r.bounced?.recipients.join() === "anna.weber@example.com");
    check("due since now", r.dueSince === WED_10);
    check(`the count shows 1 (${bg.badge.text})`, bg.badge.text === "1" && bg.badge.color === "#B45309" && bg.badge.textColor === "#FFFFFF");
    check(`the button says so: ${bg.badge.title}`, bg.badge.title === "Emails waiting for a reply · 1 due");
    check("the No reply tag is made", bg.tagList.some(t => t.key === "rr_noreply" && t.tag === "No reply"));
    check(`…and put on your copy (${copy.tags})`, copy.tags.join() === "rr_noreply");
    check("the reminder knows its copy is tagged", r.tagged === true);
    check("no notification unless turned on", bg.notifications.length === 0);
    check("no alarm needed any more", !("next-due" in bg.alarms));

    // A reply after all: the tag goes, the count too.
    await newMail(bg, INBOX, email({ refs: ["abc123@example.com"], at: WED_10 + 7200000 }));
    check("a reply after it became due clears it", (await stored(bg, reminder.id)).status === "replied");
    check(`…takes the tag off (${copy.tags})`, copy.tags.length === 0);
    check("…and the count", bg.badge.text === "" && bg.badge.title === null);
  }

  // A bounce about another email is ignored; with "remind right away" off, it's only noted
  {
    const bg = loadBackground({ now: WED_10, settings: { dateFormat: "d-mon", timeFormat: "24h", bounceDue: false } });
    const reminder = await sendWithReminder(bg);
    await newMail(bg, INBOX, dsn("someone-else@example.com"));
    check("a bounce of another email is ignored", !(await stored(bg, reminder.id)).bounced);
    await newMail(bg, INBOX, dsn("abc123@example.com"));
    const r = await stored(bg, reminder.id);
    check("with 'remind right away' off, it keeps waiting…", r.status === "waiting");
    check("…with the bounce noted", r.bounced?.recipients.join() === "anna.weber@example.com");
    check("…and no count", !bg.badge.text);
  }

  // ---------------------------------------------------------------------------
  // Due by time: the last search, the tag, the count
  {
    const bg = loadBackground({ now: WED_10 });
    const reminder = await sendWithReminder(bg);
    const copy = bg.store.messages.find(m => m.headerMessageId === "abc123@example.com");
    bg.clock.now = MON_9 - 60000;
    await alarm(bg, "next-due");
    check("not yet due a minute before", (await stored(bg, reminder.id)).status === "waiting");
    bg.clock.now = MON_9 + 1000;
    bg.store.queries.length = 0;
    await alarm(bg, "next-due");
    const r = await stored(bg, reminder.id);
    check(`due on time (${r.status})`, r.status === "due" && r.reason === "time" && r.dueSince === MON_9);
    const lastSearch = bg.store.queries.find(q => "subject" in q);
    check(`a last search for a reply first (${JSON.stringify(lastSearch)})`, lastSearch?.subject === SUBJECT);
    check("…without fromMe, which breaks searches in Thunderbird 153", !("fromMe" in lastSearch));
    check("…from a day before it was sent", new Date(lastSearch.fromDate).getTime() === WED_10 - 86400000);
    check("the tag is on your copy", copy.tags.join() === "rr_noreply");
    check("your copy was found in its folder first", bg.store.queries.some(q => q.headerMessageId === "abc123@example.com" && q.folderId === SENT.id));
    check("the count shows 1", bg.badge.text === "1");
    check("no message lists left open", bg.store.openLists() === 0);
    check("the Reminders list shows it due", (await active(bg))[0]?.status === "due");
  }

  // The last search finds a reply that wasn't new mail (read on your phone first)
  {
    const bg = loadBackground({ now: WED_10 });
    const reminder = await sendWithReminder(bg);
    bg.store.add(email({ subject: `AW: ${SUBJECT}`, folder: ARCHIVE, refs: ["abc123@example.com"], at: WED_10 + 86400000 }));
    bg.store.add(email({ subject: `Automatic reply: ${SUBJECT}`, refs: ["abc123@example.com"], headers: { "x-autoreply": "yes" } }));
    bg.clock.now = MON_9 + 1000;
    await alarm(bg, "next-due");
    const r = await stored(bg, reminder.id);
    check(`the last search finds the reply (${r.status})`, r.status === "replied");
    check("no count, no tag", !bg.badge.text && bg.tagList.length === 0);
  }

  // The last search: an automatic reply is noted, and the reminder still becomes due
  {
    const bg = loadBackground({ now: WED_10 });
    const reminder = await sendWithReminder(bg);
    bg.store.add(email({ subject: `Automatic reply: ${SUBJECT}`, refs: ["abc123@example.com"], headers: { "x-autoreply": "yes" } }));
    bg.store.add(email({ from: "Me <me@example.com>", subject: `Re: ${SUBJECT}`, folder: SENT, refs: ["abc123@example.com"] }));
    bg.clock.now = MON_9 + 1000;
    await alarm(bg, "next-due");
    const r = await stored(bg, reminder.id);
    check("automatic reply noted, still due", r.status === "due" && r.autoReply?.email === "anna.weber@example.com");
  }

  // A search that never answers doesn't hold everything up
  {
    const bg = loadBackground({ now: WED_10 });
    const reminder = await sendWithReminder(bg);
    bg.clock.now = MON_9 + 1000;
    bg.store.hang = true;
    const warnings = [];
    const warn = console.warn;
    console.warn = (...args) => warnings.push(args.join(" "));
    try {
      const running = alarm(bg, "next-due");
      await new Promise(resolve => setTimeout(resolve, 20));
      check(
        "while it works, an alarm a minute ahead brings it back if Thunderbird stops it",
        bg.alarms["next-due"]?.when === MON_9 + 1000 + 60000
      );
      await running;
    } finally {
      console.warn = warn;
    }
    check("a search that never answers is given up", warnings.some(w => w.includes("the search for a reply failed")));
    check("…and the reminder still becomes due", (await stored(bg, reminder.id)).status === "due");
    bg.store.hang = false;
    await newMail(bg, INBOX, email({ refs: ["abc123@example.com"], at: MON_9 + 3600000 }));
    check("…and new mail is still noticed afterwards", (await stored(bg, reminder.id)).status === "replied");
  }

  // No subject: the last search goes by recipient
  {
    const bg = loadBackground({ now: WED_10 });
    const reminder = await sendWithReminder(bg, { subject: "" });
    bg.store.add(email({ from: SOFIA, subject: "Re: ", refs: ["abc123@example.com"] }));
    bg.clock.now = MON_9 + 1000;
    bg.store.queries.length = 0;
    await alarm(bg, "next-due");
    check(
      "without a subject, it searches by recipient",
      bg.store.queries.some(q => q.author === "anna.weber@example.com") && bg.store.queries.some(q => q.author === "sofia.marin@example.com")
    );
    check("…and finds the reply", (await stored(bg, reminder.id)).status === "replied");
  }

  // ---------------------------------------------------------------------------
  // The notification
  {
    const bg = loadBackground({ now: WED_10, settings: { dateFormat: "d-mon", timeFormat: "24h", notify: true } });
    await sendWithReminder(bg, { messageId: "a@example.com", tab: 1 });
    await sendWithReminder(bg, { messageId: "b@example.com", tab: 2, subject: "Photos for the brochure" });
    bg.clock.now = MON_9 + 1000;
    await alarm(bg, "next-due");
    check(`two due at once: one notification (${bg.notifications.length})`, bg.notifications.length === 1);
    const [note] = bg.notifications;
    check(`title: ${note.title}`, note.title === "2 emails without a reply");
    check(
      `both subjects: ${JSON.stringify(note.message)}`,
      note.message === `“${SUBJECT}”\n“Photos for the brochure”\nClick to see your reminders.`
    );
    check("the add-on's icon", note.iconUrl.endsWith("icons/addon-64.png"));
    check("the count shows 2", bg.badge.text === "2");
    await alarm(bg, "check");
    check("no second notification for the same reminders", bg.notifications.length === 1);

    await bg.messenger.notifications.onClicked.fire("due");
    check("clicking it opens the Reminders popup", bg.popups.length === 1 && bg.opened.length === 0);
  }

  {
    const bg = loadBackground({ now: WED_10, settings: { dateFormat: "d-mon", timeFormat: "24h", notify: true }, popupOpens: false });
    await sendWithReminder(bg);
    bg.clock.now = MON_9 + 1000;
    await alarm(bg, "next-due");
    const [note] = bg.notifications;
    check(`one due: ${note?.title}`, note?.title === "No reply from Anna Weber and 1 more");
    check(
      `the subject on its own line, then the address: ${JSON.stringify(note?.message)}`,
      note?.message === `“${SUBJECT}”\nSent Wed 9 Dec to anna.weber@example.com.\nClick to see your reminders.`
    );
    await bg.messenger.notifications.onClicked.fire("due");
    const copy = bg.store.messages.find(m => m.headerMessageId === "abc123@example.com");
    check("without the Reminders button, clicking opens the email", bg.opened[0]?.messageId === copy.id);
  }

  {
    const bg = loadBackground({ now: WED_10, settings: { dateFormat: "d-mon", timeFormat: "24h", notify: true } });
    await sendWithReminder(bg);
    await newMail(bg, INBOX, dsn("abc123@example.com"));
    check(`a bounce: ${bg.notifications[0]?.title}`, bg.notifications[0]?.title === "Couldn't be delivered to Anna Weber and 1 more");
  }

  // ---------------------------------------------------------------------------
  // Thunderbird starts after a reminder became due while it was closed
  {
    const bg = loadBackground({ now: WED_10 });
    const reminder = await sendWithReminder(bg);
    bg.clock.now = MON_9 + 3 * 3600000;
    await bg.messenger.runtime.onStartup.fire();
    check("due after starting", (await stored(bg, reminder.id)).status === "due");
    check("…since when it should have been", (await stored(bg, reminder.id)).dueSince === MON_9);
    check("the regular check is set up", bg.alarms.check?.periodInMinutes === 30);
  }

  // Opening the Reminders popup makes a just-due reminder due first
  {
    const bg = loadBackground({ now: WED_10 });
    await sendWithReminder(bg);
    bg.clock.now = MON_9 + 1000;
    const listed = await active(bg);
    check("the popup never shows a due reminder as waiting", listed[0]?.status === "due" && bg.badge.text === "1");
  }

  // ---------------------------------------------------------------------------
  // Tags
  {
    // A tag of yours named "No reply" is used, not a second one.
    const bg = loadBackground({ now: WED_10, tags: [{ key: "noreply_mine", tag: "No Reply", color: "#FF0000", ordinal: "" }] });
    await sendWithReminder(bg);
    const copy = bg.store.messages.find(m => m.headerMessageId === "abc123@example.com");
    await newMail(bg, INBOX, dsn("abc123@example.com"));
    check("your own tag of the same name is used", bg.tagList.length === 1 && copy.tags.join() === "noreply_mine");
    const { tagKeys } = await bg.messenger.storage.local.get("tagKeys");
    check("…and remembered", tagKeys?.noReply === "noreply_mine");
  }

  {
    // The "Waiting for reply" tag, from sending to the reply.
    const bg = loadBackground({ now: WED_10, settings: { dateFormat: "d-mon", timeFormat: "24h", tagWaiting: true } });
    const reminder = await sendWithReminder(bg);
    const copy = bg.store.messages.find(m => m.headerMessageId === "abc123@example.com");
    check(`waiting: the Waiting for reply tag (${copy.tags})`, copy.tags.join() === "rr_waiting");
    check("made with its name", bg.tagList.some(t => t.key === "rr_waiting" && t.tag === "Waiting for reply"));
    copy.tags.push("$label1");
    bg.clock.now = MON_9 + 1000;
    await alarm(bg, "next-due");
    check(`due: No reply instead, your own tags kept (${copy.tags})`, copy.tags.join() === "$label1,rr_noreply");
    await newMail(bg, INBOX, email({ refs: ["abc123@example.com"], at: MON_9 + 3600000 }));
    check(`replied: only your own tags left (${copy.tags})`, copy.tags.join() === "$label1");

    // An email waiting in the Outbox gets its tag once it's in Sent.
    const outboxCopy = sentCopy("later@example.com", { folder: OUTBOX });
    bg.store.add(outboxCopy);
    const later = await sendWithReminder(bg, { messageId: "later@example.com", copy: outboxCopy, tab: 9, mode: "sendLater" });
    check("in the Outbox: not counted as tagged yet", later && !later.tagged && later.copyFolderId === OUTBOX.id);
    bg.store.remove(outboxCopy.id);
    const inSent = sentCopy("later@example.com");
    bg.store.add(inSent);
    await alarm(bg, "check");
    const r = await stored(bg, later.id);
    check(`once sent, the regular check tags the copy in Sent (${inSent.tags})`, inSent.tags.join() === "rr_waiting" && r.tagged === true);
    check("…and remembers where it is now", r.copyFolderId === SENT.id);
    void reminder;
  }

  {
    // Thunderbird sends an email from the Outbox: the only thing it says is
    // that the Outbox copy is deleted. The copy in Sent gets its tag then, not
    // at the next regular check (half an hour later at most).
    const bg = loadBackground({ now: WED_10, settings: { dateFormat: "d-mon", timeFormat: "24h", tagWaiting: true } });
    const outboxCopy = sentCopy("later@example.com", { folder: OUTBOX });
    bg.store.add(outboxCopy);
    const later = await sendWithReminder(bg, { messageId: "later@example.com", copy: outboxCopy, tab: 9, mode: "sendLater" });
    check(`in the Outbox: the copy there has the tag (${outboxCopy.tags})`, outboxCopy.tags.join() === "rr_waiting");
    const gone = (copy, list = { id: null, messages: [{ ...copy, tags: [...copy.tags] }] }) => (bg.store.remove(copy.id), bg.messenger.messages.onDeleted.fire(list));
    const inSent = sentCopy("later@example.com");
    bg.store.add(inSent);
    await gone(outboxCopy);
    let r = await stored(bg, later.id);
    check(`sent from the Outbox: the copy in Sent is tagged at once (${inSent.tags})`, inSent.tags.join() === "rr_waiting" && r.tagged === true);
    check("…and the reminder knows where it is now", r.copyFolderId === SENT.id);
    check("…no second look needed", !bg.alarms.retag);

    // The copy in Sent isn't listed yet when the Outbox copy goes: a look a minute later.
    const second = sentCopy("second@example.com", { folder: OUTBOX });
    bg.store.add(second);
    const queued = await sendWithReminder(bg, { messageId: "second@example.com", copy: second, tab: 10, mode: "sendLater" });
    await gone(second);
    check(`not in Sent yet: another look in a minute (${JSON.stringify(bg.alarms.retag)})`, bg.alarms.retag?.when === bg.clock.now + 60000 && !(await stored(bg, queued.id)).tagged);
    const secondSent = sentCopy("second@example.com");
    bg.store.add(secondSent);
    bg.clock.now += 60000;
    await alarm(bg, "retag");
    check(`…which tags it (${secondSent.tags})`, secondSent.tags.join() === "rr_waiting" && (await stored(bg, queued.id)).tagged === true);

    // Deletions elsewhere change nothing, and cost no work.
    const elsewhere = sentCopy("nothing@example.com", { folder: INBOX });
    bg.store.add(elsewhere);
    const before = JSON.stringify(bg.messenger.storage.local.dump());
    check("a deletion in another folder is ignored at once", (await gone(elsewhere))[0] === undefined && JSON.stringify(bg.messenger.storage.local.dump()) === before);
  }

  // ---------------------------------------------------------------------------
  // Removing and restoring a due reminder
  {
    const bg = loadBackground({ now: WED_10 });
    const reminder = await sendWithReminder(bg);
    const copy = bg.store.messages.find(m => m.headerMessageId === "abc123@example.com");
    await newMail(bg, INBOX, dsn("abc123@example.com"));
    const due = await stored(bg, reminder.id);
    await bg.send({ type: "remove", id: reminder.id });
    check("removing a due reminder takes off the tag", copy.tags.length === 0);
    check("…and the count", bg.badge.text === "");
    await bg.send({ type: "restore", reminder: due });
    check("Undo puts the tag back", copy.tags.join() === "rr_noreply");
    check("…and the count", bg.badge.text === "1");
  }

  // ---------------------------------------------------------------------------
  // Opening the email: the right copy, never one Thunderbird can't load
  {
    const bg = loadBackground({ now: WED_10 });
    const reminder = await sendWithReminder(bg);
    const sent = bg.store.messages.find(m => m.headerMessageId === "abc123@example.com");
    // You sent it to yourself too: a copy in the Inbox, which Thunderbird
    // would come across first.
    const mine = bg.store.add(sentCopy("abc123@example.com", { folder: INBOX }));
    bg.store.messages.unshift(bg.store.messages.pop());
    let answer = await bg.send({ type: "open", id: reminder.id });
    check(`opens the copy in Sent, not the one in the Inbox (${JSON.stringify(bg.opened[0])})`, answer.ok && bg.opened[0]?.messageId === sent.id);

    // Another device moved it from Sent to Clients. Thunderbird has seen it
    // in Clients, but still lists it in Sent, where the server no longer has
    // it: reading it there comes back empty.
    bg.store.remove(mine.id);
    sent.headers = {};
    const moved = bg.store.add(sentCopy("abc123@example.com", { folder: CLIENTS }));
    answer = await bg.send({ type: "open", id: reminder.id });
    check(`skips the copy Thunderbird can't load, opens the one in Clients (${JSON.stringify(bg.opened[1])})`,
      answer.ok && bg.opened[1]?.messageId === moved.id);

    // Only copies Thunderbird can't load: it says so, rather than opening an
    // empty window.
    moved.headers = {};
    const before = bg.opened.length;
    answer = await bg.send({ type: "open", id: reminder.id });
    check(`only copies it can't load: nothing opened, and says why (${JSON.stringify(answer)})`,
      !answer.ok && answer.reason === "unreadable" && bg.opened.length === before);
  }
  {
    const bg = loadBackground({ now: WED_10 });
    const reminder = await sendWithReminder(bg);
    const sent = bg.store.messages.find(m => m.headerMessageId === "abc123@example.com");
    bg.store.remove(sent.id);
    const trashed = bg.store.add(sentCopy("abc123@example.com", { folder: TRASH }));
    const draft = bg.store.add(sentCopy("abc123@example.com", { folder: DRAFTS }));
    const kept = bg.store.add(sentCopy("abc123@example.com", { folder: ARCHIVE }));
    let answer = await bg.send({ type: "open", id: reminder.id });
    check(`moved to the archive: opens that copy, not the ones in Drafts or Trash (${JSON.stringify(bg.opened[0])})`,
      answer.ok && bg.opened[0]?.messageId === kept.id);
    bg.store.remove(kept.id);
    bg.store.remove(draft.id);
    answer = await bg.send({ type: "open", id: reminder.id });
    check("only in the Trash: opens it there", answer.ok && bg.opened[1]?.messageId === trashed.id);
    bg.store.remove(trashed.id);
    answer = await bg.send({ type: "open", id: reminder.id });
    check("not found anywhere: lets Thunderbird look for it by its Message-ID", bg.opened[2]?.headerMessageId === "abc123@example.com");
  }
  {
    // Thunderbird answers once the email has loaded, and here never does.
    const bg = loadBackground({ now: WED_10, displayHangs: true });
    const reminder = await sendWithReminder(bg);
    const answer = await bg.send({ type: "open", id: reminder.id });
    check("the popup doesn't wait forever for the email to load", answer.ok && bg.opened.length === 1);
  }
  {
    // The copy in Sent is also kept on the computer, so it reads fine. Only
    // while loading it does Thunderbird find out that the server no longer
    // has it there: it drops it from Sent and never finishes loading.
    let sent = null;
    const bg = loadBackground({
      now: WED_10,
      displayHangs: true,
      onDisplay: props => sent && props.messageId === sent.id && bg.store.remove(sent.id),
    });
    const reminder = await sendWithReminder(bg);
    sent = bg.store.messages.find(m => m.headerMessageId === "abc123@example.com");
    const moved = bg.store.add(sentCopy("abc123@example.com", { folder: CLIENTS }));
    let answer = await bg.send({ type: "open", id: reminder.id });
    check(`it then opens the copy it knows elsewhere (${JSON.stringify(bg.opened)})`,
      answer.ok && bg.opened.length === 2 && bg.opened[0].messageId === sent.id && bg.opened[1].messageId === moved.id);

    // No other copy known yet: it says so.
    sent = moved;
    answer = await bg.send({ type: "open", id: reminder.id });
    check(`…or says it can't load it yet (${JSON.stringify(answer)})`, !answer.ok && answer.reason === "unreadable" && bg.opened.length === 3);
  }

  console.log(`all ${n} checks passed`);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
