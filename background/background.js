/* Reply Reminder – background script. Thunderbird wakes it for the events it
 * listens to and may unload it in between, so everything it needs is kept in
 * storage, never only in memory. */
"use strict";
/* global ReminderTime, ReminderSettings, ReminderStore, ReplyCheck, I18n */

const T = ReminderTime;
const { t } = I18n;

const MINUTE = 60 * 1000;

// ---------------------------------------------------------------------------
// Reminders set while writing an email wait here until the email is sent: one
// entry per compose window ("pending:<tab id>"), with the choice and the note.
// Session storage is emptied when Thunderbird quits, like the windows.

const PENDING = "pending:";
// Thunderbird can report a sent email after its window has closed, so a
// closed window's entry is kept a little longer before it's dropped.
const KEEP_AFTER_CLOSE_MS = 15 * 60 * 1000;
const MAX_NOTE_LENGTH = 500;

// Changes to these entries are made one at a time.
let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

async function getPending(tabId) {
  const key = PENDING + tabId;
  return (await messenger.storage.session.get(key))[key] ?? null;
}

async function setPending(tabId, pending) {
  await messenger.storage.session.set({ [PENDING + tabId]: pending });
}

async function dropPending(tabId) {
  await messenger.storage.session.remove(PENDING + tabId);
}

async function dropClosedWindows(now = Date.now()) {
  const all = await messenger.storage.session.get(null);
  const stale = Object.keys(all).filter(
    key => key.startsWith(PENDING) && all[key]?.closedAt && now - all[key].closedAt > KEEP_AFTER_CLOSE_MS
  );
  if (stale.length) {
    await messenger.storage.session.remove(stale);
  }
}

const cleanNote = note => String(note ?? "").trim().slice(0, MAX_NOTE_LENGTH);

async function loadSettings() {
  const settings = await ReminderSettings.load();
  T.setDateFormat(settings.dateFormat);
  T.setTimeFormat(settings.timeFormat);
  return settings;
}

/** When a compose window's reminder counts from: now, or a scheduled email's send time. */
function countsFrom(pending) {
  const sendAt = pending?.schedule?.sendAt;
  return Number.isFinite(sendAt) && sendAt > Date.now() ? new Date(sendAt) : new Date();
}

/** What a compose window's entry keeps when its reminder changes: what it follows up, and its scheduled email. */
const stickyOf = pending => ({
  ...(pending?.followUpOf ? { followUpOf: pending.followUpOf } : {}),
  ...(pending?.schedule ? { schedule: pending.schedule } : {}),
});

/** Once a reminder is set, the Remind button shows its day: "Remind · Mon 14". */
async function showOnButton(tabId, pending, settings) {
  try {
    if (pending?.choice) {
      const due = T.dueFor(pending.choice, countsFrom(pending), settings);
      await messenger.composeAction.setLabel({ tabId, label: t("remindLabelSet", T.shortDay(due)) });
      await messenger.composeAction.setTitle({ tabId, title: t("remindTitleSet", T.formatDateTime(due)) });
    } else {
      await messenger.composeAction.setLabel({ tabId, label: null });
      await messenger.composeAction.setTitle({ tabId, title: null });
    }
  } catch (e) {
    // The window has closed in the meantime.
  }
}

// ---------------------------------------------------------------------------
// When an email is sent

const cleanMessageId = id => String(id ?? "").trim().replace(/^<|>$/g, "");

/** "Elena Popescu <elena@example.com>, …" (a string or a list) as [{ name, email }]. */
async function parseAddresses(list) {
  const strings = (Array.isArray(list) ? list : [list]).filter(item => typeof item === "string" && item.trim());
  if (!strings.length) {
    return [];
  }
  try {
    const parsed = await messenger.messengerUtilities.parseMailboxString(strings.join(", "));
    return parsed.filter(p => p.email).map(p => ({ name: p.name || "", email: p.email }));
  } catch (e) {
    // Thunderbird's parser should always be there; keep a plain fallback anyway.
    return strings.map(s => {
      const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(s);
      return match ? { name: match[1].trim(), email: match[2].trim() } : { name: "", email: s.trim() };
    });
  }
}

/**
 * An email that just went out: reminders on the emails it replies to end, if
 * they end when you reply, and its own reminder is saved. Returns the
 * reminders it changed. Called inside serial().
 */
async function recordSent(tab, info) {
  if (info.error) {
    // Not sent: Thunderbird shows the window again, and the reminder stays set.
    return [];
  }
  const ended = await endAnswered(info);
  return [...ended, ...((await recordSentReminder(tab, info)) || [])];
}

/**
 * Your reply, as it goes out, ends the reminders on the emails it answers that
 * end when you reply: the one Thunderbird says you replied to, and any your
 * email refers to (a reply anywhere in the conversation).
 */
async function endAnswered(info) {
  const ending = (await ReminderStore.active()).filter(endsOnReply);
  const copy = info.messages?.[0] ?? null;
  if (!ending.length || !(info.headerMessageId || copy?.headerMessageId)) {
    return [];
  }
  const details = info.details ?? {};
  const answered = new Set();
  if (details.type === "reply" && Number.isInteger(details.relatedMessageId)) {
    const original = await messenger.messages.get(details.relatedMessageId).catch(() => null);
    if (original?.headerMessageId) {
      answered.add(cleanMessageId(original.headerMessageId));
    }
  }
  const headers = copy ? await headersOf(copy) : null;
  for (const id of headers ? ReplyCheck.referencedIds(headers) : []) {
    answered.add(id);
  }
  const now = Date.now();
  const me = (await senderOf(copy)) ?? (await parseAddresses(details.from))[0] ?? { name: "", email: "" };
  const ended = [];
  for (const reminder of ending.filter(r => answered.has(r.messageId))) {
    ended.push(
      await ReminderStore.update(reminder.id, { status: "replied", repliedAt: now, replyFrom: me, endedAt: now }, ReminderStore.isActive)
    );
  }
  return ended.filter(Boolean);
}

/** The reminder set in the window the email went out from. Returns the reminders it changed. */
async function recordSentReminder(tab, info) {
  const pending = await getPending(tab.id);
  if (!pending) {
    return;
  }
  // The copy in Sent, or in the Outbox when the email waits there. Thunderbird
  // only names the sent email directly when it went out right away.
  const copy = info.messages?.[0] ?? null;
  const messageId = cleanMessageId(info.headerMessageId || copy?.headerMessageId);
  if (!messageId) {
    // Thunderbird reports some failed sends this way too (no error, no
    // Message-ID). Keep everything as it is for the next try; if the window
    // was really closed, it's dropped like any closed window's.
    if (pending.choice) {
      console.warn("Reply Reminder: Thunderbird didn't say which email was sent; the reminder stays set.", info.mode);
    }
    return;
  }
  await dropPending(tab.id);
  if (pending.followUpOf) {
    tellPages(); // No longer "Follow-up open".
  }
  if (pending.schedule) {
    // A scheduled email went out: the reminder that waited with it is this one now.
    await forgetScheduled(pending.schedule);
  }
  if (!pending.choice && !pending.followUpOf) {
    return [];
  }
  const settings = await loadSettings();
  const details = info.details ?? {};
  const sentAt = Date.now();
  // The copy's recipients are the ones that were really used: address book
  // lists are already replaced by their members.
  const fields = !pending.choice
    ? null
    : {
        id: crypto.randomUUID(),
        messageId,
        subject: details.subject ?? copy?.subject ?? "",
        to: await parseAddresses(copy ? copy.recipients : details.to),
        cc: await parseAddresses(copy ? copy.ccList : details.cc),
        bcc: await parseAddresses(copy ? copy.bccList : details.bcc),
        identityId: details.identityId ?? null,
        from: (await senderOf(copy)) ?? (await parseAddresses(details.from))[0] ?? null,
        sentAt,
        dueAt: T.dueFor(pending.choice, new Date(sentAt), settings).getTime(),
        choice: pending.choice,
        note: pending.note || "",
        mode: info.mode,
        status: "waiting",
        createdAt: sentAt,
        copyFolderId: copy?.folder?.id ?? null,
      };
  return saveSent(fields, pending.followUpOf ?? null, sentAt);
}

/**
 * Saves the reminder of an email that just went out (`fields`, or null for
 * none). A follow-up's reminder also counts replies to the earlier email, and
 * the earlier email's reminder ends, even if the follow-up has none. Returns
 * the reminders it changed. Called inside serial().
 */
async function saveSent(fields, followUpOf, sentAt) {
  const earlier = followUpOf ? await ReminderStore.get(followUpOf) : null;
  const follow =
    earlier && fields
      ? { followUpOf: earlier.id, alsoIds: [...new Set(idsOf(earlier))].filter(id => id !== fields.messageId).slice(-MAX_ALSO_IDS) }
      : {};
  const reminder = fields ? await ReminderStore.add({ ...fields, ...follow }) : null;
  const ended =
    earlier && ReminderStore.isActive(earlier)
      ? await ReminderStore.update(
          earlier.id,
          { status: "done", doneAt: sentAt, endedAt: sentAt, followedUpAt: sentAt, followedUpBy: reminder?.id ?? null },
          ReminderStore.isActive
        )
      : null;
  return [reminder, ended].filter(Boolean);
}

messenger.compose.onAfterSend.addListener((tab, info) =>
  serial(() => recordSent(tab, info))
    .then(reminders => reminders?.length && job(() => changed(reminders)))
    .catch(e => console.error("Reply Reminder: could not save the reminder", e))
);

/**
 * With "Turn on Remind for every new email", a compose window starts with
 * the reminder set, unless it already has one (a follow-up) or it redirects
 * an email.
 */
async function presetReminder(tab) {
  const settings = await loadSettings();
  if (!settings.remindByDefault || (await getPending(tab.id))) {
    return;
  }
  let details = null;
  try {
    details = await messenger.compose.getComposeDetails(tab.id);
  } catch (e) {
    return; // The window closed straight away.
  }
  if (details?.type === "redirect" || (await getPending(tab.id))) {
    return;
  }
  const pending = { choice: { ...settings.defaultChoice }, note: "", byDefault: true };
  await setPending(tab.id, pending);
  await showOnButton(tab.id, pending, settings);
}

messenger.tabs.onCreated.addListener(tab =>
  tab.type === "messageCompose"
    ? serial(() => presetReminder(tab)).catch(e => console.error("Reply Reminder: could not turn on Remind for the new email", e))
    : undefined
);

messenger.tabs.onRemoved.addListener(tabId =>
  serial(async () => {
    const pending = await getPending(tabId);
    if (pending && !pending.closedAt) {
      if (pending.schedule && !pending.schedule.sending) {
        // A scheduled email you had open: it stays scheduled, with the reminder as set here.
        await keepWithScheduled(pending);
        await scheduleNext(await ReminderStore.active());
      }
      await setPending(tabId, { ...pending, closedAt: Date.now() });
      if (pending.followUpOf) {
        tellPages();
      }
    }
    await dropClosedWindows();
  }).catch(e => console.error("Reply Reminder: could not tidy up after a closed window", e))
);

// ---------------------------------------------------------------------------
// Background work on reminders (new mail, due reminders, tags) runs one job at
// a time, so a reply and a due time can't both change the same reminder.

let work = Promise.resolve();
function job(fn) {
  const run = work.then(fn);
  work = run.catch(() => {});
  return run;
}

// Emails in these folders are never replies to you.
const SKIP_FOLDERS = ["drafts", "templates", "outbox", "junk", "sent"];
// The most emails one search looks at.
const SEARCH_LIMIT = 200;
// A page of search results that takes longer than this is given up, so a
// search that never finishes can't hold up everything else.
const SEARCH_PAGE_TIMEOUT_MS = 2 * MINUTE;
// Replies can carry a date a little before yours, if a clock is wrong.
const CLOCK_SLACK_MS = 24 * 60 * MINUTE;

const skipFolder = folder => (folder?.specialUse || []).some(use => SKIP_FOLDERS.includes(use));
const isOutbox = folder => (folder?.specialUse || []).includes("outbox");
const sameAddress = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();
const everyone = reminder => [...(reminder.to || []), ...(reminder.cc || []), ...(reminder.bcc || [])];
/** A reminder on an email you received, not one on your own email waiting for a reply. */
const isReceived = reminder => reminder?.kind === "received";
/** One that ends when you reply to its email. */
const endsOnReply = reminder => isReceived(reminder) && reminder.endOnReply !== false;
const timeOf = message => {
  const time = message?.date ? new Date(message.date).getTime() : NaN;
  return Number.isFinite(time) ? time : Date.now();
};

/** Your addresses, from all your identities. */
async function myAddresses() {
  try {
    const identities = await messenger.identities.list();
    return new Set(identities.map(identity => String(identity.email || "").toLowerCase()).filter(Boolean));
  } catch (e) {
    console.error("Reply Reminder: could not read your identities", e);
    return new Set();
  }
}

/** The sender of an email as { name, email }. */
async function senderOf(message) {
  const [person] = await parseAddresses(message?.author);
  return person ?? null;
}

async function headersOf(message) {
  try {
    return await messenger.messages.getHeaders(message.id);
  } catch (e) {
    console.warn("Reply Reminder: could not read an email's headers", e);
    return null;
  }
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Thunderbird took too long to search")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Up to `limit` emails found by messages.query. */
async function search(queryInfo, limit = SEARCH_LIMIT) {
  const found = [];
  let page = await withTimeout(messenger.messages.query(queryInfo), SEARCH_PAGE_TIMEOUT_MS);
  while (page) {
    found.push(...(page.messages || []));
    if (!page.id) {
      break;
    }
    if (found.length >= limit) {
      await messenger.messages.abortList(page.id).catch(() => {});
      break;
    }
    page = await withTimeout(messenger.messages.continueList(page.id), SEARCH_PAGE_TIMEOUT_MS);
  }
  return found.slice(0, limit);
}

/**
 * What one round of work found out, and the reminders it's about. Keeps the
 * list of active reminders up to date as they change.
 */
function workRound(reminders, settings, mine) {
  const active = new Map(reminders.map(r => [r.id, r]));
  return {
    settings,
    mine,
    changes: [],
    newlyDue: [],
    get reminders() {
      return [...active.values()];
    },
    record(reminder) {
      if (!reminder) {
        return;
      }
      if (ReminderStore.isActive(reminder)) {
        active.set(reminder.id, reminder);
      } else {
        active.delete(reminder.id);
      }
      this.changes.push(reminder);
    },
  };
}

// ---------------------------------------------------------------------------
// Replies, automatic replies and bounces

async function markReplied(reminder, from, at, round) {
  const reply = await ReminderStore.update(
    reminder.id,
    { status: "replied", repliedAt: at, replyFrom: { name: from.name || "", email: from.email }, endedAt: Date.now() },
    ReminderStore.isActive
  );
  round.record(reply);
}

async function markBounced(reminder, recipients, at, round) {
  const bounced = { at, recipients };
  const makeDue = round.settings.bounceDue && reminder.status === "waiting";
  const changes = makeDue ? { bounced, status: "due", dueSince: Date.now(), reason: "bounced" } : { bounced };
  const result = await ReminderStore.update(reminder.id, changes, ReminderStore.isActive);
  round.record(result);
  if (result && makeDue) {
    round.newlyDue.push(result);
  }
}

async function noteOn(reminder, changes, round) {
  round.record(await ReminderStore.update(reminder.id, changes, ReminderStore.isActive));
}

/** A delivery report: if it's about one of your emails and says delivery failed. */
async function checkReport(message, headers, round) {
  let raw;
  try {
    raw = await messenger.messages.getRaw(message.id, { data_format: "BinaryString" });
  } catch (e) {
    console.warn("Reply Reminder: could not read a delivery report", e);
    return;
  }
  const failure = ReplyCheck.reportFailure(headers, raw);
  if (!failure) {
    return;
  }
  for (const reminder of round.reminders.filter(r => !isReceived(r) && ReplyCheck.mentions(raw, r.messageId))) {
    await markBounced(reminder, failure.recipients, timeOf(message), round);
  }
}

/** One new email: a reply to one of yours, an automatic reply, a bounce, or news from someone you're waiting for. */
async function checkMessage(message, round) {
  if (message.junk || skipFolder(message.folder)) {
    return;
  }
  const from = await senderOf(message);
  if (!from) {
    return;
  }
  if (round.mine.has(from.email.toLowerCase())) {
    // Yours: a reply that can end reminders on emails you received.
    await checkOwnReply(message, round);
    return;
  }
  const headers = await headersOf(message);
  if (!headers) {
    return;
  }
  const kind = ReplyCheck.kind(headers);
  if (kind === "receipt") {
    return;
  }
  if (kind === "report") {
    await checkReport(message, headers, round);
    return;
  }
  const at = timeOf(message);
  const refs = ReplyCheck.referencedIds(headers);
  for (const reminder of round.reminders.filter(r => !isReceived(r) && answers(r, refs) && !earlierReply(r, message, refs))) {
    const verdict = ReplyCheck.classify(headers, reminder.subject);
    if (verdict === "reply") {
      await markReplied(reminder, from, at, round);
    } else if (verdict === "automatic") {
      await noteOn(reminder, { autoReply: { name: from.name || "", email: from.email, at } }, round);
    }
  }
  // A new email (not a reply to anything) from someone you're waiting for.
  // Replies in other conversations aren't noted: with people you write to
  // often, they'd be on every reminder.
  if (kind !== "email" || refs.size || ReplyCheck.classify(headers, "") !== "reply") {
    return;
  }
  for (const reminder of round.reminders.filter(r => !isReceived(r))) {
    const person = everyone(reminder).find(p => sameAddress(p.email, from.email));
    if (person && at >= reminder.sentAt) {
      const separately = {
        name: from.name || person.name || "",
        email: from.email,
        at,
        subject: message.subject || "",
        // For "Open this email".
        messageId: cleanMessageId(message.headerMessageId),
        folderId: message.folder?.id ?? null,
      };
      await noteOn(reminder, { separately }, round);
    }
  }
}

/**
 * One of your own emails: if it replies to an email you received whose
 * reminder ends when you reply, and it was written after you set that
 * reminder, the reminder ends. Drafts and emails waiting to go out don't count.
 */
async function checkOwnReply(message, round) {
  const ending = round.reminders.filter(endsOnReply);
  if (!ending.length || !sentByMe(message, round.mine)) {
    return;
  }
  const headers = await headersOf(message);
  if (!headers) {
    return;
  }
  const refs = ReplyCheck.referencedIds(headers);
  const at = timeOf(message);
  for (const reminder of ending.filter(r => refs.has(r.messageId) && at >= r.createdAt)) {
    await markReplied(reminder, (await senderOf(message)) ?? { name: "", email: "" }, at, round);
  }
}

async function checkNewMail(folder, list) {
  if ((await ReminderStore.active()).some(r => r.lookForCopy)) {
    // A reminder on an email your server sent still waits to see its copy in Sent.
    const seen = isSentFolder(folder)
      ? await confirmSentCopies((list?.messages || []).map(m => (m.folder ? m : { ...m, folder })))
      : await confirmSentCopies();
    if (seen.length) {
      await changed(seen);
    }
  }
  const reminders = await ReminderStore.active();
  if (isSentFolder(folder) && reminders.some(endsOnReply)) {
    // Your replies land in Sent, also those from another device.
    const round = workRound(reminders, await loadSettings(), await myAddresses());
    for (const message of await allMessages(list, SEARCH_LIMIT)) {
      await checkOwnReply(message.folder ? message : { ...message, folder }, round);
    }
    await changed(round.changes, round);
    return;
  }
  if (!reminders.length || skipFolder(folder)) {
    if (list?.id) {
      await messenger.messages.abortList(list.id).catch(() => {});
    }
    return;
  }
  const round = workRound(reminders, await loadSettings(), await myAddresses());
  let page = list;
  while (page) {
    for (const message of page.messages || []) {
      if (!round.reminders.length) {
        break;
      }
      await checkMessage(message, round);
    }
    page = page.id && round.reminders.length ? await messenger.messages.continueList(page.id) : null;
  }
  await changed(round.changes, round);
}

// ---------------------------------------------------------------------------
// Due reminders

/**
 * Emails from other people that answer yours, found by searching every
 * folder: { message, from, verdict, refs }, where verdict is "reply" or
 * "automatic". `email` is { messageId, ids, subject, people, sentAt }, where
 * `ids` are the Message-IDs an answer may refer to (default: messageId).
 */
async function* answersTo(email, mine) {
  const base = ReplyCheck.baseSubject(email.subject);
  // Thunderbird searches subjects exactly; without one, search by recipient.
  const searches = base ? [{ subject: base.slice(0, 60) }] : email.people.slice(0, 10).map(p => ({ author: p.email }));
  const since = new Date(email.sentAt - CLOCK_SLACK_MS);
  const seen = new Set();
  for (const criteria of searches) {
    let found = [];
    try {
      // Your own emails are skipped below: "fromMe: false" breaks the search
      // in Thunderbird 153 (see DEVELOPMENT.md).
      found = await search({ ...criteria, fromDate: since });
    } catch (e) {
      console.warn("Reply Reminder: the search for a reply failed", e);
    }
    for (const message of found) {
      if (seen.has(message.id) || message.junk || skipFolder(message.folder) || message.headerMessageId === email.messageId) {
        continue;
      }
      seen.add(message.id);
      const from = await senderOf(message);
      if (!from || mine.has(from.email.toLowerCase())) {
        continue;
      }
      const headers = await headersOf(message);
      const refs = headers ? ReplyCheck.referencedIds(headers) : null;
      if (!refs || !(email.ids ?? [email.messageId]).some(id => refs.has(id))) {
        continue;
      }
      const verdict = ReplyCheck.classify(headers, email.subject);
      if (verdict === "reply" || verdict === "automatic") {
        yield { message, from, verdict, refs };
      }
    }
  }
}

// A follow-up keeps the Message-IDs of the emails before it, up to this many.
const MAX_ALSO_IDS = 20;

/** The Message-IDs a reply to a reminder's email may refer to: its own, and a follow-up's earlier emails'. */
const idsOf = reminder => [reminder.messageId, ...(Array.isArray(reminder.alsoIds) ? reminder.alsoIds : [])];

/** Whether an email that refers to these Message-IDs answers the reminder's email. */
const answers = (reminder, refs) => idsOf(reminder).some(id => refs.has(id));

const emailOf = reminder => ({
  messageId: reminder.messageId,
  ids: idsOf(reminder),
  subject: reminder.subject,
  people: everyone(reminder),
  sentAt: reminder.sentAt,
});

/**
 * A reply that was already there when you set a reminder on an email you had
 * sent doesn't end the reminder: you set it knowing about that reply. The
 * Remind popup looks for them; if it didn't get to finish, replies dated
 * before the reminder count as already there.
 */
function earlierReply(reminder, message, refs = null) {
  if (Array.isArray(reminder.earlierReplies)) {
    return reminder.earlierReplies.includes(cleanMessageId(message.headerMessageId));
  }
  // A follow-up: an answer to the earlier email from before the follow-up
  // went out was there already. One to the follow-up itself can't be.
  if (reminder.followUpOf && refs && !refs.has(reminder.messageId)) {
    return timeOf(message) < reminder.sentAt;
  }
  return reminder.mode === "sent" && timeOf(message) < reminder.createdAt;
}

/** The last search for a reply in all folders, just before a reminder becomes due. */
async function findReply(reminder, round) {
  for await (const { message, from, verdict, refs } of answersTo(emailOf(reminder), round.mine)) {
    if (earlierReply(reminder, message, refs)) {
      continue;
    }
    if (verdict === "reply") {
      return { from, at: timeOf(message) };
    }
    if (!reminder.autoReply) {
      await noteOn(reminder, { autoReply: { name: from.name || "", email: from.email, at: timeOf(message) } }, round);
    }
  }
  return null;
}

/**
 * Your reply to an email you received, written after you set its reminder:
 * the last search before the reminder becomes due, for replies sent from
 * another device that Thunderbird didn't report as new.
 */
async function findOwnReply(reminder, round) {
  const base = ReplyCheck.baseSubject(reminder.subject);
  if (!endsOnReply(reminder) || !base) {
    return null;
  }
  let found = [];
  try {
    found = await search({ subject: base.slice(0, 60), fromMe: true, fromDate: new Date(reminder.createdAt - CLOCK_SLACK_MS) });
  } catch (e) {
    console.warn("Reply Reminder: the search for your reply failed", e);
  }
  for (const message of found) {
    if (!sentByMe(message, round.mine) || timeOf(message) < reminder.createdAt) {
      continue;
    }
    const headers = await headersOf(message);
    if (headers && ReplyCheck.referencedIds(headers).has(reminder.messageId)) {
      return { from: (await senderOf(message)) ?? { name: "", email: "" }, at: timeOf(message) };
    }
  }
  return null;
}

async function processDue() {
  const now = Date.now();
  const reminders = await ReminderStore.active();
  const overdue = reminders.filter(r => r.status === "waiting" && r.dueAt <= now);
  if (overdue.length) {
    // Thunderbird may stop the background page before this is done; this
    // alarm brings it back to finish. The right alarm replaces it at the end.
    await messenger.alarms.create(NEXT_ALARM, { when: now + MINUTE });
  }
  const round = workRound(reminders, await loadSettings(), overdue.length ? await myAddresses() : new Set());
  for (const reminder of overdue) {
    const reply = isReceived(reminder) ? await findOwnReply(reminder, round) : await findReply(reminder, round);
    if (reply) {
      await markReplied(reminder, reply.from, reply.at, round);
      continue;
    }
    const due = await ReminderStore.update(
      reminder.id,
      { status: "due", dueSince: reminder.dueAt, reason: "time" },
      current => current.status === "waiting" && current.dueAt <= now
    );
    round.record(due);
    if (due) {
      round.newlyDue.push(due);
    }
  }
  await changed(round.changes, round);
}

// ---------------------------------------------------------------------------
// Tags on your sent email

const TAGS = {
  noReply: { key: "rr_noreply", text: "tagNoReply", color: "#D97706" },
  waiting: { key: "rr_waiting", text: "tagWaiting", color: "#64748B" },
  // A reminder on an email you received, once it's due.
  reminder: { key: "rr_reminder", text: "tagReminder", color: "#EA580C" },
};

/**
 * The keys of the add-on's tags: { noReply, waiting }, null for one that
 * doesn't exist. The tags in `create` are made if they're missing.
 */
async function tagKeys(create = []) {
  const stored = (await messenger.storage.local.get("tagKeys")).tagKeys || {};
  const tags = await messenger.messages.tags.list();
  const exists = key => !!key && tags.some(tag => tag.key === key);
  const keys = {};
  let changedKeys = false;
  for (const [which, spec] of Object.entries(TAGS)) {
    let key = exists(stored[which]) ? stored[which] : exists(spec.key) ? spec.key : null;
    if (!key && create.includes(which)) {
      // A tag of yours with the same name is used as it is.
      const name = t(spec.text);
      key = tags.find(tag => tag.tag.toLowerCase() === name.toLowerCase())?.key ?? null;
      if (!key) {
        const made = await messenger.messages.tags.create(spec.key, name, spec.color);
        key = typeof made === "string" && made ? made : spec.key;
      }
    }
    keys[which] = key;
    if (key && key !== stored[which]) {
      changedKeys = true;
    }
  }
  if (changedKeys) {
    await messenger.storage.local.set({ tagKeys: { ...stored, ...Object.fromEntries(Object.entries(keys).filter(([, key]) => key)) } });
  }
  return keys;
}

/** Your copies of the email: where it was last found, else anywhere. */
async function findCopies(reminder) {
  if (reminder.copyFolderId) {
    try {
      const found = await search({ headerMessageId: reminder.messageId, folderId: reminder.copyFolderId }, 10);
      if (found.length) {
        return found;
      }
    } catch (e) {
      // The folder is gone.
    }
  }
  const found = await search({ headerMessageId: reminder.messageId }, 10);
  const home = found.find(copy => copy.folder?.id && !isOutbox(copy.folder));
  if (home && home.folder.id !== reminder.copyFolderId && ReminderStore.isActive(reminder)) {
    await ReminderStore.update(reminder.id, { copyFolderId: home.folder.id });
  }
  return found;
}

/**
 * Puts the right tag on your copies of the email: "No reply" when due,
 * "Waiting for reply" while waiting (if turned on), none otherwise.
 */
async function syncTags(reminder, settings) {
  const want = [];
  if (reminder.status === "due" && settings.tagNoReply) {
    want.push(isReceived(reminder) ? "reminder" : "noReply");
  }
  if (reminder.status === "waiting" && settings.tagWaiting && !isReceived(reminder)) {
    want.push("waiting");
  }
  if (!want.length && !reminder.tagged) {
    return; // Never tagged: nothing to take off.
  }
  try {
    const keys = await tagKeys(want);
    const ours = Object.values(keys).filter(Boolean);
    const wanted = want.map(which => keys[which]).filter(Boolean);
    const copies = ours.length ? await findCopies(reminder) : [];
    for (const copy of copies) {
      const current = copy.tags || [];
      const next = [...new Set([...current.filter(key => !ours.includes(key)), ...wanted])];
      if (next.length !== current.length || next.some(key => !current.includes(key))) {
        await messenger.messages.update(copy.id, { tags: next });
      }
    }
    // An email waiting in the Outbox loses its tags when it goes out, so it
    // only counts once the copy in Sent has them.
    if (wanted.length && !reminder.tagged && copies.some(copy => !isOutbox(copy.folder))) {
      await ReminderStore.update(reminder.id, { tagged: true }, ReminderStore.isActive);
    }
  } catch (e) {
    console.error("Reply Reminder: could not update the tags", e);
  }
}

// ---------------------------------------------------------------------------
// Opening the email

// A copy in these folders is opened only if there's no other.
const LAST_RESORT_FOLDERS = ["drafts", "templates", "outbox", "junk", "trash"];
// How long Thunderbird may take to read a copy's headers.
const READ_WAIT_MS = 15 * 1000;
// Thunderbird answers an open once the email has loaded, which can take a
// while on a slow connection: the popup doesn't wait longer than this.
const OPEN_WAIT_MS = 5 * 1000;

/**
 * Whether Thunderbird can read this copy: "yes"; "no" for a copy it still
 * lists although the mail server no longer has it (another device or a
 * server rule moved it, and Thunderbird hasn't checked that folder since),
 * which would open as an empty window; "unknown" if it doesn't say in time.
 */
async function readable(copy) {
  let timer;
  const late = new Promise(resolve => (timer = setTimeout(resolve, READ_WAIT_MS, "late")));
  try {
    const headers = await Promise.race([messenger.messages.getHeaders(copy.id), late]);
    if (headers === "late") {
      return "unknown";
    }
    return headers && Object.keys(headers).length ? "yes" : "no";
  } catch (e) {
    return "no";
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The copy of the email to open: the one in the folder it was saved to, else
 * one elsewhere, with copies in Drafts, Trash and the like last. Thunderbird
 * itself would open the first copy it comes across, whichever it is, even one
 * it can't load. `found` says whether there were copies at all.
 */
async function copyToOpen(reminder) {
  const rank = copy => {
    if (copy.folder?.id === reminder.copyFolderId) {
      return 0;
    }
    return (copy.folder?.specialUse || []).some(use => LAST_RESORT_FOLDERS.includes(use)) ? 2 : 1;
  };
  const verdicts = new Map();
  let unsure = null;
  const pick = async copies => {
    for (const copy of [...copies].sort((a, b) => rank(a) - rank(b))) {
      if (!verdicts.has(copy.id)) {
        verdicts.set(copy.id, await readable(copy));
      }
      if (verdicts.get(copy.id) === "yes") {
        return copy;
      }
      if (verdicts.get(copy.id) === "unknown") {
        unsure ??= copy;
      }
    }
    return null;
  };
  if (reminder.copyFolderId) {
    const there = await search({ headerMessageId: reminder.messageId, folderId: reminder.copyFolderId }, 10).catch(() => []);
    const copy = await pick(there);
    if (copy) {
      return { copy, found: true };
    }
  }
  const everywhere = await search({ headerMessageId: reminder.messageId }, 10).catch(() => []);
  const copy = (await pick(everywhere)) || unsure;
  return { copy, found: verdicts.size > 0 };
}

/**
 * The email a recipient wrote separately, as openEmail takes it: { messageId,
 * copyFolderId }. Notes from before 0.5.2 don't have its Message-ID: it's
 * looked up by its sender and time, preferring the same subject.
 */
async function separateEmail(note) {
  if (note.messageId) {
    return { messageId: note.messageId, copyFolderId: note.folderId ?? null };
  }
  if (!note.email || !Number.isFinite(note.at)) {
    return null;
  }
  const found = await search({ author: note.email, fromDate: new Date(note.at - MINUTE), toDate: new Date(note.at + MINUTE) }, 10).catch(() => []);
  const match = found.find(m => (m.subject || "") === (note.subject || "")) ?? found[0];
  return match ? { messageId: cleanMessageId(match.headerMessageId), copyFolderId: match.folder?.id ?? null } : null;
}

/**
 * Opens a reminder's email, in a tab or a window as Thunderbird is set to.
 * Returns "opened"; "unreadable" if Thunderbird lists the email but can't
 * load it until it has checked its folders again; or "missing".
 */
async function openEmail(reminder) {
  for (const retry of [false, true]) {
    const { copy, found } = await copyToOpen(reminder);
    if (!copy && (found || retry)) {
      return "unreadable";
    }
    // Without a copy of its own to go by, the add-on lets Thunderbird look.
    const opened = messenger.messageDisplay.open(copy ? { messageId: copy.id } : { headerMessageId: reminder.messageId }).then(
      tab => {
        // In a tab, Thunderbird leaves its window where it is: behind the
        // full list, when that has a window of its own.
        if (Number.isInteger(tab?.windowId)) {
          messenger.windows.update(tab.windowId, { focused: true }).catch(() => {});
        }
        return "opened";
      },
      e => {
        console.warn("Reply Reminder: could not open the email", e);
        return "missing";
      }
    );
    const result = await Promise.race([opened, new Promise(resolve => setTimeout(resolve, OPEN_WAIT_MS, "slow"))]);
    if (result !== "slow") {
      return result;
    }
    // Not loaded yet. If that's because Thunderbird has just found out the
    // mail server no longer has this copy, it has dropped the copy by now:
    // then try another one. Otherwise it's just slow.
    const dropped = copy && (await messenger.messages.get(copy.id).then(m => !m, () => true));
    if (!dropped) {
      return "opened";
    }
  }
  return "unreadable";
}

// ---------------------------------------------------------------------------
// The count on the Reminders button, the next alarm, the notification

const NEXT_ALARM = "next-due";
const CHECK_ALARM = "check";
const CHECK_MINUTES = 30;
const BADGE_COLOR = "#B45309";
const NOTIFICATION = "due";

async function showCount(reminders, settings) {
  const due = reminders.filter(r => r.status === "due").length;
  try {
    await messenger.action.setBadgeText({ text: settings.badge && due ? String(due) : "" });
    await messenger.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
    await messenger.action.setBadgeTextColor?.({ color: "#FFFFFF" });
    await messenger.action.setTitle({ title: due ? t("remindersTitleDue", due) : null });
  } catch (e) {
    console.warn("Reply Reminder: could not update the Reminders button", e);
  }
}

async function scheduleNext(reminders) {
  const times = reminders.filter(r => r.status === "waiting").map(r => r.dueAt);
  // A scheduled email your server sends: its reminder starts then.
  const start = await nextScheduledStart();
  if (start !== null) {
    times.push(start);
  }
  if (!times.length) {
    await messenger.alarms.clear(NEXT_ALARM);
    return;
  }
  await messenger.alarms.create(NEXT_ALARM, { when: Math.max(Math.min(...times), Date.now() + 1000) });
}

/** "Elena Popescu", "elena@example.com", or "Elena Popescu and 2 more": who you wrote to, or who wrote to you. */
function whoLabel(reminder) {
  const people = isReceived(reminder) ? [reminder.from].filter(p => p?.email) : everyone(reminder);
  if (!people.length) {
    return "";
  }
  const first = people[0].name || people[0].email;
  return people.length === 1 ? first : t("whoAndMore", first, people.length - 1);
}

async function notify(reminders, settings) {
  if (!settings.notify || !reminders.length) {
    return;
  }
  let title;
  const lines = [];
  if (reminders.length === 1) {
    const [r] = reminders;
    const who = whoLabel(r);
    const sent = T.formatDayDate(new Date(r.sentAt));
    if (isReceived(r)) {
      title = t("notifyReminder", who);
      lines.push(`“${r.subject || t("noSubject")}”`);
      lines.push(r.from?.name ? t("notifyReceivedFrom", sent, r.from.email) : t("notifyReceived", sent));
    } else {
      title = r.reason === "bounced" ? t("notifyBounced", who) : t("notifyNoReply", who);
      lines.push(`“${r.subject || t("noSubject")}”`);
      const first = everyone(r)[0];
      lines.push(first?.name ? t("notifySentTo", sent, first.email) : t("notifySent", sent));
    }
  } else {
    title = t(reminders.some(isReceived) ? "notifyManyDue" : "notifyMany", reminders.length);
    for (const r of reminders.slice(0, 3)) {
      lines.push(`“${r.subject || t("noSubject")}”`);
    }
    if (reminders.length > 3) {
      lines.push(t("notifyMore", reminders.length - 3));
    }
  }
  lines.push(t("notifyClick"));
  try {
    await messenger.notifications.create(NOTIFICATION, {
      type: "basic",
      iconUrl: messenger.runtime.getURL("icons/addon-64.png"),
      title,
      message: lines.join("\n"),
    });
    await messenger.storage.session.set({ notified: reminders.map(r => r.id) });
  } catch (e) {
    console.error("Reply Reminder: could not show the notification", e);
  }
}

/**
 * Clicking the notification opens what the Reminders button opens: the
 * popup, or the full list. Without the button, it opens the email.
 */
async function openFromNotification(id) {
  if (id !== NOTIFICATION) {
    return;
  }
  if ((await loadSettings()).clickOpens === "list") {
    await openList();
    return;
  }
  try {
    if (await messenger.action.openPopup()) {
      return;
    }
  } catch (e) {
    // The Reminders button isn't in the toolbar.
  }
  const { notified } = await messenger.storage.session.get("notified");
  const reminder = notified?.length ? await ReminderStore.get(notified[0]) : null;
  if (reminder) {
    await openEmail(reminder);
  }
}

/**
 * After reminders changed: their tags, the count, the next alarm, and a
 * notification for the ones that just became due.
 */
async function changed(reminders, round = null) {
  const settings = round?.settings ?? (await loadSettings());
  const latest = new Map();
  for (const reminder of reminders) {
    latest.set(reminder.id, reminder);
  }
  for (const reminder of latest.values()) {
    await syncTags(reminder, settings);
  }
  const active = await ReminderStore.active();
  await showCount(active, settings);
  await scheduleNext(active);
  if (latest.size) {
    await refreshDisplayButtons(active);
  }
  await notify((round?.newlyDue ?? []).filter(r => latest.get(r.id)?.status === "due"), settings);
  tellPages();
}

/** Tells the add-on's open pages, such as the full list, that reminders changed. */
function tellPages() {
  messenger.runtime.sendMessage({ type: "changed" }).catch(() => {
    // No page is open.
  });
}

/** Whether a reminder's email should have one of the add-on's tags now. */
const wantsTag = (reminder, settings) =>
  (reminder.status === "waiting" && settings.tagWaiting && !isReceived(reminder)) || (reminder.status === "due" && settings.tagNoReply);

/** The regular check: due reminders, tags that couldn't be set yet, the history. */
async function regularCheck() {
  // Emails your server sent: their reminders start, or learn the sent copy's Message-ID.
  const started = [...(await startScheduledEmails()), ...(await confirmSentCopies())];
  if (started.length) {
    await changed(started);
  }
  await processDue();
  const settings = await loadSettings();
  await cleanHistory(settings);
  // Tags that couldn't go on yet: the email waited in the Outbox, or
  // Thunderbird didn't list its copy in Sent yet.
  const untagged = (await ReminderStore.active()).filter(r => wantsTag(r, settings) && !r.tagged).slice(0, 5);
  if (untagged.length) {
    await changed(untagged);
  }
}

// A minute after an email left the Outbox, if its copy in Sent wasn't listed yet.
const RETAG_ALARM = "retag";

/**
 * Thunderbird deletes an email from the Outbox once it has sent it. The copy
 * in Sent doesn't have the tags the Outbox copy had, and no other event says
 * it's there (no new mail, copy or move), so the tags go on it now, not at the
 * next regular check. If Thunderbird doesn't list that copy yet, the check
 * runs again a minute later.
 */
async function leftOutbox(messageIds) {
  const reminders = (await ReminderStore.active()).filter(r => messageIds.includes(r.messageId));
  if (!reminders.length) {
    return;
  }
  await changed(reminders);
  const settings = await loadSettings();
  const after = await Promise.all(reminders.map(r => ReminderStore.get(r.id)));
  if (after.some(r => r && wantsTag(r, settings) && !r.tagged)) {
    await messenger.alarms.create(RETAG_ALARM, { when: Date.now() + MINUTE });
  }
}

async function startUp() {
  await messenger.alarms.create(CHECK_ALARM, { periodInMinutes: CHECK_MINUTES });
  await applyClickMode(await loadSettings());
  await regularCheck();
  await refreshDisplayButtons();
}

// ---------------------------------------------------------------------------
// Settings: a change on the settings page takes effect right away. Reminders
// already set keep their time; new choices, the time of day and working days
// apply to reminders set from then on.

const REMINDERS_POPUP = "reminders/popup.html";

/** Clicking the Reminders button opens the short popup, or the full list. */
async function applyClickMode(settings) {
  try {
    await messenger.action.setPopup({ popup: settings.clickOpens === "list" ? "" : REMINDERS_POPUP });
  } catch (e) {
    console.warn("Reply Reminder: could not set what the Reminders button opens", e);
  }
}

async function settingsChanged(oldRaw) {
  const before = ReminderSettings.normalize(oldRaw);
  const settings = await loadSettings();
  await applyClickMode(settings);
  const active = await ReminderStore.active();
  for (const reminder of active) {
    if (
      (reminder.status === "due" && before.tagNoReply !== settings.tagNoReply) ||
      (reminder.status === "waiting" && before.tagWaiting !== settings.tagWaiting)
    ) {
      await syncTags(reminder, settings);
    }
  }
  await showCount(active, settings);
  if (settings.historyDays && settings.historyDays !== before.historyDays) {
    // A shorter history takes effect now, not at the next daily clean-up.
    await messenger.storage.local.remove("historyCleanedAt");
    await cleanHistory(settings);
  }
  tellPages();
}

messenger.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.settings) {
    job(() => settingsChanged(changes.settings.oldValue)).catch(e => console.error("Reply Reminder: could not apply the settings", e));
  }
});

// With no popup set, clicking the Reminders button opens the full list.
messenger.action.onClicked.addListener(() => {
  openList().catch(e => console.error("Reply Reminder: could not open the full list", e));
});

messenger.messages.onNewMailReceived.addListener(
  (folder, list) => job(() => checkNewMail(folder, list)).catch(e => console.error("Reply Reminder: could not check new mail", e)),
  true
);

messenger.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === NEXT_ALARM || alarm.name === CHECK_ALARM || alarm.name === RETAG_ALARM) {
    return job(regularCheck).catch(e => console.error("Reply Reminder: the check for due reminders failed", e));
  }
  return undefined;
});

// Every deletion anywhere in Thunderbird ends up here; only the Outbox's
// matter: they're emails that have just gone out.
messenger.messages.onDeleted.addListener(list => {
  const ids = (list?.messages || []).filter(m => isOutbox(m.folder)).map(m => cleanMessageId(m.headerMessageId));
  if (list?.id) {
    messenger.messages.abortList(list.id).catch(() => {});
  }
  if (!ids.some(Boolean)) {
    return undefined;
  }
  return job(() => leftOutbox(ids.filter(Boolean))).catch(e => console.error("Reply Reminder: could not tag the copy in Sent", e));
});

messenger.notifications.onClicked.addListener(id =>
  openFromNotification(id).catch(e => console.error("Reply Reminder: could not open the reminders", e))
);

messenger.runtime.onStartup.addListener(() => job(startUp).catch(e => console.error("Reply Reminder: start-up failed", e)));
messenger.runtime.onInstalled.addListener(() => job(startUp).catch(e => console.error("Reply Reminder: start-up failed", e)));

// Turned off and on again in Add-ons and Themes, the add-on starts without
// onStartup or onInstalled: Thunderbird has dropped its alarms, and the
// Reminders button has its popup from the manifest again. Every time the
// background page starts, this puts both right.
(async () => {
  if (!(await messenger.alarms.get(CHECK_ALARM))) {
    await messenger.alarms.create(CHECK_ALARM, { periodInMinutes: CHECK_MINUTES });
    await job(async () => scheduleNext(await ReminderStore.active()));
  }
  await applyClickMode(await loadSettings());
})().catch(e => console.error("Reply Reminder: could not get ready", e));

// ---------------------------------------------------------------------------
// Reminders on emails you already sent: the Remind button above an email, and
// "Remind me if no reply…" when you right-click emails you sent.

// Emails in these folders haven't been sent.
const UNSENT_FOLDERS = ["drafts", "templates", "outbox"];
// The most emails one right-click sets reminders on.
const MAX_SENT_SELECTION = 100;
// The most emails the Remind popup checks for replies.
const MAX_REPLY_CHECKS = 20;
// The most replies from before a reminder that it keeps track of.
const MAX_EARLIER_REPLIES = 50;
const MENU_ID = "remind-sent";
const SENT_WINDOW = { width: 380, height: 560 };

/** The sender's address alone, in lower case. */
function authorAddress(message) {
  const author = String(message?.author ?? "");
  const match = /<([^<>]*)>\s*$/.exec(author);
  return (match ? match[1] : author).trim().toLowerCase();
}

/** An email that can have a reminder: one you sent or received, not a draft or one waiting to go out. */
function remindable(message) {
  if (!message?.folder || message.external) {
    return false;
  }
  return !(message.folder.specialUse || []).some(use => UNSENT_FOLDERS.includes(use));
}

/** An email you sent, from any of your identities, that has gone out. */
function sentByMe(message, mine) {
  if (!message?.folder || message.external) {
    return false;
  }
  const uses = message.folder.specialUse || [];
  if (uses.some(use => UNSENT_FOLDERS.includes(use))) {
    return false;
  }
  return uses.includes("sent") || mine.has(authorAddress(message));
}

/** The messages in a message list, from all its pages, up to `limit`. */
async function allMessages(list, limit = Infinity) {
  if (Array.isArray(list)) {
    return list.slice(0, limit);
  }
  const found = [];
  let page = list;
  while (page) {
    found.push(...(page.messages || []));
    if (!page.id) {
      break;
    }
    if (found.length >= limit) {
      await messenger.messages.abortList(page.id).catch(() => {});
      break;
    }
    page = await messenger.messages.continueList(page.id);
  }
  return found.slice(0, limit);
}

const validIds = ids => (Array.isArray(ids) ? ids.filter(Number.isInteger).slice(0, MAX_SENT_SELECTION) : []);
const cleanIds = ids => (Array.isArray(ids) ? [...new Set(ids.map(cleanMessageId).filter(Boolean))].slice(0, MAX_EARLIER_REPLIES) : null);

async function messagesById(ids) {
  const found = await Promise.all(ids.map(id => messenger.messages.get(id).catch(() => null)));
  return found.filter(Boolean);
}

/** Your identity an email came to: one in its To or Cc, preferring the account it's in. */
async function receiverOf(message, identities) {
  const people = await parseAddresses([...(message.recipients || []), ...(message.ccList || [])]);
  const named = identity => people.some(p => sameAddress(p.email, identity.email));
  const here = identity => identity.accountId === message.folder?.accountId;
  return (identities.find(i => named(i) && here(i)) ?? identities.find(named) ?? identities.find(here))?.id ?? null;
}

/** The identity an email was sent from, preferring the account it's in. */
function identityOf(message, identities) {
  const author = authorAddress(message);
  const same = identity => sameAddress(identity.email, author);
  return (identities.find(i => same(i) && i.accountId === message.folder?.accountId) ?? identities.find(same))?.id ?? null;
}

/**
 * The Remind button above an email: on for one email you sent or received,
 * with the day of its reminder ("Remind · Mon 14", "Remind · due"); off for a
 * draft, an email waiting to go out, or several emails.
 *
 * Thunderbird answers these calls only once it has drawn the email's header,
 * which never happens while the header is hidden (when several emails are
 * selected), so they're made without waiting for the answer (see
 * DEVELOPMENT.md). Thunderbird still handles them in order.
 */
function showOnDisplayButton(tabId, messages, mine, reminders) {
  const action = messenger.messageDisplayAction;
  const [message] = messages;
  let enabled = false;
  let label = null;
  let title = t("remindTitleUnsent");
  if (messages.length === 1 && remindable(message)) {
    const received = !sentByMe(message, mine);
    const messageId = cleanMessageId(message.headerMessageId);
    const reminder = reminders.find(r => r.messageId === messageId);
    enabled = true;
    title = received ? t("remindTitleReceived") : null;
    if (reminder?.status === "due") {
      label = t("remindLabelDue");
      title = t(isReceived(reminder) ? "remindTitleDueReceived" : "remindTitleDue");
    } else if (reminder) {
      const due = new Date(reminder.dueAt);
      label = t("remindLabelSet", T.shortDay(due));
      title = t(isReceived(reminder) ? "remindTitleSetReceived" : "remindTitleSet", T.formatDateTime(due));
    }
  }
  const calls = [enabled ? action.enable(tabId) : action.disable(tabId), action.setLabel({ tabId, label }), action.setTitle({ tabId, title })];
  for (const call of calls) {
    // Fails only if the tab has closed in the meantime.
    call.catch(() => {});
  }
}

/** Brings the Remind buttons above the emails shown right now up to date. */
async function refreshDisplayButtons(reminders = null) {
  let tabs = [];
  try {
    tabs = (await messenger.tabs.query({})).filter(tab => tab.type === "mail" || tab.type === "messageDisplay");
  } catch (e) {
    return;
  }
  if (!tabs.length) {
    return;
  }
  const mine = await myAddresses();
  const active = reminders ?? (await ReminderStore.active());
  for (const tab of tabs) {
    try {
      const messages = await allMessages(await messenger.messageDisplay.getDisplayedMessages(tab.id), 2);
      showOnDisplayButton(tab.id, messages, mine, active);
    } catch (e) {
      // The tab has closed in the meantime.
    }
  }
}

async function showForDisplayed(tab, list) {
  await loadSettings();
  const messages = await allMessages(list, 2);
  showOnDisplayButton(tab.id, messages, await myAddresses(), await ReminderStore.active());
}

// The Remind button above an email is off until an email you sent is shown.
messenger.messageDisplayAction.disable().catch(() => {});

messenger.messageDisplay.onMessagesDisplayed.addListener((tab, list) =>
  showForDisplayed(tab, list).catch(e => console.error("Reply Reminder: could not update the Remind button", e))
);

/** The right-click item. Thunderbird keeps it until the add-on is updated. */
async function createMenu() {
  await messenger.menus.removeAll();
  messenger.menus.create({ id: MENU_ID, title: t("menuRemindSent"), contexts: ["message_list"], visible: false });
}

/**
 * The right-click item: "Remind me if no reply…" when every email you
 * right-clicked is one you sent, "Remind me about this email…" when every one
 * is one you received; hidden for a mix, drafts and emails waiting to go out.
 */
async function showMenuFor(info) {
  const list = info.selectedMessages;
  if (list?.id) {
    messenger.messages.abortList(list.id).catch(() => {});
  }
  const first = list?.messages ?? [];
  const mine = await myAddresses();
  const sent = first.every(message => sentByMe(message, mine));
  const received = first.every(message => remindable(message) && !sentByMe(message, mine));
  const visible = first.length > 0 && (sent || received);
  const several = first.length > 1 || Boolean(list?.id);
  const title = sent ? t("menuRemindSent") : t(several ? "menuRemindReceivedMany" : "menuRemindReceived");
  await messenger.menus.update(MENU_ID, { visible, title });
  await messenger.menus.refresh();
}

/** The right-click item: the Remind popup, in a small window of its own, for emails of one kind. */
async function openSentWindow(info, tab) {
  const mine = await myAddresses();
  const all = (await allMessages(info.selectedMessages)).filter(remindable);
  // The kind of the first: emails you sent, or emails you received.
  const sentFirst = sentByMe(all[0], mine);
  const emails = all.filter(message => sentByMe(message, mine) === sentFirst);
  if (!emails.length) {
    return;
  }
  const ids = emails.slice(0, MAX_SENT_SELECTION).map(message => message.id);
  const url = messenger.runtime.getURL(`display/popup.html?ids=${ids.join(",")}&total=${emails.length}`);
  const { width, height } = SENT_WINDOW;
  const parent = tab?.windowId ? await messenger.windows.get(tab.windowId).catch(() => null) : null;
  const where = parent
    ? {
        left: Math.round(parent.left + (parent.width - width) / 2),
        top: Math.round(parent.top + Math.max(0, Math.min(120, (parent.height - height) / 2))),
      }
    : {};
  // One such window at a time: the last one is closed.
  const { sentWindow } = await messenger.storage.session.get("sentWindow");
  if (sentWindow) {
    await messenger.windows.remove(sentWindow).catch(() => {});
  }
  const created = await messenger.windows.create({ url, type: "popup", width, height, ...where, allowScriptsToClose: true });
  await messenger.storage.session.set({ sentWindow: created.id });
}

messenger.menus.onShown.addListener(info => {
  if (!info.contexts?.includes("message_list")) {
    return undefined;
  }
  return showMenuFor(info).catch(e => console.error("Reply Reminder: could not update the right-click menu", e));
});

// Hidden again once the menu closes, so it doesn't flash up for other emails.
messenger.menus.onHidden.addListener(() => messenger.menus.update(MENU_ID, { visible: false }).catch(() => {}));

messenger.menus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID) {
    return undefined;
  }
  return openSentWindow(info, tab).catch(e => console.error("Reply Reminder: could not open the Remind window", e));
});

messenger.runtime.onInstalled.addListener(() => createMenu().catch(e => console.error("Reply Reminder: could not add the right-click item", e)));

// ---------------------------------------------------------------------------
// Snooze, Done, the history and the full list

const DAY = 24 * 60 * MINUTE;
const LIST_PAGE = "reminders/list.html";
// The most reminders one request changes.
const MAX_ACTION_IDS = 5000;
const STATUSES = ["waiting", "due", "replied", "done"];

const stringIds = ids => (Array.isArray(ids) ? [...new Set(ids.filter(id => typeof id === "string"))].slice(0, MAX_ACTION_IDS) : []);

/** When a reminder joined the history (replied or done). */
const endedAt = reminder =>
  reminder.endedAt ?? reminder.doneAt ?? reminder.repliedAt ?? reminder.dueSince ?? reminder.dueAt ?? reminder.createdAt ?? 0;

/**
 * Deletes replied and done reminders the history no longer keeps, at most
 * once a day. Returns how many.
 */
async function cleanHistory(settings, now = Date.now()) {
  if (!settings.historyDays) {
    return 0;
  }
  const { historyCleanedAt } = await messenger.storage.local.get("historyCleanedAt");
  if (historyCleanedAt && historyCleanedAt <= now && now - historyCleanedAt < DAY) {
    return 0;
  }
  const cutoff = now - settings.historyDays * DAY;
  const old = (await ReminderStore.all()).filter(r => !ReminderStore.isActive(r) && endedAt(r) < cutoff).map(r => r.id);
  await ReminderStore.removeMany(old);
  await messenger.storage.local.set({ historyCleanedAt: now });
  if (old.length) {
    tellPages();
  }
  return old.length;
}

/**
 * Changes active reminders one by one; `changes(reminder)` says how.
 * Returns them as they were and as they are now.
 */
async function changeActive(ids, changes) {
  const before = [];
  const after = [];
  for (const id of ids) {
    const current = await ReminderStore.get(id);
    if (!ReminderStore.isActive(current)) {
      continue;
    }
    const updated = await ReminderStore.update(id, changes(current), ReminderStore.isActive);
    if (updated) {
      before.push(current);
      after.push(updated);
    }
  }
  if (after.length) {
    await changed(after);
  }
  return { before, after };
}

/** The full list, in a tab of the main window: the one already open, or a new one. */
// The add-on's pages that open in a window of their own, or in a tab: the
// full list and the settings. Each window's size at first, and the smallest
// it opens at. `${name}Tab`, `${name}Window` (session) and `${name}Bounds`
// (local) are where each is kept.
const PAGES = Object.freeze({
  list: Object.freeze({ path: LIST_PAGE, size: { width: 1040, height: 720 }, min: { width: 560, height: 400 } }),
  settings: Object.freeze({ path: "options/options.html", size: { width: 760, height: 760 }, min: { width: 480, height: 400 } }),
});

/**
 * Where a page's window opens: at the size and place you left it, as long
 * as that is on the screen; otherwise Thunderbird places it.
 */
function windowBounds(saved, screen, page = PAGES.list) {
  const number = value => typeof value === "number" && Number.isFinite(value);
  const fit = (value, fallback, min, max) => Math.round(Math.max(min, Math.min(Math.max(min, max), number(value) ? value : fallback)));
  const area = screen && number(screen.availWidth) && screen.availWidth > 0 && number(screen.availHeight) && screen.availHeight > 0 ? screen : null;
  const bounds = {
    width: fit(saved?.width, page.size.width, page.min.width, area ? area.availWidth : 4000),
    height: fit(saved?.height, page.size.height, page.min.height, area ? area.availHeight : 3000),
  };
  if (area && number(saved?.left) && number(saved?.top)) {
    const left = area.availLeft ?? 0;
    const top = area.availTop ?? 0;
    if (
      saved.left >= left &&
      saved.top >= top &&
      saved.left + bounds.width <= left + area.availWidth &&
      saved.top + bounds.height <= top + area.availHeight
    ) {
      bounds.left = Math.round(saved.left);
      bounds.top = Math.round(saved.top);
    }
  }
  return bounds;
}

function listWindowBounds(saved, screen) {
  return windowBounds(saved, screen, PAGES.list);
}

/**
 * Brings one of the add-on's pages ("list" or "settings") to the front if
 * it's open, in its window or in a tab. Otherwise opens it as set: in a
 * window of its own, or in a tab.
 */
async function openPage(name) {
  const page = PAGES[name];
  const tabKey = `${name}Tab`;
  const windowKey = `${name}Window`;
  const kept = await messenger.storage.session.get([tabKey, windowKey]);
  if (Number.isInteger(kept[tabKey])) {
    try {
      const tab = await messenger.tabs.update(kept[tabKey], { active: true });
      await messenger.windows.update(tab.windowId, { focused: true });
      return;
    } catch (e) {
      // It has been closed.
    }
  }
  if (Number.isInteger(kept[windowKey])) {
    try {
      await messenger.windows.update(kept[windowKey], { focused: true });
      return;
    } catch (e) {
      // It has been closed.
    }
  }
  const settings = await loadSettings();
  if (settings.listOpensIn === "tab") {
    const tab = await messenger.tabs.create({ url: messenger.runtime.getURL(`${page.path}?in=tab`) });
    await messenger.storage.session.set({ [tabKey]: tab.id });
    return;
  }
  const boundsKey = `${name}Bounds`;
  const saved = (await messenger.storage.local.get(boundsKey))[boundsKey];
  const win = await messenger.windows.create({
    type: "popup",
    url: messenger.runtime.getURL(`${page.path}?in=window`),
    ...windowBounds(saved, globalThis.screen, page),
  });
  await messenger.storage.session.set({ [windowKey]: win.id });
}

const openList = () => openPage("list");
const openSettings = () => openPage("settings");

// ---------------------------------------------------------------------------
// Follow-ups

/**
 * A follow-up's reminder: the earlier one's choice, or for a date you picked,
 * as many days as that date was from when you set the reminder (for an email
 * you'd sent before, that's later than sending it).
 */
function sameDelay(reminder) {
  if (T.isChoice(reminder.choice) && !("at" in reminder.choice)) {
    return { n: reminder.choice.n, u: reminder.choice.u };
  }
  const picked = Number.isFinite(reminder.choice?.at) ? reminder.choice.at : reminder.dueAt;
  const from = Number.isFinite(reminder.createdAt) ? reminder.createdAt : reminder.sentAt;
  const days = Math.round((picked - from) / DAY);
  return { n: Math.min(99, Math.max(1, Number.isFinite(days) ? days : 1)), u: "d" };
}

/** The follow-ups being written: reminder id → the compose window's tab. */
async function openFollowUps() {
  const all = await messenger.storage.session.get(null);
  const open = new Map();
  for (const [key, pending] of Object.entries(all)) {
    if (key.startsWith(PENDING) && pending?.followUpOf && !pending.closedAt) {
      open.set(pending.followUpOf, Number(key.slice(PENDING.length)));
    }
  }
  return open;
}

// ---------------------------------------------------------------------------
// Requests from the popups

/**
 * Reminders as the Reminders popup and the full list show them, each with the
 * address it was sent from (`from`). Reminders made before 0.5.1 only know
 * their identity, so its address stands in; if that identity is gone, the
 * address stays unknown. A reminder on an email you received gets the address
 * of yours it came to (`you`). `showFrom`: there's more than one address of
 * yours it could be, so the pages show it.
 */
async function forPages(reminders) {
  const identities = await messenger.identities.list().catch(() => []);
  const byId = new Map(identities.map(identity => [identity.id, identity]));
  const shown = reminders.map(r => {
    if (isReceived(r)) {
      // Which of your addresses it came to (`you`); `from` is who sent it.
      const identity = byId.get(r.identityId);
      return identity?.email ? { ...r, you: { name: identity.name || "", email: identity.email } } : r;
    }
    const identity = r.from?.email ? null : byId.get(r.identityId);
    return identity?.email ? { ...r, from: { name: identity.name || "", email: identity.email } } : r;
  });
  const yours = r => (isReceived(r) ? r.you?.email : r.from?.email);
  const addresses = new Set([...identities.map(identity => identity.email), ...shown.map(yours)].filter(Boolean).map(email => email.toLowerCase()));
  return { reminders: shown, showFrom: addresses.size > 1 };
}

const HANDLERS = {
  // The Remind popup opens: what's set for this email, and the settings.
  async composeState({ tabId }) {
    const settings = await loadSettings();
    const pending = await getPending(tabId);
    // Keeps the day on the button right if the window was open overnight.
    await showOnButton(tabId, pending, settings);
    const earlier = pending?.followUpOf ? await ReminderStore.get(pending.followUpOf) : null;
    const from = countsFrom(pending).getTime();
    return {
      pending,
      settings,
      followUpOf: earlier && { subject: earlier.subject, sentAt: earlier.sentAt },
      // A scheduled email: its reminder counts from when it goes out.
      startsAt: pending?.schedule && from > Date.now() ? from : null,
    };
  },

  setChoice({ tabId, choice, note }) {
    return serial(async () => {
      if (!Number.isInteger(tabId) || !T.isChoice(choice)) {
        return { ok: false };
      }
      if ("at" in choice && !T.isFarEnoughAhead(new Date(choice.at))) {
        return { ok: false, past: true };
      }
      const settings = await loadSettings();
      const current = (await getPending(tabId)) || {};
      const goesOut = countsFrom(current).getTime();
      if ("at" in choice && current.schedule && choice.at <= goesOut) {
        return { ok: false, beforeSend: goesOut }; // Before the scheduled email goes out.
      }
      const pending = { choice, note: cleanNote(typeof note === "string" ? note : current.note), ...stickyOf(current) };
      await setPending(tabId, pending);
      await showOnButton(tabId, pending, settings);
      return { ok: true };
    });
  },

  setNote({ tabId, note }) {
    return serial(async () => {
      const current = (await getPending(tabId)) || {};
      await setPending(tabId, { ...current, note: cleanNote(note) });
      return { ok: true };
    });
  },

  clearChoice({ tabId }) {
    return serial(async () => {
      // A follow-up stays one: sending it still ends the earlier email's
      // reminder. A scheduled email stays one: it keeps no reminder.
      const sticky = stickyOf(await getPending(tabId));
      if (Object.keys(sticky).length) {
        await setPending(tabId, { ...sticky, choice: null, note: "" });
      } else {
        await dropPending(tabId);
      }
      await showOnButton(tabId, null);
      return { ok: true };
    });
  },

  // The Reminders popup opens. Anything that has just become due is made due
  // first, so the popup never shows it as still waiting.
  async list() {
    const now = Date.now();
    if ((await ReminderStore.active()).some(r => r.status === "waiting" && r.dueAt <= now)) {
      await job(processDue);
    }
    const settings = await loadSettings();
    return { ...(await forPages(await ReminderStore.active())), settings, followUps: [...(await openFollowUps()).keys()] };
  },

  async open({ id }) {
    const reminder = await ReminderStore.get(id);
    const result = reminder ? await openEmail(reminder) : "missing";
    return { ok: result === "opened", reason: result };
  },

  // "Open this email" under "Elena wrote separately".
  async openSeparate({ id }) {
    const reminder = typeof id === "string" ? await ReminderStore.get(id) : null;
    const email = reminder?.separately ? await separateEmail(reminder.separately) : null;
    const result = email ? await openEmail(email) : "missing";
    return { ok: result === "opened", reason: result };
  },

  // Remove: gone for good, history included. `before` is for Undo.
  remove({ id, ids }) {
    const wanted = stringIds(ids ?? [id]);
    return job(async () => {
      const before = (await Promise.all(wanted.map(one => ReminderStore.get(one)))).filter(Boolean);
      await ReminderStore.removeMany(before.map(r => r.id));
      // Replied and done ones had their tags taken off already.
      await changed(before.filter(ReminderStore.isActive).map(r => ({ ...r, status: "removed" })));
      return { ok: true, count: before.length, before };
    });
  },

  // Every reminder, history included, for the full list.
  async listAll() {
    const now = Date.now();
    if ((await ReminderStore.active()).some(r => r.status === "waiting" && r.dueAt <= now)) {
      await job(processDue);
    }
    const settings = await loadSettings();
    return { ...(await forPages(await ReminderStore.all())), settings, followUps: [...(await openFollowUps()).keys()] };
  },

  // Snooze: due or waiting reminders wait again, until the time chosen.
  snooze({ ids, choice }) {
    const wanted = stringIds(ids);
    if (!wanted.length || !T.isChoice(choice)) {
      return { ok: false };
    }
    if ("at" in choice && !T.isFarEnoughAhead(new Date(choice.at))) {
      return { ok: false, past: true };
    }
    return job(async () => {
      const settings = await loadSettings();
      const now = Date.now();
      const dueAt = T.dueFor(choice, new Date(now), settings).getTime();
      const { before, after } = await changeActive(wanted, () => ({ status: "waiting", dueAt, dueSince: null, reason: null, snoozedAt: now }));
      return { ok: after.length > 0, count: after.length, dueAt, before };
    });
  },

  // Done: the reminder ends, and stays in the history.
  done({ ids }) {
    const wanted = stringIds(ids);
    if (!wanted.length) {
      return { ok: false };
    }
    return job(async () => {
      const now = Date.now();
      const { before, after } = await changeActive(wanted, () => ({ status: "done", doneAt: now, endedAt: now }));
      return { ok: after.length > 0, count: after.length, before };
    });
  },

  async openList() {
    await openList();
    return { ok: true };
  },

  async openSettings() {
    await openSettings();
    return { ok: true };
  },

  // Write follow-up: Reply All to your own email, with the reminder set to
  // the same delay. A follow-up already being written comes to the front.
  async followUp({ id }) {
    const reminder = typeof id === "string" ? await ReminderStore.get(id) : null;
    if (!ReminderStore.isActive(reminder)) {
      return { ok: false, reason: "missing" };
    }
    if (isReceived(reminder)) {
      return HANDLERS.reply({ id });
    }
    const open = (await openFollowUps()).get(id);
    if (Number.isInteger(open)) {
      try {
        const tab = await messenger.tabs.get(open);
        await messenger.windows.update(tab.windowId, { focused: true });
        return { ok: true, existing: true };
      } catch (e) {
        // It has been closed.
      }
    }
    const { copy, found } = await copyToOpen(reminder);
    if (!copy) {
      return { ok: false, reason: found ? "unreadable" : "missing" };
    }
    const settings = await loadSettings();
    const pending = { choice: sameDelay(reminder), note: reminder.note || "", followUpOf: reminder.id };
    let tab;
    try {
      tab = await messenger.compose.beginReply(copy.id, "replyToAll");
    } catch (e) {
      console.error("Reply Reminder: could not start the follow-up", e);
      return { ok: false, reason: "failed" };
    }
    await serial(() => setPending(tab.id, pending));
    await showOnButton(tab.id, pending, settings);
    tellPages();
    return { ok: true, dueAt: T.dueFor(pending.choice, new Date(), settings).getTime() };
  },

  // Reply, on a reminder for an email you received: Thunderbird's Reply to
  // whoever sent it. Sending it ends the reminder, if it ends when you reply.
  async reply({ id }) {
    const reminder = typeof id === "string" ? await ReminderStore.get(id) : null;
    if (!ReminderStore.isActive(reminder)) {
      return { ok: false, reason: "missing" };
    }
    const { copy, found } = await copyToOpen(reminder);
    if (!copy) {
      return { ok: false, reason: found ? "unreadable" : "missing" };
    }
    try {
      await messenger.compose.beginReply(copy.id, "replyToSender");
    } catch (e) {
      console.error("Reply Reminder: could not start the reply", e);
      return { ok: false, reason: "failed" };
    }
    return { ok: true };
  },

  // How many reminders in the history a shorter history would delete now.
  // The settings page: whether Schedule Send is connected.
  scheduleSend() {
    return scheduleSendStatus();
  },

  async historyOlderThan({ days }) {
    if (!ReminderSettings.HISTORY_DAYS.includes(days) || !days) {
      return { count: 0 };
    }
    const cutoff = Date.now() - days * DAY;
    return { count: (await ReminderStore.all()).filter(r => !ReminderStore.isActive(r) && endedAt(r) < cutoff).length };
  },

  // The Remind popup for emails you sent or received opens: the email above
  // which it was opened (tabId), or the ones you right-clicked (messageIds).
  // Emails of one kind, the first one's: "sent" or "received".
  async emailState({ tabId, messageIds }) {
    const settings = await loadSettings();
    const mine = await myAddresses();
    const messages = Number.isInteger(tabId)
      ? await allMessages(await messenger.messageDisplay.getDisplayedMessages(tabId), MAX_SENT_SELECTION)
      : await messagesById(validIds(messageIds));
    const active = new Map((await ReminderStore.active()).map(r => [r.messageId, r]));
    const emails = [];
    for (const message of messages.filter(remindable)) {
      emails.push({
        id: message.id,
        kind: sentByMe(message, mine) ? "sent" : "received",
        subject: message.subject || "",
        from: await senderOf(message),
        to: await parseAddresses(message.recipients),
        cc: await parseAddresses(message.ccList),
        sentAt: timeOf(message),
        reminder: active.get(cleanMessageId(message.headerMessageId)) ?? null,
      });
    }
    return { settings, emails: emails.filter(email => email.kind === emails[0].kind) };
  },

  // A reminder on emails you received, counted from now. One that's already
  // set is changed. It ends when you reply if `endOnReply` (else as the
  // settings say).
  setReceived({ messageIds, choice, note, endOnReply }) {
    const ids = validIds(messageIds);
    if (!ids.length || !T.isChoice(choice)) {
      return { ok: false };
    }
    if ("at" in choice && !T.isFarEnoughAhead(new Date(choice.at))) {
      return { ok: false, past: true };
    }
    return job(async () => {
      const settings = await loadSettings();
      const mine = await myAddresses();
      const identities = await messenger.identities.list().catch(() => []);
      const now = Date.now();
      const dueAt = T.dueFor(choice, new Date(now), settings).getTime();
      const ends = typeof endOnReply === "boolean" ? endOnReply : settings.endOnReply;
      const active = new Map((await ReminderStore.active()).map(r => [r.messageId, r]));
      const saved = [];
      for (const message of await messagesById(ids)) {
        const messageId = cleanMessageId(message.headerMessageId);
        if (!messageId || !remindable(message) || sentByMe(message, mine)) {
          continue;
        }
        const current = active.get(messageId);
        if (current) {
          const changes = { choice, dueAt, status: "waiting", dueSince: null, reason: null, endOnReply: ends };
          if (typeof note === "string") {
            changes.note = cleanNote(note);
          }
          const updated = await ReminderStore.update(current.id, changes, ReminderStore.isActive);
          if (updated) {
            active.set(messageId, updated);
            saved.push(updated);
          }
          continue;
        }
        const reminder = await ReminderStore.add({
          id: crypto.randomUUID(),
          kind: "received",
          messageId,
          subject: message.subject || "",
          from: await senderOf(message),
          to: await parseAddresses(message.recipients),
          cc: await parseAddresses(message.ccList),
          bcc: [],
          identityId: await receiverOf(message, identities),
          sentAt: timeOf(message),
          dueAt,
          choice,
          note: cleanNote(note),
          endOnReply: ends,
          status: "waiting",
          createdAt: now,
          copyFolderId: message.folder.id,
        });
        active.set(messageId, reminder);
        saved.push(reminder);
      }
      if (saved.length) {
        await changed(saved);
      }
      return { ok: saved.length > 0 };
    });
  },

  // "End it when I reply" in the Remind popup, on a reminder already set.
  async setEndOnReply({ id, endOnReply }) {
    const updated =
      typeof id === "string" && typeof endOnReply === "boolean"
        ? await ReminderStore.update(id, { endOnReply }, r => ReminderStore.isActive(r) && isReceived(r))
        : null;
    return { ok: Boolean(updated) };
  },

  // Replies that are already there, for "Elena already replied on …". Each
  // email gets { replies: their Message-IDs, latest: { name, email, at } }.
  async repliedCheck({ messageIds }) {
    const mine = await myAddresses();
    const results = {};
    for (const message of await messagesById(validIds(messageIds).slice(0, MAX_REPLY_CHECKS))) {
      const email = {
        messageId: cleanMessageId(message.headerMessageId),
        subject: message.subject || "",
        people: await parseAddresses([...(message.recipients || []), ...(message.ccList || []), ...(message.bccList || [])]),
        sentAt: timeOf(message),
      };
      const replies = [];
      let latest = null;
      for await (const { message: reply, from, verdict } of answersTo(email, mine)) {
        if (verdict !== "reply") {
          continue;
        }
        replies.push(cleanMessageId(reply.headerMessageId));
        const at = timeOf(reply);
        if (!latest || at > latest.at) {
          latest = { name: from.name || "", email: from.email, at };
        }
      }
      results[message.id] = { replies: cleanIds(replies), latest };
    }
    return { results };
  },

  // A reminder on emails you sent, counted from now. One that's already set
  // is changed. `earlierReplies` are the replies the popup found, by email.
  setSent({ messageIds, choice, note, earlierReplies }) {
    const ids = validIds(messageIds);
    if (!ids.length || !T.isChoice(choice)) {
      return { ok: false };
    }
    if ("at" in choice && !T.isFarEnoughAhead(new Date(choice.at))) {
      return { ok: false, past: true };
    }
    return job(async () => {
      const settings = await loadSettings();
      const mine = await myAddresses();
      const identities = await messenger.identities.list().catch(() => []);
      const now = Date.now();
      const dueAt = T.dueFor(choice, new Date(now), settings).getTime();
      const active = new Map((await ReminderStore.active()).map(r => [r.messageId, r]));
      const saved = [];
      for (const message of await messagesById(ids)) {
        const messageId = cleanMessageId(message.headerMessageId);
        if (!messageId || !sentByMe(message, mine)) {
          continue;
        }
        const earlier = cleanIds(earlierReplies?.[message.id]);
        const current = active.get(messageId);
        if (current) {
          const changes = { choice, dueAt, status: "waiting", dueSince: null, reason: null };
          if (typeof note === "string") {
            changes.note = cleanNote(note);
          }
          if (earlier) {
            changes.earlierReplies = cleanIds([...(current.earlierReplies || []), ...earlier]);
          }
          const updated = await ReminderStore.update(current.id, changes, ReminderStore.isActive);
          if (updated) {
            active.set(messageId, updated);
            saved.push(updated);
          }
          continue;
        }
        const reminder = await ReminderStore.add({
          id: crypto.randomUUID(),
          messageId,
          subject: message.subject || "",
          to: await parseAddresses(message.recipients),
          cc: await parseAddresses(message.ccList),
          bcc: await parseAddresses(message.bccList),
          identityId: identityOf(message, identities),
          from: await senderOf(message),
          sentAt: timeOf(message),
          dueAt,
          choice,
          note: cleanNote(note),
          mode: "sent",
          status: "waiting",
          createdAt: now,
          copyFolderId: message.folder.id,
          earlierReplies: earlier,
        });
        active.set(messageId, reminder);
        saved.push(reminder);
      }
      if (saved.length) {
        await changed(saved);
      }
      return { ok: saved.length > 0 };
    });
  },

  // "Don't remind me" in the Remind popup for emails you sent.
  clearSent({ ids }) {
    const wanted = Array.isArray(ids) ? ids.filter(id => typeof id === "string") : [];
    return job(async () => {
      const gone = [];
      for (const id of wanted) {
        const reminder = await ReminderStore.get(id);
        if (reminder && ReminderStore.isActive(reminder)) {
          await ReminderStore.remove(id);
          gone.push({ ...reminder, status: "removed" });
        }
      }
      if (gone.length) {
        await changed(gone);
      }
      return { ok: true };
    });
  },

  // The note on a sent email's reminder, as you type it.
  async noteSent({ id, note }) {
    const updated = typeof id === "string" ? await ReminderStore.update(id, { note: cleanNote(note) }, ReminderStore.isActive) : null;
    return { ok: Boolean(updated) };
  },

  // Undo in the Reminders popup: the reminder as it was before it was removed.
  // Undo: reminders as they were before Snooze, Done or Remove. One that got
  // a reply in the meantime keeps it.
  restore({ reminder, reminders }) {
    const list = (Array.isArray(reminders) ? reminders : [reminder])
      .filter(r => typeof r?.id === "string" && typeof r.messageId === "string" && STATUSES.includes(r.status))
      .slice(0, MAX_ACTION_IDS);
    if (!list.length) {
      return { ok: false };
    }
    return job(async () => {
      const restored = [];
      for (const r of list) {
        const current = await ReminderStore.get(r.id);
        if (current?.status === "replied" && r.status !== "replied") {
          continue;
        }
        await ReminderStore.add(r);
        restored.push(r);
      }
      await changed(restored.filter(ReminderStore.isActive));
      return { ok: restored.length > 0, count: restored.length };
    });
  },
};

messenger.runtime.onMessage.addListener(message => {
  const handler = HANDLERS[message?.type];
  if (!handler) {
    return undefined;
  }
  return Promise.resolve(handler(message)).catch(e => {
    console.error(`Reply Reminder: "${message.type}" failed`, e);
    return { ok: false, error: String(e?.message || e) };
  });
});
