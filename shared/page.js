/* Reply Reminder – for the add-on's pages that open in a window of their own
 * or in a tab: the full list and the settings. A window remembers its size
 * and place for the next time; a tab is noted, so the page comes back to it
 * rather than opening another (also after Thunderbird restored the tab when
 * it started). */
"use strict";

var PageHome = (() => {
  // After a resize, and every few seconds in case the window was moved.
  const EVERY_MS = 2000;
  const AFTER_RESIZE_MS = 400;

  /** "window", "tab", or "" when the page is shown inside another one, such as Add-ons and Themes. */
  const where = () => new URLSearchParams(location.search).get("in") || "";

  const bounds = () => ({ width: window.outerWidth, height: window.outerHeight, left: window.screenX, top: window.screenY });

  /**
   * Keeps track of the page `name` ("list" or "settings"): its window's size
   * and place in `${name}Bounds`, or its tab in `${name}Tab`. With
   * `tabByDefault`, a page that doesn't say where it is counts as a tab.
   */
  async function keep(name, { tabByDefault = false } = {}) {
    const place = where() || (tabByDefault ? "tab" : "");
    if (place === "window") {
      // The background notes the window itself, when it opens it.
      let last = JSON.stringify(bounds());
      const save = () => {
        const now = bounds();
        const text = JSON.stringify(now);
        if (text !== last && now.width > 0 && now.height > 0) {
          last = text;
          messenger.storage.local.set({ [`${name}Bounds`]: now }).catch(() => {});
        }
      };
      let timer = null;
      window.addEventListener("resize", () => {
        clearTimeout(timer);
        timer = setTimeout(save, AFTER_RESIZE_MS);
      });
      setInterval(save, EVERY_MS);
      window.addEventListener("pagehide", save);
    } else if (place === "tab") {
      try {
        const tab = await messenger.tabs.getCurrent();
        if (tab) {
          await messenger.storage.session.set({ [`${name}Tab`]: tab.id });
        }
      } catch (e) {
        // Not in a tab after all.
      }
    }
  }

  return { keep, where };
})();
