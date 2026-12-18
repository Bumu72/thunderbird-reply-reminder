/* Reply Reminder – "Elena Popescu wrote separately" on a reminder, in the
 * Reminders popup and the full list: a recipient sent you a new email that
 * isn't a reply to yours. A click shows its subject, when and from which
 * address, with Open this email. Each page brings its own template
 * (#separately-template) with these parts: .sep-toggle, .sep-label, .sep-more,
 * .sep-subject, .sep-when and .sep-open. */
"use strict";
/* global ReminderTime, I18n */

var SeparatelyNote = (() => {
  const T = ReminderTime;
  const { t } = I18n;
  // The reminders whose details are open, so they stay open when the page
  // draws its reminders again.
  const open = new Set();

  /**
   * The note for this reminder, from the page's template, or null if nobody
   * wrote separately. `onOpen(reminder)` opens that email.
   */
  function render(reminder, now, onOpen) {
    const other = reminder.separately;
    if (!other?.email) {
      return null;
    }
    const note = document.getElementById("separately-template").content.firstElementChild.cloneNode(true);
    const toggle = note.querySelector(".sep-toggle");
    const more = note.querySelector(".sep-more");
    more.id = `sep-${reminder.id}`;
    toggle.setAttribute("aria-controls", more.id);
    note.querySelector(".sep-label").textContent = t("statusSeparately", other.name || other.email);
    note.querySelector(".sep-subject").textContent = other.subject ? `“${other.subject}”` : t("noSubject");
    note.querySelector(".sep-when").textContent = t("separatelyWhen", T.formatDateTime(new Date(other.at), now), other.email);
    const show = shown => {
      more.hidden = !shown;
      toggle.setAttribute("aria-expanded", String(shown));
    };
    show(open.has(reminder.id));
    toggle.addEventListener("click", () => {
      const shown = more.hidden;
      if (shown) {
        open.add(reminder.id);
      } else {
        open.delete(reminder.id);
      }
      show(shown);
    });
    note.querySelector(".sep-open").addEventListener("click", () => onOpen(reminder));
    return note;
  }

  return { render };
})();
