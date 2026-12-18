/* Reply Reminder – the settings page. Every change is saved as you make it;
 * the background applies it right away. The page opens in a window of its
 * own or a tab (from the Reminders popup and the full list), or inside Add-ons
 * and Themes. */
"use strict";
/* global ReminderTime, ReminderSettings, I18n, RemindForm, PageHome, ReplyCheck */

const $ = id => document.getElementById(id);
const S = ReminderSettings;
const { t } = I18n;

const SAVED_MS = 2500;

const state = {
  // The settings as saved.
  settings: null,
  // The choices as on the page, valid or not: [{ n, u }].
  choices: [],
  // What this page saved last, so its own changes don't redraw it.
  wrote: "",
  savedTimer: null,
};

const send = message => messenger.runtime.sendMessage(message);

// ---------------------------------------------------------------------------
// Saving

function showSaved() {
  $("saved").textContent = t("setSaved");
  clearTimeout(state.savedTimer);
  state.savedTimer = setTimeout(() => {
    $("saved").textContent = "";
  }, SAVED_MS);
}

/** Saves the settings with `changes`, as the background will read them. */
async function save(changes) {
  const next = S.normalize({ ...state.settings, ...changes });
  state.settings = next;
  state.wrote = JSON.stringify(next);
  try {
    await messenger.storage.local.set({ settings: next });
    showSaved();
  } catch (e) {
    console.error("Reply Reminder: could not save the settings", e);
    $("saved").textContent = t("setSaveFailed");
  }
  renderDefaultChoice();
  renderTimeMode();
}

// ---------------------------------------------------------------------------
// Switches, the radio buttons and the time

/** The set time only counts with "At a set time"; the other choice gives an example. */
function renderTimeMode() {
  const s = state.settings;
  $("time").disabled = s.timeMode === "same";
  ReminderTime.setTimeFormat(s.timeFormat);
  $("time-same-desc").textContent = t("setTimeSameDesc", ReminderTime.formatHM(15, 32));
}

function renderSimple() {
  const s = state.settings;
  for (const input of document.querySelectorAll("input.switch[data-key]")) {
    input.checked = Boolean(s[input.dataset.key]);
  }
  for (const name of ["clickOpens", "listOpensIn", "timeMode"]) {
    for (const radio of document.querySelectorAll(`input[name="${name}"]`)) {
      radio.checked = radio.value === s[name];
    }
  }
  $("time").value = s.time;
  renderTimeMode();
  $("time").removeAttribute("aria-invalid");
  $("time").setAttribute("aria-describedby", "time-desc");
  $("time-error").hidden = true;
  $("history").value = String(s.historyDays);
  hideHistoryConfirm();
}

// ---------------------------------------------------------------------------
// The choices in the popup, and the one new emails start with

const choiceName = choice => RemindForm.choiceName(choice);

const validNumber = choice => Number.isInteger(choice.n) && choice.n >= 1 && choice.n <= 99;

/**
 * The choices as typed, or why they can't be saved and which field to mark:
 * the one just changed (`edited`) when it's part of the problem.
 */
function readChoices(edited = -1) {
  const bad = [...state.choices.keys()].filter(i => !validNumber(state.choices[i]));
  if (bad.length) {
    return { error: t("setChoiceBadNumber"), index: bad.includes(edited) ? edited : bad[0] };
  }
  const same = new Map();
  for (const [i, choice] of state.choices.entries()) {
    const key = `${choice.n}${choice.u}`;
    same.set(key, [...(same.get(key) ?? []), i]);
  }
  for (const indices of same.values()) {
    if (indices.length > 1) {
      const index = indices.includes(edited) ? edited : indices[indices.length - 1];
      return { error: t("setChoiceTwice", choiceName(state.choices[index])), index };
    }
  }
  return { choices: state.choices.map(c => ({ n: c.n, u: c.u })) };
}

function showChoicesError(text, index = -1) {
  $("choices-error").textContent = text;
  $("choices-error").hidden = !text;
  for (const [i, row] of [...$("choice-list").children].entries()) {
    const input = row.querySelector(".choice-n");
    if (i === index) {
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", "choices-error");
    } else {
      input.removeAttribute("aria-invalid");
      input.removeAttribute("aria-describedby");
    }
  }
}

async function saveChoices(edited = -1) {
  const result = readChoices(edited);
  if (result.error) {
    showChoicesError(result.error, result.index);
    return;
  }
  showChoicesError("");
  await save({ choices: result.choices });
}

function renderPreview(row, choice) {
  row.querySelector(".choice-preview").textContent = validNumber(choice) ? t("setChoiceShownAs", choiceName(choice)) : "";
}

/** One row per choice, in the order they're shown in the popup. */
function renderChoices({ focus = -1 } = {}) {
  const list = $("choice-list");
  const template = $("choice-template").content.firstElementChild;
  list.replaceChildren();
  for (const [i, choice] of state.choices.entries()) {
    const row = template.cloneNode(true);
    const number = i + 1;
    row.querySelector(".choice-index").textContent = t("setChoiceNumber", number);
    const n = row.querySelector(".choice-n");
    const u = row.querySelector(".choice-u");
    n.value = Number.isInteger(choice.n) ? String(choice.n) : "";
    n.setAttribute("aria-label", t("setChoiceCount", number));
    u.value = choice.u;
    u.setAttribute("aria-label", t("setChoiceUnit", number));
    renderPreview(row, choice);
    n.addEventListener("input", () => {
      const value = n.value.trim();
      choice.n = /^\d{1,2}$/.test(value) ? Number(value) : NaN;
      renderPreview(row, choice);
      saveChoices(i);
    });
    u.addEventListener("change", () => {
      choice.u = u.value === "w" ? "w" : "d";
      renderPreview(row, choice);
      saveChoices(i);
    });
    const remove = row.querySelector(".choice-remove");
    const label = t("setRemoveChoice", number);
    remove.setAttribute("aria-label", label);
    remove.title = label;
    remove.disabled = state.choices.length <= 1;
    remove.addEventListener("click", () => {
      state.choices.splice(i, 1);
      renderChoices({ focus: Math.min(i, state.choices.length - 1) });
      saveChoices();
    });
    list.append(row);
  }
  $("add-choice").disabled = state.choices.length >= S.MAX_CHOICES;
  $("choices-sub").textContent = t("setChoicesSub", S.MAX_CHOICES);
  if (focus >= 0) {
    list.children[focus]?.querySelector(".choice-n").focus();
  }
}

function addChoice() {
  if (state.choices.length >= S.MAX_CHOICES) {
    return;
  }
  // The next number of days not yet offered, after the longest choice.
  const taken = new Set(state.choices.map(c => `${c.n}${c.u}`));
  let n = Math.max(1, ...state.choices.filter(c => c.u === "d" && Number.isInteger(c.n)).map(c => c.n + 1));
  while (taken.has(`${n}d`) && n < 99) {
    n += 1;
  }
  state.choices.push({ n, u: "d" });
  renderChoices({ focus: state.choices.length - 1 });
  saveChoices(state.choices.length - 1);
}

/** The choice new emails start with: one of the choices as saved. */
function renderDefaultChoice() {
  const select = $("default-choice");
  const { choices, defaultChoice } = state.settings;
  select.replaceChildren(
    ...choices.map(choice => {
      const option = document.createElement("option");
      option.value = `${choice.n}${choice.u}`;
      option.textContent = choiceName(choice);
      return option;
    })
  );
  select.value = `${defaultChoice.n}${defaultChoice.u}`;
}

// ---------------------------------------------------------------------------
// History: a shorter one deletes older reminders, so it asks first

let pendingHistory = null;

function hideHistoryConfirm() {
  pendingHistory = null;
  $("history-confirm").hidden = true;
}

async function historyChanged() {
  const days = Number($("history").value);
  const current = state.settings.historyDays;
  const shorter = days > 0 && (current === 0 || days < current);
  hideHistoryConfirm();
  if (shorter) {
    let count = 0;
    try {
      count = (await send({ type: "historyOlderThan", days }))?.count ?? 0;
    } catch (e) {
      console.error("Reply Reminder: could not count the history", e);
    }
    if (count > 0) {
      pendingHistory = days;
      $("history-confirm-text").textContent = t(count === 1 ? "setHistoryConfirmOne" : "setHistoryConfirm", count);
      $("history-confirm").hidden = false;
      $("history-keep").focus();
      return;
    }
  }
  await save({ historyDays: days });
}

// ---------------------------------------------------------------------------
// Setup

function renderAll() {
  renderSimple();
  state.choices = state.settings.choices.map(c => ({ ...c }));
  renderChoices();
  showChoicesError("");
  renderDefaultChoice();
}

async function load() {
  state.settings = await S.load();
  renderAll();
  // From now on, switches slide when they change.
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add("ready")));
}

/**
 * "In 39 languages: Albanian, Basque, … and Welsh": the languages whose
 * automatic replies are recognised by their subject (background/replies.js),
 * named in the language of the add-on's texts.
 */
function autoLanguages() {
  const lang = t("langCode");
  let names;
  try {
    const display = new Intl.DisplayNames([lang], { type: "language" });
    names = ReplyCheck.LANGUAGES.map(code => display.of(code));
  } catch (e) {
    names = [...ReplyCheck.LANGUAGES];
  }
  names.sort((a, b) => a.localeCompare(b, lang));
  return t("setAutoBySubject", String(names.length), t("listAnd", names.slice(0, -1).join(", "), names[names.length - 1]));
}

function toggleAutoInfo() {
  const open = $("auto-info").hidden;
  $("auto-info").hidden = !open;
  $("auto-info-toggle").setAttribute("aria-expanded", String(open));
}

async function init() {
  I18n.localize();
  $("auto-languages").textContent = autoLanguages();
  $("auto-info-toggle").addEventListener("click", toggleAutoInfo);
  document.title = t("settingsTitle");

  for (const input of document.querySelectorAll("input.switch[data-key]")) {
    input.addEventListener("change", () => save({ [input.dataset.key]: input.checked }));
  }
  for (const name of ["clickOpens", "listOpensIn", "timeMode"]) {
    for (const radio of document.querySelectorAll(`input[name="${name}"]`)) {
      radio.addEventListener("change", () => radio.checked && save({ [name]: radio.value }));
    }
  }
  $("default-choice").addEventListener("change", () => {
    const choice = state.settings.choices.find(c => `${c.n}${c.u}` === $("default-choice").value);
    if (choice) {
      save({ defaultChoice: choice });
    }
  });
  $("time").addEventListener("change", () => {
    const value = $("time").value;
    const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
    $("time-error").hidden = valid;
    $("time").setAttribute("aria-describedby", valid ? "time-desc" : "time-desc time-error");
    if (valid) {
      $("time").removeAttribute("aria-invalid");
      save({ time: value });
    } else {
      $("time").setAttribute("aria-invalid", "true");
    }
  });
  $("add-choice").addEventListener("click", addChoice);
  $("history").addEventListener("change", historyChanged);
  $("history-delete").addEventListener("click", () => {
    const days = pendingHistory;
    hideHistoryConfirm();
    if (days) {
      save({ historyDays: days });
    }
    $("history").focus();
  });
  $("history-keep").addEventListener("click", () => {
    hideHistoryConfirm();
    $("history").value = String(state.settings.historyDays);
    $("history").focus();
  });

  // Changed elsewhere, such as in a second settings page: show that.
  messenger.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings && JSON.stringify(changes.settings.newValue) !== state.wrote) {
      state.settings = S.normalize(changes.settings.newValue);
      renderAll();
    }
  });

  await PageHome.keep("settings");
  await load();
  await showScheduleSend();
}

/** Whether Schedule Send 1.8 or newer answers: then scheduled emails keep their reminder. */
async function showScheduleSend() {
  let answer = null;
  try {
    answer = await send({ type: "scheduleSend" });
  } catch (e) {
    console.error("Reply Reminder: could not ask about Schedule Send", e);
  }
  const on = Boolean(answer?.connected);
  $("schedule-send-state").textContent = t(on ? "setScheduleSendOn" : "setScheduleSendOff");
  $("schedule-send-state").classList.toggle("on", on);
  $("schedule-send-desc").textContent = t(on ? "setScheduleSendOnDesc" : "setScheduleSendOffDesc");
}

init().catch(e => console.error("Reply Reminder: could not show the settings", e));
