/* Reply Reminder – the Remind popup in the window where you write an email.
 * The choices, "Pick date & time" and the note are in shared/remind-form.js. */
"use strict";
/* global ReminderTime, I18n, RemindForm */

const $ = id => document.getElementById(id);
const T = ReminderTime;
const { t } = I18n;
const { showStatus, setBusy } = RemindForm;

const state = {
  tabId: null,
  pending: null, // { choice, note } set for this email, or null
  // For a follow-up: the earlier email, { subject, sentAt }.
  followUpOf: null,
  form: null,
};

const send = message => messenger.runtime.sendMessage(message);

/** A follow-up: the earlier email's reminder moves here, or ends if this one has none. */
function renderFollowUp() {
  const earlier = state.followUpOf;
  $("follow-note").hidden = !earlier;
  if (earlier) {
    const subject = earlier.subject || t("noSubject");
    const sent = T.formatDayDate(new Date(earlier.sentAt), state.form.now);
    $("follow-note").textContent = t(state.pending?.choice ? "followUpNote" : "followUpNoteOff", subject, sent);
  }
}

function renderArmed() {
  renderFollowUp();
  const choice = state.pending?.choice;
  $("armed").hidden = !choice;
  if (choice) {
    const { now, from, settings } = state.form;
    $("armed-when").textContent = T.formatDateTime(T.dueFor(choice, from, settings), now);
  }
}

// ---------------------------------------------------------------------------
// Actions

async function choose(choice) {
  setBusy(true);
  showStatus("");
  let response = null;
  try {
    response = await send({ type: "setChoice", tabId: state.tabId, choice, note: state.form.note() });
  } catch (e) {
    console.error("Reply Reminder: could not set the reminder", e);
  }
  if (response?.ok) {
    window.close();
    return;
  }
  setBusy(false);
  showStatus(
    response?.beforeSend
      ? t("pickBeforeSend", T.formatDateTime(new Date(response.beforeSend), new Date()))
      : response?.past
        ? t("pickPast")
        : t("saveFailed"),
    "error"
  );
}

async function clearChoice() {
  setBusy(true);
  try {
    await send({ type: "clearChoice", tabId: state.tabId });
    state.pending = null;
    // A follow-up stays one; its earlier email's reminder now just ends.
    renderArmed();
    state.form.setChosen(null);
    state.form.setNote("");
    showStatus("");
  } catch (e) {
    showStatus(t("saveFailed"), "error");
  }
  setBusy(false);
}

async function saveNote(note) {
  try {
    await send({ type: "setNote", tabId: state.tabId, note });
  } catch (e) {
    console.error("Reply Reminder: could not save the note", e);
  }
}

// ---------------------------------------------------------------------------
// Setup

async function init() {
  I18n.localize();
  state.form = RemindForm.attach({ onChoose: choose, onNote: saveNote, counted: "send" });
  $("clear").addEventListener("click", clearChoice);

  const [tab] = await messenger.tabs.query({ active: true, currentWindow: true });
  if (tab?.type !== "messageCompose") {
    setBusy(true);
    showStatus(t("notFromCompose"), "error");
    return;
  }
  state.tabId = tab.id;

  let response;
  try {
    response = await send({ type: "composeState", tabId: state.tabId });
  } catch (e) {
    console.error("Reply Reminder: could not load the reminder", e);
  }
  const settings = response?.settings;
  state.pending = response?.pending ?? null;
  state.followUpOf = response?.followUpOf ?? null;
  if (!settings) {
    setBusy(true);
    showStatus(t("saveFailed"), "error");
    return;
  }
  state.form.setup({
    settings,
    chosen: state.pending?.choice ?? null,
    note: state.pending?.note || "",
    // A scheduled email: its reminder counts from when it goes out.
    from: response?.startsAt ?? null,
  });
  renderArmed();
}

init();
