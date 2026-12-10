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

const everyone = reminder => [...(reminder.to || []), ...(reminder.cc || []), ...(reminder.bcc || [])];

function recipientsLine(reminder) {
  const people = everyone(reminder);
  if (!people.length) {
    return "";
  }
  const first = person(people[0]);
  return people.length === 1 ? t("toOne", first) : t("toMore", first, people.length - 1);
}

/** "A, B and C". */
function listOf(items) {
  if (items.length < 2) {
    return items.join("");
  }
  return t("listAnd", items.slice(0, -1).join(", "), items[items.length - 1]);
}

/** Lines about what happened since the email went out. */
function hintsFor(reminder, now) {
  const hints = [];
  if (reminder.bounced) {
    // The people it bounced for, with their names from your email.
    const failed = (reminder.bounced.recipients || []).map(
      email => everyone(reminder).find(p => p.email.toLowerCase() === email.toLowerCase()) || { name: "", email }
    );
    hints.push(failed.length ? t("bouncedTo", listOf(failed.map(person))) : t("bouncedUnknown"));
  }
  const other = reminder.separately;
  if (other) {
    const who = person(other);
    const date = T.formatDayDate(new Date(other.at), now);
    hints.push(other.subject ? t("wroteSeparately", who, date, other.subject) : t("wroteSeparatelyNoSubject", who, date));
  }
  return hints;
}

function renderItem(reminder, now) {
  const due = reminder.status === "due";
  const item = $("reminder-template").content.firstElementChild.cloneNode(true);
  item.classList.toggle("due", due);
  const subject = reminder.subject || t("noSubject");
  item.querySelector(".rem-subject").textContent = subject;
  item.querySelector(".rem-subject").title = subject;
  const to = [recipientsLine(reminder), reminder.autoReply ? t("autoReplyIgnored") : ""].filter(Boolean).join(" · ");
  item.querySelector(".rem-to").textContent = to;
  item.querySelector(".rem-to").title = to;
  item.querySelector(".rem-to").hidden = !to;
  const sent = T.formatDayDate(new Date(reminder.sentAt), now);
  const dueText = T.formatDateTime(new Date(reminder.dueAt), now);
  item.querySelector(".rem-when").textContent =
    due && reminder.reason === "bounced" ? t("dueBouncedWhen", sent) : t(due ? "dueWhen" : "waitingWhen", sent, dueText);
  if (reminder.note) {
    const note = item.querySelector(".rem-note");
    note.textContent = `“${reminder.note}”`;
    note.title = reminder.note;
    note.hidden = false;
  }
  const hintTemplate = $("hint-template").content.firstElementChild;
  for (const text of hintsFor(reminder, now)) {
    const hint = hintTemplate.cloneNode(true);
    hint.querySelector(".rem-hint-text").textContent = text;
    item.querySelector(".rem-open").append(hint);
  }
  item.querySelector(".rem-open").addEventListener("click", () => openEmail(reminder));
  item.querySelector(".rem-remove").addEventListener("click", () => remove(reminder));
  return item;
}

function render() {
  const now = new Date();
  // Due: the latest first. Waiting: the soonest first.
  const due = state.reminders.filter(r => r.status === "due").sort((a, b) => (b.dueSince ?? b.dueAt) - (a.dueSince ?? a.dueAt));
  const waiting = state.reminders.filter(r => r.status !== "due").sort((a, b) => a.dueAt - b.dueAt);
  const sorted = [...due, ...waiting];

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
    showStatus(t(response?.reason === "unreadable" ? "openUnreadable" : "openFailed"));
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
