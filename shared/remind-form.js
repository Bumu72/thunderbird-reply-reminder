/* Reply Reminder – what the two Remind popups share: the choices, "Pick date &
 * time" and the note. One popup is for the email you're writing, the other
 * for emails you already sent. Each brings its own page with the same
 * elements (see compose/popup.html). */
"use strict";
/* global ReminderTime, I18n, DateTimePicker */

var RemindForm = (() => {
  const $ = id => document.getElementById(id);
  const T = ReminderTime;
  const { t } = I18n;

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

  function showNoteField(show) {
    $("note-field").hidden = !show;
    $("add-note").hidden = show;
  }

  /**
   * Wires up the form. `onChoose(choice)` sets the reminder; `onNote(note)`
   * runs as the note is typed. `counted` says what the time counts from, for
   * the line at the bottom: "send" (when the email goes out) or "now".
   */
  function attach({ onChoose, onNote = () => {}, counted = "send" }) {
    const state = { settings: null, now: new Date(), chosen: null };

    function updatePickHint() {
      const hint = $("pick-hint");
      hint.classList.remove("error");
      const at = picker.peek();
      if (!at) {
        hint.textContent = "";
      } else if (!T.isFarEnoughAhead(at)) {
        hint.textContent = t("pickPast");
        hint.classList.add("error");
      } else {
        hint.textContent = t("pickHint", T.formatDateTime(at, new Date()));
      }
    }

    const picker = DateTimePicker.attach($("picker"), {
      onChange: updatePickHint,
      onInvalidTime: () => {
        const hint = $("pick-hint");
        hint.textContent = t("pickBadTime");
        hint.classList.add("error");
      },
    });

    function togglePicker(open) {
      $("picker").hidden = !open;
      $("opt-pick").setAttribute("aria-expanded", String(open));
      if (open) {
        updatePickHint();
        picker.focus();
      } else {
        picker.close();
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
        row.setAttribute("aria-pressed", String(T.sameChoice(choice, state.chosen)));
        row.addEventListener("click", () => onChoose(choice));
        box.append(row);
      }
      $("opt-pick").setAttribute("aria-pressed", String(Boolean(state.chosen && "at" in state.chosen)));
    }

    function renderFoot() {
      const { settings } = state;
      const [hour, minute] = settings.time.split(":").map(Number);
      if (settings.testMode) {
        $("foot").textContent = t("footTestMode");
        return;
      }
      const key = settings.workingDaysOnly ? "footWorkdays" : "footAllDays";
      $("foot").textContent = t(counted === "now" ? `${key}Now` : key, T.formatHM(hour, minute));
    }

    $("opt-pick").addEventListener("click", () => togglePicker($("picker").hidden));
    $("picker").addEventListener("submit", event => {
      event.preventDefault();
      const at = picker.value();
      if (!at) {
        return;
      }
      picker.close();
      if (!T.isFarEnoughAhead(at)) {
        updatePickHint();
        return;
      }
      onChoose({ at: at.getTime() });
    });
    $("add-note").addEventListener("click", () => {
      showNoteField(true);
      $("note").focus();
    });
    $("note").addEventListener("input", () => onNote($("note").value));

    return {
      /** Shows the choices for these settings, with `chosen` marked, and the note. */
      setup({ settings, chosen = null, note = "" }) {
        state.settings = settings;
        state.chosen = chosen;
        T.setDateFormat(settings.dateFormat);
        T.setTimeFormat(settings.timeFormat);
        state.now = new Date();
        if (chosen && "at" in chosen) {
          picker.set(new Date(chosen.at));
        } else {
          const [hour, minute] = settings.time.split(":").map(Number);
          const tomorrow = T.addDays(T.startOfDay(state.now), 1);
          tomorrow.setHours(hour, minute);
          picker.set(tomorrow);
        }
        this.setNote(note);
        renderChoices();
        renderFoot();
      },
      /** Marks another choice (or none) as the one set. */
      setChosen(chosen) {
        state.chosen = chosen;
        renderChoices();
      },
      /** Puts this text in the note field, showing the field if there is one. */
      setNote(note) {
        $("note").value = note;
        showNoteField(Boolean(note));
      },
      note: () => $("note").value,
      get now() {
        return state.now;
      },
      get settings() {
        return state.settings;
      },
    };
  }

  return { attach, choiceName, showStatus, setBusy };
})();
