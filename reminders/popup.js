/* Reply Reminder – the Reminders popup in the main window: what's due, and
 * what's still waiting for a reply. */
"use strict";
/* global ReminderTime, I18n */

const $ = id => document.getElementById(id);
const T = ReminderTime;
const { t } = I18n;

const TOAST_MS = 8000;

const state = {
  reminders: [],
  removed: null, // the last removed reminder, until Undo is no longer offered
  toastTimer: null,
};

const send = message => messenger.runtime.sendMessage(message);

function showStatus(text) {
  $("status").textContent = text;
  $("status").hidden = !text;
}

/** "Elena Popescu <elena.popescu@example.com>", or just the address. */
function person(p) {
  return p.name && p.name !== p.email ? `${p.name} <${p.email}>` : p.email;
}

function recipientsLine(reminder) {
  const everyone = [...(reminder.to || []), ...(reminder.cc || []), ...(reminder.bcc || [])];
  if (!everyone.length) {
    return "";
  }
  const first = person(everyone[0]);
  return everyone.length === 1 ? t("toOne", first) : t("toMore", first, everyone.length - 1);
}

function renderItem(reminder, now) {
  const due = reminder.dueAt <= now.getTime();
  const item = $("reminder-template").content.firstElementChild.cloneNode(true);
  item.classList.toggle("due", due);
  const subject = reminder.subject || t("noSubject");
  item.querySelector(".rem-subject").textContent = subject;
  item.querySelector(".rem-subject").title = subject;
  const to = recipientsLine(reminder);
  item.querySelector(".rem-to").textContent = to;
  item.querySelector(".rem-to").title = to;
  item.querySelector(".rem-to").hidden = !to;
  const sent = T.formatDayDate(new Date(reminder.sentAt), now);
  const dueText = T.formatDateTime(new Date(reminder.dueAt), now);
  item.querySelector(".rem-when").textContent = t(due ? "dueWhen" : "waitingWhen", sent, dueText);
  if (reminder.note) {
    const note = item.querySelector(".rem-note");
    note.textContent = `“${reminder.note}”`;
    note.title = reminder.note;
    note.hidden = false;
  }
  item.querySelector(".rem-open").addEventListener("click", () => openEmail(reminder));
  item.querySelector(".rem-remove").addEventListener("click", () => remove(reminder));
  return item;
}

function render() {
  const now = new Date();
  const sorted = [...state.reminders].sort((a, b) => a.dueAt - b.dueAt);
  const due = sorted.filter(r => r.dueAt <= now.getTime());
  const waiting = sorted.filter(r => r.dueAt > now.getTime());

  $("empty").hidden = sorted.length > 0;
  $("due-section").hidden = sorted.length === 0;
  $("waiting-section").hidden = waiting.length === 0;
  $("due-heading").textContent = t("dueHeading", due.length);
  $("waiting-heading").textContent = t("waitingHeading", waiting.length);
  $("nothing-due").hidden = due.length > 0;
  $("due-list").replaceChildren(...due.map(r => renderItem(r, now)));
  $("waiting-list").replaceChildren(...waiting.map(r => renderItem(r, now)));
}

async function load() {
  const response = await send({ type: "list" });
  T.setDateFormat(response.settings.dateFormat);
  T.setTimeFormat(response.settings.timeFormat);
  state.reminders = response.reminders || [];
  render();
}

async function openEmail(reminder) {
  showStatus("");
  const response = await send({ type: "open", id: reminder.id });
  if (response?.ok) {
    window.close();
  } else {
    showStatus(t("openFailed"));
  }
}

function hideToast() {
  clearTimeout(state.toastTimer);
  $("toast").hidden = true;
  state.removed = null;
}

async function remove(reminder) {
  await send({ type: "remove", id: reminder.id });
  state.reminders = state.reminders.filter(r => r.id !== reminder.id);
  render();
  state.removed = reminder;
  $("toast-text").textContent = t("removedToast");
  $("toast").hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(hideToast, TOAST_MS);
}

async function undoRemove() {
  const reminder = state.removed;
  hideToast();
  if (!reminder) {
    return;
  }
  await send({ type: "restore", reminder });
  await load();
}

async function init() {
  I18n.localize();
  $("undo").addEventListener("click", undoRemove);
  try {
    await load();
  } catch (e) {
    console.error("Reply Reminder: could not load the reminders", e);
  }
}

init();
