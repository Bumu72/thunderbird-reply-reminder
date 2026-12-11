/* Test-only: added to a test copy of Schedule Send by Reply Reminder's
 * test_schedule_send.py, so Reply Reminder's test channel can drive it
 * (scheduling an email, its settings). Never shipped. */
"use strict";
/* global scheduleTab, loadEntries, processDue */

const RR_TEST_ID = "{a97de7b7-1f6b-4f70-aeab-cb41b56e2d4b}";

const RR_TEST_COMMANDS = {
  // What the Schedule popup does when you pick a time.
  schedule: (tabId, sendAt) => scheduleTab(tabId, sendAt),
  entries: () => loadEntries(),
  processDue: () => processDue(),
  setSettings: async changes => {
    const settings = (await messenger.storage.local.get("settings")).settings || {};
    await messenger.storage.local.set({ settings: { ...settings, ...changes } });
    return true;
  },
  // Same as dragging the email from Drafts › Scheduled back to Drafts.
  moveToDrafts: async headerMessageId => {
    const found = await messenger.messages.query({ headerMessageId, autoPaginationTimeout: 0 });
    const copy = found.messages.find(m => m.folder?.name === "Scheduled");
    const drafts = (await messenger.folders.query({ specialUse: ["drafts"] }))[0];
    if (!copy || !drafts) {
      return false;
    }
    await messenger.messages.move([copy.id], drafts.id);
    return true;
  },
};

messenger.runtime.onMessageExternal.addListener((message, sender) => {
  if (sender?.id !== RR_TEST_ID || !Object.hasOwn(RR_TEST_COMMANDS, message?.rrTest)) {
    return undefined;
  }
  return Promise.resolve()
    .then(() => RR_TEST_COMMANDS[message.rrTest](...(message.args || [])))
    .then(
      value => ({ ok: true, value: value ?? null }),
      e => ({ ok: false, error: String(e?.message || e) })
    );
});
