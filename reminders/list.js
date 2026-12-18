/* Email Reminder – the full list, in a window of its own or a tab: every
 * reminder, history included, with search, the All, Due, Waiting and History
 * buttons, and Snooze, Done and Remove for the ones you select (and Write
 * follow-up for one). */
"use strict";
/* global ReminderTime, I18n, SnoozeMenu, PageHome, SeparatelyNote */

const $ = id => document.getElementById(id);
const T = ReminderTime;
const { t } = I18n;

// Rows shown at first, and with each "Show more".
const PAGE = 100;
const TOAST_MS = 10000;
const RELOAD_DELAY_MS = 250;

const state = {
  reminders: [],
  settings: null,
  // You send from more than one address: each row says which.
  showFrom: false,
  filter: "all",
  query: "",
  shown: PAGE,
  selected: new Set(),
  // The reminders with a follow-up being written.
  followUps: new Set(),
  // The reminders as they were before the last Snooze, Done or Remove, until
  // Undo is no longer offered.
  undo: null,
  toastTimer: null,
  reloadTimer: null,
};

const send = message => messenger.runtime.sendMessage(message);

let snoozeMenu = null;

const isActive = r => r.status === "due" || r.status === "waiting";
const group = r => (isActive(r) ? r.status : "history");
const everyone = r => [...(r.to || []), ...(r.cc || []), ...(r.bcc || [])];
/** A reminder on an email you received (not on yours, waiting for a reply). */
const isReceived = r => r.kind === "received";
/** When a reminder joined the history. */
const endedAt = r => r.endedAt ?? r.doneAt ?? r.repliedAt ?? r.dueSince ?? r.dueAt ?? r.createdAt ?? 0;

/** "Elena Popescu <elena.popescu@example.com>", or just the address. */
function person(p) {
  return p.name && p.name !== p.email ? `${p.name} <${p.email}>` : p.email;
}

function recipientsLine(r) {
  const people = everyone(r);
  if (!people.length) {
    return "";
  }
  const first = person(people[0]);
  return people.length === 1 ? t("toOne", first) : t("toMore", first, people.length - 1);
}

/** Due first (the latest first), then waiting (the soonest first), then the history (the latest first). */
function compare(a, b) {
  const rank = { due: 0, waiting: 1, history: 2 };
  const ga = group(a);
  const gb = group(b);
  if (ga !== gb) {
    return rank[ga] - rank[gb];
  }
  if (ga === "due") {
    return (b.dueSince ?? b.dueAt) - (a.dueSince ?? a.dueAt);
  }
  if (ga === "waiting") {
    return a.dueAt - b.dueAt;
  }
  return endedAt(b) - endedAt(a);
}

/** Subject, names, addresses (yours too) and note against what you typed. */
function matches(r, query) {
  if (!query) {
    return true;
  }
  const words = [r.subject, r.note, r.from?.name, r.from?.email, ...everyone(r).flatMap(p => [p.name, p.email])];
  return words.some(word => word && word.toLowerCase().includes(query));
}

/** The reminders the search finds, and those the filter shows, sorted. */
function current() {
  const query = state.query.trim().toLowerCase();
  const found = state.reminders.filter(r => matches(r, query));
  const rows = found.filter(r => state.filter === "all" || group(r) === state.filter).sort(compare);
  return { found, rows };
}

function statusNote(r, now) {
  const notes = [];
  let title = "";
  if (r.status === "due" && r.reason === "bounced") {
    notes.push(t("statusBounced"));
  }
  if (r.status === "waiting" && r.autoReply) {
    notes.push(t("autoReplyIgnored"));
  }
  if (r.status === "replied" && r.repliedAt) {
    notes.push(T.formatDayDate(new Date(r.repliedAt), now));
    if (isReceived(r)) {
      title = t("statusRepliedYou");
    } else if (r.replyFrom) {
      title = t("statusRepliedBy", person(r.replyFrom));
    }
  }
  if (r.status === "done") {
    const date = T.formatDayDate(new Date(r.doneAt ?? endedAt(r)), now);
    notes.push(r.followedUpAt ? t("statusFollowedUp", date) : date);
  }
  if (isActive(r) && r.followUpOf) {
    notes.push(t("statusIsFollowUp"));
  }
  return { text: notes.join(" · "), title };
}

const STATUS_TEXT = { due: "statusDue", waiting: "statusWaiting", replied: "statusReplied", done: "statusDone" };

function renderRow(r, now) {
  const row = $("row-template").content.firstElementChild.cloneNode(true);
  const selected = state.selected.has(r.id);
  const subject = r.subject || t("noSubject");
  row.dataset.id = r.id;
  row.setAttribute("aria-selected", String(selected));
  const check = row.querySelector(".row-check");
  check.checked = selected;
  check.setAttribute("aria-label", t("selectOne", subject));
  check.addEventListener("change", () => select([r.id], check.checked));
  const subjectButton = row.querySelector(".subject");
  subjectButton.textContent = subject;
  subjectButton.addEventListener("click", () => openEmail(r));
  // Your email: from which of your addresses (with several), to whom. One you
  // received: from whom, to which of your addresses (with several).
  const received = isReceived(r);
  const from = row.querySelector(".from");
  if (received) {
    from.textContent = r.from?.email ? t("fromAddress", person(r.from)) : "";
  } else {
    from.textContent = state.showFrom && r.from?.email ? t("fromAddress", r.from.email) : "";
  }
  from.title = from.textContent ? person(r.from) : "";
  from.hidden = !from.textContent;
  const to = received ? (state.showFrom && r.you?.email ? t("toOne", r.you.email) : "") : recipientsLine(r);
  row.querySelector(".to").textContent = to;
  row.querySelector(".to").hidden = !to;
  row.querySelector(".col-sent").textContent = T.formatDayDate(new Date(r.sentAt), now);
  row.querySelector(".col-remind").textContent = T.formatDateTime(new Date(r.dueAt), now);
  const pill = row.querySelector(".pill");
  pill.textContent = t(STATUS_TEXT[r.status] ?? "statusDone");
  pill.classList.add(`pill-${r.status}`);
  const note = statusNote(r, now);
  const noteEl = row.querySelector(".status-note");
  noteEl.textContent = note.text;
  noteEl.hidden = !note.text;
  if (note.title) {
    noteEl.title = note.title;
  }
  // "Giulia Conti wrote separately", while the reminder is due or waiting.
  const separately = isActive(r) && SeparatelyNote.render(r, now, openSeparate);
  if (separately) {
    row.querySelector(".col-status").append(separately);
  }
  const noteCell = row.querySelector(".col-note");
  noteCell.textContent = r.note || "—";
  noteCell.classList.toggle("none", !r.note);
  return row;
}

function historyLine(days) {
  if (!days) {
    return t("historyKeepForever");
  }
  return days === 365 ? t("historyKeepYear") : t("historyKeepDays", days);
}

function render() {
  const now = new Date();
  const { found, rows } = current();
  const ids = new Set(rows.map(r => r.id));
  // What the search or filter hides is no longer selected.
  state.selected = new Set([...state.selected].filter(id => ids.has(id)));

  for (const chip of document.querySelectorAll(".chip")) {
    const filter = chip.dataset.filter;
    chip.setAttribute("aria-pressed", String(filter === state.filter));
    chip.querySelector(".chip-count").textContent = String(filter === "all" ? found.length : found.filter(r => group(r) === filter).length);
  }

  $("rows").replaceChildren(...rows.slice(0, state.shown).map(r => renderRow(r, now)));
  $("table-wrap").hidden = rows.length === 0;
  $("no-reminders").hidden = state.reminders.length > 0;
  $("no-match").hidden = state.reminders.length === 0 || rows.length > 0;
  const more = Math.min(PAGE, rows.length - state.shown);
  $("more").hidden = more <= 0;
  $("more").textContent = t("showMore", more);

  const all = $("select-all");
  all.checked = rows.length > 0 && state.selected.size === rows.length;
  all.indeterminate = state.selected.size > 0 && state.selected.size < rows.length;

  renderBulk();
  $("history-note").textContent = state.settings ? historyLine(state.settings.historyDays) : "";
}

/** The bar for the selection: how many, and what can be done with them. */
function renderBulk() {
  const count = state.selected.size;
  $("bulk").hidden = count === 0;
  $("bulk-count").textContent = t("selectedCount", count);
  const active = selectedReminders().some(isActive);
  for (const id of ["bulk-snooze", "bulk-done"]) {
    $(id).disabled = !active;
    $(id).title = active ? "" : t("onlyActive");
  }
  // Write follow-up (Reply, on an email you received): for one reminder that's due or waiting.
  const [only] = count === 1 ? selectedReminders() : [];
  const follow = $("bulk-follow");
  follow.hidden = !(only && isActive(only));
  if (!follow.hidden && isReceived(only)) {
    follow.textContent = t("actReply");
    follow.title = t("actReplyTitle", only.from?.name || only.from?.email || "");
    follow.classList.add("primary");
    follow.classList.remove("secondary");
  } else if (!follow.hidden) {
    const writing = state.followUps.has(only.id);
    follow.textContent = t(writing ? "actFollowUpOpen" : "actFollowUp");
    follow.title = t(writing ? "actFollowUpOpenTitle" : "actFollowUpTitle");
    follow.classList.toggle("primary", !writing);
    follow.classList.toggle("secondary", writing);
  }
  if (!count || !active) {
    toggleSnooze(false);
  }
}

const selectedReminders = () => state.reminders.filter(r => state.selected.has(r.id));

function select(ids, on) {
  for (const id of ids) {
    if (on) {
      state.selected.add(id);
    } else {
      state.selected.delete(id);
    }
  }
  for (const row of $("rows").children) {
    if (ids.includes(row.dataset.id)) {
      row.setAttribute("aria-selected", String(on));
      row.querySelector(".row-check").checked = on;
    }
  }
  const { rows } = current();
  $("select-all").checked = rows.length > 0 && state.selected.size === rows.length;
  $("select-all").indeterminate = state.selected.size > 0 && state.selected.size < rows.length;
  renderBulk();
}

function toggleSnooze(open) {
  const menu = $("snooze-menu");
  if (open === !menu.hidden) {
    return;
  }
  $("bulk-snooze").setAttribute("aria-expanded", String(open));
  menu.hidden = !open;
  if (open) {
    snoozeMenu.open(menu, state.settings);
  } else {
    snoozeMenu.close();
    menu.replaceChildren();
  }
}

function showStatus(text) {
  $("status").textContent = text;
  $("status").hidden = !text;
}

function hideToast() {
  clearTimeout(state.toastTimer);
  $("toast").hidden = true;
  state.undo = null;
}

function showToast(text, before) {
  state.undo = before?.length ? before : null;
  $("toast-text").textContent = text;
  $("undo").hidden = !state.undo;
  $("toast").hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(hideToast, TOAST_MS);
}

async function load() {
  const response = await send({ type: "listAll" });
  state.settings = response.settings;
  T.setDateFormat(response.settings.dateFormat);
  T.setTimeFormat(response.settings.timeFormat);
  state.reminders = response.reminders || [];
  state.showFrom = Boolean(response.showFrom);
  state.followUps = new Set(response.followUps || []);
  render();
}

/** Reminders changed elsewhere (a reply came in, one became due): load them again. */
function reloadSoon() {
  clearTimeout(state.reloadTimer);
  state.reloadTimer = setTimeout(() => load().catch(e => console.error("Email Reminder: could not load the reminders", e)), RELOAD_DELAY_MS);
}

async function openEmail(r) {
  showStatus("");
  const response = await send({ type: "open", id: r.id });
  if (!response?.ok) {
    showStatus(t(response?.reason === "unreadable" ? "openUnreadable" : "openFailed"));
  }
}

/** "Open this email" under "… wrote separately". */
async function openSeparate(r) {
  showStatus("");
  const response = await send({ type: "openSeparate", id: r.id });
  if (!response?.ok) {
    showStatus(t(response?.reason === "unreadable" ? "openUnreadable" : "openFailed"));
  }
}

/** Write follow-up for the one reminder selected; it stays selected. */
async function followUp() {
  const [only] = selectedReminders().filter(isActive);
  if (!only) {
    return;
  }
  showStatus("");
  const response = await send({ type: "followUp", id: only.id });
  if (!response?.ok) {
    const reason = response?.reason;
    showStatus(t(reason === "unreadable" ? "openUnreadable" : reason === "missing" ? "openFailed" : isReceived(only) ? "replyFailed" : "followUpFailed"));
  }
}

/** Runs Snooze, Done or Remove on the selection; returns the answer. */
async function act(type, ids, extra = {}) {
  showStatus("");
  const response = await send({ type, ids, ...extra });
  if (response?.past) {
    return response;
  }
  if (!response?.ok) {
    showStatus(t("actionFailed"));
    return response;
  }
  state.selected.clear();
  toggleSnooze(false);
  return response;
}

async function snooze(choice) {
  const picked = selectedReminders().filter(isActive);
  const response = await act("snooze", picked.map(r => r.id), { choice });
  if (response?.ok) {
    const when = T.formatDateTime(new Date(response.dueAt));
    showToast(response.count === 1 ? t("snoozedUntil", when) : t("snoozedMany", response.count, when), response.before);
    await load();
  }
  return response;
}

async function done() {
  const picked = selectedReminders().filter(isActive);
  const response = await act("done", picked.map(r => r.id));
  if (response?.ok) {
    const [first] = response.before;
    showToast(response.count === 1 ? t("doneToast", first.subject || t("noSubject")) : t("doneMany", response.count), response.before);
    await load();
  }
}

async function remove() {
  const response = await act("remove", [...state.selected]);
  if (response?.ok) {
    showToast(response.count === 1 ? t("removedToast") : t("removedMany", response.count), response.before);
    await load();
  }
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

async function init() {
  I18n.localize();
  document.title = t("listTitle");
  snoozeMenu = SnoozeMenu.attach({ form: $("picker"), onSnooze: snooze });

  $("search").addEventListener("input", () => {
    state.query = $("search").value;
    state.shown = PAGE;
    render();
  });
  for (const chip of document.querySelectorAll(".chip")) {
    chip.addEventListener("click", () => {
      state.filter = chip.dataset.filter;
      state.shown = PAGE;
      render();
    });
  }
  $("select-all").addEventListener("change", () => {
    const { rows } = current();
    select(
      rows.map(r => r.id),
      $("select-all").checked
    );
  });
  $("more").addEventListener("click", () => {
    state.shown += PAGE;
    render();
  });
  $("bulk-snooze").addEventListener("click", () => toggleSnooze($("snooze-menu").hidden));
  $("bulk-done").addEventListener("click", done);
  $("bulk-follow").addEventListener("click", followUp);
  $("settings").addEventListener("click", () => send({ type: "openSettings" }));
  $("bulk-remove").addEventListener("click", remove);
  $("bulk-clear").addEventListener("click", () => select([...state.selected], false));
  $("undo").addEventListener("click", undo);

  // Escape closes the calendar, then the Snooze menu. A click elsewhere closes it too.
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.defaultPrevented && !$("snooze-menu").hidden) {
      event.preventDefault();
      toggleSnooze(false);
      $("bulk-snooze").focus();
    }
  });
  // The path as the click happened: the calendar redraws itself, so the day
  // clicked may no longer be in the page by now.
  document.addEventListener("click", event => {
    if (!$("snooze-menu").hidden && !event.composedPath().includes(document.querySelector(".bulk-snooze"))) {
      toggleSnooze(false);
    }
  });

  // Told by the background whenever reminders change.
  messenger.runtime.onMessage.addListener(message => {
    if (message?.type === "changed") {
      reloadSoon();
    }
    return undefined;
  });
  // Its window's size and place, or its tab. The list was opened in a tab
  // without saying so before 0.4.1.
  await PageHome.keep("list", { tabByDefault: true });

  try {
    await load();
  } catch (e) {
    console.error("Email Reminder: could not load the reminders", e);
  }
}

init();
