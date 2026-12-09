/* Reply Reminder – background script. Thunderbird wakes it for the events it
 * listens to and may unload it in between, so everything it needs is kept in
 * storage, never only in memory. */
"use strict";
/* global ReminderTime, ReminderSettings, ReminderStore, I18n */

const T = ReminderTime;
const { t } = I18n;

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

/** Once a reminder is set, the Remind button shows its day: "Remind · Mon 14". */
async function showOnButton(tabId, pending, settings) {
  try {
    if (pending?.choice) {
      const due = T.dueFor(pending.choice, new Date(), settings);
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

async function recordSent(tab, info) {
  if (info.error) {
    // Not sent: Thunderbird shows the window again, and the reminder stays set.
    return;
  }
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
  if (!pending.choice) {
    return;
  }
  const settings = await loadSettings();
  const details = info.details ?? {};
  const sentAt = Date.now();
  // The copy's recipients are the ones that were really used: address book
  // lists are already replaced by their members.
  await ReminderStore.add({
    id: crypto.randomUUID(),
    messageId,
    subject: details.subject ?? copy?.subject ?? "",
    to: await parseAddresses(copy ? copy.recipients : details.to),
    cc: await parseAddresses(copy ? copy.ccList : details.cc),
    bcc: await parseAddresses(copy ? copy.bccList : details.bcc),
    identityId: details.identityId ?? null,
    sentAt,
    dueAt: T.dueFor(pending.choice, new Date(sentAt), settings).getTime(),
    choice: pending.choice,
    note: pending.note || "",
    mode: info.mode,
    status: "waiting",
    createdAt: sentAt,
  });
}

messenger.compose.onAfterSend.addListener((tab, info) =>
  serial(() => recordSent(tab, info)).catch(e => console.error("Reply Reminder: could not save the reminder", e))
);

messenger.tabs.onRemoved.addListener(tabId =>
  serial(async () => {
    const pending = await getPending(tabId);
    if (pending && !pending.closedAt) {
      await setPending(tabId, { ...pending, closedAt: Date.now() });
    }
    await dropClosedWindows();
  }).catch(e => console.error("Reply Reminder: could not tidy up after a closed window", e))
);

// ---------------------------------------------------------------------------
// Requests from the popups

const HANDLERS = {
  // The Remind popup opens: what's set for this email, and the settings.
  async composeState({ tabId }) {
    const settings = await loadSettings();
    const pending = await getPending(tabId);
    // Keeps the day on the button right if the window was open overnight.
    await showOnButton(tabId, pending, settings);
    return { pending, settings };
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
      const pending = { choice, note: cleanNote(typeof note === "string" ? note : current.note) };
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
      await dropPending(tabId);
      await showOnButton(tabId, null);
      return { ok: true };
    });
  },

  // The Reminders popup opens.
  async list() {
    const settings = await loadSettings();
    return { reminders: await ReminderStore.active(), settings };
  },

  async open({ id }) {
    const reminder = await ReminderStore.get(id);
    if (!reminder) {
      return { ok: false };
    }
    try {
      await messenger.messageDisplay.open({ headerMessageId: reminder.messageId });
      return { ok: true };
    } catch (e) {
      return { ok: false };
    }
  },

  async remove({ id }) {
    await ReminderStore.remove(id);
    return { ok: true };
  },

  // Undo in the Reminders popup: the reminder as it was before it was removed.
  async restore({ reminder }) {
    if (typeof reminder?.id !== "string" || typeof reminder.messageId !== "string" || !ReminderStore.isActive(reminder)) {
      return { ok: false };
    }
    await ReminderStore.add(reminder);
    return { ok: true };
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
