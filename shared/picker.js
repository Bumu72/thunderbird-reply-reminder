/* Reply Reminder – the date and time fields with their calendar and list of
 * times, the same as in Schedule Send. The page holds the markup (elements
 * marked with data-part="…"); attach() brings it to life.
 *
 *   const picker = DateTimePicker.attach(form, { onChange });
 *   picker.set(date)      shows a date and time
 *   picker.value()        the chosen Date, or null if the typed time isn't one
 *   picker.close()        closes the calendar or the list of times
 */
"use strict";
/* global ReminderTime */

var DateTimePicker = (() => {
  const T = ReminderTime;
  const TIME_STEP_MINUTES = 15;
  const TIMES = Array.from({ length: (24 * 60) / TIME_STEP_MINUTES }, (_, i) => ({
    hour: Math.floor((i * TIME_STEP_MINUTES) / 60),
    minute: (i * TIME_STEP_MINUTES) % 60,
  }));

  const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), 28));
  const fromDateKey = key => {
    const [y, m, d] = key.split("-").map(Number);
    return new Date(y, m - 1, d);
  };

  function attach(root, { onChange = () => {}, onInvalidTime = () => {} } = {}) {
    const part = name => root.querySelector(`[data-part="${name}"]`);
    const dateButton = part("date-button");
    const dateText = part("date-text");
    const timeBox = part("time-box");
    const input = part("time-input");
    const timeToggle = part("time-toggle");
    const calendar = part("calendar");
    const calTitle = part("cal-title");
    const calPrev = part("cal-prev");
    const calNext = part("cal-next");
    const weekdays = part("cal-weekdays");
    const calBody = part("cal-body");
    const timeList = part("time-list");
    const firstDay = T.firstDayOfWeek();

    const state = {
      date: T.startOfDay(T.addDays(new Date(), 1)),
      hour: 9,
      minute: 0,
      viewMonth: null,
      timeDirty: false,
      activeTime: -1,
    };

    // Calendar

    function updateDateText() {
      dateText.textContent = T.formatDayDate(state.date, new Date());
    }

    function renderWeekdays() {
      weekdays.replaceChildren();
      for (let i = 0; i < 7; i++) {
        // 7 Jan 2024 was a Sunday.
        const day = new Date(2024, 0, 7 + ((firstDay + i) % 7));
        const th = document.createElement("th");
        th.scope = "col";
        th.textContent = day.toLocaleDateString(undefined, { weekday: "narrow" });
        th.setAttribute("aria-label", day.toLocaleDateString(undefined, { weekday: "long" }));
        weekdays.append(th);
      }
    }

    function renderCalendar(focusDate = state.date) {
      const today = T.startOfDay(new Date());
      const view = state.viewMonth;
      calTitle.textContent = view.toLocaleDateString(undefined, { month: "long", year: "numeric" });
      calPrev.disabled = view <= new Date(today.getFullYear(), today.getMonth(), 1);

      const start = T.addDays(view, -((view.getDay() - firstDay + 7) % 7));
      const focusKey = T.toDateInput(focusDate);
      calBody.replaceChildren();
      // Always six weeks, so the popup doesn't change height between months.
      for (let week = 0; week < 6; week++) {
        const tr = document.createElement("tr");
        for (let i = 0; i < 7; i++) {
          const day = T.addDays(start, week * 7 + i);
          const td = document.createElement("td");
          td.setAttribute("role", "gridcell");
          const button = document.createElement("button");
          button.type = "button";
          button.className = "cal-day";
          button.textContent = String(day.getDate());
          button.dataset.date = T.toDateInput(day);
          button.setAttribute(
            "aria-label",
            day.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
          );
          button.setAttribute("aria-selected", String(T.sameDay(day, state.date)));
          if (day.getMonth() !== view.getMonth()) {
            button.classList.add("outside");
          }
          if (T.sameDay(day, today)) {
            button.classList.add("today");
            button.setAttribute("aria-current", "date");
          }
          button.disabled = day < today;
          button.tabIndex = button.dataset.date === focusKey ? 0 : -1;
          td.append(button);
          tr.append(td);
        }
        calBody.append(tr);
      }
      if (!calBody.querySelector('[tabindex="0"]')) {
        const first = calBody.querySelector(".cal-day:not(.outside):not(:disabled)");
        if (first) {
          first.tabIndex = 0;
        }
      }
    }

    function openCalendar() {
      closeTimeList();
      state.viewMonth = new Date(state.date.getFullYear(), state.date.getMonth(), 1);
      renderCalendar();
      calendar.hidden = false;
      dateButton.setAttribute("aria-expanded", "true");
      calBody.querySelector('[tabindex="0"]')?.focus();
    }

    function closeCalendar(focusButton = false) {
      if (calendar.hidden) {
        return;
      }
      calendar.hidden = true;
      dateButton.setAttribute("aria-expanded", "false");
      if (focusButton) {
        dateButton.focus();
      }
    }

    function focusDay(date) {
      const today = T.startOfDay(new Date());
      const target = date < today ? today : date;
      if (target.getMonth() !== state.viewMonth.getMonth() || target.getFullYear() !== state.viewMonth.getFullYear()) {
        state.viewMonth = new Date(target.getFullYear(), target.getMonth(), 1);
      }
      renderCalendar(target);
      calBody.querySelector(`[data-date="${T.toDateInput(target)}"]`)?.focus();
    }

    function selectDate(date) {
      state.date = date;
      updateDateText();
      closeCalendar(true);
      onChange();
    }

    function onCalendarKey(event) {
      const button = event.target.closest(".cal-day");
      if (!button) {
        return;
      }
      const current = fromDateKey(button.dataset.date);
      const weekPos = (current.getDay() - firstDay + 7) % 7;
      const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -weekPos, End: 6 - weekPos };
      let next = null;
      if (event.key in steps) {
        next = T.addDays(current, steps[event.key]);
      } else if (event.key === "PageUp" || event.key === "PageDown") {
        next = addMonths(current, event.key === "PageUp" ? -1 : 1);
      }
      if (next) {
        event.preventDefault();
        focusDay(next);
      }
    }

    // Time: type one or pick one from the list

    function buildTimeList() {
      timeList.replaceChildren();
      TIMES.forEach((time, i) => {
        const li = document.createElement("li");
        li.id = `${timeList.id}-${i}`;
        li.setAttribute("role", "option");
        li.dataset.index = String(i);
        li.textContent = T.formatHM(time.hour, time.minute);
        timeList.append(li);
      });
    }

    function nearestTimeIndex(hour, minute) {
      return Math.min(TIMES.length - 1, Math.round((hour * 60 + minute) / TIME_STEP_MINUTES));
    }

    function setActiveTime(index, center = false) {
      timeList.querySelector(".active")?.classList.remove("active");
      state.activeTime = index;
      const li = timeList.children[index];
      if (!li) {
        return;
      }
      li.classList.add("active");
      input.setAttribute("aria-activedescendant", li.id);
      // Scroll only the list (scrollIntoView would also scroll the popup).
      if (center) {
        timeList.scrollTop = li.offsetTop - (timeList.clientHeight - li.offsetHeight) / 2;
      } else if (li.offsetTop < timeList.scrollTop) {
        timeList.scrollTop = li.offsetTop - 4;
      } else if (li.offsetTop + li.offsetHeight > timeList.scrollTop + timeList.clientHeight) {
        timeList.scrollTop = li.offsetTop + li.offsetHeight - timeList.clientHeight + 4;
      }
    }

    function openTimeList() {
      if (!timeList.hidden) {
        return;
      }
      closeCalendar();
      for (const li of timeList.children) {
        const time = TIMES[Number(li.dataset.index)];
        li.setAttribute("aria-selected", String(time.hour === state.hour && time.minute === state.minute));
      }
      timeList.hidden = false;
      input.setAttribute("aria-expanded", "true");
      setActiveTime(nearestTimeIndex(state.hour, state.minute), true);
    }

    function closeTimeList() {
      if (timeList.hidden) {
        return;
      }
      timeList.hidden = true;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
      state.activeTime = -1;
    }

    function setTime(hour, minute) {
      state.hour = hour;
      state.minute = minute;
      state.timeDirty = false;
      input.value = T.formatHM(hour, minute);
      input.removeAttribute("aria-invalid");
      onChange();
    }

    /** Applies typed text. Returns false if it isn't a time. */
    function commitTypedTime() {
      if (!state.timeDirty) {
        return true;
      }
      const parsed = T.parseTime(input.value);
      if (!parsed) {
        input.setAttribute("aria-invalid", "true");
        onInvalidTime();
        return false;
      }
      setTime(parsed.hour, parsed.minute);
      return true;
    }

    function onTimeKey(event) {
      const open = !timeList.hidden;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (!open) {
          openTimeList();
          return;
        }
        const from = state.activeTime < 0 ? nearestTimeIndex(state.hour, state.minute) : state.activeTime;
        const next = Math.min(TIMES.length - 1, Math.max(0, from + (event.key === "ArrowDown" ? 1 : -1)));
        setTime(TIMES[next].hour, TIMES[next].minute);
        setActiveTime(next);
      } else if (event.key === "Enter") {
        // Apply the time instead of submitting the form.
        event.preventDefault();
        if (commitTypedTime()) {
          closeTimeList();
        }
      } else if (event.key === "Escape" && open) {
        event.preventDefault();
        event.stopPropagation();
        closeTimeList();
      } else if (event.key === "Tab") {
        commitTypedTime();
        closeTimeList();
      }
    }

    // Wiring

    dateButton.addEventListener("click", () => (calendar.hidden ? openCalendar() : closeCalendar(true)));
    calPrev.addEventListener("click", () => {
      state.viewMonth = addMonths(state.viewMonth, -1);
      renderCalendar();
    });
    calNext.addEventListener("click", () => {
      state.viewMonth = addMonths(state.viewMonth, 1);
      renderCalendar();
    });
    calBody.addEventListener("click", event => {
      const button = event.target.closest(".cal-day");
      if (button && !button.disabled) {
        selectDate(fromDateKey(button.dataset.date));
      }
    });
    calBody.addEventListener("keydown", onCalendarKey);
    calendar.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeCalendar(true);
      }
    });

    input.addEventListener("click", openTimeList);
    input.addEventListener("keydown", onTimeKey);
    input.addEventListener("input", () => {
      state.timeDirty = true;
      input.removeAttribute("aria-invalid");
      const parsed = T.parseTime(input.value);
      if (parsed && !timeList.hidden) {
        setActiveTime(nearestTimeIndex(parsed.hour, parsed.minute), true);
      }
    });
    input.addEventListener("change", commitTypedTime);
    timeToggle.addEventListener("click", () => {
      if (timeList.hidden) {
        openTimeList();
        input.focus();
      } else {
        closeTimeList();
      }
    });
    // Keep the focus in the text field while picking from the list.
    timeList.addEventListener("mousedown", event => event.preventDefault());
    timeList.addEventListener("click", event => {
      const li = event.target.closest("li");
      if (li) {
        const time = TIMES[Number(li.dataset.index)];
        setTime(time.hour, time.minute);
        closeTimeList();
        input.focus();
      }
    });

    // A click anywhere outside an open calendar or list of times closes it.
    document.addEventListener(
      "pointerdown",
      event => {
        const target = event.target;
        if (!calendar.hidden && !calendar.contains(target) && !dateButton.contains(target)) {
          closeCalendar();
        }
        if (!timeList.hidden && !timeList.contains(target) && !timeBox.contains(target)) {
          commitTypedTime();
          closeTimeList();
        }
      },
      true
    );

    renderWeekdays();
    buildTimeList();

    return {
      set(date) {
        state.date = T.startOfDay(date);
        updateDateText();
        setTime(date.getHours(), date.getMinutes());
      },
      value() {
        if (!commitTypedTime()) {
          return null;
        }
        return T.picked(T.toDateInput(state.date), T.toTimeValue(state.hour, state.minute));
      },
      /** The chosen date and time without applying typed text (for hints). */
      peek() {
        return T.picked(T.toDateInput(state.date), T.toTimeValue(state.hour, state.minute));
      },
      close() {
        closeCalendar();
        closeTimeList();
      },
      focus() {
        dateButton.focus();
      },
    };
  }

  return { attach };
})();
