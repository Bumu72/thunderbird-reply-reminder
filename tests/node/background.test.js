// The background script with a fake Thunderbird: setting a reminder while
// writing, what's stored when the email is sent, and the Reminders list.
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

function sentInfo(overrides = {}) {
  return {
    mode: "sendNow",
    headerMessageId: "abc123@example.com",
    details: {
      identityId: "id1",
      from: "Me <me@example.com>",
      subject: "Offer for the spring catalogue",
      to: ["Anna Weber <anna.weber@example.com>"],
      cc: [],
      bcc: [],
    },
    messages: [
      {
        id: 41,
        headerMessageId: "abc123@example.com",
        author: "Me <me@example.com>",
        subject: "Offer for the spring catalogue",
        recipients: ["Anna Weber <anna.weber@example.com>"],
        ccList: ['"Marin, Sofia" <sofia.marin@example.com>'],
        bccList: [],
      },
    ],
    ...overrides,
  };
}

(async () => {
  // Setting a reminder while writing
  {
    const bg = loadBackground({ now: WED_10 });
    const state = await bg.send({ type: "composeState", tabId: 7 });
    check("nothing set at first", state.pending === null);
    check("settings come along", state.settings.choices.length === 5 && state.settings.time === "09:00");

    let r = await bg.send({ type: "setChoice", tabId: 7, choice: { n: 3, u: "d" }, note: "  Waiting for Anna  " });
    check("setChoice ok", r.ok);
    check(`button shows the day: ${bg.labels[7]}`, bg.labels[7] === "Remind · Mon 14");
    check(`button tooltip: ${bg.titles[7]}`, /^Reminds you Mon 14 Dec, 09:00 if nobody has replied$/.test(bg.titles[7]));
    const pending = (await bg.send({ type: "composeState", tabId: 7 })).pending;
    check("choice kept", pending.choice.n === 3 && pending.choice.u === "d");
    check("note trimmed", pending.note === "Waiting for Anna");

    r = await bg.send({ type: "setNote", tabId: 7, note: "Waiting for the signed offer" });
    check("setNote ok", r.ok);
    check("note changed, choice kept", (await bg.send({ type: "composeState", tabId: 7 })).pending.choice.n === 3);

    r = await bg.send({ type: "setChoice", tabId: 7, choice: { n: 2, u: "h" } });
    check("unknown choice refused", !r.ok);
    r = await bg.send({ type: "setChoice", tabId: 7, choice: { at: WED_10 - 60000 } });
    check("picked time in the past refused", !r.ok && r.past);
    r = await bg.send({ type: "setChoice", tabId: 7, choice: { at: local(2026, 12, 17, 14, 30) } });
    check("picked time ok", r.ok && bg.labels[7] === "Remind · Thu 17");

    r = await bg.send({ type: "clearChoice", tabId: 7 });
    check("clearChoice ok", r.ok && bg.labels[7] === null && bg.titles[7] === null);
    check("nothing set after clearing", (await bg.send({ type: "composeState", tabId: 7 })).pending === null);

    // A note without a choice is kept, but sending makes no reminder.
    await bg.send({ type: "setNote", tabId: 8, note: "just a note" });
    await bg.messenger.compose.onAfterSend.fire({ id: 8 }, sentInfo());
    check("no choice, no reminder", (await bg.send({ type: "list" })).reminders.length === 0);
    check("entry gone after sending", (await bg.send({ type: "composeState", tabId: 8 })).pending === null);
  }

  // Sending: what's stored
  {
    const bg = loadBackground({ now: WED_10 });
    await bg.send({ type: "setChoice", tabId: 7, choice: { n: 3, u: "d" }, note: "Waiting for Anna" });
    bg.clock.now = local(2026, 12, 9, 10, 5);
    await bg.messenger.compose.onAfterSend.fire({ id: 7 }, sentInfo());
    const { reminders } = await bg.send({ type: "list" });
    check("one reminder", reminders.length === 1);
    const r = reminders[0];
    check("Message-ID", r.messageId === "abc123@example.com");
    check("subject", r.subject === "Offer for the spring catalogue");
    check("to", r.to.length === 1 && r.to[0].name === "Anna Weber" && r.to[0].email === "anna.weber@example.com");
    check(`cc with a comma in the name: ${JSON.stringify(r.cc)}`, r.cc.length === 1 && r.cc[0].name === "Marin, Sofia");
    check("identity", r.identityId === "id1");
    check(`from: the copy's sender (${JSON.stringify(r.from)})`, r.from?.name === "Me" && r.from.email === "me@example.com");
    check("sent at send time", r.sentAt === local(2026, 12, 9, 10, 5));
    check("due Mon 14 Dec 09:00", r.dueAt === local(2026, 12, 14, 9));
    check("note", r.note === "Waiting for Anna");
    check("waiting", r.status === "waiting" && r.mode === "sendNow");
    check("compose entry dropped", (await bg.send({ type: "composeState", tabId: 7 })).pending === null);
    const stored = bg.messenger.storage.local.dump();
    check("stored under its own key, listed as active", stored[`r:${r.id}`] && stored.activeIds.join() === r.id);
  }

  // Counting starts when the email is sent, not when the reminder was set.
  {
    const bg = loadBackground({ now: local(2026, 12, 11, 16) }); // Friday
    await bg.send({ type: "setChoice", tabId: 3, choice: { n: 1, u: "d" } });
    check("Friday: Remind · Mon 14", bg.labels[3] === "Remind · Mon 14");
    bg.clock.now = local(2026, 12, 14, 8); // sent on Monday morning
    await bg.messenger.compose.onAfterSend.fire({ id: 3 }, sentInfo());
    const [r] = (await bg.send({ type: "list" })).reminders;
    check("sent Monday with Tomorrow: due Tuesday 09:00", r.dueAt === local(2026, 12, 15, 9));
  }

  // At the time of day the email went out, and Snooze at the time it is now.
  {
    const bg = loadBackground({ now: WED_10, settings: { dateFormat: "d-mon", timeFormat: "24h", timeMode: "same" } });
    await bg.send({ type: "setChoice", tabId: 3, choice: { n: 3, u: "d" } });
    bg.clock.now = local(2026, 12, 9, 15, 32);
    await bg.messenger.compose.onAfterSend.fire({ id: 3 }, sentInfo());
    const [r] = (await bg.send({ type: "list" })).reminders;
    check(`same time: sent Wed 15:32 with In 3 days, due Mon 15:32 (${new Date(r.dueAt)})`, r.dueAt === local(2026, 12, 14, 15, 32));
    bg.clock.now = local(2026, 12, 10, 11, 5);
    const snoozed = await bg.send({ type: "snooze", ids: [r.id], choice: { n: 1, u: "d" } });
    check(`…snoozed Thu 11:05 until tomorrow: Fri 11:05 (${new Date(snoozed.dueAt)})`, snoozed.ok && snoozed.dueAt === local(2026, 12, 11, 11, 5));
  }

  // Outbox: Thunderbird names the email only through its copy there.
  {
    const bg = loadBackground({ now: WED_10 });
    await bg.send({ type: "setChoice", tabId: 5, choice: { n: 1, u: "w" } });
    const info = sentInfo({ mode: "sendLater", headerMessageId: undefined });
    info.messages[0].headerMessageId = "outbox42@example.com";
    await bg.messenger.compose.onAfterSend.fire({ id: 5 }, info);
    const [r] = (await bg.send({ type: "list" })).reminders;
    check("Outbox: Message-ID from the copy", r.messageId === "outbox42@example.com" && r.mode === "sendLater");
    check("Outbox: counted from clicking Send", r.dueAt === local(2026, 12, 16, 9));
  }

  // No copy (no Sent folder): details give the recipients.
  {
    const bg = loadBackground({ now: WED_10 });
    await bg.send({ type: "setChoice", tabId: 5, choice: { n: 2, u: "d" } });
    await bg.messenger.compose.onAfterSend.fire({ id: 5 }, sentInfo({ messages: [], headerMessageId: "<nocopy@example.com>" }));
    const [r] = (await bg.send({ type: "list" })).reminders;
    check("no copy: brackets removed from the Message-ID", r.messageId === "nocopy@example.com");
    check("no copy: recipients from the details", r.to[0].email === "anna.weber@example.com" && r.cc.length === 0);
    check(`no copy: the address from the details (${JSON.stringify(r.from)})`, r.from?.email === "me@example.com");
  }

  // Which of your addresses an email went out from, for the Reminders popup
  // and the full list.
  {
    const identities = [
      { id: "id1", accountId: "account1", email: "me@example.com", name: "Me" },
      { id: "id2", accountId: "account2", email: "Office@example.com", name: "Me at the office" },
    ];
    const bg = loadBackground({ now: WED_10, identities });
    await bg.send({ type: "setChoice", tabId: 5, choice: { n: 2, u: "d" } });
    const info = sentInfo({ headerMessageId: "office1@example.com" });
    info.details = { ...info.details, identityId: "id2", from: "Me at the office <Office@example.com>" };
    info.messages[0] = { ...info.messages[0], headerMessageId: "office1@example.com", author: "Me at the office <Office@example.com>" };
    await bg.messenger.compose.onAfterSend.fire({ id: 5 }, info);
    // From before 0.5.1: only the identity is known.
    const older = { id: "older", messageId: "older@example.com", subject: "Older", to: [], cc: [], bcc: [], identityId: "id1", sentAt: WED_10 - 86400000, dueAt: WED_10 + 86400000, choice: { n: 2, u: "d" }, note: "", status: "waiting", createdAt: WED_10 - 86400000 };
    await bg.send({ type: "restore", reminders: [older, { ...older, id: "gone", messageId: "gone@example.com", identityId: "id9" }] });
    const listed = await bg.send({ type: "list" });
    const byId = Object.fromEntries(listed.reminders.map(r => [r.messageId, r]));
    check(`stored: the address it went out from (${JSON.stringify(byId["office1@example.com"]?.from)})`, byId["office1@example.com"]?.from?.email === "Office@example.com");
    check(`older reminder: its identity's address (${JSON.stringify(byId["older@example.com"]?.from)})`, byId["older@example.com"]?.from?.email === "me@example.com" && byId["older@example.com"].from.name === "Me");
    check("…only for the pages, not stored", !bg.messenger.storage.local.dump()["r:older"].from);
    check("identity gone: no address", !byId["gone@example.com"]?.from);
    check("two addresses: the pages show which", listed.showFrom === true);
    const all = await bg.send({ type: "listAll" });
    check("the full list gets them too", all.showFrom === true && all.reminders.find(r => r.id === "older")?.from?.email === "me@example.com");
  }
  {
    // Two identities with the same address: nothing to tell apart.
    const identities = [
      { id: "id1", accountId: "account1", email: "me@example.com", name: "Me" },
      { id: "id2", accountId: "account2", email: "ME@example.com", name: "Me at work" },
    ];
    const bg = loadBackground({ now: WED_10, identities });
    await bg.send({ type: "setChoice", tabId: 5, choice: { n: 2, u: "d" } });
    await bg.messenger.compose.onAfterSend.fire({ id: 5 }, sentInfo());
    const listed = await bg.send({ type: "list" });
    check("one address: the pages don't show it", listed.showFrom === false && listed.reminders[0].from.email === "me@example.com");
    // An email from an address that's no longer one of yours makes two.
    await bg.send({ type: "restore", reminders: [{ ...listed.reminders[0], id: "old", messageId: "old@example.com", identityId: null, from: { name: "Me", email: "old.me@example.com" } }] });
    check("an old address of yours makes two", (await bg.send({ type: "list" })).showFrom === true);
  }

  // Thunderbird doesn't say which email it was (it reports some failed sends
  // this way): no reminder, and the choice stays set for the next try.
  {
    const bg = loadBackground({ now: WED_10 });
    await bg.send({ type: "setChoice", tabId: 5, choice: { n: 2, u: "d" } });
    const warnings = [];
    const realWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(" "));
    await bg.messenger.compose.onAfterSend.fire({ id: 5 }, sentInfo({ messages: [], headerMessageId: undefined }));
    console.warn = realWarn;
    check("unknown email: no reminder", (await bg.send({ type: "list" })).reminders.length === 0);
    check("unknown email: logged", warnings.some(e => e.includes("didn't say which email")));
    check("unknown email: choice still set", (await bg.send({ type: "composeState", tabId: 5 })).pending?.choice.n === 2);
    await bg.messenger.compose.onAfterSend.fire({ id: 5 }, sentInfo());
    check("unknown email, then sent: reminder", (await bg.send({ type: "list" })).reminders.length === 1);

    // A note typed before choosing survives it too.
    await bg.send({ type: "setNote", tabId: 6, note: "ask about the invoice" });
    await bg.messenger.compose.onAfterSend.fire({ id: 6 }, sentInfo({ messages: [], headerMessageId: undefined }));
    check("unknown email: note kept", (await bg.send({ type: "composeState", tabId: 6 })).pending?.note === "ask about the invoice");
  }

  // Sending failed: the reminder stays set for the next try.
  {
    const bg = loadBackground({ now: WED_10 });
    await bg.send({ type: "setChoice", tabId: 6, choice: { n: 2, u: "d" } });
    await bg.messenger.compose.onAfterSend.fire({ id: 6 }, { mode: "sendNow", messages: [], error: "Connection refused" });
    check("failed send: no reminder yet", (await bg.send({ type: "list" })).reminders.length === 0);
    check("failed send: still set", (await bg.send({ type: "composeState", tabId: 6 })).pending.choice.n === 2);
    await bg.messenger.compose.onAfterSend.fire({ id: 6 }, sentInfo());
    check("second try: reminder", (await bg.send({ type: "list" })).reminders.length === 1);
  }

  // The window closes before Thunderbird reports the sent email.
  {
    const bg = loadBackground({ now: WED_10 });
    await bg.send({ type: "setChoice", tabId: 9, choice: { n: 1, u: "d" } });
    await bg.messenger.tabs.onRemoved.fire(9);
    bg.clock.now += 20 * 1000;
    await bg.messenger.compose.onAfterSend.fire({ id: 9 }, sentInfo());
    check("closed first, reported later: reminder made", (await bg.send({ type: "list" })).reminders.length === 1);
  }

  // Closing the window without sending drops the reminder.
  {
    const bg = loadBackground({ now: WED_10 });
    await bg.send({ type: "setChoice", tabId: 10, choice: { n: 1, u: "d" } });
    await bg.send({ type: "setChoice", tabId: 11, choice: { n: 1, u: "d" } });
    await bg.messenger.tabs.onRemoved.fire(10);
    check("kept for a while after closing", bg.messenger.storage.session.dump()["pending:10"]?.closedAt === WED_10);
    bg.clock.now += 16 * 60 * 1000;
    await bg.messenger.tabs.onRemoved.fire(12); // any later close tidies up
    const session = bg.messenger.storage.session.dump();
    check("dropped 15 minutes after closing", !("pending:10" in session));
    check("other windows untouched", session["pending:11"]?.choice.n === 1);
  }

  // One reminder per email; list, open, remove and undo.
  {
    const bg = loadBackground({ now: WED_10 });
    await bg.send({ type: "setChoice", tabId: 1, choice: { n: 1, u: "d" } });
    await bg.messenger.compose.onAfterSend.fire({ id: 1 }, sentInfo());
    await bg.send({ type: "setChoice", tabId: 2, choice: { n: 2, u: "w" } });
    await bg.messenger.compose.onAfterSend.fire({ id: 2 }, sentInfo());
    let { reminders } = await bg.send({ type: "list" });
    check("same email again: replaced, not doubled", reminders.length === 1 && reminders[0].choice.u === "w");
    check("old record deleted", Object.keys(bg.messenger.storage.local.dump()).filter(k => k.startsWith("r:")).length === 1);

    await bg.send({ type: "setChoice", tabId: 3, choice: { n: 3, u: "d" } });
    await bg.messenger.compose.onAfterSend.fire({ id: 3 }, sentInfo({ headerMessageId: "other@example.com", messages: [] }));
    reminders = (await bg.send({ type: "list" })).reminders;
    check("two reminders", reminders.length === 2);

    const first = reminders[0];
    const opened = await bg.send({ type: "open", id: first.id });
    check("open", opened.ok && bg.opened[0].headerMessageId === first.messageId);
    check("open unknown", !(await bg.send({ type: "open", id: "nope" })).ok);

    await bg.send({ type: "remove", id: first.id });
    reminders = (await bg.send({ type: "list" })).reminders;
    check("removed", reminders.length === 1 && !reminders.some(r => r.id === first.id));
    check("removed for good", !(`r:${first.id}` in bg.messenger.storage.local.dump()));
    check("undo refuses junk", !(await bg.send({ type: "restore", reminder: { id: 5 } })).ok);
    await bg.send({ type: "restore", reminder: first });
    reminders = (await bg.send({ type: "list" })).reminders;
    check("undo brings it back", reminders.length === 2 && reminders.some(r => r.id === first.id));
    check("unknown request ignored", bg.messenger.runtime.onMessage.listeners[0]({ type: "nope" }) === undefined);
  }

  // Changes made at the same moment don't undo each other.
  {
    const bg = loadBackground({ now: WED_10 });
    for (let i = 1; i <= 6; i++) {
      await bg.send({ type: "setChoice", tabId: i, choice: { n: 1, u: "d" } });
    }
    await Promise.all(
      [1, 2, 3, 4, 5, 6].map(i => bg.messenger.compose.onAfterSend.fire({ id: i }, sentInfo({ headerMessageId: `m${i}@example.com`, messages: [] })))
    );
    const { reminders } = await bg.send({ type: "list" });
    check(`six emails at once: six reminders (${reminders.length})`, reminders.length === 6);
  }

  console.log(`all ${n} checks passed`);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
