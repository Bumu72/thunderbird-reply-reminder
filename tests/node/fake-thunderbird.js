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
  const extraArgs = [];
  return {
    addListener: (fn, ...extra) => {
      listeners.push(fn);
      extraArgs.push(extra);
    },
    removeListener: fn => listeners.splice(listeners.indexOf(fn), 1),
    hasListener: fn => listeners.includes(fn),
    fire: (...args) => Promise.all(listeners.map(fn => fn(...args))),
    listeners,
    extraArgs,
  };
}

/**
 * Emails in folders, for messages.query / getHeaders / getRaw / update. Each
 * email is a MessageHeader plus `headers` (as getHeaders returns them) and
 * `raw`. Lists come in pages of PAGE_SIZE, to exercise continueList.
 */
const PAGE_SIZE = 2;
function mailStore(initial, identities) {
  const messages = [];
  const lists = new Map();
  let nextList = 1;
  const queries = [];
  const mine = author => {
    const addresses = new Set(identities.map(i => i.email.toLowerCase()));
    return parseMailboxString(author || "").some(p => addresses.has(p.email.toLowerCase()));
  };
  const header = m => {
    const { headers, raw, ...rest } = m;
    return structuredClone(rest);
  };
  const page = list => {
    const id = `list-${nextList++}`;
    const first = list.slice(0, PAGE_SIZE);
    const rest = list.slice(PAGE_SIZE);
    if (rest.length) {
      lists.set(id, rest);
    }
    return { id: rest.length ? id : null, messages: first.map(header) };
  };
  const store = {
    messages,
    queries,
    /** Adds the email itself (not a copy), so a test can look at its tags later. */
    add(message) {
      message.tags ??= [];
      message.junk ??= false;
      messages.push(message);
      return message;
    },
    get(id) {
      const found = messages.find(m => m.id === id);
      if (!found) {
        throw new Error(`Message not found: ${id}.`);
      }
      return found;
    },
    remove(id) {
      messages.splice(messages.indexOf(store.get(id)), 1);
    },
    /** A MessageList of these emails, as onNewMailReceived passes it. */
    listOf(...ids) {
      return page(ids.map(id => store.get(id)));
    },
    query(info = {}) {
      queries.push(structuredClone(info));
      const found = messages.filter(m => {
        if (info.headerMessageId && m.headerMessageId !== info.headerMessageId) {
          return false;
        }
        if (info.folderId && ![].concat(info.folderId).includes(m.folder?.id)) {
          return false;
        }
        // Thunderbird keeps subjects without "Re:", and compares exactly.
        if (info.subject && !String(m.subject ?? "").replace(/^(re:\s*)+/i, "").includes(info.subject)) {
          return false;
        }
        if (info.author && !parseMailboxString(m.author || "").some(p => p.email.toLowerCase() === info.author.toLowerCase())) {
          return false;
        }
        if (info.fromDate && !(new Date(m.date).getTime() > new Date(info.fromDate).getTime())) {
          return false;
        }
        if (typeof info.fromMe === "boolean" && mine(m.author) !== info.fromMe) {
          return false;
        }
        return true;
      });
      return page(found);
    },
    continueList(id) {
      const rest = lists.get(id);
      if (!rest) {
        throw new Error(`No message list for id ${id}.`);
      }
      lists.delete(id);
      return page(rest);
    },
    abortList(id) {
      lists.delete(id);
    },
    openLists: () => lists.size,
  };
  for (const message of initial) {
    store.add(message);
  }
  return store;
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
function loadBackground({
  now,
  settings = { dateFormat: "d-mon", timeFormat: "24h" },
  mail = [],
  identities = [{ id: "id1", accountId: "account1", email: "me@example.com", name: "Me" }],
  tags = [],
  popupOpens = true,
  // Thunderbird never says the email has loaded (it can't load it).
  displayHangs = false,
  // Called with each messageDisplay.open, as Thunderbird starts loading.
  onDisplay = () => {},
} = {}) {
  const labels = {};
  const titles = {};
  const opened = [];
  const store = mailStore(mail, identities);
  const tagList = structuredClone(tags);
  const badge = { text: undefined, color: undefined, textColor: undefined, title: undefined };
  const notifications = [];
  const alarms = {};
  const popups = [];
  const messenger = {
    i18n: { getMessage },
    storage: { local: storageArea(settings ? { settings } : {}), session: storageArea() },
    identities: { list: async () => structuredClone(identities) },
    messages: {
      onNewMailReceived: event(),
      get: async id => {
        const { headers, raw, ...message } = store.get(id);
        return structuredClone(message);
      },
      getHeaders: async id => structuredClone(store.get(id).headers || {}),
      getRaw: async (id, options) => {
        if (options?.data_format !== "BinaryString") {
          throw new Error("The tests only give binary strings.");
        }
        return store.get(id).raw ?? "";
      },
      // With store.hang set, searches never answer (as one did in Thunderbird 153).
      query: info => (store.hang ? new Promise(() => {}) : Promise.resolve(store.query(info))),
      continueList: async id => store.continueList(id),
      abortList: async id => store.abortList(id),
      update: async (id, props) => {
        if (props.tags) {
          store.get(id).tags = [...props.tags];
        }
      },
      tags: {
        list: async () => structuredClone(tagList),
        create: async (key, tag, color) => {
          const lower = key.toLowerCase();
          if (tagList.some(t => t.key === lower)) {
            throw new Error(`Tag already exists: ${key}`);
          }
          tagList.push({ key: lower, tag, color, ordinal: "" });
          return lower;
        },
      },
    },
    action: {
      setBadgeText: async ({ text }) => {
        badge.text = text;
      },
      setBadgeBackgroundColor: async ({ color }) => {
        badge.color = color;
      },
      setBadgeTextColor: async ({ color }) => {
        badge.textColor = color;
      },
      setTitle: async ({ title }) => {
        badge.title = title;
      },
      openPopup: async () => {
        popups.push(Date.now());
        return popupOpens;
      },
    },
    notifications: {
      create: async (id, options) => {
        notifications.push({ id, ...structuredClone(options) });
        return id;
      },
      onClicked: event(),
    },
    alarms: {
      create: async (name, info) => {
        alarms[name] = structuredClone(info);
      },
      clear: async name => {
        const had = name in alarms;
        delete alarms[name];
        return had;
      },
      onAlarm: event(),
    },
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
    runtime: {
      onMessage: event(),
      onStartup: event(),
      onInstalled: event(),
      getURL: file => `moz-extension://reply-reminder/${file}`,
    },
    messengerUtilities: { parseMailboxString: async text => parseMailboxString(text) },
    messageDisplay: {
      open: props => {
        opened.push(props);
        onDisplay(props);
        return displayHangs ? new Promise(() => {}) : Promise.resolve({ id: 99 });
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
  // Timers run a thousand times faster, so a two-minute time limit takes 120 ms.
  const fastTimeout = (fn, ms = 0, ...args) => setTimeout(fn, ms / 1000, ...args);
  const context = vm.createContext({ messenger, console, crypto, structuredClone, Date: FakeDate, Intl, setTimeout: fastTimeout, clearTimeout });
  const manifest = JSON.parse(fs.readFileSync(path.join(ADDON, "manifest.json"), "utf8"));
  for (const file of manifest.background.scripts) {
    vm.runInContext(fs.readFileSync(path.join(ADDON, file), "utf8"), context, { filename: file });
  }
  const send = message => messenger.runtime.onMessage.listeners[0](message);
  return { messenger, context, labels, titles, opened, clock, send, store, tagList, badge, notifications, alarms, popups };
}

module.exports = { ADDON, MESSAGES, getMessage, loadBackground, parseMailboxString };
