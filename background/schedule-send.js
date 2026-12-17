/* Reply Reminder – working with Schedule Send (1.8 or newer).
 *
 * Schedule Send files a scheduled email in Drafts › Scheduled and sends it
 * later: Thunderbird does, from a compose window it opens, or your own server.
 * It tells this add-on what happens to each scheduled email (its
 * DEVELOPMENT.md lists the messages), so the reminder set while writing waits
 * with the email ("scheduledEmails" in storage) and starts when the email goes
 * out:
 *
 *  - Thunderbird sends it: the window Schedule Send opens to send it gets the
 *    reminder back, and it's saved like any email you send.
 *  - Your server sends it: at the scheduled time. Schedule Send 1.8's server
 *    script keeps the scheduled copy's Message-ID, so replies refer to it. An
 *    older script gives the email a new one; then the copy it saves in Sent is
 *    looked for (same subject and recipients, sent at that time), and its
 *    Message-ID is used.
 *
 * Messages are accepted only from Schedule Send's add-on ID.
 *
 * A scheduled email's reminder:
 *   id, messageId   the scheduled copy's Message-ID, without < >
 *   sendAt          when it's scheduled to go out (ms)
 *   sender          "local" (Thunderbird sends it) or "server"
 *   choice, note, followUpOf  as set while writing; a follow-up without a
 *                   reminder has choice null, so sending it still ends the
 *                   earlier email's reminder
 *   subject, to, cc, bcc, identityId  of the scheduled copy
 *   createdAt
 *   startAt         when it went out, if later than sendAt (it was open for
 *                   editing at the scheduled time)
 *   checkAt         don't look at it again before this time (ms)
 */
"use strict";
/* global MINUTE, T, cleanMessageId, parseAddresses, getPending, setPending, dropPending, serial, PENDING,
   showOnButton, loadSettings, tellPages, search, timeOf, ReminderStore, scheduleNext, saveSent, MAX_ALSO_IDS,
   ReplyCheck */

const SCHEDULE_SEND_ID = "{0a290503-a759-4cb6-88a9-3ae89045dbe5}";
const SCHEDULED_KEY = "scheduledEmails";
const SCHEDULED_FOLDER = "Scheduled";
// Questions to Schedule Send get an answer within moments, or none.
const ASK_TIMEOUT_MS = 5 * 1000;
// Your server sends within a minute or so of the scheduled time.
const SERVER_GRACE_MS = 2 * MINUTE;
// A scheduled email that couldn't be looked at (open for editing, a search
// that failed) is looked at again after this long.
const RECHECK_MS = 5 * MINUTE;
// How long to look for the copy an older server script saved in Sent.
const LOOK_FOR_COPY_MS = 3 * 24 * 60 * MINUTE;
// The copy's Date is when the server sent it, which can be a little off.
const SENT_COPY_SLACK_MS = 10 * MINUTE;
// A scheduled email Thunderbird was to send, this long past its time, is
// looked at again: Schedule Send may no longer have it.
const STALE_MS = 24 * 60 * MINUTE;
// One Schedule Send doesn't answer about goes after this long.
const FORGET_MS = 30 * 24 * 60 * MINUTE;

async function loadScheduled() {
  const list = (await messenger.storage.local.get(SCHEDULED_KEY))[SCHEDULED_KEY];
  return Array.isArray(list) ? list : [];
}

async function saveScheduled(list) {
  await messenger.storage.local.set({ [SCHEDULED_KEY]: list });
}

/** Message-IDs from a message of Schedule Send's: strings, without < >, each once. */
function idList(value) {
  const list = (Array.isArray(value) ? value : [value]).filter(id => typeof id === "string");
  return [...new Set(list.map(cleanMessageId).filter(Boolean))];
}

/** Subject, recipients and identity of the scheduled copy, as Schedule Send tells them. */
async function emailFrom(facts) {
  const f = facts && typeof facts === "object" ? facts : {};
  return {
    subject: typeof f.subject === "string" ? f.subject : "",
    to: await parseAddresses(f.to),
    cc: await parseAddresses(f.cc),
    bcc: await parseAddresses(f.bcc),
    identityId: typeof f.identityId === "string" ? f.identityId : null,
  };
}

const startOf = record => (Number.isFinite(record.startAt) ? record.startAt : record.sendAt);
const isSentFolder = folder => (folder?.specialUse || []).includes("sent");
const isScheduledFolder = folder => folder?.name === SCHEDULED_FOLDER;
const isDraftsOrTrash = folder => (folder?.specialUse || []).some(use => use === "drafts" || use === "trash");

/** Asks Schedule Send something. Null if it isn't installed, is turned off or is older than 1.8. */
async function askScheduleSend(message) {
  let timer;
  try {
    return await Promise.race([
      messenger.runtime.sendMessage(SCHEDULE_SEND_ID, { v: 1, ...message }),
      new Promise(resolve => {
        timer = setTimeout(() => resolve(null), ASK_TIMEOUT_MS);
      }),
    ]);
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** When the next scheduled email your server sends needs a look: its reminder starts then. */
async function nextScheduledStart() {
  const times = (await loadScheduled())
    .filter(record => record.sender === "server")
    .map(record => Math.max(startOf(record) + SERVER_GRACE_MS, Number.isFinite(record.checkAt) ? record.checkAt : 0));
  return times.length ? Math.min(...times) : null;
}

async function updateScheduled(id, changes) {
  await serial(async () => {
    const list = await loadScheduled();
    const record = list.find(r => r.id === id);
    if (record) {
      Object.assign(record, changes);
      await saveScheduled(list);
    }
  });
}

/**
 * Removes a scheduled email's reminder: by its id, or by the email's
 * Message-IDs. Called inside serial().
 */
async function forgetScheduled({ id = null, messageIds = [] } = {}) {
  const ids = new Set(idList(messageIds));
  const list = await loadScheduled();
  const kept = list.filter(r => r.id !== id && !ids.has(r.messageId));
  if (kept.length !== list.length) {
    await saveScheduled(kept);
  }
}

/**
 * The window of a scheduled email closed without scheduling or sending it
 * again: the email stays scheduled, with the reminder as the window had it.
 * Called inside serial().
 */
async function keepWithScheduled(pending) {
  const { schedule } = pending;
  const ids = idList(schedule.messageIds);
  const list = await loadScheduled();
  const current = list.find(r => r.id === schedule.id) ?? list.find(r => ids.includes(r.messageId)) ?? null;
  const others = list.filter(r => r !== current);
  if (!pending.choice && !pending.followUpOf) {
    if (current) {
      await saveScheduled(others);
    }
    return;
  }
  if (!current && (!ids.length || !Number.isFinite(schedule.sendAt))) {
    return;
  }
  const facts = schedule.email ?? {};
  const record = {
    ...(current ?? {
      id: crypto.randomUUID(),
      messageId: ids[0],
      sendAt: schedule.sendAt,
      sender: schedule.sender === "server" ? "server" : "local",
      subject: facts.subject ?? "",
      to: facts.to ?? [],
      cc: facts.cc ?? [],
      bcc: facts.bcc ?? [],
      identityId: facts.identityId ?? null,
      createdAt: Date.now(),
    }),
    choice: pending.choice ?? null,
    note: pending.choice ? pending.note || "" : "",
  };
  delete record.followUpOf;
  if (pending.followUpOf) {
    record.followUpOf = pending.followUpOf;
  }
  await saveScheduled([...others, record]);
}

/** Ids of the scheduled emails open for editing right now. */
async function openScheduled() {
  const all = await messenger.storage.session.get(null);
  return new Set(
    Object.entries(all)
      .filter(([key, p]) => key.startsWith(PENDING) && p?.schedule?.id && !p.closedAt && !p.schedule.sending)
      .map(([, p]) => p.schedule.id)
  );
}

/** A compose window's entry for a scheduled email: its reminder, or none, and what it is. */
function pendingFor(record, schedule) {
  if (!record) {
    return { choice: null, note: "", schedule };
  }
  return {
    choice: record.choice,
    note: record.note || "",
    schedule,
    ...(record.followUpOf ? { followUpOf: record.followUpOf } : {}),
  };
}

// ---------------------------------------------------------------------------
// What Schedule Send tells

const FROM_SCHEDULE_SEND = {
  /**
   * An email was filed in Scheduled from this compose window, which closes
   * next. Its reminder waits with it; an earlier schedule of it goes.
   */
  async scheduled({ tabId, messageId, replaces, sendAt, sender, email }) {
    const id = idList(messageId)[0];
    if (!Number.isInteger(tabId) || !id || !Number.isFinite(sendAt)) {
      return { ok: false };
    }
    const facts = await emailFrom(email);
    const gone = new Set([id, ...idList(replaces)]);
    const { record, followUp } = await serial(async () => {
      const pending = await getPending(tabId);
      const editing = pending?.schedule?.id ?? null;
      const list = (await loadScheduled()).filter(r => r.id !== editing && !gone.has(r.messageId));
      let saved = null;
      if (pending?.choice || pending?.followUpOf) {
        saved = {
          id: editing ?? crypto.randomUUID(),
          messageId: id,
          sendAt,
          sender: sender === "server" ? "server" : "local",
          choice: pending.choice ?? null,
          note: pending.choice ? pending.note || "" : "",
          ...facts,
          createdAt: Date.now(),
          ...(pending.followUpOf ? { followUpOf: pending.followUpOf } : {}),
        };
        list.push(saved);
      }
      await saveScheduled(list);
      if (pending) {
        await dropPending(tabId);
      }
      return { record: saved, followUp: Boolean(pending?.followUpOf) };
    });
    if (followUp) {
      tellPages(); // No longer "Follow-up open".
    }
    await scheduleNext(await ReminderStore.active());
    return { ok: true, reminder: Boolean(record?.choice) };
  },

  /** You opened a scheduled email to edit it: its Remind button shows its reminder. */
  async opened({ tabId, messageIds, sendAt, sender, email }) {
    const ids = idList(messageIds);
    if (!Number.isInteger(tabId) || !ids.length) {
      return { ok: false };
    }
    const facts = await emailFrom(email);
    const found = await serial(async () => {
      const record = (await loadScheduled()).find(r => ids.includes(r.messageId)) ?? null;
      const pending = pendingFor(record, {
        id: record?.id ?? null,
        messageIds: ids,
        sendAt: Number.isFinite(sendAt) ? sendAt : (record?.sendAt ?? null),
        sender: sender === "server" ? "server" : "local",
        email: facts,
      });
      // This replaces "Remind on for every new email": the email has what was set when scheduling it.
      await setPending(tabId, pending);
      await showOnButton(tabId, pending, await loadSettings());
      return Boolean(record?.choice);
    });
    return { ok: true, reminder: found };
  },

  /** The window Schedule Send opened to send a due email: it gets the email's reminder. */
  async sending({ tabId, messageIds }) {
    const ids = idList(messageIds);
    if (!Number.isInteger(tabId) || !ids.length) {
      return { ok: false };
    }
    const found = await serial(async () => {
      const record = (await loadScheduled()).find(r => ids.includes(r.messageId)) ?? null;
      await setPending(tabId, pendingFor(record, { id: record?.id ?? null, messageIds: ids, sending: true }));
      return Boolean(record?.choice);
    });
    return { ok: true, reminder: found };
  },

  /** An edited scheduled email was filed back under a new Message-ID. */
  async refiled({ messageIds, messageId, sendAt, email }) {
    const from = idList(messageIds);
    const to = idList(messageId)[0];
    if (!from.length || !to) {
      return { ok: false };
    }
    const facts = email ? await emailFrom(email) : null;
    await serial(async () => {
      const now = Date.now();
      const list = await loadScheduled();
      let changedAny = false;
      for (const record of list) {
        if (!from.includes(record.messageId)) {
          continue;
        }
        record.messageId = to;
        if (Number.isFinite(sendAt)) {
          record.sendAt = sendAt;
        }
        if (facts) {
          Object.assign(record, facts);
        }
        if (record.sendAt <= now) {
          // It was open at the scheduled time, so it goes out now.
          record.startAt = now;
        }
        delete record.checkAt;
        changedAny = true;
      }
      if (changedAny) {
        await saveScheduled(list);
      }
      // A window still closing keeps up with the new Message-ID.
      const all = await messenger.storage.session.get(null);
      for (const [key, pending] of Object.entries(all)) {
        const schedule = pending?.schedule;
        if (key.startsWith(PENDING) && idList(schedule?.messageIds).some(id => from.includes(id))) {
          const messageIds = [to, ...idList(schedule.messageIds).filter(id => id !== to)];
          await messenger.storage.session.set({
            [key]: {
              ...pending,
              schedule: {
                ...schedule,
                messageIds,
                ...(Number.isFinite(sendAt) ? { sendAt } : {}),
                ...(facts ? { email: facts } : {}),
              },
            },
          });
        }
      }
    });
    await scheduleNext(await ReminderStore.active());
    return { ok: true };
  },

  /** The email was moved out of Scheduled or deleted: no reminder for it. */
  async cancelled({ messageIds }) {
    const ids = idList(messageIds);
    if (!ids.length) {
      return { ok: false };
    }
    await serial(() => forgetScheduled({ messageIds: ids }));
    await scheduleNext(await ReminderStore.active());
    return { ok: true };
  },
};

messenger.runtime.onMessageExternal.addListener((message, sender) => {
  if (sender?.id !== SCHEDULE_SEND_ID || !Object.hasOwn(FROM_SCHEDULE_SEND, message?.type)) {
    return undefined;
  }
  return Promise.resolve()
    .then(() => FROM_SCHEDULE_SEND[message.type](message))
    .catch(e => {
      console.error(`Reply Reminder: could not handle "${message.type}" from Schedule Send`, e);
      return { ok: false };
    });
});

// ---------------------------------------------------------------------------
// Emails your server sends

/** Starts the reminder of a scheduled email your server has sent. Returns the reminders it changed. */
async function startScheduledReminder(id, sentCopy) {
  return serial(async () => {
    const record = (await loadScheduled()).find(r => r.id === id);
    if (!record) {
      return [];
    }
    const settings = await loadSettings();
    const sentAt = startOf(record);
    const changed = await saveSent(
      record.choice && {
        id: crypto.randomUUID(),
        messageId: record.messageId,
        subject: record.subject ?? "",
        to: record.to ?? [],
        cc: record.cc ?? [],
        bcc: record.bcc ?? [],
        identityId: record.identityId ?? null,
        // Without the copy in Sent, the pages show the identity's address.
        from: await senderOf(sentCopy),
        sentAt,
        dueAt: T.dueFor(record.choice, new Date(sentAt), settings).getTime(),
        choice: record.choice,
        note: record.note || "",
        mode: "server",
        status: "waiting",
        createdAt: Date.now(),
        copyFolderId: sentCopy?.folder?.id ?? null,
        ...(sentCopy ? {} : { lookForCopy: { since: Date.now() } }),
      },
      record.followUpOf ?? null,
      sentAt
    );
    await forgetScheduled({ id: record.id });
    return changed;
  });
}

/**
 * Reminders on emails your server sends start at the scheduled time, once
 * the server has had a moment to send them. An email that was moved back to
 * Drafts or deleted instead was cancelled, and its reminder goes. Returns the
 * reminders it changed.
 */
async function startScheduledEmails(now = Date.now()) {
  const list = await loadScheduled();
  await forgetStale(list.filter(r => r.sender !== "server" && r.sendAt + STALE_MS <= now && !(r.checkAt > now)), now);
  const ready = list.filter(r => r.sender === "server" && startOf(r) + SERVER_GRACE_MS <= now && !(r.checkAt > now));
  if (!ready.length) {
    return [];
  }
  const open = await openScheduled();
  const changes = [];
  let status;
  for (const record of ready) {
    if (open.has(record.id)) {
      // Being edited: it starts once it's filed back.
      await updateScheduled(record.id, { checkAt: now + RECHECK_MS });
      continue;
    }
    let copies;
    try {
      copies = await search({ headerMessageId: record.messageId }, 20);
    } catch (e) {
      await updateScheduled(record.id, { checkAt: now + RECHECK_MS });
      continue;
    }
    const sentCopy = copies.find(copy => isSentFolder(copy.folder)) ?? null;
    const cancelled =
      !sentCopy && !copies.some(copy => isScheduledFolder(copy.folder)) && copies.some(copy => isDraftsOrTrash(copy.folder));
    if (cancelled) {
      // Moved back to Drafts, or deleted. Or open for editing since before
      // Thunderbird restarted, which only Schedule Send knows.
      status ??= await askScheduleSend({ type: "status", messageIds: ready.map(r => r.messageId) });
      if (Array.isArray(status?.open) && status.open.includes(record.messageId)) {
        await updateScheduled(record.id, { checkAt: now + RECHECK_MS });
      } else {
        await serial(() => forgetScheduled({ id: record.id }));
      }
      continue;
    }
    try {
      changes.push(...(await startScheduledReminder(record.id, sentCopy)));
    } catch (e) {
      console.error("Reply Reminder: could not start the reminder of a scheduled email", e);
      await updateScheduled(record.id, { checkAt: now + RECHECK_MS });
    }
  }
  return changes;
}

/**
 * Scheduled emails Thunderbird was to send a day ago or more: Schedule Send
 * sends them once Thunderbird is open, so they normally don't get here. One
 * Schedule Send no longer has goes, and so does one it hasn't answered about
 * for a month (it was removed).
 */
async function forgetStale(stale, now) {
  if (!stale.length) {
    return;
  }
  const status = await askScheduleSend({ type: "status", messageIds: stale.map(r => r.messageId) });
  const known = new Set([...(Array.isArray(status?.scheduled) ? status.scheduled : []), ...(Array.isArray(status?.open) ? status.open : [])]);
  for (const record of stale) {
    if (status?.ok ? !known.has(record.messageId) : record.sendAt + FORGET_MS <= now) {
      await serial(() => forgetScheduled({ id: record.id }));
    } else {
      await updateScheduled(record.id, { checkAt: now + STALE_MS });
    }
  }
}

/** The email addresses in a list of "Name <address>" strings, in lower case. */
const addressesIn = list =>
  new Set(
    (Array.isArray(list) ? list : [list])
      .flatMap(item => String(item ?? "").match(/[^\s<>,;"']+@[^\s<>,;"']+/g) ?? [])
      .map(address => address.toLowerCase())
  );

const sameAddresses = (a, b) => a.size === b.size && [...a].every(address => b.has(address));

/** Whether a message is the copy an older server script saved in Sent for this reminder's email. */
function sentCopyOf(reminder, message) {
  if (!isSentFolder(message.folder) || cleanMessageId(message.headerMessageId) === reminder.messageId) {
    return false;
  }
  if (String(message.subject ?? "").trim() !== String(reminder.subject ?? "").trim()) {
    return false;
  }
  if (timeOf(message) < reminder.sentAt - SENT_COPY_SLACK_MS) {
    return false;
  }
  const emails = people => new Set((people || []).map(p => String(p.email).toLowerCase()));
  return (
    sameAddresses(addressesIn(message.recipients), emails(reminder.to)) &&
    sameAddresses(addressesIn(message.ccList), emails(reminder.cc))
  );
}

/**
 * Reminders on emails your server sent wait to see the copy in Sent. With
 * Schedule Send 1.8's server script it has the scheduled Message-ID. An older
 * script gives the email a new one, so the copy is recognised by its subject,
 * recipients and time instead, and its Message-ID becomes the reminder's.
 * `newMessages`: only look at these (new mail in a Sent folder). Returns the
 * reminders it changed.
 */
async function confirmSentCopies(newMessages = null, now = Date.now()) {
  const active = await ReminderStore.active();
  const looking = active.filter(r => r.lookForCopy);
  if (!looking.length) {
    return [];
  }
  const taken = new Set(active.map(r => r.messageId));
  const changes = [];
  for (const reminder of looking) {
    let found = null;
    let renamed = false;
    try {
      const same = newMessages ?? (await search({ headerMessageId: reminder.messageId }, 10));
      found = same.find(m => isSentFolder(m.folder) && cleanMessageId(m.headerMessageId) === reminder.messageId) ?? null;
      const base = ReplyCheck.baseSubject(reminder.subject ?? "");
      if (!found && base) {
        // Thunderbird searches its stored subject, without "Re:" (see DEVELOPMENT.md).
        const candidates =
          newMessages ?? (await search({ subject: base.slice(0, 60), fromDate: new Date(reminder.sentAt - SENT_COPY_SLACK_MS) }, 50));
        found = candidates.find(m => sentCopyOf(reminder, m) && !taken.has(cleanMessageId(m.headerMessageId))) ?? null;
        renamed = Boolean(found);
      }
    } catch (e) {
      continue; // Looked for again at the next check.
    }
    let updated = null;
    if (found) {
      const messageId = cleanMessageId(found.headerMessageId);
      updated = await ReminderStore.update(
        reminder.id,
        {
          lookForCopy: null,
          copyFolderId: found.folder?.id ?? null,
          ...(renamed
            ? {
                messageId,
                alsoIds: [...new Set([...(reminder.alsoIds || []), reminder.messageId])].filter(id => id !== messageId).slice(-MAX_ALSO_IDS),
              }
            : {}),
        },
        r => Boolean(r.lookForCopy)
      );
      taken.add(messageId);
    } else if (!newMessages && now - (reminder.lookForCopy.since ?? 0) > LOOK_FOR_COPY_MS) {
      updated = await ReminderStore.update(reminder.id, { lookForCopy: null }, r => Boolean(r.lookForCopy));
    }
    if (updated) {
      changes.push(updated);
    }
  }
  return changes;
}

/** For the settings page: whether Schedule Send answers. */
async function scheduleSendStatus() {
  const answer = await askScheduleSend({ type: "hello" });
  return { connected: Boolean(answer?.ok), version: typeof answer?.version === "string" ? answer.version : null };
}
