/* Email Reminder – the Reminders popup in the main window: what's due, with
 * Open, Write follow-up, Snooze and Done, and what's still waiting for a
 * reply. */
"use strict";
/* global ReminderTime, I18n, SnoozeMenu, SeparatelyNote */

const $ = id => document.getElementById(id);
const T = ReminderTime;
const { t } = I18n;

const TOAST_MS = 8000;

const state = {
  reminders: [],
  settings: null,
  // You send from more than one address: each reminder says which.
  showFrom: false,
  // The reminders with a follow-up being written.
  followUps: new Set(),
  // The reminders as they were before the last Snooze, Done or remove, until
  // Undo is no longer offered.
  undo: null,
  toastTimer: null,
  // The reminder whose Snooze menu is open.
  snoozeFor: null,
};

const send = message => messenger.runtime.sendMessage(message);

let snoozeMenu = null;

function showStatus(text) {
  $("status").textContent = text;
  $("status").hidden = !text;
}

/** "Elena Popescu <elena.popescu@example.com>", or just the address. */
function person(p) {
  return p.name && p.name !== p.email ? `${p.name} <${p.email}>` : p.email;
}

const everyone = reminder => [...(reminder.to || []), ...(reminder.cc || []), ...(reminder.bcc || [])];
/** A reminder on an email you received (not on yours, waiting for a reply). */
const isReceived = reminder => reminder.kind === "received";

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

/** Lines about what happened since the email went out: a bounce. */
function hintsFor(reminder) {
  const hints = [];
  if (reminder.bounced) {
    // The people it bounced for, with their names from your email.
    const failed = (reminder.bounced.recipients || []).map(
      email => everyone(reminder).find(p => p.email.toLowerCase() === email.toLowerCase()) || { name: "", email }
    );
    hints.push(failed.length ? t("bouncedTo", listOf(failed.map(person))) : t("bouncedUnknown"));
  }
  return hints;
}

/**
 * Subject, your address, recipients, dates and note; then, into `part`, a
 * bounce and "… wrote separately".
 */
function fillText(item, part, reminder, now) {
  const due = reminder.status === "due";
  const subject = reminder.subject || t("noSubject");
  item.querySelector(".rem-subject").textContent = subject;
  item.querySelector(".rem-subject").title = subject;
  // Your email: from which of your addresses (with several), to whom. One you
  // received: from whom, to which of your addresses (with several).
  const received = isReceived(reminder);
  const from = item.querySelector(".rem-from");
  if (received) {
    from.textContent = reminder.from?.email ? t("fromAddress", person(reminder.from)) : "";
  } else {
    from.textContent = state.showFrom && reminder.from?.email ? t("fromAddress", reminder.from.email) : "";
  }
  from.title = from.textContent ? person(reminder.from) : "";
  from.hidden = !from.textContent;
  const to = received
    ? state.showFrom && reminder.you?.email
      ? t("toOne", reminder.you.email)
      : ""
    : [recipientsLine(reminder), reminder.autoReply ? t("autoReplyIgnored") : ""].filter(Boolean).join(" · ");
  item.querySelector(".rem-to").textContent = to;
  item.querySelector(".rem-to").title = to;
  item.querySelector(".rem-to").hidden = !to;
  const sent = T.formatDayDate(new Date(reminder.sentAt), now);
  const dueText = T.formatDateTime(new Date(reminder.dueAt), now);
  if (received) {
    item.querySelector(".rem-when").textContent = t(due ? "receivedDueWhen" : "receivedWaitingWhen", sent, dueText);
  } else {
    item.querySelector(".rem-when").textContent =
      due && reminder.reason === "bounced" ? t("dueBouncedWhen", sent) : t(due ? "dueWhen" : "waitingWhen", sent, dueText);
  }
  if (reminder.note) {
    const note = item.querySelector(".rem-note");
    note.textContent = `“${reminder.note}”`;
    note.title = reminder.note;
    note.hidden = false;
  }
  const hintTemplate = $("hint-template").content.firstElementChild;
  for (const text of hintsFor(reminder)) {
    const hint = hintTemplate.cloneNode(true);
    hint.querySelector(".rem-hint-text").textContent = text;
    part.append(hint);
  }
  const separately = SeparatelyNote.render(reminder, now, openSeparate);
  if (separately) {
    part.append(separately);
  }
}

/**
 * A due reminder: its text, then Open, Write follow-up (Reply, on an email you
 * received), Snooze and Done.
 */
function renderDue(reminder, now) {
  const item = $("due-template").content.firstElementChild.cloneNode(true);
  item.dataset.id = reminder.id;
  fillText(item, item.querySelector(".rem-body"), reminder, now);
  const follow = item.querySelector(".act-follow");
  if (isReceived(reminder)) {
    follow.textContent = t("actReply");
    follow.title = t("actReplyTitle", reminder.from?.name || reminder.from?.email || "");
    follow.addEventListener("click", () => reply(reminder));
  } else {
    // While a follow-up is being written, this brings its window to the front.
    const writing = state.followUps.has(reminder.id);
    follow.textContent = t(writing ? "actFollowUpOpen" : "actFollowUp");
    follow.title = t(writing ? "actFollowUpOpenTitle" : "actFollowUpTitle");
    follow.classList.toggle("primary", !writing);
    follow.classList.toggle("secondary", writing);
    follow.addEventListener("click", () => followUp(reminder));
  }
  const menu = item.querySelector(".snooze");
  const toggle = item.querySelector(".act-snooze");
  menu.id = `snooze-${reminder.id}`;
  toggle.setAttribute("aria-controls", menu.id);
  item.querySelector(".act-open").addEventListener("click", () => openEmail(reminder));
  toggle.addEventListener("click", () => toggleSnooze(reminder.id));
  item.querySelector(".act-done").addEventListener("click", () => done(reminder));
  return item;
}

/** A reminder still waiting: click to open the email, × to remove it. */
function renderWaiting(reminder, now) {
  const item = $("reminder-template").content.firstElementChild.cloneNode(true);
  item.dataset.id = reminder.id;
  fillText(item, item.querySelector(".rem-main"), reminder, now);
  item.querySelector(".rem-open").addEventListener("click", () => openEmail(reminder));
  item.querySelector(".rem-remove").addEventListener("click", () => remove(reminder));
  return item;
}

function render() {
  const now = new Date();
  // Due: the latest first. Waiting: the soonest first.
  const due = state.reminders.filter(r => r.status === "due").sort((a, b) => (b.dueSince ?? b.dueAt) - (a.dueSince ?? a.dueAt));
  const waiting = state.reminders.filter(r => r.status === "waiting").sort((a, b) => a.dueAt - b.dueAt);
  const total = due.length + waiting.length;

  $("empty").hidden = total > 0;
  $("due-section").hidden = total === 0;
  $("waiting-section").hidden = waiting.length === 0;
  $("due-heading").textContent = t("dueHeading", due.length);
  // "Waiting for a reply", unless some wait for their day, on emails you received.
  $("waiting-heading").textContent = t(waiting.some(isReceived) ? "waitingHeadingAll" : "waitingHeading", waiting.length);
  $("nothing-due").hidden = due.length > 0;
  $("due-list").replaceChildren(...due.map(r => renderDue(r, now)));
  $("waiting-list").replaceChildren(...waiting.map(r => renderWaiting(r, now)));
  if (!due.some(r => r.id === state.snoozeFor)) {
    state.snoozeFor = null;
  }
  showSnooze();
}

/** Opens the Snooze menu of `state.snoozeFor`, closing any other. */
function showSnooze() {
  for (const item of $("due-list").children) {
    const open = item.dataset.id === state.snoozeFor;
    const menu = item.querySelector(".snooze");
    item.querySelector(".act-snooze").setAttribute("aria-expanded", String(open));
    menu.hidden = !open;
    if (open) {
      snoozeMenu.open(menu, state.settings);
    } else {
      menu.replaceChildren();
    }
  }
}

function toggleSnooze(id) {
  state.snoozeFor = state.snoozeFor === id ? null : id;
  showSnooze();
  if (!state.snoozeFor) {
    $("due-list").querySelector(`[data-id="${CSS.escape(id)}"] .act-snooze`)?.focus();
  }
}

async function load() {
  const response = await send({ type: "list" });
  state.settings = response.settings;
  T.setDateFormat(response.settings.dateFormat);
  T.setTimeFormat(response.settings.timeFormat);
  state.reminders = response.reminders || [];
  state.showFrom = Boolean(response.showFrom);
  state.followUps = new Set(response.followUps || []);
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

/** "Open this email" under "… wrote separately". */
async function openSeparate(reminder) {
  showStatus("");
  const response = await send({ type: "openSeparate", id: reminder.id });
  if (response?.ok) {
    window.close();
  } else {
    showStatus(t(response?.reason === "unreadable" ? "openUnreadable" : "openFailed"));
  }
}

function hideToast() {
  clearTimeout(state.toastTimer);
  $("toast").hidden = true;
  state.undo = null;
}

/** "Reminder removed." with Undo, which puts `before` back. */
function showToast(text, before) {
  state.undo = before?.length ? before : null;
  $("toast-text").textContent = text;
  $("undo").hidden = !state.undo;
  $("toast").hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(hideToast, TOAST_MS);
}

async function snooze(id, choice) {
  showStatus("");
  const response = await send({ type: "snooze", ids: [id], choice });
  if (response?.past) {
    return response;
  }
  if (!response?.ok) {
    showStatus(t("actionFailed"));
    return response;
  }
  state.snoozeFor = null;
  showToast(t("snoozedUntil", T.formatDateTime(new Date(response.dueAt))), response.before);
  await load();
  return response;
}

async function done(reminder) {
  showStatus("");
  const response = await send({ type: "done", ids: [reminder.id] });
  if (!response?.ok) {
    showStatus(t("actionFailed"));
    return;
  }
  showToast(t("doneToast", reminder.subject || t("noSubject")), response.before);
  await load();
}

async function remove(reminder) {
  const response = await send({ type: "remove", id: reminder.id });
  showToast(t("removedToast"), response?.before);
  await load();
}

async function undo() {
  const reminders = state.undo;
  hideToast();
  if (!reminders) {
    return;
  }
  await send({ type: "restore", reminders });
  await load();
}

async function followUp(reminder) {
  showStatus("");
  const response = await send({ type: "followUp", id: reminder.id });
  if (response?.ok) {
    window.close();
    return;
  }
  const reason = response?.reason;
  showStatus(t(reason === "unreadable" ? "openUnreadable" : reason === "missing" ? "openFailed" : "followUpFailed"));
}

/** Reply, on a reminder for an email you received. */
async function reply(reminder) {
  showStatus("");
  const response = await send({ type: "reply", id: reminder.id });
  if (response?.ok) {
    window.close();
    return;
  }
  const reason = response?.reason;
  showStatus(t(reason === "unreadable" ? "openUnreadable" : reason === "missing" ? "openFailed" : "replyFailed"));
}

async function showAll() {
  await send({ type: "openList" });
  window.close();
}

async function showSettings() {
  await send({ type: "openSettings" });
  window.close();
}

async function init() {
  I18n.localize();
  snoozeMenu = SnoozeMenu.attach({ form: $("picker"), onSnooze: choice => snooze(state.snoozeFor, choice) });
  $("undo").addEventListener("click", undo);
  $("show-all").addEventListener("click", showAll);
  $("settings").addEventListener("click", showSettings);
  // Escape closes the calendar, then the Snooze menu, then the popup.
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.defaultPrevented && state.snoozeFor) {
      event.preventDefault();
      toggleSnooze(state.snoozeFor);
    }
  });
  try {
    await load();
  } catch (e) {
    console.error("Email Reminder: could not load the reminders", e);
  }
}

init();
