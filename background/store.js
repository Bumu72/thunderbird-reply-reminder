/* Reply Reminder – where reminders are kept: Thunderbird's storage for this
 * add-on, on this computer only.
 *
 * Each reminder is stored under its own key ("r:<id>"), so a long history
 * doesn't make every change slower. "activeIds" lists the reminders still
 * waiting for a reply (or due), which is all most events need to look at.
 *
 * A reminder:
 *   id          random ID
 *   kind        "received" for one on an email you received; none for one on
 *               your own email, waiting for a reply
 *   messageId   the Message-ID of your email, without < >
 *   subject
 *   to, cc, bcc [{ name, email }]
 *   identityId  the identity you sent it from
 *   from        { name, email }: the address it went out from, or null if
 *               unknown. Reminders made before 0.5.1 don't have it; the
 *               pages then show the identity's address (forPages)
 *   sentAt      when it went out (ms)
 *   dueAt       when it becomes due if nobody replies (ms)
 *   choice      what you picked: { n, u } or { at } (see shared/time.js)
 *   note        your note, or ""
 *   mode        "sendNow", "sendLater" if it waited in the Outbox, or "sent"
 *               if you set it on an email you had already sent
 *   status      "waiting", "due", "replied" or "done"; replied and done
 *               ones are the history
 *   createdAt   when the reminder was made (ms)
 *
 * Added along the way:
 *   copyFolderId  the folder your copy of the email was last found in
 *   tagged        one of the add-on's tags was put on your copy
 *   dueSince      when it became due (ms)
 *   reason        why it's due: "time", or "bounced"
 *   bounced       { at, recipients }: a delivery report said it failed
 *   autoReply     { name, email, at }: the last automatic reply, ignored
 *   separately    { name, email, at, subject, messageId, folderId }: a
 *                 recipient's last email (messageId and folderId from 0.5.2)
 *                 that wasn't a reply to yours
 *   repliedAt, replyFrom { name, email }: the reply that cleared it
 *   doneAt        when you marked it as done
 *   endedAt       when it joined the history (replied or done)
 *   snoozedAt     when you last snoozed it
 *
 * Only on reminders on emails you received (kind "received"):
 *   from        { name, email }: who sent it
 *   to, cc      its recipients; identityId: your identity it came to
 *   sentAt      the email's date
 *   endOnReply  it ends when you reply to the email (status "replied",
 *               replyFrom: your address)
 *
 * Only on reminders set on an email already sent:
 *   earlierReplies  Message-IDs of the replies that were already there, which
 *                   don't end it; null if the check for them didn't finish
 */
"use strict";

var ReminderStore = (() => {
  const PREFIX = "r:";
  const ACTIVE = "activeIds";
  const ACTIVE_STATUSES = new Set(["waiting", "due"]);

  const keyOf = id => PREFIX + id;
  const isActive = reminder => ACTIVE_STATUSES.has(reminder?.status);

  // Changes are made one at a time, so two events can't undo each other's work.
  let queue = Promise.resolve();
  function serial(fn) {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  }

  async function activeIds() {
    return (await messenger.storage.local.get(ACTIVE))[ACTIVE] || [];
  }

  async function load(ids) {
    if (!ids.length) {
      return [];
    }
    const found = await messenger.storage.local.get(ids.map(keyOf));
    return ids.map(id => found[keyOf(id)]).filter(Boolean);
  }

  /** Reminders waiting for a reply or due. */
  async function active() {
    return load(await activeIds());
  }

  /** Every reminder, history included. */
  async function all() {
    const everything = await messenger.storage.local.get(null);
    return Object.keys(everything)
      .filter(key => key.startsWith(PREFIX))
      .map(key => everything[key]);
  }

  async function get(id) {
    return (await messenger.storage.local.get(keyOf(id)))[keyOf(id)] ?? null;
  }

  /**
   * Saves a new reminder, or one brought back by Undo. An active one replaces
   * the one already waiting for the same email; one for the history doesn't.
   */
  function add(reminder) {
    return serial(async () => {
      const ids = await activeIds();
      const replaced = isActive(reminder)
        ? (await load(ids)).filter(r => r.messageId === reminder.messageId && r.id !== reminder.id)
        : [];
      if (replaced.length) {
        await messenger.storage.local.remove(replaced.map(r => keyOf(r.id)));
      }
      const gone = new Set(replaced.map(r => r.id));
      const next = ids.filter(id => !gone.has(id) && id !== reminder.id);
      if (isActive(reminder)) {
        next.push(reminder.id);
      }
      await messenger.storage.local.set({ [keyOf(reminder.id)]: reminder, [ACTIVE]: next });
      return reminder;
    });
  }

  /**
   * Changes some fields of a reminder. With `onlyIf`, only when it says yes to
   * the reminder as it is now. Returns the changed reminder, or null.
   */
  function update(id, changes, onlyIf = null) {
    return serial(async () => {
      const current = await get(id);
      if (!current || (onlyIf && !onlyIf(current))) {
        return null;
      }
      const changed = { ...current, ...changes, id };
      const ids = await activeIds();
      const next = ids.filter(other => other !== id);
      if (isActive(changed)) {
        next.push(id);
      }
      await messenger.storage.local.set({ [keyOf(id)]: changed, [ACTIVE]: next });
      return changed;
    });
  }

  /** Deletes a reminder for good. */
  function remove(id) {
    return serial(async () => {
      const ids = await activeIds();
      await messenger.storage.local.remove(keyOf(id));
      await messenger.storage.local.set({ [ACTIVE]: ids.filter(other => other !== id) });
    });
  }

  /** Deletes several reminders for good. */
  function removeMany(ids) {
    return serial(async () => {
      if (!ids.length) {
        return;
      }
      const gone = new Set(ids);
      const active = await activeIds();
      await messenger.storage.local.remove(ids.map(keyOf));
      await messenger.storage.local.set({ [ACTIVE]: active.filter(id => !gone.has(id)) });
    });
  }

  return { active, all, get, add, update, remove, removeMany, isActive };
})();

if (typeof module !== "undefined") {
  module.exports = ReminderStore;
}
