// The full list, in a browser with a fake Thunderbird: what each row shows,
// the order, search, the All, Due, Waiting and History buttons, selecting,
// Snooze, Done and Remove with Undo, opening an email, showing 100 at a time,
// and loading again when reminders change.
process.env.TZ = "Europe/Berlin";
const { chromium } = require("playwright");
const assert = require("assert");
const path = require("path");
const { ADDON, SHOTS, fakeMessenger } = require("./popup-fake");
const { TEST_SETTINGS } = require("./fake-thunderbird");
const S = require(path.join(ADDON, "shared", "settings.js"));

const URL = "file://" + path.join(ADDON, "reminders", "list.html");
const NOW = new Date(2026, 11, 9, 10, 0); // Wednesday 9 Dec 2026, 10:00
const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const SETTINGS = S.normalize({ ...TEST_SETTINGS, dateFormat: "d-mon", timeFormat: "24h" });

const person = (name, email) => ({ name, email });
const ME = person("Me", "me@example.com");
const OFFICE = person("Me at the office", "office@example.com");
const base = { cc: [], bcc: [], note: "", choice: { n: 2, u: "d" }, from: ME };
const REMINDERS = [
  {
    ...base,
    id: "elena",
    messageId: "elena@example.com",
    subject: "Photos for the brochure",
    to: [person("Elena Popescu", "elena.popescu@example.com")],
    sentAt: local(2026, 12, 7, 11, 20),
    dueAt: local(2026, 12, 9, 9),
    dueSince: local(2026, 12, 9, 9),
    status: "due",
    note: "Need the final photos for the printer",
    separately: { name: "Elena Popescu", email: "elena.popescu@example.com", at: local(2026, 12, 8, 17, 5), subject: "New phone number", messageId: "phone@example.com" },
  },
  {
    ...base,
    id: "sofia",
    messageId: "sofia@example.com",
    subject: "Contract renewal 2027",
    to: [person("Sofia Marin", "sofia.marin@example.com")],
    sentAt: local(2026, 11, 30, 9),
    dueAt: local(2026, 12, 7, 9),
    dueSince: local(2026, 12, 7, 9),
    status: "due",
    reason: "bounced",
  },
  {
    ...base,
    id: "giulia",
    messageId: "giulia@example.com",
    subject: "Translation of the catalogue",
    to: [person("Giulia Conti", "giulia.conti@example.com")],
    cc: [person("", "studio@example.com")],
    sentAt: local(2026, 12, 7, 15),
    dueAt: local(2026, 12, 11, 9),
    status: "waiting",
    separately: { name: "Giulia Conti", email: "giulia.conti@example.com", at: local(2026, 12, 8, 10), subject: "Holidays" },
  },
  {
    ...base,
    id: "anna",
    messageId: "anna@example.com",
    subject: "Offer for the new website",
    to: [person("Anna Weber", "anna.weber@example.com")],
    sentAt: local(2026, 12, 9, 8),
    dueAt: local(2026, 12, 14, 9),
    status: "waiting",
    note: "Waiting for Anna to confirm the offer",
  },
  {
    ...base,
    id: "carmen",
    messageId: "carmen@example.com",
    subject: "Venue booking for March",
    from: OFFICE,
    to: [person("", "carmen.ruiz@example.com")],
    sentAt: local(2026, 12, 8, 12),
    dueAt: local(2026, 12, 16, 9),
    status: "waiting",
    autoReply: { name: "Carmen Ruiz", email: "carmen.ruiz@example.com", at: local(2026, 12, 8, 12, 1) },
  },
  {
    ...base,
    id: "andrei",
    messageId: "andrei@example.com",
    subject: "Logo files for the website",
    to: [person("Andrei Ionescu", "andrei.ionescu@example.com")],
    sentAt: local(2026, 11, 23, 10),
    dueAt: local(2026, 11, 26, 9),
    status: "replied",
    repliedAt: local(2026, 11, 25, 16),
    replyFrom: person("Andrei Ionescu", "andrei.ionescu@example.com"),
    endedAt: local(2026, 11, 25, 16, 1),
  },
  {
    ...base,
    id: "paula",
    messageId: "paula@example.com",
    subject: "Insurance documents",
    from: OFFICE,
    to: [person("Paula Neumann", "paula.neumann@example.com")],
    sentAt: local(2026, 11, 17, 10),
    dueAt: local(2026, 11, 24, 9),
    status: "done",
    doneAt: local(2026, 11, 27, 11),
    endedAt: local(2026, 11, 27, 11),
  },
  {
    // From before the history: replied, without endedAt, and from an
    // identity that's gone.
    ...base,
    from: undefined,
    id: "tomas",
    messageId: "tomas@example.com",
    subject: "",
    to: [person("Tomás Ortega", "tomas.ortega@example.com")],
    sentAt: local(2026, 11, 2, 10),
    dueAt: local(2026, 11, 4, 9),
    status: "replied",
    repliedAt: local(2026, 11, 3, 9),
    replyFrom: person("", "tomas.ortega@example.com"),
  },
];

const received = (id, extra) => ({
  id,
  kind: "received",
  messageId: `${id}@example.com`,
  cc: [],
  bcc: [],
  note: "",
  choice: { n: 2, u: "d" },
  endOnReply: true,
  ...extra,
});
const RECEIVED = [
  received("x-due", {
    subject: "Invoice for the brochure",
    from: person("Anna Weber", "anna.weber@example.com"),
    you: person("Me at the office", "office@example.com"),
    to: [person("", "office@example.com")],
    sentAt: local(2026, 12, 7, 16, 20),
    dueAt: local(2026, 12, 9, 9),
    dueSince: local(2026, 12, 9, 9),
    note: "Pay by Friday",
    status: "due",
    reason: "time",
  }),
  received("x-wait", {
    subject: "Room booking",
    from: person("", "lucia.fernandez@example.com"),
    you: person("Me", "me@example.com"),
    to: [person("Me", "me@example.com")],
    sentAt: local(2026, 12, 8, 9, 5),
    dueAt: local(2026, 12, 15, 9),
    choice: { n: 1, u: "w" },
    status: "waiting",
    endOnReply: false,
  }),
];

let n = 0;
const check = (name, cond) => {
  assert.ok(cond, name);
  n++;
};

// The fake background keeps the reminders in the page.
async function open(browser, { reminders = REMINDERS, settings = SETTINGS, scheme = "light", openOk = true, width = 1100, inWindow = false, followUps = [], followUpResult = { ok: true }, showFrom = true } = {}) {
  const ctx = await browser.newContext({ colorScheme: scheme, viewport: { width, height: 800 }, locale: "en-GB", timezoneId: "Europe/Berlin" });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(NOW);
  const handler = `message => {
    window.__store = window.__store || ${JSON.stringify(reminders)};
    const settings = ${JSON.stringify(settings)};
    const ids = message.ids ?? [message.id];
    const active = r => r.status === "due" || r.status === "waiting";
    const change = changes => {
      const before = window.__store.filter(r => ids.includes(r.id) && active(r));
      window.__store = window.__store.map(r => (ids.includes(r.id) && active(r) ? { ...r, ...changes } : r));
      return before;
    };
    switch (message.type) {
      case "listAll": return { reminders: window.__store, settings, followUps: ${JSON.stringify(followUps)}, showFrom: ${showFrom} };
      case "followUp": return ${JSON.stringify(followUpResult)};
      case "openSettings": return { ok: true };
      case "snooze": {
        const dueAt = ReminderTime.dueFor(message.choice, new Date(), settings).getTime();
        const before = change({ status: "waiting", dueAt, dueSince: null, reason: null });
        return { ok: before.length > 0, count: before.length, dueAt, before };
      }
      case "done": {
        const before = change({ status: "done", doneAt: Date.now(), endedAt: Date.now() });
        return { ok: before.length > 0, count: before.length, before };
      }
      case "remove": {
        const before = window.__store.filter(r => ids.includes(r.id));
        window.__store = window.__store.filter(r => !ids.includes(r.id));
        return { ok: true, count: before.length, before };
      }
      case "restore": {
        const back = message.reminders;
        window.__store = [...window.__store.filter(r => !back.some(b => b.id === r.id)), ...back];
        return { ok: true, count: back.length };
      }
      case "open": return { ok: ${openOk} };
      case "openSeparate": return { ok: ${openOk} };
    }
    return { ok: false };
  }`;
  await page.addInitScript(fakeMessenger({ handler, tab: { id: 42, type: "content" } }));
  await page.goto(inWindow ? `${URL}?in=window` : URL);
  await page.waitForFunction(() => window.__sent.some(m => m.type === "listAll"));
  await page.waitForTimeout(50);
  return { ctx, page };
}

const texts = (page, selector) => page.$$eval(selector, els => els.map(el => el.textContent.trim()));
const sent = page => page.evaluate(() => window.__sent);
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const ids = page => page.$$eval("#rows tr", rows => rows.map(r => r.dataset.id));
const chip = (page, filter) => page.textContent(`.chip[data-filter="${filter}"] .chip-count`);
const row = id => `#rows tr[data-id="${id}"]`;

(async () => {
  const browser = await chromium.launch();

  for (const scheme of ["light", "dark"]) {
    const { ctx, page } = await open(browser, { scheme });
    await shot(page, `list-${scheme}`);
    await page.check(row("elena") + " .row-check");
    await page.check(row("giulia") + " .row-check");
    await page.click("#bulk-snooze");
    await shot(page, `list-snooze-${scheme}`);
    await ctx.close();
  }

  {
    const { ctx, page } = await open(browser);
    check(`tab title: ${await page.title()}`, (await page.title()) === "Reminders");
    check("heading", (await page.textContent("h1")) === "All reminders");
    check("the tab is noted, for Show all reminders", (await page.evaluate(() => window.__session.listTab)) === 42);
    check(
      `counts: ${await chip(page, "all")}, ${await chip(page, "due")}, ${await chip(page, "waiting")}, ${await chip(page, "history")}`,
      (await chip(page, "all")) === "8" && (await chip(page, "due")) === "2" && (await chip(page, "waiting")) === "3" && (await chip(page, "history")) === "3"
    );
    check(`order: due (latest first), waiting (soonest first), history (latest first): ${await ids(page)}`, (await ids(page)).join() === "elena,sofia,giulia,anna,carmen,paula,andrei,tomas");
    check("columns", (await texts(page, "table.rt thead th")).join("|") === "|Email|Date|Remind on|Status|Note");

    const elena = row("elena");
    check("subject", (await page.textContent(`${elena} .subject`)) === "Photos for the brochure");
    check("name and address", (await page.textContent(`${elena} .to`)) === "To Elena Popescu <elena.popescu@example.com>");
    check(`the address you sent it from: ${await page.textContent(`${elena} .from`)}`, (await page.textContent(`${elena} .from`)) === "From me@example.com");
    check("…with your name in its tooltip", (await page.getAttribute(`${elena} .from`, "title")) === "Me <me@example.com>");
    check("…another address", (await page.textContent(`${row("carmen")} .from`)) === "From office@example.com");
    check("…none if unknown", await page.isHidden(`${row("tomas")} .from`));
    check(`sent: ${await page.textContent(`${elena} .col-sent`)}`, (await page.textContent(`${elena} .col-sent`)) === "Mon 7 Dec");
    check(`remind on: ${await page.textContent(`${elena} .col-remind`)}`, (await page.textContent(`${elena} .col-remind`)) === "Wed 9 Dec, 09:00");
    check("status: Due", (await page.textContent(`${elena} .pill`)) === "Due" && (await page.getAttribute(`${elena} .pill`, "class")) === "pill pill-due");
    check("note", (await page.textContent(`${elena} .col-note`)) === "Need the final photos for the printer");
    check("no note: a dash", (await page.textContent(`${row("sofia")} .col-note`)) === "—");
    check("bounced", (await page.textContent(`${row("sofia")} .status-note`)) === "couldn't be delivered");
    check(`several people: ${await page.textContent(`${row("giulia")} .to`)}`, (await page.textContent(`${row("giulia")} .to`)) === "To Giulia Conti <giulia.conti@example.com> and 1 more");
    check(
      "wrote separately: a label under the status",
      (await page.textContent(`${row("giulia")} .sep-label`)) === "Giulia Conti wrote separately" && (await page.isHidden(`${row("giulia")} .status-note`))
    );
    check("…also on a due reminder", (await page.textContent(`${row("elena")} .sep-label`)) === "Elena Popescu wrote separately");
    check("…only on due and waiting ones", (await page.$$("#rows .sep")).length === 2);
    check("auto-reply ignored", (await page.textContent(`${row("carmen")} .status-note`)) === "auto-reply ignored");
    check("an address alone", (await page.textContent(`${row("carmen")} .to`)) === "To carmen.ruiz@example.com");
    check("waiting: no line under it", await page.isHidden(`${row("anna")} .status-note`));
    check(`replied, on: ${await page.textContent(`${row("andrei")} .status-note`)}`, (await page.textContent(`${row("andrei")} .pill`)) === "Replied" && (await page.textContent(`${row("andrei")} .status-note`)) === "Wed 25 Nov");
    const pills = await page.$$eval("#rows .pill", els => els.map(el => { const b = el.getBoundingClientRect(); return { x: Math.round(b.x), h: Math.round(b.height) }; }));
    check(`every pill lines up the same (${JSON.stringify(pills)})`, pills.every(p => p.x === pills[0].x && p.h === pills[0].h));
    check("…by whom, in the tooltip", (await page.getAttribute(`${row("andrei")} .status-note`, "title")) === "Reply from Andrei Ionescu <andrei.ionescu@example.com>");
    check("done, on", (await page.textContent(`${row("paula")} .pill`)) === "Done" && (await page.textContent(`${row("paula")} .status-note`)) === "Fri 27 Nov");
    check("no subject", (await page.textContent(`${row("tomas")} .subject`)) === "(no subject)");
    check(`history line: ${await page.textContent("#history-note")}`, (await page.textContent("#history-note")) === "History keeps replied and done reminders for 1 year.");
    check("nothing selected, no bar", await page.isHidden("#bulk"));

    // Filters and search.
    await page.click('.chip[data-filter="due"]');
    check("Due shows the due ones", (await ids(page)).join() === "elena,sofia" && (await page.getAttribute('.chip[data-filter="due"]', "aria-pressed")) === "true");
    await page.click('.chip[data-filter="history"]');
    check("History shows replied and done", (await ids(page)).join() === "paula,andrei,tomas");
    await page.click('.chip[data-filter="all"]');
    await page.fill("#search", "website");
    check(`search a subject: ${await ids(page)}`, (await ids(page)).join() === "anna,andrei" && (await chip(page, "all")) === "2" && (await chip(page, "history")) === "1");
    await page.fill("#search", "ELENA.POPESCU");
    check("search an address, any case", (await ids(page)).join() === "elena");
    await page.fill("#search", "printer");
    check("search a note", (await ids(page)).join() === "elena");
    await page.fill("#search", "Office@Example");
    check(`search the address you sent from: ${await ids(page)}`, (await ids(page)).join() === "carmen,paula");
    await page.fill("#search", "nobody at all");
    check("nothing found: said so", (await page.isVisible("#no-match")) && (await page.isHidden("#table-wrap")));
    await page.fill("#search", "");
    check("cleared: all again", (await ids(page)).length === 8);

    // Selecting.
    await page.check(row("elena") + " .row-check");
    await page.check(row("andrei") + " .row-check");
    check("the bar: 2 selected", (await page.isVisible("#bulk")) && (await page.textContent("#bulk-count")) === "2 selected");
    check("the rows are marked", (await page.getAttribute(row("elena"), "aria-selected")) === "true");
    check("select all is partly checked", await page.evaluate(() => document.getElementById("select-all").indeterminate));
    await page.uncheck(row("elena") + " .row-check");
    check("only history selected: Snooze and Done are off", (await page.isDisabled("#bulk-snooze")) && (await page.isDisabled("#bulk-done")) && (await page.isEnabled("#bulk-remove")));
    check("…and say why", (await page.getAttribute("#bulk-done", "title")) === "Snooze and Done are for reminders that are due or waiting.");
    check("Remove: removes the reminders, not the emails", (await page.textContent("#bulk-remove")) === "Remove" && (await page.getAttribute("#bulk-remove", "title")) === "Removes the reminders, not the emails.");
    await page.click("#bulk-clear");
    check("Clear selection", (await page.isHidden("#bulk")) && !(await page.isChecked(row("andrei") + " .row-check")));
    await page.click('.chip[data-filter="waiting"]');
    await page.check("#select-all");
    check("select all: every waiting one", (await page.textContent("#bulk-count")) === "3 selected");
    await page.click('.chip[data-filter="due"]');
    check("what the filter hides is no longer selected", await page.isHidden("#bulk"));
    await page.click('.chip[data-filter="all"]');

    // Snooze two, then Undo.
    await page.check(row("elena") + " .row-check");
    await page.check(row("giulia") + " .row-check");
    await page.click("#bulk-snooze");
    check("Snooze opens its choices", (await page.isVisible("#snooze-menu")) && (await page.getAttribute("#bulk-snooze", "aria-expanded")) === "true");
    check(`dates: ${await texts(page, "#snooze-menu .snooze-date")}`, (await texts(page, "#snooze-menu .snooze-date")).join("|") === "Thu 10 Dec, 09:00|Mon 14 Dec, 09:00|Wed 16 Dec, 09:00");
    await page.click("h1");
    check("a click elsewhere closes it", await page.isHidden("#snooze-menu"));
    await page.click("#bulk-snooze");
    await page.keyboard.press("Escape");
    check("so does Escape", (await page.isHidden("#snooze-menu")) && (await page.evaluate(() => document.activeElement.id)) === "bulk-snooze");
    await page.click("#bulk-snooze");
    await page.click("#snooze-menu .snooze-pick");
    await page.click("#date-button");
    await page.click('#calendar [data-date="2026-12-18"]');
    check("choosing a day in the calendar keeps the menu open", (await page.isVisible("#snooze-menu")) && (await page.textContent("#date-text")) === "Fri 18 Dec");
    await page.click("#snooze-menu .snooze-row:nth-child(3)");
    const snooze = (await sent(page)).find(m => m.type === "snooze");
    check(`In 1 week, for both (${JSON.stringify(snooze)})`, snooze?.ids.join() === "elena,giulia" && snooze.choice.n === 1 && snooze.choice.u === "w");
    await page.waitForFunction(() => !document.getElementById("toast").hidden);
    check(`toast: ${await page.textContent("#toast-text")}`, (await page.textContent("#toast-text")) === "2 reminders snoozed until Wed 16 Dec, 09:00.");
    check("the selection is cleared, the menu closed", (await page.isHidden("#bulk")) && (await page.isHidden("#snooze-menu")));
    check("Elena is waiting now", (await page.textContent(`${row("elena")} .pill`)) === "Waiting" && (await chip(page, "due")) === "1");
    await page.click("#undo");
    await page.waitForFunction(() => document.querySelector('.chip[data-filter="due"] .chip-count').textContent === "2");
    check("Undo sends both back as they were", (await sent(page)).some(m => m.type === "restore" && m.reminders.length === 2 && m.reminders.find(r => r.id === "elena").status === "due"));

    // Done, one and several.
    await page.check(row("sofia") + " .row-check");
    await page.click("#bulk-done");
    await page.waitForFunction(() => !document.getElementById("toast").hidden);
    check(`Done, one: ${await page.textContent("#toast-text")}`, (await page.textContent("#toast-text")) === "“Contract renewal 2027” marked as done.");
    check("…it moves to the history", (await page.textContent(`${row("sofia")} .pill`)) === "Done" && (await chip(page, "history")) === "4");
    await page.check(row("anna") + " .row-check");
    await page.check(row("carmen") + " .row-check");
    await page.check(row("paula") + " .row-check");
    await page.click("#bulk-done");
    await page.waitForFunction(() => document.getElementById("toast-text").textContent.startsWith("2"));
    check(`Done, several: only the active ones (${await page.textContent("#toast-text")})`, (await page.textContent("#toast-text")) === "2 reminders marked as done.");
    check("…sent are the active ones", (await sent(page)).filter(m => m.type === "done").pop().ids.join() === "anna,carmen");

    // Remove, with Undo.
    await page.check(row("andrei") + " .row-check");
    await page.check(row("paula") + " .row-check");
    await page.click("#bulk-remove");
    await page.waitForFunction(() => document.getElementById("toast-text").textContent.includes("removed"));
    check(`Remove: ${await page.textContent("#toast-text")}`, (await page.textContent("#toast-text")) === "2 reminders removed." && !(await ids(page)).includes("andrei"));
    await page.click("#undo");
    await page.waitForFunction(() => document.querySelector('tr[data-id="andrei"]'));
    check("Undo brings them back", (await ids(page)).includes("andrei") && (await ids(page)).includes("paula"));

    // Open.
    await page.click(`${row("elena")} .subject`);
    check("clicking the subject opens the email", (await sent(page)).some(m => m.type === "open" && m.id === "elena"));
    check("…and the list stays", !(await page.evaluate(() => window.__closed)));

    // Told that reminders changed.
    const before = (await sent(page)).filter(m => m.type === "listAll").length;
    await page.evaluate(() => {
      window.__store = window.__store.map(r => (r.id === "anna" ? { ...r, status: "replied", repliedAt: Date.now(), endedAt: Date.now() } : r));
      window.__tellPage({ type: "changed" });
      window.__tellPage({ type: "list" });
    });
    await page.waitForFunction(n => window.__sent.filter(m => m.type === "listAll").length > n, before);
    await page.waitForTimeout(50);
    check("a change elsewhere: loaded again", (await page.textContent(`${row("anna")} .pill`)) === "Replied");
    await ctx.close();
  }

  {
    const { ctx, page } = await open(browser, { openOk: false });
    await page.click(`${row("paula")} .subject`);
    await page.waitForFunction(() => !document.getElementById("status").hidden);
    check("can't open: told", (await page.textContent("#status")) === "Couldn't find this email in your folders.");
    await ctx.close();
  }

  {
    // A long history: 100 at a time.
    const many = Array.from({ length: 250 }, (_, i) => ({
      ...base,
      id: `h${i}`,
      messageId: `h${i}@example.com`,
      subject: `Old email ${i}`,
      to: [person("", `p${i}@example.com`)],
      sentAt: local(2026, 1, 1) + i * 3600000,
      dueAt: local(2026, 1, 3) + i * 3600000,
      status: "done",
      doneAt: local(2026, 2, 1) + i * 3600000,
      endedAt: local(2026, 2, 1) + i * 3600000,
    }));
    const { ctx, page } = await open(browser, { reminders: many, settings: { ...SETTINGS, historyDays: 30 } });
    check("100 rows at first", (await page.$$("#rows tr")).length === 100 && (await page.textContent("#more")) === "Show 100 more");
    check("the latest first", (await ids(page))[0] === "h249");
    await page.click("#more");
    check("then 200", (await page.$$("#rows tr")).length === 200 && (await page.textContent("#more")) === "Show 50 more");
    await page.click("#more");
    check("then all, and no more button", (await page.$$("#rows tr")).length === 250 && (await page.isHidden("#more")));
    await page.check("#select-all");
    check("select all takes every one", (await page.textContent("#bulk-count")) === "250 selected");
    check(`history line, 30 days: ${await page.textContent("#history-note")}`, (await page.textContent("#history-note")) === "History keeps replied and done reminders for 30 days.");
    await ctx.close();
  }

  {
    const { ctx, page } = await open(browser, { reminders: [], settings: { ...SETTINGS, historyDays: 0 } });
    check("no reminders: explained, no table", (await page.isVisible("#no-reminders")) && (await page.isHidden("#table-wrap")) && (await page.isHidden("#no-match")));
    check("history line, forever", (await page.textContent("#history-note")) === "History keeps replied and done reminders.");
    await ctx.close();
  }

  {
    // In a window of its own: it notes the window's size and place, not a tab.
    const { ctx, page } = await open(browser, { inWindow: true });
    check("in its own window, it doesn't note a tab", !("listTab" in (await page.evaluate(() => window.__session))));
    await page.setViewportSize({ width: 900, height: 640 });
    await page.waitForFunction(() => window.__local.listBounds, null, { timeout: 5000 });
    const saved = await page.evaluate(() => window.__local.listBounds);
    const outer = await page.evaluate(() => ({ width: window.outerWidth, height: window.outerHeight }));
    check(`…after a resize, it notes its size and place (${JSON.stringify(saved)})`, saved.width === outer.width && saved.height === outer.height && Number.isInteger(saved.left) && Number.isInteger(saved.top));
    await ctx.close();
  }

  {
    // Write follow-up and its traces: the earlier email ends, the follow-up waits.
    const followed = {
      ...base,
      id: "followed",
      messageId: "followed@example.com",
      subject: "Photos for the brochure",
      to: [person("Elena Popescu", "elena.popescu@example.com")],
      sentAt: local(2026, 12, 1, 11),
      dueAt: local(2026, 12, 4, 9),
      status: "done",
      doneAt: local(2026, 12, 8, 10),
      endedAt: local(2026, 12, 8, 10),
      followedUpAt: local(2026, 12, 8, 10),
      followedUpBy: "follow",
    };
    const follow = {
      ...base,
      id: "follow",
      messageId: "follow@example.com",
      subject: "Re: Photos for the brochure",
      to: [person("Elena Popescu", "elena.popescu@example.com")],
      sentAt: local(2026, 12, 8, 10),
      dueAt: local(2026, 12, 11, 9),
      status: "waiting",
      followUpOf: "followed",
      alsoIds: ["followed@example.com"],
    };
    const { ctx, page } = await open(browser, { reminders: [...REMINDERS, followed, follow] });
    const note = id => page.textContent(`${row(id)} .status-note`);
    check(`the earlier email: done, followed up (${await note("followed")})`, (await note("followed")) === "followed up Tue 8 Dec");
    check(`the follow-up: waiting, marked as one (${await note("follow")})`, (await note("follow")) === "follow-up");
    check("the follow-up's pill says Waiting", (await page.textContent(`${row("follow")} .pill`)).trim() === "Waiting");
    check("nothing selected: no Write follow-up", await page.isHidden("#bulk-follow"));
    await page.check(row("elena") + " .row-check");
    check(`one due reminder: ${await page.textContent("#bulk-follow")}`, (await page.isVisible("#bulk-follow")) && (await page.textContent("#bulk-follow")) === "Write follow-up");
    check(
      "…the main button, first in the bar, with its hint",
      await page.evaluate(() => {
        const b = document.getElementById("bulk-follow");
        const buttons = [...document.querySelectorAll("#bulk button:not([hidden])")];
        return b.classList.contains("primary") && buttons.indexOf(b) === 0 && b.title.startsWith("Reply all to your email");
      })
    );
    await shot(page, "list-follow-up-light");
    await page.click("#bulk-follow");
    check("Write follow-up sends followUp for that reminder", (await sent(page)).some(m => m.type === "followUp" && m.id === "elena"));
    check("…and it stays selected", (await page.isChecked(row("elena") + " .row-check")) && (await page.isVisible("#bulk")));
    await page.check(row("giulia") + " .row-check");
    check("two selected: no Write follow-up", await page.isHidden("#bulk-follow"));
    await page.click("#bulk-clear");
    await page.check(row("followed") + " .row-check");
    check("a history reminder: no Write follow-up", await page.isHidden("#bulk-follow"));
    await page.click("#bulk-clear");
    await page.check(row("giulia") + " .row-check");
    check("one waiting reminder: Write follow-up too", await page.isVisible("#bulk-follow"));
    await page.click("#bulk-clear");
    const link = await page.evaluate(() => {
      const el = document.getElementById("settings");
      const box = el.getBoundingClientRect();
      return { text: el.textContent.trim(), rightGap: Math.round(document.documentElement.clientWidth - box.right), top: Math.round(box.top) };
    });
    check(`Settings at the top right of the page (${JSON.stringify(link)})`, link.text === "Settings" && link.rightGap <= 40 && link.top < 80);
    await page.click("#settings");
    check("…opens the settings", (await sent(page)).some(m => m.type === "openSettings"));
    await ctx.close();
  }

  {
    // A follow-up being written: the button brings it back.
    const { ctx, page } = await open(browser, { followUps: ["elena"] });
    await page.check(row("elena") + " .row-check");
    check(
      `with its follow-up open: ${await page.textContent("#bulk-follow")}`,
      (await page.textContent("#bulk-follow")) === "Follow-up open" && (await page.$eval("#bulk-follow", b => b.classList.contains("secondary") && !b.classList.contains("primary")))
    );
    await ctx.close();
  }

  for (const [reason, text] of [
    ["unreadable", "Thunderbird can't load this email right now. If it was moved, for example on your phone, click Get Messages and try again."],
    ["failed", "Couldn't start the follow-up. Please try again."],
  ]) {
    const { ctx, page } = await open(browser, { followUpResult: { ok: false, reason } });
    await page.check(row("elena") + " .row-check");
    await page.click("#bulk-follow");
    await page.waitForFunction(() => !document.getElementById("status").hidden);
    check(`follow-up ${reason}: told (${await page.textContent("#status")})`, (await page.textContent("#status")) === text);
    await ctx.close();
  }

  {
    // "… wrote separately": opens to its subject and when, stays open when the
    // list loads again, and opens that email.
    const { ctx, page } = await open(browser);
    const elena = row("elena");
    check("its details start closed", await page.isHidden(`${elena} .sep-more`));
    await page.click(`${elena} .sep-toggle`);
    check(
      `a click shows the subject and when (${await page.textContent(`${elena} .sep-more`)})`,
      (await page.textContent(`${elena} .sep-subject`)) === "“New phone number”" && (await page.textContent(`${elena} .sep-when`)) === "Tue 8 Dec, 17:05 · elena.popescu@example.com"
    );
    await shot(page, "list-separately");
    await page.evaluate(() => window.__tellPage({ type: "changed" }));
    await page.waitForFunction(() => window.__sent.filter(m => m.type === "listAll").length > 1);
    await page.waitForTimeout(50);
    check("…still open after the list loaded again", await page.isVisible(`${elena} .sep-more`));
    await page.click(`${elena} .sep-open`);
    check("Open this email: asks for it", (await sent(page)).some(m => m.type === "openSeparate" && m.id === "elena"));
    check("…without selecting the row", (await page.getAttribute(elena, "aria-selected")) === "false");
    await ctx.close();
  }

  {
    // Reminders on emails you received, next to yours.
    const replied = received("x-old", {
      subject: "Delivery date",
      from: person("Paula Neumann", "paula.neumann@example.com"),
      you: person("Me", "me@example.com"),
      to: [person("Me", "me@example.com")],
      sentAt: local(2026, 11, 20, 10),
      dueAt: local(2026, 11, 24, 9),
      status: "replied",
      repliedAt: local(2026, 11, 23, 15),
      replyFrom: person("Me", "me@example.com"),
      endedAt: local(2026, 11, 23, 15),
    });
    const { ctx, page } = await open(browser, { reminders: [...RECEIVED, replied, REMINDERS[0]] });
    const due = row("x-due");
    check(`received: from whom (${await page.textContent(`${due} .from`)})`, (await page.textContent(`${due} .from`)) === "From Anna Weber <anna.weber@example.com>");
    check(`…to which of your addresses (${await page.textContent(`${due} .to`)})`, (await page.textContent(`${due} .to`)) === "To office@example.com");
    check("…its date", (await page.textContent(`${due} .col-sent`)) === "Mon 7 Dec" && (await page.textContent(`${due} .pill`)) === "Due");
    check("you replied: the date, and who in the tooltip", (await page.textContent(`${row("x-old")} .status-note`)) === "Mon 23 Nov" && (await page.getAttribute(`${row("x-old")} .status-note`, "title")) === "You replied");
    await page.fill("#search", "paula");
    check(`search finds who sent it: ${await ids(page)}`, (await ids(page)).join() === "x-old");
    await page.fill("#search", "");
    await shot(page, "list-received");
    await page.check(`${due} .row-check`);
    check(`one selected: Reply (${await page.textContent("#bulk-follow")})`, (await page.textContent("#bulk-follow")) === "Reply" && (await page.getAttribute("#bulk-follow", "title")) === "Reply to Anna Weber");
    await page.click("#bulk-follow");
    check("…asks for it", (await sent(page)).some(m => m.type === "followUp" && m.id === "x-due"));
    await ctx.close();
  }

  {
    // Sending from one address only: nothing to tell apart.
    const { ctx, page } = await open(browser, { showFrom: false });
    check("one address: no From lines", (await page.$$eval("#rows .from", els => els.length === 8 && els.every(el => el.hidden))));
    check("…the recipients as before", (await page.textContent(`${row("elena")} .to`)) === "To Elena Popescu <elena.popescu@example.com>");
    await ctx.close();
  }

  {
    // A narrow tab: the table scrolls sideways, the page doesn't.
    const { ctx, page } = await open(browser, { width: 640 });
    const sizes = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, view: window.innerWidth, table: document.getElementById("table-wrap").scrollWidth }));
    check(`narrow: only the table scrolls (${JSON.stringify(sizes)})`, sizes.page <= sizes.view && sizes.table > sizes.view - 48);
    await shot(page, "list-narrow-light");
    await ctx.close();
  }

  await browser.close();
  console.log(`all ${n} checks passed (screenshots in ${SHOTS})`);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
