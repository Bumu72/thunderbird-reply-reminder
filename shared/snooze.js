/* Reply Reminder – the Snooze menu: Tomorrow, In 3 days and In 1 week, each
 * with its date, and Pick date & time. The Reminders popup and the full list
 * both use it. The page holds a #snooze-row-template and one picker form
 * (see reminders/popup.html), which moves into the menu that's open.
 *
 *   const menu = SnoozeMenu.attach({ form, onSnooze });
 *   menu.open(element, settings)   fills `element` with the choices
 *   menu.close()                   closes the calendar or list of times
 *
 * onSnooze(choice) snoozes; when it answers { past: true }, the picked time
 * had passed, which the menu shows.
 */
"use strict";
/* global ReminderTime, I18n, DateTimePicker */

var SnoozeMenu = (() => {
  const T = ReminderTime;
  const { t } = I18n;

  function choiceName(choice) {
    if (choice.u === "w") {
      return choice.n === 1 ? t("choiceWeek") : t("choiceWeeks", choice.n);
    }
    return choice.n === 1 ? t("choiceTomorrow") : t("choiceDays", choice.n);
  }

  function attach({ form, onSnooze }) {
    const hint = form.querySelector(".hint");
    let settings = null;
    let pickButton = null;

    function showHint(text, error = false) {
      hint.textContent = text;
      hint.classList.toggle("error", error);
    }

    function updateHint() {
      const at = picker.peek();
      if (!at) {
        showHint("");
      } else if (!T.isFarEnoughAhead(at)) {
        showHint(t("pickPast"), true);
      } else {
        showHint(t("snoozeHint", T.formatDateTime(at, new Date())));
      }
    }

    const picker = DateTimePicker.attach(form, {
      onChange: updateHint,
      onInvalidTime: () => showHint(t("pickBadTime"), true),
    });

    async function snooze(choice) {
      const result = await onSnooze(choice);
      if (result?.past) {
        togglePicker(true);
        showHint(t("pickPast"), true);
      }
    }

    function togglePicker(open) {
      form.hidden = !open;
      pickButton?.setAttribute("aria-expanded", String(open));
      if (open) {
        updateHint();
        picker.focus();
      } else {
        picker.close();
      }
    }

    form.addEventListener("submit", event => {
      event.preventDefault();
      const at = picker.value();
      if (!at) {
        return;
      }
      picker.close();
      if (!T.isFarEnoughAhead(at)) {
        updateHint();
        return;
      }
      snooze({ at: at.getTime() });
    });

    function row(name, date) {
      const button = document.getElementById("snooze-row-template").content.firstElementChild.cloneNode(true);
      button.querySelector(".snooze-name").textContent = name;
      button.querySelector(".snooze-date").textContent = date;
      return button;
    }

    return {
      /** Fills `element` with the choices, counted from now with these settings. */
      open(element, currentSettings) {
        settings = currentSettings;
        T.setDateFormat(settings.dateFormat);
        T.setTimeFormat(settings.timeFormat);
        const now = new Date();
        const rows = T.SNOOZE_CHOICES.map(choice => {
          const button = row(choiceName(choice), T.formatDateTime(T.dueFor(choice, now, settings), now));
          button.addEventListener("click", () => snooze(choice));
          return button;
        });
        pickButton = row(t("pickDateTime"), "");
        pickButton.classList.add("snooze-pick");
        pickButton.querySelector(".snooze-date").remove();
        // An SVG element has no .hidden; the attribute goes.
        pickButton.querySelector(".chevron").removeAttribute("hidden");
        pickButton.setAttribute("aria-expanded", "false");
        pickButton.addEventListener("click", () => togglePicker(form.hidden));
        // The picker starts at tomorrow, at the time reminders become due.
        const [hour, minute] = settings.time.split(":").map(Number);
        const tomorrow = T.addDays(T.startOfDay(now), 1);
        tomorrow.setHours(hour, minute);
        picker.set(tomorrow);
        form.hidden = true;
        showHint("");
        element.replaceChildren(...rows, pickButton, form);
        rows[0].focus();
      },
      /** Closes the calendar or the list of times, if one is open. */
      close() {
        picker.close();
      },
    };
  }

  return { attach, choiceName };
})();
