/* Reply Reminder – the Remind popup for emails you already sent, or emails you
 * received. It opens from the Remind button above an email, or in a small
 * window of its own after you right-click emails ("display/popup.html?ids=…").
 * The choices, "Pick date & time" and the note are in shared/remind-form.js. */
"use strict";
/* global ReminderTime, I18n, RemindForm */

const $ = id => document.getElementById(id);
const T = ReminderTime;
const { t } = I18n;
const { showStatus, setBusy } = RemindForm;

const params = new URLSearchParams(location.search);
const inWindow = params.has("ids");
// Subjects listed when the popup is for several emails.
const SUBJECTS_SHOWN = 3;

const state = {
  // "sent": reminders if nobody replies; "received": reminders about emails you received.
  kind: "sent",
  emails: [], // [{ id, kind, subject, from, to, cc, sentAt, reminder }]
  checks: {}, // email id → { replies, latest }, once the check for replies is done
  form: null,
};

const send = message => messenger.runtime.sendMessage(message);
const ids = () => state.emails.map(email => email.id);
const withReminder = () => state.emails.filter(email => email.reminder);
const single = () => (state.emails.length === 1 ? state.emails[0] : null);
const received = () => state.kind === "received";

/** "Elena Popescu <elena.popescu@example.com>", or just the address. */
function person(p) {
  return p.name && p.name !== p.email ? `${p.name} <${p.email}>` : p.email;
}

// ---------------------------------------------------------------------------
// What's shown

function renderEmails() {
  const one = single();
  $("email").hidden = !one;
  $("emails").hidden = Boolean(one);
  const now = new Date();
  if (one) {
    $("email-subject").textContent = one.subject || t("noSubject");
    const people = [...one.to, ...one.cc];
    const sent = T.formatDateTime(new Date(one.sentAt), now);
    if (received()) {
      $("email-meta").textContent = one.from ? t("receivedMeta", person(one.from), sent) : sent;
      return;
    }
    if (!people.length) {
      $("email-meta").textContent = t("sentOn", sent);
    } else {
      const to = people.length === 1 ? t("toOne", person(people[0])) : t("toMore", person(people[0]), people.length - 1);
      $("email-meta").textContent = t("sentMeta", to, sent);
    }
    return;
  }
  const total = Number(params.get("total")) || state.emails.length;
  $("emails-count").textContent =
    total > state.emails.length ? t("sentFirstOfMany", state.emails.length, total) : t("sentMany", state.emails.length);
  const list = $("emails-list");
  list.replaceChildren();
  for (const email of state.emails.slice(0, SUBJECTS_SHOWN)) {
    const item = document.createElement("li");
    item.textContent = email.subject || t("noSubject");
    list.append(item);
  }
  if (state.emails.length > SUBJECTS_SHOWN) {
    const more = document.createElement("li");
    more.textContent = t("sentAndMore", state.emails.length - SUBJECTS_SHOWN);
    list.append(more);
  }
}

/** An email you received: its own heading and window title, and "End the reminder when I reply". */
function renderKind() {
  if (!received()) {
    return;
  }
  const heading = t(single() ? "receivedHeading" : "receivedHeadingMany");
  $("heading").textContent = heading;
  if (inWindow) {
    document.title = heading;
  }
  $("end-on-reply-field").hidden = false;
}

function renderReplied() {
  const found = state.emails.filter(email => state.checks[email.id]?.latest);
  $("replied").hidden = !found.length;
  if (!found.length) {
    return;
  }
  let text;
  if (single()) {
    const { latest } = state.checks[found[0].id];
    text = t("alreadyReplied", latest.name || latest.email, T.formatDayDate(new Date(latest.at), new Date()));
  } else {
    text = found.length === 1 ? t("alreadyRepliedOne") : t("alreadyRepliedSome", found.length);
  }
  $("replied-text").textContent = text;
}

function renderArmed() {
  const set = withReminder();
  $("armed").hidden = !set.length;
  if (!set.length) {
    return;
  }
  if (single()) {
    const { reminder } = set[0];
    const due = reminder.status === "due";
    $("armed-label").textContent = t(due ? "reminderDue" : "reminderSet");
    $("armed-when").textContent = T.formatDateTime(new Date(due ? reminder.dueSince ?? reminder.dueAt : reminder.dueAt), new Date());
  } else {
    $("armed-label").textContent = set.length === 1 ? t("oneHasReminder") : t("manyHaveReminders", set.length);
    $("armed-when").textContent = "";
  }
}

// ---------------------------------------------------------------------------
// Actions

async function choose(choice) {
  setBusy(true);
  showStatus("");
  const note = state.form.note();
  // For several emails, an empty note leaves the notes they already have.
  const keepNotes = !single() && !note.trim();
  const earlierReplies = Object.fromEntries(Object.entries(state.checks).map(([id, check]) => [id, check.replies]));
  let response = null;
  try {
    response = received()
      ? await send({ type: "setReceived", messageIds: ids(), choice, note: keepNotes ? undefined : note, endOnReply: $("end-on-reply").checked })
      : await send({ type: "setSent", messageIds: ids(), choice, note: keepNotes ? undefined : note, earlierReplies });
  } catch (e) {
    console.error("Reply Reminder: could not set the reminder", e);
  }
  if (response?.ok) {
    window.close();
    return;
  }
  setBusy(false);
  showStatus(response?.past ? t("pickPast") : t("saveFailed"), "error");
}

async function clearReminders() {
  setBusy(true);
  try {
    await send({ type: "clearSent", ids: withReminder().map(email => email.reminder.id) });
    for (const email of state.emails) {
      email.reminder = null;
    }
    renderArmed();
    state.form.setChosen(null);
    if (single()) {
      state.form.setNote("");
    }
    showStatus("");
  } catch (e) {
    showStatus(t("saveFailed"), "error");
  }
  setBusy(false);
}

/** The note is saved as you type when the email already has a reminder; otherwise with the reminder. */
async function saveNote(note) {
  const reminder = single()?.reminder;
  if (!reminder) {
    return;
  }
  try {
    await send({ type: "noteSent", id: reminder.id, note });
  } catch (e) {
    console.error("Reply Reminder: could not save the note", e);
  }
}

/** "End the reminder when I reply", changed on reminders already set: saved at once. */
async function saveEndOnReply() {
  const endOnReply = $("end-on-reply").checked;
  for (const email of withReminder()) {
    try {
      await send({ type: "setEndOnReply", id: email.reminder.id, endOnReply });
      email.reminder.endOnReply = endOnReply;
    } catch (e) {
      console.error("Reply Reminder: could not save End the reminder when I reply", e);
    }
  }
}

/** Looks for replies that are already there. It can take a moment, so the popup is usable meanwhile. */
async function checkReplies() {
  try {
    const response = await send({ type: "repliedCheck", messageIds: ids() });
    state.checks = response?.results || {};
    renderReplied();
  } catch (e) {
    console.warn("Reply Reminder: could not look for replies", e);
  }
}

// ---------------------------------------------------------------------------
// The window opened from the right-click menu is as tall as what's in it.

let fitting = false;
function fitWindow() {
  if (!inWindow || fitting) {
    return;
  }
  fitting = true;
  requestAnimationFrame(async () => {
    fitting = false;
    try {
      const win = await messenger.windows.getCurrent();
      const frame = window.outerHeight - window.innerHeight;
      const wanted = Math.ceil(document.body.getBoundingClientRect().height) + frame;
      const height = Math.min(wanted, screen.availHeight);
      if (Math.abs(height - win.height) > 1) {
        await messenger.windows.update(win.id, { height });
      }
    } catch (e) {
      // It keeps the size it has.
    }
  });
}

// ---------------------------------------------------------------------------
// Setup

async function load() {
  if (inWindow) {
    const messageIds = params.get("ids").split(",").map(Number).filter(Number.isInteger);
    return send({ type: "emailState", messageIds });
  }
  const [tab] = await messenger.tabs.query({ active: true, currentWindow: true });
  return tab ? send({ type: "emailState", tabId: tab.id }) : null;
}

async function init() {
  I18n.localize();
  if (inWindow) {
    document.body.classList.add("window");
    document.title = t("sentWindowTitle");
    new ResizeObserver(fitWindow).observe(document.body);
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        window.close();
      }
    });
  }
  state.form = RemindForm.attach({ onChoose: choose, onNote: saveNote, counted: "now" });
  $("clear").addEventListener("click", clearReminders);
  $("end-on-reply").addEventListener("change", saveEndOnReply);

  let response = null;
  try {
    response = await load();
  } catch (e) {
    console.error("Reply Reminder: could not load the email", e);
  }
  if (!response?.settings) {
    setBusy(true);
    showStatus(t("saveFailed"), "error");
    return;
  }
  state.emails = response.emails || [];
  if (!state.emails.length) {
    setBusy(true);
    showStatus(t("notRemindable"), "error");
    return;
  }
  state.kind = state.emails[0].kind === "received" ? "received" : "sent";
  const reminder = single()?.reminder;
  state.form.setup({ settings: response.settings, chosen: reminder?.choice ?? null, note: reminder?.note || "" });
  $("end-on-reply").checked = reminder ? reminder.endOnReply !== false : response.settings.endOnReply !== false;
  renderKind();
  renderEmails();
  renderArmed();
  if (!received()) {
    checkReplies();
  }
}

init();
