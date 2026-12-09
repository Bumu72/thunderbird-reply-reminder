/* A small fake of the Thunderbird add-on API, enough to run the background
 * scripts in Node (see background.test.js). Popup tests use their own,
 * simpler fakes inside the page. */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ADDON = path.resolve(__dirname, "..", "..");
const MESSAGES = JSON.parse(fs.readFileSync(path.join(ADDON, "_locales", "en", "messages.json"), "utf8"));

/** messenger.i18n.getMessage, following the messages.json rules. */
function getMessage(key, substitutions = []) {
  const entry = MESSAGES[key];
  if (!entry) {
    return "";
  }
  const subs = Array.isArray(substitutions) ? substitutions : [substitutions];
  const fill = text => text.replace(/\$(\d)/g, (_, n) => subs[Number(n) - 1] ?? "");
  return entry.message.replace(/\$([A-Za-z_]+)\$/g, (whole, name) => {
    const placeholder = entry.placeholders?.[name.toLowerCase()];
    return placeholder ? fill(placeholder.content) : whole;
  });
}

function storageArea(initial = {}) {
  let data = structuredClone(initial);
  const pick = keys => {
    if (keys == null) {
      return structuredClone(data);
    }
    const list = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
    const out = {};
    for (const key of list) {
      if (key in data) {
        out[key] = structuredClone(data[key]);
      } else if (!Array.isArray(keys) && typeof keys === "object") {
        out[key] = keys[key];
      }
    }
    return out;
  };
  return {
    get: async keys => pick(keys),
    set: async items => {
      for (const [key, value] of Object.entries(items)) {
        data[key] = structuredClone(value);
      }
    },
    remove: async keys => {
      for (const key of typeof keys === "string" ? [keys] : keys) {
        delete data[key];
      }
    },
    clear: async () => {
      data = {};
    },
    dump: () => structuredClone(data),
  };
}

function event() {
  const listeners = [];
  return {
    addListener: fn => listeners.push(fn),
    removeListener: fn => listeners.splice(listeners.indexOf(fn), 1),
    hasListener: fn => listeners.includes(fn),
    fire: (...args) => Promise.all(listeners.map(fn => fn(...args))),
    listeners,
  };
}

/** Like Thunderbird's parser for the simple cases the tests use. */
function parseMailboxString(text) {
  const out = [];
  for (const part of text.match(/("[^"]*"|[^,])+/g) || []) {
    const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(part);
    if (match) {
      out.push({ name: match[1].trim(), email: match[2].trim() });
    } else if (part.trim()) {
      out.push({ name: "", email: part.trim() });
    }
  }
  return out;
}

/** Loads the background scripts (as listed in manifest.json) into a fresh context. */
function loadBackground({ now, settings = { dateFormat: "d-mon", timeFormat: "24h" } } = {}) {
  const labels = {};
  const titles = {};
  const opened = [];
  const messenger = {
    i18n: { getMessage },
    storage: { local: storageArea(settings ? { settings } : {}), session: storageArea() },
    composeAction: {
      setLabel: async ({ tabId, label }) => {
        labels[tabId] = label;
      },
      setTitle: async ({ tabId, title }) => {
        titles[tabId] = title;
      },
    },
    compose: { onAfterSend: event() },
    tabs: { onRemoved: event() },
    runtime: { onMessage: event() },
    messengerUtilities: { parseMailboxString: async text => parseMailboxString(text) },
    messageDisplay: {
      open: async props => {
        opened.push(props);
        return { id: 99 };
      },
    },
  };
  const clock = { now: now ?? Date.now() };
  // Date with a settable "now", for the background's clock.
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [clock.now]));
    }
    static now() {
      return clock.now;
    }
  }
  const context = vm.createContext({ messenger, console, crypto, structuredClone, Date: FakeDate, Intl, setTimeout, clearTimeout });
  const manifest = JSON.parse(fs.readFileSync(path.join(ADDON, "manifest.json"), "utf8"));
  for (const file of manifest.background.scripts) {
    vm.runInContext(fs.readFileSync(path.join(ADDON, file), "utf8"), context, { filename: file });
  }
  const send = message => messenger.runtime.onMessage.listeners[0](message);
  return { messenger, context, labels, titles, opened, clock, send };
}

module.exports = { ADDON, MESSAGES, getMessage, loadBackground, parseMailboxString };
