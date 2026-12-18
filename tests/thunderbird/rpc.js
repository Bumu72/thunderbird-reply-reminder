/* Test-only: lets the Python test harness call into the background page.
 * Added to a test copy of the add-on only; never shipped. */
"use strict";
/* global HANDLERS, ReminderStore, getPending, cleanHistory, loadSettings, SCHEDULE_SEND_ID, loadScheduled, job,
   startScheduledEmails, confirmSentCopies, changed */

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
    heading: doc.getElementById("heading").textContent,
    endOnReply: shown("end-on-reply-field") ? doc.getElementById("end-on-reply").checked : null,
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
  if (action.endOnReply != null && doc.getElementById("end-on-reply").checked !== action.endOnReply) {
    doc.getElementById("end-on-reply").click();
    await sleep(300);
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
  // Schedule Send's test copy (schedule-send-hook.js), for test_schedule_send.py.
  ss: async (name, ...args) => {
    const answer = await messenger.runtime.sendMessage(SCHEDULE_SEND_ID, { rrTest: name, args });
    if (!answer?.ok) {
      throw new Error(`Schedule Send: ${answer?.error ?? "no answer"}`);
    }
    return answer.value;
  },
  scheduledEmails: async () => loadScheduled(),
  // The check for emails your server sent, as if `aheadMs` later.
  scheduledCheck: async aheadMs =>
    job(async () => {
      const now = Date.now() + aheadMs;
      const started = [...(await startScheduledEmails(now)), ...(await confirmSentCopies(null, now))];
      if (started.length) {
        await changed(started);
      }
      return started.length;
    }),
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
  stored: async key => (await messenger.storage.local.get(key))[key] ?? null,
  focusMain: async () => {
    await messenger.windows.update(await mainWindowId(), { focused: true });
    return true;
  },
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
        from: li.querySelector(".rem-from").hidden ? null : li.querySelector(".rem-from").textContent,
        to: li.querySelector(".rem-to").textContent,
        when: li.querySelector(".rem-when").textContent,
        note: li.querySelector(".rem-note").hidden ? null : li.querySelector(".rem-note").textContent,
        hints: texts(li, ".rem-hint-text"),
        separately: li.querySelector(".sep-label")?.textContent ?? null,
        due: li.classList.contains("due"),
        removeLabel: li.querySelector(".rem-remove")?.getAttribute("aria-label") ?? null,
        actions: texts(li, ".rem-actions button").map(text => text.trim()),
      }));
    const out = {
      empty: !doc.getElementById("empty").hidden,
      dueHeading: doc.getElementById("due-heading").textContent,
      waitingHeading: doc.getElementById("waiting-heading").textContent,
      due: items("due-list"),
      waiting: items("waiting-list"),
      showAll: doc.getElementById("show-all").textContent.trim(),
      width: doc.documentElement.getBoundingClientRect().width,
    };
    view.close();
    return out;
  },
  // Done or Snooze on a due reminder in the Reminders popup, then optionally Undo.
  popupAct: async ({ subject, act, choice = 0, undo = false }) => {
    await messenger.action.openPopup({ windowId: await mainWindowId() });
    const find = doc => [...doc.querySelectorAll("#due-list .rem")].find(li => li.querySelector(".rem-subject").textContent === subject);
    const view = await popupView(doc => find(doc));
    if (!view) {
      return { error: `"${subject}" is not due in the Reminders popup` };
    }
    const doc = view.document;
    const item = find(doc);
    const out = { actions: texts(item, ".rem-actions button").map(text => text.trim()) };
    if (act === "done") {
      item.querySelector(".act-done").click();
    } else {
      item.querySelector(".act-snooze").click();
      await sleep(300);
      out.choices = texts(item, ".snooze .snooze-name");
      out.dates = texts(item, ".snooze .snooze-date");
      item.querySelectorAll(".snooze .snooze-row")[choice].click();
    }
    for (let i = 0; i < 40 && doc.getElementById("toast").hidden; i++) {
      await sleep(250);
    }
    out.toast = doc.getElementById("toast").hidden ? null : doc.getElementById("toast-text").textContent;
    out.stillDue = Boolean(find(doc));
    if (undo) {
      doc.getElementById("undo").click();
      for (let i = 0; i < 40 && !find(doc); i++) {
        await sleep(250);
      }
      out.dueAfterUndo = Boolean(find(doc));
    }
    view.close();
    return out;
  },
  // "Show all reminders" at the bottom of the Reminders popup.
  showAll: async () => {
    await messenger.action.openPopup({ windowId: await mainWindowId() });
    const view = await popupView(doc => doc.getElementById("due-heading")?.textContent || !doc.getElementById("empty")?.hidden);
    if (!view) {
      return { error: "the Reminders popup did not render" };
    }
    const link = view.document.getElementById("show-all");
    const label = link.textContent.trim();
    link.click();
    let closed = false;
    for (let i = 0; i < 20 && !closed; i++) {
      await sleep(250);
      closed = !messenger.extension.getViews({ type: "popup" }).some(v => v.document.getElementById("show-all"));
    }
    return { label, closed };
  },
  // Where the full list is open: in a window of its own, or in a tab.
  listPlaces: async () => {
    const { listWindow } = await messenger.storage.session.get("listWindow");
    const out = [];
    for (const view of listViews()) {
      if (new URLSearchParams(view.location.search).get("in") === "window") {
        const win = await messenger.windows.get(listWindow).catch(() => null);
        out.push({
          in: "window",
          id: win?.id ?? null,
          type: win?.type ?? null,
          focused: win?.focused ?? null,
          width: win?.width ?? null,
          height: win?.height ?? null,
          title: view.document.title,
        });
      } else {
        const tab = await view.messenger.tabs.getCurrent();
        out.push({ in: "tab", id: tab.id, active: tab.active, type: tab.type, windowId: tab.windowId, title: tab.title });
      }
    }
    return out;
  },
  activate: async tabId => {
    await messenger.tabs.update(tabId, { active: true });
    return true;
  },
  closeList: async () => {
    for (const place of await RPC_COMMANDS.listPlaces()) {
      if (place.in === "window") {
        await messenger.windows.remove(place.id);
      } else {
        await messenger.tabs.remove(place.id);
      }
    }
    return true;
  },
  resizeListWindow: async (width, height) => {
    const { listWindow } = await messenger.storage.session.get("listWindow");
    await messenger.windows.update(listWindow, { width, height });
    return true;
  },
  // The window in front, as Thunderbird says.
  focusedWindow: async () => {
    const win = (await messenger.windows.getAll()).find(w => w.focused);
    return win ? { id: win.id, type: win.type } : null;
  },
  // Clicks a subject in the full list, which opens that email.
  listOpen: async id => {
    const view = listViews()[0];
    view.document.querySelector(`#rows tr[data-id="${id}"] .subject`).click();
    await sleep(2000);
    return view.document.getElementById("status").hidden ? null : view.document.getElementById("status").textContent;
  },
  // The full list: what it shows; optionally waits for a row to change, selects
  // rows, clicks a button in the bar, then Undo.
  listPage: async (action = {}) => {
    let view = null;
    for (let i = 0; i < 60 && !view; i++) {
      view = listViews().find(v => v.document.querySelector("#rows tr") || !v.document.getElementById("no-reminders").hidden);
      if (!view) {
        await sleep(250);
      }
    }
    if (!view) {
      return { error: "the full list did not render" };
    }
    const doc = view.document;
    const read = () => ({
      title: doc.title,
      heading: doc.querySelector("h1").textContent,
      rows: [...doc.querySelectorAll("#rows tr")].map(tr => ({
        id: tr.dataset.id,
        subject: tr.querySelector(".subject").textContent,
        to: tr.querySelector(".to").textContent,
        status: tr.querySelector(".pill").textContent,
        note: tr.querySelector(".status-note").hidden ? null : tr.querySelector(".status-note").textContent,
      })),
      counts: Object.fromEntries([...doc.querySelectorAll(".chip")].map(c => [c.dataset.filter, c.querySelector(".chip-count").textContent])),
      history: doc.getElementById("history-note").textContent,
      overflowX: doc.documentElement.scrollWidth > doc.documentElement.clientWidth,
    });
    if (action.waitFor) {
      const { id, status } = action.waitFor;
      for (let i = 0; i < 120; i++) {
        const row = read().rows.find(r => r.id === id);
        if (status == null ? !row : row?.status === status) {
          break;
        }
        await sleep(250);
      }
    }
    const out = read();
    if (action.select) {
      for (const id of action.select) {
        const box = doc.querySelector(`#rows tr[data-id="${id}"] .row-check`);
        box.checked = true;
        box.dispatchEvent(new view.Event("change"));
      }
      out.selected = doc.getElementById("bulk-count").textContent;
      out.doneOff = doc.getElementById("bulk-done").disabled;
    }
    if (action.click) {
      doc.getElementById("toast-text").textContent = "";
      doc.getElementById(action.click).click();
      for (let i = 0; i < 40 && (doc.getElementById("toast").hidden || !doc.getElementById("toast-text").textContent); i++) {
        await sleep(250);
      }
      out.toast = doc.getElementById("toast").hidden ? null : doc.getElementById("toast-text").textContent;
      out.status = doc.getElementById("status").hidden ? null : doc.getElementById("status").textContent;
      await sleep(500);
      out.after = read();
    }
    if (action.undo) {
      const before = JSON.stringify(read().rows);
      doc.getElementById("undo").click();
      for (let i = 0; i < 40 && JSON.stringify(read().rows) === before; i++) {
        await sleep(250);
      }
      out.afterUndo = read();
    }
    return out;
  },
  // Write follow-up on a due reminder in the Reminders popup.
  popupFollow: async ({ subject }) => {
    await messenger.action.openPopup({ windowId: await mainWindowId() });
    const find = doc => [...doc.querySelectorAll("#due-list .rem")].find(li => li.querySelector(".rem-subject").textContent === subject);
    const view = await popupView(doc => find(doc));
    if (!view) {
      return { error: `"${subject}" is not due in the Reminders popup` };
    }
    const button = find(view.document).querySelector(".act-follow");
    const out = { label: button.textContent.trim(), title: button.title, primary: button.classList.contains("primary") };
    button.click();
    let closed = false;
    for (let i = 0; i < 40 && !closed; i++) {
      await sleep(250);
      closed = !messenger.extension.getViews({ type: "popup" }).some(v => v.document.getElementById("due-list"));
    }
    out.closed = closed;
    if (!closed) {
      const status = view.document.getElementById("status");
      out.status = status.hidden ? null : status.textContent;
      view.close();
    }
    return out;
  },
  composeDetails: async tabId => {
    const d = await messenger.compose.getComposeDetails(tabId);
    return { type: d.type, to: d.to, cc: d.cc, bcc: d.bcc, subject: d.subject, identityId: d.identityId, relatedMessageId: d.relatedMessageId ?? null };
  },
  composeWindows: async () =>
    (await messenger.tabs.query({ type: "messageCompose" })).map(t => ({ tabId: t.id, windowId: t.windowId })),
  // The follow-up's line in the Remind popup of a compose window.
  followNote: async windowId => {
    await messenger.composeAction.openPopup({ windowId });
    const view = await popupView(doc => doc.querySelector("#choices .item .choice-name")?.textContent);
    if (!view) {
      return { error: "the Remind popup did not render" };
    }
    const note = view.document.getElementById("follow-note");
    const out = { note: note.hidden ? null : note.textContent, armed: view.document.getElementById("armed").hidden ? null : view.document.getElementById("armed-when").textContent };
    view.close();
    return out;
  },
  actionPopup: async () => messenger.action.getPopup({}),
  openOptionsPage: async () => {
    await messenger.runtime.openOptionsPage();
    return true;
  },
  // Where the settings are open: in a window of their own, or in a tab.
  settingsPlaces: async () => {
    const { settingsWindow } = await messenger.storage.session.get("settingsWindow");
    const out = [];
    for (const view of settingsViews()) {
      const where = new URLSearchParams(view.location.search).get("in");
      if (where === "window") {
        const win = await messenger.windows.get(settingsWindow).catch(() => null);
        out.push({ in: "window", id: win?.id ?? null, type: win?.type ?? null, width: win?.width ?? null, height: win?.height ?? null, title: view.document.title });
      } else if (where === "tab") {
        const tab = await view.messenger.tabs.getCurrent();
        out.push({ in: "tab", id: tab.id, active: tab.active, type: tab.type, title: tab.title });
      } else {
        out.push({ in: "embedded", title: view.document.title, heading: view.document.querySelector("h1")?.textContent ?? null });
      }
    }
    return out;
  },
  // The settings page in its window or tab: what it shows; optionally clicks
  // something on it, or types a number into a choice.
  settingsPage: async (action = {}) => {
    let view = null;
    for (let i = 0; i < 60 && !view; i++) {
      view = settingsViews().find(v => new URLSearchParams(v.location.search).get("in") && v.document.querySelector("#choice-list .choice-row"));
      if (!view) {
        await sleep(250);
      }
    }
    if (!view) {
      return { error: "the settings page did not render" };
    }
    const doc = view.document;
    const read = () => ({
      title: doc.title,
      heading: doc.querySelector("h1").textContent,
      switches: Object.fromEntries([...doc.querySelectorAll("input.switch[data-key]")].map(el => [el.dataset.key, el.checked])),
      clickOpens: doc.querySelector('input[name="clickOpens"]:checked')?.value ?? null,
      listOpensIn: doc.querySelector('input[name="listOpensIn"]:checked')?.value ?? null,
      choices: [...doc.querySelectorAll("#choice-list .choice-row")].map(row => `${row.querySelector(".choice-n").value}${row.querySelector(".choice-u").value}`),
      defaultChoice: doc.getElementById("default-choice").value,
      time: doc.getElementById("time").value,
      history: doc.getElementById("history").value,
      saved: doc.getElementById("saved").textContent,
      overflowX: doc.documentElement.scrollWidth > doc.documentElement.clientWidth,
    });
    const out = read();
    const waitSaved = async () => {
      for (let i = 0; i < 40 && !doc.getElementById("saved").textContent; i++) {
        await sleep(125);
      }
      await sleep(300);
      out.after = read();
    };
    if (action.click) {
      doc.getElementById("saved").textContent = "";
      doc.querySelector(action.click).click();
      await waitSaved();
    }
    if (action.choice) {
      doc.getElementById("saved").textContent = "";
      const input = doc.querySelectorAll("#choice-list .choice-n")[action.choice.index];
      input.value = String(action.choice.n);
      input.dispatchEvent(new view.Event("input"));
      await waitSaved();
    }
    return out;
  },
  closeSettings: async () => {
    for (const place of await RPC_COMMANDS.settingsPlaces()) {
      if (place.in === "window") {
        await messenger.windows.remove(place.id);
      } else if (place.in === "tab") {
        await messenger.tabs.remove(place.id);
      }
    }
    return true;
  },
  resizeSettingsWindow: async (width, height) => {
    const { settingsWindow } = await messenger.storage.session.get("settingsWindow");
    await messenger.windows.update(settingsWindow, { width, height });
    return true;
  },
  // Clears out the history now, as Thunderbird does once a day.
  cleanHistoryNow: async () => {
    await messenger.storage.local.remove("historyCleanedAt");
    return cleanHistory(await loadSettings());
  },
};

const listViews = () => messenger.extension.getViews().filter(v => v.location.href.includes("reminders/list.html"));
const settingsViews = () => messenger.extension.getViews().filter(v => v.location.href.includes("options/options.html"));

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
