/* Reply Reminder – the Remind popup in the window where you write an email. */
"use strict";
/* global ReminderTime, I18n, DateTimePicker */

const $ = id => document.getElementById(id);
const T = ReminderTime;
const { t } = I18n;

const state = {
  tabId: null,
  settings: null,
  pending: null, // { choice, note } set for this email, or null
  now: new Date(),
  picker: null,
};

const send = message => messenger.runtime.sendMessage(message);

function choiceName(choice) {
  if (choice.u === "w") {
    return choice.n === 1 ? t("choiceWeek") : t("choiceWeeks", choice.n);
  }
  return choice.n === 1 ? t("choiceTomorrow") : t("choiceDays", choice.n);
}

function showStatus(text, kind = "info") {
  const el = $("status");
  el.textContent = text;
  el.classList.toggle("error", kind === "error");
  el.hidden = !text;
}

function setBusy(busy) {
  for (const el of document.querySelectorAll("button, input, textarea")) {
    el.disabled = busy;
  }
}

// ---------------------------------------------------------------------------
// What's shown

function renderArmed() {
  const choice = state.pending?.choice;
  $("armed").hidden = !choice;
  if (choice) {
    $("armed-when").textContent = T.formatDateTime(T.dueFor(choice, state.now, state.settings), state.now);
  }
}

function renderChoices() {
  const box = $("choices");
  box.replaceChildren();
  const template = $("choice-template");
  for (const choice of state.settings.choices) {
    const due = T.dueFor(choice, state.now, state.settings);
    const row = template.content.firstElementChild.cloneNode(true);
    const name = choiceName(choice);
    const date = T.formatDayDate(due, state.now);
    const time = T.formatTime(due);
    row.querySelector(".tile-num").textContent = String(due.getDate());
    row.querySelector(".choice-name").textContent = name;
    row.querySelector(".item-date").textContent = date;
    row.querySelector(".item-time").textContent = time;
    row.setAttribute("aria-label", t("choiceAria", name, date, time));
    row.setAttribute("aria-pressed", String(T.sameChoice(choice, state.pending?.choice)));
    row.addEventListener("click", () => choose(choice));
    box.append(row);
  }
  const custom = state.pending?.choice && "at" in state.pending.choice;
  $("opt-pick").setAttribute("aria-pressed", String(Boolean(custom)));
}

function renderFoot() {
  const { settings } = state;
  const [hour, minute] = settings.time.split(":").map(Number);
  if (settings.testMode) {
    $("foot").textContent = t("footTestMode");
  } else {
    $("foot").textContent = t(settings.workingDaysOnly ? "footWorkdays" : "footAllDays", T.formatHM(hour, minute));
  }
}

function renderNote() {
  const note = state.pending?.note || "";
  $("note").value = note;
  showNoteField(Boolean(note));
}

function showNoteField(show) {
  $("note-field").hidden = !show;
  $("add-note").hidden = show;
}

function render() {
  renderArmed();
  renderChoices();
  renderFoot();
}

// ---------------------------------------------------------------------------
// Pick date & time

function updatePickHint() {
  const hint = $("pick-hint");
  hint.classList.remove("error");
  const at = state.picker.peek();
  if (!at) {
    hint.textContent = "";
  } else if (!T.isFarEnoughAhead(at)) {
    hint.textContent = t("pickPast");
    hint.classList.add("error");
  } else {
    hint.textContent = t("pickHint", T.formatDateTime(at, new Date()));
  }
}

function togglePicker(open) {
  $("picker").hidden = !open;
  $("opt-pick").setAttribute("aria-expanded", String(open));
  if (open) {
    updatePickHint();
    state.picker.focus();
  } else {
    state.picker.close();
  }
}

// ---------------------------------------------------------------------------
// Actions

async function choose(choice) {
  setBusy(true);
  showStatus("");
  let response = null;
  try {
    response = await send({ type: "setChoice", tabId: state.tabId, choice, note: $("note").value });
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

async function clearChoice() {
  setBusy(true);
  try {
    await send({ type: "clearChoice", tabId: state.tabId });
    state.pending = null;
    render();
    renderNote();
    showStatus("");
  } catch (e) {
    showStatus(t("saveFailed"), "error");
  }
  setBusy(false);
}

async function saveNote() {
  try {
    await send({ type: "setNote", tabId: state.tabId, note: $("note").value });
  } catch (e) {
    console.error("Reply Reminder: could not save the note", e);
  }
}

// ---------------------------------------------------------------------------
// Setup

async function init() {
  I18n.localize();
  state.picker = DateTimePicker.attach($("picker"), {
    onChange: updatePickHint,
    onInvalidTime: () => {
      const hint = $("pick-hint");
      hint.textContent = t("pickBadTime");
      hint.classList.add("error");
    },
  });

  $("opt-pick").addEventListener("click", () => togglePicker($("picker").hidden));
  $("picker").addEventListener("submit", event => {
    event.preventDefault();
    const at = state.picker.value();
    if (!at) {
      return;
    }
    state.picker.close();
    if (!T.isFarEnoughAhead(at)) {
      updatePickHint();
      return;
    }
    choose({ at: at.getTime() });
  });
  $("clear").addEventListener("click", clearChoice);
  $("add-note").addEventListener("click", () => {
    showNoteField(true);
    $("note").focus();
  });
  $("note").addEventListener("input", saveNote);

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
  state.settings = response?.settings;
  state.pending = response?.pending ?? null;
  if (!state.settings) {
    setBusy(true);
    showStatus(t("saveFailed"), "error");
    return;
  }
  T.setDateFormat(state.settings.dateFormat);
  T.setTimeFormat(state.settings.timeFormat);
  state.now = new Date();

  const choice = state.pending?.choice;
  if (choice && "at" in choice) {
    state.picker.set(new Date(choice.at));
  } else {
    const [hour, minute] = state.settings.time.split(":").map(Number);
    const tomorrow = T.addDays(T.startOfDay(state.now), 1);
    tomorrow.setHours(hour, minute);
    state.picker.set(tomorrow);
  }
  render();
  renderNote();
}

init();
