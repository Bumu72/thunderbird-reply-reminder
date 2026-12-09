/* Reply Reminder – texts. Every text lives in _locales/<language>/messages.json.
 *
 * In the HTML:
 *   <span data-i18n="key"></span>                       sets the text
 *   <button data-i18n-attrs="title=key,aria-label=key2">  sets attributes
 */
"use strict";

var I18n = (() => {
  /** The text for `key`, with $1, $2, … filled in. */
  function t(key, ...substitutions) {
    return messenger.i18n.getMessage(key, substitutions.map(String)) || key;
  }

  /** Fills in the texts of a page, including its <template>s. */
  function localize(root = document) {
    for (const el of root.querySelectorAll("[data-i18n]")) {
      el.textContent = t(el.dataset.i18n);
    }
    for (const el of root.querySelectorAll("[data-i18n-attrs]")) {
      for (const pair of el.dataset.i18nAttrs.split(",")) {
        const [attr, key] = pair.split("=").map(s => s.trim());
        if (attr && key) {
          el.setAttribute(attr, t(key));
        }
      }
    }
    for (const template of root.querySelectorAll("template")) {
      localize(template.content);
    }
  }

  return { t, localize };
})();
