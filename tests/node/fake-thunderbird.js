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

function storageArea(initial = {}, onChange = () => {}) {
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
      const changes = {};
      for (const [key, value] of Object.entries(items)) {
        changes[key] = { oldValue: structuredClone(data[key]), newValue: structuredClone(value) };
        data[key] = structuredClone(value);
      }
      onChange(changes);
    },
    remove: async keys => {
      const changes = {};
      for (const key of typeof keys === "string" ? [keys] : keys) {
        if (key in data) {
          changes[key] = { oldValue: structuredClone(data[key]) };
        }
        delete data[key];
      }
      if (Object.keys(changes).length) {
        onChange(changes);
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
        if (info.toDate && !(new Date(m.date).getTime() < new Date(info.toDate).getTime())) {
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

/**
 * The settings the tests were written with: today's defaults, except these,
 * which were the defaults before 0.5.2. Tests that are about the defaults
 * (time.test.js, options-page.test.js) use the real ones.
 */
const TEST_SETTINGS = Object.freeze({
  choices: [
    { n: 1, u: "d" },
    { n: 2, u: "d" },
    { n: 3, u: "d" },
    { n: 1, u: "w" },
    { n: 2, u: "w" },
  ],
  time: "09:00",
  tagWaiting: false,
  historyDays: 365,
});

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
  // Open tabs ({ id, type, windowId }) and the emails each one shows.
  tabs = [],
  displayed = {},
  windows = [{ id: 1, left: 100, top: 50, width: 1200, height: 800 }],
  // As in Thunderbird 153 while the email's header is hidden (several emails
  // selected): changes to the Remind button above it apply, but never answer.
  headerHidden = false,
  // What compose.getComposeDetails says for compose windows: tabId → details.
  composeDetails = {},
  // Other add-ons that answer messages: add-on ID → async message => answer.
  addons = {},
} = {}) {
  const labels = {};
  const titles = {};
  const opened = [];
  // Tabs the add-on opened or switched to, windows it focused, and what it told its pages.
  const createdTabs = [];
  const updatedTabs = [];
  const updatedWindows = [];
  const pageMessages = [];
  // Messages the add-on sent to other add-ons: { to, message }.
  const externalMessages = [];
  let nextTab = 100;
  const store = mailStore(mail, identities);
  const tagList = structuredClone(tags);
  const badge = { text: undefined, color: undefined, textColor: undefined, title: undefined };
  const notifications = [];
  const alarms = {};
  const popups = [];
  // The Remind button above an email: its state for all tabs, and per tab.
  const display = { all: { enabled: true, label: null, title: null }, tabs: {} };
  const setDisplay = (tabId, changes) => {
    if (tabId == null) {
      Object.assign(display.all, changes);
    } else {
      display.tabs[tabId] = { ...display.tabs[tabId], ...changes };
    }
  };
  /** What the button above the email in this tab shows. */
  const button = tabId => {
    const own = display.tabs[tabId] || {};
    const pick = key => (own[key] !== undefined && own[key] !== null ? own[key] : display.all[key]);
    return { enabled: own.enabled ?? display.all.enabled, label: pick("label") ?? getMessage("remindLabel"), title: pick("title") ?? getMessage("remindTitle") };
  };
  const shown = structuredClone(displayed);
  const header = { hidden: headerHidden };
  const answer = () => (header.hidden ? new Promise(() => {}) : Promise.resolve());
  const menu = { items: new Map(), refreshes: 0 };
  const openWindows = new Map(windows.map(w => [w.id, structuredClone(w)]));
  // compose.beginReply calls, and what the Reminders button opens.
  const replies = [];
  const details = structuredClone(composeDetails);
  // Changes to storage reach storage.onChanged after the change, as in Thunderbird.
  const storageChanged = event();
  const tellStorage = area => changes => setTimeout(() => storageChanged.fire(changes, area), 0);
  const createdWindows = [];
  const removedWindows = [];
  let nextWindow = 100;
  const messenger = {
    i18n: { getMessage },
    storage: {
      local: storageArea(settings ? { settings: { ...structuredClone(TEST_SETTINGS), ...settings } } : {}, tellStorage("local")),
      session: storageArea({}, tellStorage("session")),
      onChanged: storageChanged,
    },
    identities: { list: async () => structuredClone(identities) },
    messages: {
      onNewMailReceived: event(),
      onDeleted: event(),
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
      setPopup: async ({ popup }) => {
        badge.popup = popup;
      },
      onClicked: event(),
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
      get: async name => (name in alarms ? { name, ...structuredClone(alarms[name]) } : undefined),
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
    messageDisplayAction: {
      enable: tabId => (setDisplay(tabId, { enabled: true }), answer()),
      disable: tabId => (setDisplay(tabId, { enabled: false }), answer()),
      setLabel: ({ tabId, label }) => (setDisplay(tabId, { label }), answer()),
      setTitle: ({ tabId, title }) => (setDisplay(tabId, { title }), answer()),
    },
    menus: {
      create: props => {
        if (menu.items.has(props.id)) {
          throw new Error(`The menu id ${props.id} already exists in menus.create.`);
        }
        menu.items.set(props.id, structuredClone(props));
        return props.id;
      },
      removeAll: async () => menu.items.clear(),
      update: async (id, props) => {
        const item = menu.items.get(id);
        if (item) {
          Object.assign(item, structuredClone(props));
        }
      },
      refresh: async () => {
        menu.refreshes++;
      },
      onShown: event(),
      onHidden: event(),
      onClicked: event(),
    },
    windows: {
      get: async id => {
        if (!openWindows.has(id)) {
          throw new Error(`Invalid window ID: ${id}`);
        }
        return structuredClone(openWindows.get(id));
      },
      create: async props => {
        const created = { id: nextWindow++, ...structuredClone(props) };
        openWindows.set(created.id, created);
        createdWindows.push(created);
        return structuredClone(created);
      },
      remove: async id => {
        if (!openWindows.delete(id)) {
          throw new Error(`Invalid window ID: ${id}`);
        }
        removedWindows.push(id);
      },
      update: async (id, props) => {
        if (!openWindows.has(id)) {
          throw new Error(`Invalid window ID: ${id}`);
        }
        Object.assign(openWindows.get(id), structuredClone(props));
        updatedWindows.push({ id, ...structuredClone(props) });
        return structuredClone(openWindows.get(id));
      },
    },
    compose: {
      onAfterSend: event(),
      getComposeDetails: async tabId => {
        if (!tabs.some(x => x.id === tabId && x.type === "messageCompose")) {
          throw new Error(`Invalid tab ID: ${tabId}`);
        }
        return structuredClone(details[tabId] ?? { type: "new" });
      },
      // A compose window opens for the reply, as its own window.
      beginReply: async (messageId, replyType) => {
        store.get(messageId);
        const windowId = nextWindow++;
        openWindows.set(windowId, { id: windowId, type: "messageCompose" });
        const tab = { id: nextTab++, type: "messageCompose", windowId, active: true };
        tabs.push(tab);
        details[tab.id] = { type: "reply" };
        replies.push({ messageId, replyType, tabId: tab.id });
        await messenger.tabs.onCreated.fire(structuredClone(tab));
        return structuredClone(tab);
      },
    },
    tabs: {
      onRemoved: event(),
      onCreated: event(),
      query: async () => structuredClone(tabs),
      get: async id => {
        const tab = tabs.find(x => x.id === id);
        if (!tab) {
          throw new Error(`Invalid tab ID: ${id}`);
        }
        return structuredClone(tab);
      },
      create: async props => {
        const tab = { id: nextTab++, type: "content", windowId: 1, active: true, ...structuredClone(props) };
        tabs.push(tab);
        createdTabs.push(structuredClone(tab));
        return structuredClone(tab);
      },
      update: async (id, props) => {
        const tab = tabs.find(x => x.id === id);
        if (!tab) {
          throw new Error(`Invalid tab ID: ${id}`);
        }
        Object.assign(tab, structuredClone(props));
        updatedTabs.push({ id, ...structuredClone(props) });
        return structuredClone(tab);
      },
    },
    runtime: {
      onMessage: event(),
      onMessageExternal: event(),
      // Messages to the add-on's pages (none is open, as Thunderbird says), or
      // to another add-on: answered by `addons[id]` if the test installed it.
      sendMessage: async (...args) => {
        if (typeof args[0] === "string") {
          const [to, message] = args;
          externalMessages.push({ to, message: structuredClone(message) });
          if (!addons[to]) {
            throw new Error("Could not establish connection. Receiving end does not exist.");
          }
          return structuredClone(await addons[to](structuredClone(message)));
        }
        pageMessages.push(structuredClone(args[0]));
        throw new Error("Could not establish connection. Receiving end does not exist.");
      },
      onStartup: event(),
      onInstalled: event(),
      getURL: file => `moz-extension://email-reminder/${file}`,
    },
    messengerUtilities: { parseMailboxString: async text => parseMailboxString(text) },
    messageDisplay: {
      getDisplayedMessages: async tabId => store.listOf(...(shown[tabId] || [])),
      onMessagesDisplayed: event(),
      open: props => {
        opened.push(props);
        onDisplay(props);
        return displayHangs ? new Promise(() => {}) : Promise.resolve({ id: 99, type: "messageDisplay", windowId: 1 });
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
  /** Shows these emails in a tab, as when you click one, and tells the add-on. */
  const showEmails = async (tabId, ...ids) => {
    shown[tabId] = ids;
    const tab = tabs.find(x => x.id === tabId) ?? { id: tabId, type: "mail", windowId: 1 };
    await messenger.messageDisplay.onMessagesDisplayed.fire(structuredClone(tab), store.listOf(...ids));
  };
  return {
    messenger,
    context,
    labels,
    titles,
    opened,
    clock,
    send,
    store,
    tagList,
    badge,
    notifications,
    alarms,
    popups,
    display,
    header,
    button,
    showEmails,
    menu,
    createdWindows,
    removedWindows,
    createdTabs,
    updatedTabs,
    updatedWindows,
    pageMessages,
    replies,
    composeDetails: details,
    addons,
    externalMessages,
    /** A message from another add-on, as runtime.onMessageExternal passes it. Returns the answer. */
    fromAddon: async (id, message) => {
      for (const listener of messenger.runtime.onMessageExternal.listeners) {
        const answer = listener(structuredClone(message), { id });
        if (answer !== undefined) {
          return structuredClone(await answer);
        }
      }
      return undefined;
    },
    /** Closes a tab, as when you click its ×. */
    closeTab: id => {
      const at = tabs.findIndex(x => x.id === id);
      if (at >= 0) {
        tabs.splice(at, 1);
      }
    },
    /** Opens a compose window, as when you click Write: Thunderbird tells the add-on. */
    openCompose: async (composeType = "new") => {
      const tab = { id: nextTab++, type: "messageCompose", windowId: nextWindow++, active: true };
      tabs.push(tab);
      details[tab.id] = { type: composeType };
      await messenger.tabs.onCreated.fire(structuredClone(tab));
      return tab;
    },
  };
}

module.exports = { ADDON, MESSAGES, TEST_SETTINGS, getMessage, loadBackground, parseMailboxString };
