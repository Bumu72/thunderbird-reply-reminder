/* Test-only: lets the Python test harness call into the background page.
 * Added to a test copy of the add-on only; never shipped. */
"use strict";
/* global HANDLERS, ReminderStore, getPending */

const RPC_BASE = "http://127.0.0.1:8766";
const RPC_INSTANCE = crypto.randomUUID();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function popupView(ready) {
  for (let i = 0; i < 60; i++) {
    const view = messenger.extension.getViews({ type: "popup" }).find(v => {
      try {
        return ready(v.document);
      } catch (e) {
        return false;
      }
    });
    if (view) {
      return view;
    }
    await sleep(250);
  }
  return null;
}

const sendResults = {};
const texts = (doc, selector) => [...doc.querySelectorAll(selector)].map(el => el.textContent);

async function mainWindowId() {
  const windows = await messenger.windows.getAll();
  return windows.find(w => w.type === "normal").id;
}

/** What the Remind popup for emails you sent shows. */
function readSent(doc) {
  const shown = id => !doc.getElementById(id).hidden;
  return {
    subject: shown("email") ? doc.getElementById("email-subject").textContent : null,
    meta: shown("email") ? doc.getElementById("email-meta").textContent : null,
    count: shown("emails") ? doc.getElementById("emails-count").textContent : null,
    subjects: texts(doc, "#emails-list li"),
    replied: shown("replied") ? doc.getElementById("replied-text").textContent : null,
    armed: shown("armed") ? `${doc.getElementById("armed-label").textContent} ${doc.getElementById("armed-when").textContent}`.trim() : null,
    names: texts(doc, "#choices .choice-name"),
    pressed: [...doc.querySelectorAll("#choices .item")].map(el => el.getAttribute("aria-pressed")),
    note: doc.getElementById("note").value,
    foot: doc.getElementById("foot").textContent,
    status: shown("status") ? doc.getElementById("status").textContent : null,
    width: doc.documentElement.getBoundingClientRect().width,
    overflowX: doc.documentElement.scrollWidth > doc.documentElement.clientWidth,
  };
}

/**
 * Reads the Remind popup for emails you sent, then optionally waits for the
 * line about replies, types a note, clicks "Don't remind me" or a choice.
 */
async function actOnSent(view, action, isOpen) {
  const doc = view.document;
  if (action.waitReplied) {
    for (let i = 0; i < 80 && doc.getElementById("replied").hidden; i++) {
      await sleep(250);
    }
  }
  if (action.wait) {
    await sleep(action.wait);
  }
  const out = readSent(doc);
  if (action.note != null) {
    doc.getElementById("add-note").click();
    const note = doc.getElementById("note");
    note.value = action.note;
    note.dispatchEvent(new view.Event("input"));
    await sleep(400);
  }
  if (action.clear) {
    doc.getElementById("clear").click();
    await sleep(800);
    out.armedAfterClear = !doc.getElementById("armed").hidden;
  }
  if (action.choose != null) {
    doc.querySelectorAll("#choices .item")[action.choose].click();
    for (let i = 0; i < 20 && isOpen(); i++) {
      await sleep(250);
    }
    out.closed = !isOpen();
  } else if (action.close !== false) {
    view.close();
  }
  return out;
}

const sentWindowView = () => messenger.extension.getViews().find(v => v.location.href.includes("display/popup.html?ids="));

const RPC_COMMANDS = {
  newCompose: async details => {
    const tab = await messenger.compose.beginNew(details);
    return { tabId: tab.id, windowId: tab.windowId };
  },
  identities: async () => {
    const out = [];
    for (const account of await messenger.accounts.list()) {
      for (const identity of account.identities) {
        out.push({ id: identity.id, email: identity.email });
      }
    }
    return out;
  },
  send: async (tabId, mode) => {
    try {
      const r = await messenger.compose.sendMessage(tabId, { mode });
      return { ok: true, mode: r.mode, headerMessageId: r.headerMessageId ?? null, copies: r.messages.map(m => m.headerMessageId) };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  },
  // Starts sending and returns at once (a failed send waits for its alert).
  sendNoWait: async (tabId, mode) => {
    sendResults[tabId] = null;
    messenger.compose.sendMessage(tabId, { mode }).then(
      r => (sendResults[tabId] = { ok: true, mode: r.mode, headerMessageId: r.headerMessageId ?? null }),
      e => (sendResults[tabId] = { ok: false, error: String(e?.message || e) })
    );
    return true;
  },
  sendResult: async tabId => sendResults[tabId] ?? null,
  setSettings: async changes => {
    const { settings } = await messenger.storage.local.get("settings");
    await messenger.storage.local.set({ settings: { ...(settings || {}), ...changes } });
    return true;
  },
  // Your copies of an email: their folder and tags.
  copies: async messageId => {
    const list = await messenger.messages.query({ headerMessageId: messageId, autoPaginationTimeout: 0 });
    return list.messages.map(m => ({ folder: m.folder.path, specialUse: m.folder.specialUse || [], tags: m.tags }));
  },
  tags: async () => messenger.messages.tags.list(),
  badge: async () => ({ text: await messenger.action.getBadgeText({}), title: await messenger.action.getTitle({}) }),
  notifications: async () => messenger.notifications.getAll(),
  reminders: async () => ReminderStore.active(),
  allReminders: async () => ReminderStore.all(),
  updateReminder: async (id, changes) => ReminderStore.update(id, changes),
  pending: async tabId => getPending(tabId),
  session: async () => messenger.storage.session.get(null),
  label: async tabId => ({
    label: await messenger.composeAction.getLabel({ tabId }),
    title: await messenger.composeAction.getTitle({ tabId }),
  }),
  handle: async (type, args) => HANDLERS[type]({ type, ...args }),
  composeTabs: async () => (await messenger.tabs.query({ type: "messageCompose" })).map(t => t.id),
  closeTab: async tabId => {
    const tab = await messenger.tabs.get(tabId);
    await messenger.windows.remove(tab.windowId);
    return true;
  },
  displayedMessages: async () => {
    const out = [];
    for (const tab of await messenger.tabs.query({})) {
      if (tab.type === "messageDisplay") {
        const list = await messenger.messageDisplay.getDisplayedMessages(tab.id);
        out.push(...list.messages.map(m => m.headerMessageId));
      }
    }
    return out;
  },

  // The Remind popup in a compose window: what it shows, then optionally a
  // note typed, a choice clicked or "Don't remind me".
  remindPopup: async (windowId, action = {}) => {
    await messenger.composeAction.openPopup({ windowId });
    const view = await popupView(doc => doc.querySelector("#choices .item .choice-name")?.textContent);
    if (!view) {
      return { error: "the Remind popup did not render" };
    }
    const doc = view.document;
    const out = {
      names: texts(doc, "#choices .choice-name"),
      dates: texts(doc, "#choices .item-date"),
      times: texts(doc, "#choices .item-time"),
      pressed: [...doc.querySelectorAll("#choices .item")].map(el => el.getAttribute("aria-pressed")),
      armed: doc.getElementById("armed").hidden ? null : doc.getElementById("armed-when").textContent,
      note: doc.getElementById("note").value,
      foot: doc.getElementById("foot").textContent,
      heading: doc.getElementById("heading").textContent,
      width: doc.documentElement.getBoundingClientRect().width,
      overflowX: doc.documentElement.scrollWidth > doc.documentElement.clientWidth,
    };
    if (action.note != null) {
      doc.getElementById("add-note").click();
      const note = doc.getElementById("note");
      note.value = action.note;
      note.dispatchEvent(new view.Event("input"));
      await sleep(400);
    }
    if (action.clear) {
      doc.getElementById("clear").click();
      await sleep(600);
      out.armedAfterClear = !doc.getElementById("armed").hidden;
    }
    if (action.choose != null) {
      doc.querySelectorAll("#choices .item")[action.choose].click();
      await sleep(1000);
      out.closed = !messenger.extension.getViews({ type: "popup" }).some(v => v.document.getElementById("choices"));
    } else {
      view.close();
    }
    return out;
  },

  // The mail tab in the main window.
  mailTab: async () => {
    const [tab] = await messenger.tabs.query({ type: "mail", windowId: await mainWindowId() });
    return { tabId: tab.id, windowId: tab.windowId };
  },
  // Selects emails in the mail tab by Message-ID, as when you click them.
  select: async (tabId, messageIds) => {
    const ids = [];
    for (const messageId of messageIds) {
      const list = await messenger.messages.query({ headerMessageId: messageId, autoPaginationTimeout: 0 });
      ids.push(list.messages[0].id);
    }
    await messenger.mailTabs.setSelectedMessages(tabId, ids);
    return ids;
  },
  displayButton: async tabId => ({
    enabled: await messenger.messageDisplayAction.isEnabled({ tabId }),
    label: await messenger.messageDisplayAction.getLabel({ tabId }),
    title: await messenger.messageDisplayAction.getTitle({ tabId }),
  }),
  // The Remind popup above the email shown in a window's mail tab.
  sentPopup: async (windowId, action = {}) => {
    const opened = await messenger.messageDisplayAction.openPopup({ windowId });
    const ready = doc => doc.getElementById("email") && (doc.querySelector("#choices .item .choice-name")?.textContent || !doc.getElementById("status").hidden);
    const view = await popupView(ready);
    if (!view) {
      return { error: "the Remind popup above the email did not render", opened };
    }
    return actOnSent(view, action, () => messenger.extension.getViews({ type: "popup" }).some(v => v.document.getElementById("email")));
  },
  // The window from "Remind me if no reply…".
  sentWindow: async (action = {}) => {
    let view = null;
    for (let i = 0; i < 60 && !view; i++) {
      view = sentWindowView();
      if (!view?.document.querySelector("#choices .item .choice-name")?.textContent) {
        view = null;
        await sleep(250);
      }
    }
    if (!view) {
      return { error: "the Remind window did not open" };
    }
    await sleep(500); // lets it fit itself to what's in it
    const [win] = await messenger.windows.getAll({ windowTypes: ["popup"] });
    const size = {
      windowType: win?.type ?? null,
      inner: view.innerHeight,
      content: Math.ceil(view.document.body.getBoundingClientRect().height),
      title: view.document.title,
    };
    return { ...(await actOnSent(view, { ...action, close: false }, () => Boolean(sentWindowView()))), ...size };
  },
  closeSentWindow: async () => {
    sentWindowView()?.close();
    return true;
  },

  // The Reminders popup in the main window: what it lists.
  remindersPopup: async () => {
    await messenger.action.openPopup({ windowId: await mainWindowId() });
    const view = await popupView(doc => doc.getElementById("due-heading")?.textContent || !doc.getElementById("empty")?.hidden);
    if (!view) {
      return { error: "the Reminders popup did not render" };
    }
    await sleep(300);
    const doc = view.document;
    const items = list =>
      [...doc.querySelectorAll(`#${list} .rem`)].map(li => ({
        subject: li.querySelector(".rem-subject").textContent,
        to: li.querySelector(".rem-to").textContent,
        when: li.querySelector(".rem-when").textContent,
        note: li.querySelector(".rem-note").hidden ? null : li.querySelector(".rem-note").textContent,
        hints: texts(li, ".rem-hint-text"),
        due: li.classList.contains("due"),
        removeLabel: li.querySelector(".rem-remove").getAttribute("aria-label"),
      }));
    const out = {
      empty: !doc.getElementById("empty").hidden,
      dueHeading: doc.getElementById("due-heading").textContent,
      waitingHeading: doc.getElementById("waiting-heading").textContent,
      due: items("due-list"),
      waiting: items("waiting-list"),
      width: doc.documentElement.getBoundingClientRect().width,
    };
    view.close();
    return out;
  },
};

(async function rpcLoop() {
  for (;;) {
    let cmd = null;
    try {
      cmd = await (await fetch(`${RPC_BASE}/next?i=${RPC_INSTANCE}`)).json();
    } catch (e) {
      await sleep(500);
      continue;
    }
    if (!cmd) {
      continue;
    }
    let result;
    try {
      result = { ok: true, value: (await RPC_COMMANDS[cmd.name](...(cmd.args || []))) ?? null };
    } catch (e) {
      result = { ok: false, error: String(e?.message || e), stack: String(e?.stack || "") };
    }
    try {
      await fetch(`${RPC_BASE}/result`, { method: "POST", body: JSON.stringify({ id: cmd.id, ...result }) });
    } catch (e) {
      console.error("rpc result post failed", e);
    }
  }
})();
