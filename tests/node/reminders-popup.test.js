// The Reminders popup, in a browser with a fake Thunderbird: due and waiting
// reminders, Open, Snooze (with Pick date & time), Done, remove and Undo, and
// Show all reminders.
process.env.TZ = "Europe/Berlin";
const { chromium } = require("playwright");
const assert = require("assert");
const path = require("path");
const { ADDON, SHOTS, fakeMessenger } = require("./popup-fake");
const { TEST_SETTINGS } = require("./fake-thunderbird");
const S = require(path.join(ADDON, "shared", "settings.js"));

const URL = "file://" + path.join(ADDON, "reminders", "popup.html");
const NOW = new Date(2026, 11, 9, 10, 0); // Wednesday 9 Dec 2026, 10:00
const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const SETTINGS = S.normalize({ ...TEST_SETTINGS, dateFormat: "d-mon", timeFormat: "24h" });

const person = (name, email) => ({ name, email });
const REMINDERS = [
  {
    id: "r-anna",
    messageId: "anna@example.com",
    subject: "Offer for the spring catalogue",
    from: person("Me", "me@example.com"),
    to: [person("Anna Weber", "anna.weber@example.com")],
    cc: [person("Sofia Marin", "sofia.marin@example.com"), person("", "giulia.conti@example.com")],
    bcc: [],
    sentAt: local(2026, 12, 8, 16, 12),
    dueAt: local(2026, 12, 11, 9),
    choice: { n: 3, u: "d" },
    note: "",
    status: "waiting",
    separately: { name: "", email: "sofia.marin@example.com", at: local(2026, 12, 9, 8, 45), subject: "", messageId: "sofia-own@example.com" },
  },
  {
    id: "r-elena",
    messageId: "elena@example.com",
    subject: "Photos for the brochure",
    from: person("Me", "me@example.com"),
    to: [person("Elena Popescu", "elena.popescu@example.com")],
    cc: [],
    bcc: [],
    sentAt: local(2026, 12, 7, 11, 20),
    dueAt: local(2026, 12, 9, 9),
    choice: { n: 2, u: "d" },
    note: "Waiting for the final photo selection",
    status: "due",
    reason: "time",
    dueSince: local(2026, 12, 9, 9),
    separately: { name: "Elena Popescu", email: "elena.popescu@example.com", at: local(2026, 12, 8, 17, 5), subject: "New phone number" },
  },
  {
    id: "r-sofia",
    messageId: "sofia@example.com",
    subject: "Contract renewal 2027",
    from: person("Me", "me@example.com"),
    to: [person("Sofia Marin", "sofia.marin@example.com"), person("Giulia Conti", "giulia.conti@example.com")],
    cc: [],
    bcc: [],
    sentAt: local(2026, 12, 8, 14, 30),
    dueAt: local(2026, 12, 15, 9),
    choice: { n: 1, u: "w" },
    note: "",
    status: "due",
    reason: "bounced",
    dueSince: local(2026, 12, 8, 14, 31),
    bounced: { at: local(2026, 12, 8, 14, 31), recipients: ["sofia.marin@example.com"] },
  },
  {
    id: "r-carmen",
    messageId: "carmen@example.com",
    subject: "Venue booking for March",
    from: person("Me at the office", "office@example.com"),
    to: [person("", "carmen.ruiz@example.com")],
    cc: [],
    bcc: [],
    sentAt: local(2026, 12, 9, 9, 40),
    dueAt: local(2026, 12, 14, 9),
    choice: { n: 3, u: "d" },
    note: "",
    status: "waiting",
    autoReply: { name: "Carmen Ruiz", email: "carmen.ruiz@example.com", at: local(2026, 12, 9, 9, 41) },
  },
  {
    id: "r-nosubject",
    messageId: "x@example.com",
    subject: "",
    to: [],
    cc: [],
    bcc: [person("Tomás Ortega", "tomas.ortega@example.com")],
    sentAt: local(2026, 12, 9, 9, 50),
    dueAt: local(2026, 12, 23, 9),
    choice: { n: 2, u: "w" },
    note: "",
    status: "waiting",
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

// The fake background keeps the reminders in the page, so Snooze, Done, remove
// and Undo work.
async function open(browser, { reminders = REMINDERS, scheme = "light", openOk = true, actionsOk = true, followUps = [], followUpResult = { ok: true }, showFrom = true } = {}) {
  const ctx = await browser.newContext({ colorScheme: scheme, viewport: { width: 360, height: 600 }, locale: "en-GB", timezoneId: "Europe/Berlin" });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(NOW);
  const handler = `message => {
    window.__store = window.__store || ${JSON.stringify(reminders)};
    const settings = ${JSON.stringify(SETTINGS)};
    const ids = message.ids ?? [message.id];
    const picked = () => window.__store.filter(r => ids.includes(r.id));
    const change = changes => {
      const before = picked();
      window.__store = window.__store.map(r => (ids.includes(r.id) ? { ...r, ...changes } : r));
      return before;
    };
    if (!${actionsOk} && ["snooze", "done"].includes(message.type)) {
      return { ok: false };
    }
    switch (message.type) {
      case "list": return { reminders: window.__store.filter(r => r.status === "due" || r.status === "waiting"), settings, followUps: ${JSON.stringify(followUps)}, showFrom: ${showFrom} };
      case "snooze": {
        if (message.choice.at && message.choice.at < Date.now()) return { ok: false, past: true };
        const dueAt = ReminderTime.dueFor(message.choice, new Date(), settings).getTime();
        const before = change({ status: "waiting", dueAt, dueSince: null, reason: null });
        return { ok: true, count: before.length, dueAt, before };
      }
      case "done": {
        const before = change({ status: "done", doneAt: Date.now() });
        return { ok: true, count: before.length, before };
      }
      case "remove": {
        const before = picked();
        window.__store = window.__store.filter(r => !ids.includes(r.id));
        return { ok: true, count: before.length, before };
      }
      case "restore": {
        const back = message.reminders;
        window.__store = [...window.__store.filter(r => !back.some(b => b.id === r.id)), ...back];
        return { ok: true, count: back.length };
      }
      case "open": return { ok: ${openOk} };
      case "openSeparate": return { ok: ${openOk}, reason: ${openOk} ? "opened" : "unreadable" };
      case "openList": return { ok: true };
      case "openSettings": return { ok: true };
      case "followUp": return ${JSON.stringify(followUpResult)};
      case "reply": return { ok: ${openOk}, reason: "failed" };
    }
    return { ok: false };
  }`;
  await page.addInitScript(fakeMessenger({ handler, tab: { id: 1, type: "mail" } }));
  await page.goto(URL);
  await page.waitForFunction(() => window.__sent.some(m => m.type === "list"));
  await page.waitForTimeout(50);
  return { ctx, page };
}

const texts = (page, selector) => page.$$eval(selector, els => els.map(el => el.textContent.trim()));
const sent = page => page.evaluate(() => window.__sent);
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });

(async () => {
  const browser = await chromium.launch();

  for (const scheme of ["light", "dark"]) {
    const { ctx, page } = await open(browser, { scheme });
    await shot(page, `reminders-${scheme}`);
    await ctx.close();
  }

  {
    const { ctx, page } = await open(browser);
    check("heading", (await page.textContent("h1")) === "Reminders");
    check(`due heading ${await page.textContent("#due-heading")}`, (await page.textContent("#due-heading")) === "Due · 2");
    check("waiting heading", (await page.textContent("#waiting-heading")) === "Waiting for a reply · 3");
    check("no empty text", (await page.isHidden("#empty")) && (await page.isHidden("#nothing-due")));

    check(`due items, the latest first: ${await texts(page, "#due-list .rem-subject")}`, (await texts(page, "#due-list .rem-subject")).join("|") === "Photos for the brochure|Contract renewal 2027");
    check("due items marked", (await page.$$eval("#due-list .rem", els => els.every(el => el.classList.contains("due")))));
    check("due: name and address", (await page.textContent("#due-list .rem:nth-child(1) .rem-to")) === "To Elena Popescu <elena.popescu@example.com>");
    check(`due: the address you sent it from: ${await page.textContent("#due-list .rem:nth-child(1) .rem-from")}`, (await page.textContent("#due-list .rem:nth-child(1) .rem-from")) === "From me@example.com");
    check("…with your name in its tooltip", (await page.getAttribute("#due-list .rem:nth-child(1) .rem-from", "title")) === "Me <me@example.com>");
    check(
      "…between the subject and the recipients",
      await page.$eval("#due-list .rem:nth-child(1) .rem-from", el => el.previousElementSibling.classList.contains("rem-subject") && el.nextElementSibling.classList.contains("rem-to"))
    );
    check(`due: when ${await page.textContent("#due-list .rem-when")}`, (await page.textContent("#due-list .rem-when")) === "No reply since Mon 7 Dec · due Wed 9 Dec, 09:00");
    check("due: note", (await page.textContent("#due-list .rem-note")) === "“Waiting for the final photo selection”");
    const hints = await texts(page, "#due-list .rem-hint");
    const elena = "#due-list .rem:nth-child(1)";
    check(`a recipient wrote separately: ${await page.textContent(`${elena} .sep-label`)}`, (await page.textContent(`${elena} .sep-label`)) === "Elena Popescu wrote separately");
    check("…its details start closed", (await page.isHidden(`${elena} .sep-more`)) && (await page.getAttribute(`${elena} .sep-toggle`, "aria-expanded")) === "false");
    check(`bounced: when ${(await texts(page, "#due-list .rem-when"))[1]}`, (await texts(page, "#due-list .rem-when"))[1] === "Couldn't be delivered · sent Tue 8 Dec");
    check(
      `bounced: for whom ${hints[0]}`,
      hints.length === 1 && hints[0] === "A delivery report says it couldn't be delivered to Sofia Marin <sofia.marin@example.com>."
    );

    const subjects = await texts(page, "#waiting-list .rem-subject");
    check(`waiting, soonest first: ${subjects}`, subjects.join("|") === "Offer for the spring catalogue|Venue booking for March|(no subject)");
    const to = await texts(page, "#waiting-list .rem-to");
    check(
      `recipients ${to}`,
      to.join("|") === "To Anna Weber <anna.weber@example.com> and 2 more|To carmen.ruiz@example.com · auto-reply ignored|To Tomás Ortega <tomas.ortega@example.com>"
    );
    check("no hints while nothing happened", (await page.$$("#waiting-list .rem-hint")).length === 0);
    const from = await page.$$eval("#waiting-list .rem-from", els => els.map(el => (el.hidden ? null : el.textContent)));
    check(`waiting: each from its address, none if unknown: ${from}`, from.join("|") === "From me@example.com|From office@example.com|");
    const when = await texts(page, "#waiting-list .rem-when");
    check(`waiting: when ${when[0]}`, when[0] === "Sent Tue 8 Dec · reminds you Fri 11 Dec, 09:00");
    check("no note, no line", await page.isHidden("#waiting-list .rem:nth-child(1) .rem-note"));
    check("remove button named", (await page.getAttribute("#waiting-list .rem-remove", "aria-label")) === "Remove reminder");

    // Remove, then undo
    await page.click("#waiting-list .rem:nth-child(1) .rem-remove");
    check("remove sent", (await sent(page)).some(m => m.type === "remove" && m.id === "r-anna"));
    check("gone from the list", (await page.textContent("#waiting-heading")) === "Waiting for a reply · 2");
    check("toast", (await page.isVisible("#toast")) && (await page.textContent("#toast-text")) === "Reminder removed.");
    await page.click("#undo");
    await page.waitForFunction(() => document.getElementById("waiting-heading").textContent.endsWith("3"));
    check(
      "undo sends the reminder back",
      (await sent(page)).some(m => m.type === "restore" && m.reminders?.[0]?.id === "r-anna" && m.reminders[0].subject === "Offer for the spring catalogue")
    );
    check("toast gone", await page.isHidden("#toast"));

    // A due reminder: Open, Write follow-up, Snooze and Done, no ×.
    check(
      `due buttons: ${await texts(page, "#due-list .rem:nth-child(1) .rem-actions button")}`,
      (await texts(page, "#due-list .rem:nth-child(1) .rem-actions button")).join("|") === "Open|Write follow-up|Snooze|Done"
    );
    check(
      "Write follow-up is the main button",
      await page.$eval("#due-list .rem:nth-child(1) .act-follow", b => b.classList.contains("primary") && !b.classList.contains("secondary") && b.title.startsWith("Reply all to your email"))
    );
    check("no × on due reminders", (await page.$$("#due-list .rem-remove")).length === 0);
    check("the waiting ones keep theirs", (await page.$$("#waiting-list .rem-remove")).length === 3);
    await page.click("#due-list .rem:nth-child(1) .act-open");
    check("Open sends open", (await sent(page)).some(m => m.type === "open" && m.id === "r-elena"));
    check("popup closes after opening", await page.evaluate(() => window.__closed));
    await ctx.close();
  }

  {
    // "… wrote separately": a click shows the email's subject and when, and opens it.
    const { ctx, page } = await open(browser);
    const elena = "#due-list .rem:nth-child(1)";
    await page.click(`${elena} .sep-toggle`);
    check("a click opens the details", (await page.isVisible(`${elena} .sep-more`)) && (await page.getAttribute(`${elena} .sep-toggle`, "aria-expanded")) === "true");
    check(`…its subject: ${await page.textContent(`${elena} .sep-subject`)}`, (await page.textContent(`${elena} .sep-subject`)) === "“New phone number”");
    check(`…when, and from which address: ${await page.textContent(`${elena} .sep-when`)}`, (await page.textContent(`${elena} .sep-when`)) === "Tue 8 Dec, 17:05 · elena.popescu@example.com");
    const anna = "#waiting-list .rem:nth-child(1)";
    check(
      `waiting: the label too, under the email's text: ${await page.textContent(`${anna} .sep-label`)}`,
      (await page.textContent(`${anna} .sep-label`)) === "sofia.marin@example.com wrote separately" && (await page.$(`${anna} .rem-open .sep`)) === null
    );
    await page.click(`${anna} .sep-toggle`);
    check("…a click there opens its details, not your email", (await page.isVisible(`${anna} .sep-more`)) && !(await sent(page)).some(m => m.type === "open"));
    check("…no subject: said so", (await page.textContent(`${anna} .sep-subject`)) === "(no subject)");
    await shot(page, "reminders-separately");
    await page.click(`${elena} .sep-open`);
    check("Open this email: asks for it", (await sent(page)).some(m => m.type === "openSeparate" && m.id === "r-elena"));
    check("…and the popup closes", await page.evaluate(() => window.__closed));
    await ctx.close();
  }
  {
    // It can't be opened: says why.
    const { ctx, page } = await open(browser, { openOk: false });
    await page.click("#due-list .rem:nth-child(1) .sep-toggle");
    await page.click("#due-list .rem:nth-child(1) .sep-open");
    await page.waitForFunction(() => !document.getElementById("status").hidden);
    check(`can't open it: said so (${await page.textContent("#status")})`, (await page.textContent("#status")).length > 0 && !(await page.evaluate(() => window.__closed)));
    await ctx.close();
  }

  {
    // Reminders on emails you received: from whom, to which of your addresses, Reply.
    const { ctx, page } = await open(browser, { reminders: [...RECEIVED, REMINDERS[0]] });
    check(`one waits for its day: the heading says Waiting (${await page.textContent("#waiting-heading")})`, (await page.textContent("#waiting-heading")) === "Waiting · 2");
    const due = "#due-list .rem:nth-child(1)";
    check(`received, due: from whom (${await page.textContent(`${due} .rem-from`)})`, (await page.textContent(`${due} .rem-from`)) === "From Anna Weber <anna.weber@example.com>");
    check(`…to which of your addresses (${await page.textContent(`${due} .rem-to`)})`, (await page.textContent(`${due} .rem-to`)) === "To office@example.com");
    check(`…when it came, and since when it's due (${await page.textContent(`${due} .rem-when`)})`, (await page.textContent(`${due} .rem-when`)) === "Received Mon 7 Dec · due Wed 9 Dec, 09:00");
    check("…its note", (await page.textContent(`${due} .rem-note`)) === "“Pay by Friday”");
    check(`…Open, Reply, Snooze, Done (${await texts(page, `${due} .rem-actions button`)})`, (await texts(page, `${due} .rem-actions button`)).join("|") === "Open|Reply|Snooze|Done");
    check("…Reply says to whom", (await page.getAttribute(`${due} .act-follow`, "title")) === "Reply to Anna Weber");
    const waiting = "#waiting-list .rem:nth-child(2)";
    check(`received, waiting: ${await page.textContent(`${waiting} .rem-when`)}`, (await page.textContent(`${waiting} .rem-when`)) === "Received Tue 8 Dec · reminds you Tue 15 Dec, 09:00");
    check("…from an address alone", (await page.textContent(`${waiting} .rem-from`)) === "From lucia.fernandez@example.com");
    check("…your own email next to it as before", (await page.textContent("#waiting-list .rem:nth-child(1) .rem-from")) === "From me@example.com");
    await shot(page, "reminders-received");
    await page.click(`${due} .act-follow`);
    check("Reply asks for it", (await sent(page)).some(m => m.type === "reply" && m.id === "x-due"));
    check("…and the popup closes", await page.evaluate(() => window.__closed));
    await ctx.close();
  }
  {
    // One address of yours: no To line; and a reply that can't start says so.
    const { ctx, page } = await open(browser, { reminders: RECEIVED, showFrom: false, openOk: false });
    check("one address: no To line on one you received", await page.isHidden("#due-list .rem:nth-child(1) .rem-to"));
    check("…but still from whom", (await page.textContent("#due-list .rem:nth-child(1) .rem-from")) === "From Anna Weber <anna.weber@example.com>");
    check("only reminders on emails you received waiting: Waiting", (await page.textContent("#waiting-heading")) === "Waiting · 1");
    await page.click("#due-list .rem:nth-child(1) .act-follow");
    await page.waitForFunction(() => !document.getElementById("status").hidden);
    check(`can't start the reply: said so (${await page.textContent("#status")})`, (await page.textContent("#status")) === "Couldn't start the reply. Please try again.");
    await ctx.close();
  }

  {
    // Sending from one address only: nothing to tell apart.
    const { ctx, page } = await open(browser, { showFrom: false });
    check("one address: no From lines", (await page.$$eval(".rem-from", els => els.every(el => el.hidden))) && (await page.$$(".rem-from")).length === 5);
    check("…the recipients as before", (await page.textContent("#due-list .rem:nth-child(1) .rem-to")) === "To Elena Popescu <elena.popescu@example.com>");
    await ctx.close();
  }

  {
    // Snooze: the choices with their dates, counted from now.
    const { ctx, page } = await open(browser);
    const elena = "#due-list .rem:nth-child(1)";
    check("Snooze starts closed", (await page.isHidden(`${elena} .snooze`)) && (await page.getAttribute(`${elena} .act-snooze`, "aria-expanded")) === "false");
    await page.click(`${elena} .act-snooze`);
    check("Snooze opens its choices", (await page.isVisible(`${elena} .snooze`)) && (await page.getAttribute(`${elena} .act-snooze`, "aria-expanded")) === "true");
    const names = await texts(page, `${elena} .snooze-name`);
    const dates = await texts(page, `${elena} .snooze-date`);
    check(`choices: ${names}`, names.join("|") === "Tomorrow|In 3 days|In 1 week|Pick date & time");
    check(`dates, working days at 9:00: ${dates}`, dates.join("|") === "Thu 10 Dec, 09:00|Mon 14 Dec, 09:00|Wed 16 Dec, 09:00");
    check("the first choice has the focus", await page.evaluate(() => document.activeElement.classList.contains("snooze-row")));
    check(
      "Pick date & time shows its arrow, the others their dates",
      (await page.isVisible(`${elena} .snooze-pick .chevron`)) && (await page.$$(`${elena} .snooze-row .chevron:not([hidden])`)).length === 1
    );
    check("the other due reminder's menu stays closed", await page.isHidden("#due-list .rem:nth-child(2) .snooze"));
    await shot(page, "reminders-snooze-light");
    await page.click("#due-list .rem:nth-child(2) .act-snooze");
    check("one menu at a time", (await page.isHidden(`${elena} .snooze`)) && (await page.isVisible("#due-list .rem:nth-child(2) .snooze")));
    await page.keyboard.press("Escape");
    check("Escape closes the menu, not the popup", (await page.isHidden("#due-list .rem:nth-child(2) .snooze")) && !(await page.evaluate(() => window.__closed)));
    check("…and gives the focus back to Snooze", await page.evaluate(() => document.activeElement.classList.contains("act-snooze")));

    await page.click(`${elena} .act-snooze`);
    await page.click(`${elena} .snooze-row:nth-child(2)`);
    const snooze = (await sent(page)).find(m => m.type === "snooze");
    check(`In 3 days sends snooze (${JSON.stringify(snooze)})`, snooze?.ids.join() === "r-elena" && snooze.choice.n === 3 && snooze.choice.u === "d");
    await page.waitForFunction(() => document.getElementById("due-heading").textContent.endsWith("1"));
    check(`toast: ${await page.textContent("#toast-text")}`, (await page.textContent("#toast-text")) === "Snoozed until Mon 14 Dec, 09:00." && (await page.isVisible("#undo")));
    check("Elena is waiting now, the soonest first", (await texts(page, "#waiting-list .rem-subject"))[0] === "Offer for the spring catalogue" && (await texts(page, "#waiting-list .rem-subject")).includes("Photos for the brochure"));
    await page.click("#undo");
    await page.waitForFunction(() => document.getElementById("due-heading").textContent.endsWith("2"));
    check("Undo sends her back as she was", (await sent(page)).some(m => m.type === "restore" && m.reminders[0].id === "r-elena" && m.reminders[0].status === "due"));

    // Pick date & time.
    await page.click(`${elena} .act-snooze`);
    await page.click(`${elena} .snooze-pick`);
    check("Pick date & time opens the picker in the menu", (await page.isVisible(`${elena} .snooze #picker`)) && (await page.getAttribute(`${elena} .snooze-pick`, "aria-expanded")) === "true");
    check(`it starts tomorrow at 9:00: ${await page.textContent("#date-text")} ${await page.inputValue("#time-input")}`, (await page.textContent("#date-text")) === "Thu 10 Dec" && (await page.inputValue("#time-input")) === "09:00");
    check(`…and says when: ${await page.textContent("#pick-hint")}`, (await page.textContent("#pick-hint")) === "Reminds you again Thu 10 Dec, 09:00 if nobody has replied.");
    await shot(page, "reminders-snooze-pick-light");
    await page.fill("#time-input", "16:45");
    await page.press("#time-input", "Enter");
    await page.click("#pick-submit");
    const picked = (await sent(page)).filter(m => m.type === "snooze").pop();
    check(`the picked time is sent (${JSON.stringify(picked?.choice)})`, picked?.choice.at === local(2026, 12, 10, 16, 45));
    await page.waitForFunction(() => document.getElementById("due-heading").textContent.endsWith("1"));
    check(`toast: ${await page.textContent("#toast-text")}`, (await page.textContent("#toast-text")) === "Snoozed until Thu 10 Dec, 16:45.");
    await ctx.close();
  }

  {
    // A picked time that passes before Snooze is clicked.
    const { ctx, page } = await open(browser);
    await page.click("#due-list .rem:nth-child(1) .act-snooze");
    await page.click("#due-list .rem:nth-child(1) .snooze-pick");
    await page.clock.setFixedTime(new Date(2026, 11, 10, 10, 0));
    await page.click("#pick-submit");
    check(`a time that has passed: ${await page.textContent("#pick-hint")}`, (await page.textContent("#pick-hint")) === "That time has already passed.");
    check("…nothing is sent", !(await sent(page)).some(m => m.type === "snooze"));
    await ctx.close();
  }

  {
    // Done, with Undo; and Show all reminders.
    const { ctx, page } = await open(browser);
    await page.click("#due-list .rem:nth-child(2) .act-done");
    check("Done sends done", (await sent(page)).some(m => m.type === "done" && m.ids.join() === "r-sofia"));
    await page.waitForFunction(() => document.getElementById("due-heading").textContent.endsWith("1"));
    check(`toast: ${await page.textContent("#toast-text")}`, (await page.textContent("#toast-text")) === "“Contract renewal 2027” marked as done.");
    check("…and it's gone from the popup", !(await texts(page, "#due-list .rem-subject")).includes("Contract renewal 2027"));
    await page.click("#undo");
    await page.waitForFunction(() => document.getElementById("due-heading").textContent.endsWith("2"));
    check("Undo brings it back", (await sent(page)).some(m => m.type === "restore" && m.reminders[0].id === "r-sofia" && m.reminders[0].status === "due"));
    check(`Show all reminders: ${await page.textContent("#show-all")}`, (await page.textContent("#show-all")).trim() === "Show all reminders");
    const place = await page.evaluate(() => {
      const box = el => el.getBoundingClientRect();
      const link = box(document.getElementById("show-all"));
      const title = box(document.querySelector(".head h1"));
      return {
        sameRowAsTitle: Math.abs(link.top + link.height / 2 - (title.top + title.height / 2)) <= 3,
        rightGap: Math.round(document.documentElement.clientWidth - link.right),
        aboveTheList: link.bottom <= box(document.getElementById("due-section")).top,
      };
    });
    check(`…at the top right, next to the title (${JSON.stringify(place)})`, place.sameRowAsTitle && place.rightGap <= 44 && place.aboveTheList);
    const gear = await page.evaluate(() => {
      const box = el => el.getBoundingClientRect();
      const button = document.getElementById("settings");
      const link = box(document.getElementById("show-all"));
      const own = box(button);
      return {
        label: button.getAttribute("aria-label"),
        title: button.title,
        afterShowAll: own.left >= link.right - 1,
        rightGap: Math.round(document.documentElement.clientWidth - own.right),
        sameRow: Math.abs(own.top + own.height / 2 - (link.top + link.height / 2)) <= 3,
        size: [Math.round(own.width), Math.round(own.height)],
      };
    });
    check(
      `the gear: last at the top right, labelled for screen readers (${JSON.stringify(gear)})`,
      gear.label === "Settings" && gear.title === "Settings" && gear.afterShowAll && gear.sameRow && gear.rightGap <= 12 && gear.size[0] >= 24 && gear.size[1] >= 24
    );
    await page.click("#show-all");
    check("…opens the full list and closes the popup", (await sent(page)).some(m => m.type === "openList") && (await page.evaluate(() => window.__closed)));
    await ctx.close();
  }

  {
    // The gear opens the settings and closes the popup.
    const { ctx, page } = await open(browser);
    await page.click("#settings");
    check("the gear opens the settings and closes the popup", (await sent(page)).some(m => m.type === "openSettings") && (await page.evaluate(() => window.__closed)));
    await ctx.close();
  }

  {
    // Write follow-up: asks the background, then closes; the compose window takes over.
    const { ctx, page } = await open(browser);
    await page.click("#due-list .rem:nth-child(1) .act-follow");
    check("Write follow-up sends followUp for that reminder", (await sent(page)).some(m => m.type === "followUp" && m.id === "r-elena"));
    check("…and closes the popup", await page.evaluate(() => window.__closed));
    await ctx.close();
  }

  {
    // While its follow-up is being written, the button brings it back instead.
    const { ctx, page } = await open(browser, { followUps: ["r-elena"] });
    const elena = "#due-list .rem:nth-child(1) .act-follow";
    const other = "#due-list .rem:nth-child(2) .act-follow";
    check(`with a follow-up open: ${await page.textContent(elena)}`, (await page.textContent(elena)) === "Follow-up open");
    check(
      "…a quieter button, with its own hint",
      await page.$eval(elena, b => b.classList.contains("secondary") && !b.classList.contains("primary") && b.title === "Show the follow-up you're writing")
    );
    check("the other due reminder still offers Write follow-up", (await page.textContent(other)) === "Write follow-up");
    await shot(page, "reminders-follow-up-open");
    await page.click(elena);
    check("…clicking it asks for the same follow-up", (await sent(page)).filter(m => m.type === "followUp" && m.id === "r-elena").length === 1);
    await ctx.close();
  }

  for (const [reason, text] of [
    ["unreadable", "Thunderbird can't load this email right now. If it was moved, for example on your phone, click Get Messages and try again."],
    ["missing", "Couldn't find this email in your folders."],
    ["failed", "Couldn't start the follow-up. Please try again."],
  ]) {
    const { ctx, page } = await open(browser, { followUpResult: { ok: false, reason } });
    await page.click("#due-list .rem:nth-child(1) .act-follow");
    await page.waitForFunction(() => !document.getElementById("status").hidden);
    check(`follow-up ${reason}: told (${await page.textContent("#status")})`, (await page.textContent("#status")) === text);
    check(`follow-up ${reason}: the popup stays open`, !(await page.evaluate(() => window.__closed)));
    await ctx.close();
  }

  {
    const { ctx, page } = await open(browser, { actionsOk: false });
    await page.click("#due-list .rem:nth-child(2) .act-done");
    await page.waitForFunction(() => !document.getElementById("status").hidden);
    check(`Done failed: told (${await page.textContent("#status")})`, (await page.textContent("#status")) === "Couldn't change the reminder. Please try again.");
    check("…and it stays", (await texts(page, "#due-list .rem-subject")).includes("Contract renewal 2027"));
    await ctx.close();
  }

  {
    const { ctx, page } = await open(browser, { scheme: "dark" });
    await page.click("#due-list .rem:nth-child(1) .act-snooze");
    await shot(page, "reminders-snooze-dark");
    await ctx.close();
  }

  {
    const { ctx, page } = await open(browser, { openOk: false });
    await page.click("#waiting-list .rem-open");
    check("can't open: told", (await page.textContent("#status")) === "Couldn't find this email in your folders.");
    check("can't open: stays open", !(await page.evaluate(() => window.__closed)));
    await ctx.close();
  }

  {
    const { ctx, page } = await open(browser, { reminders: REMINDERS.filter(r => r.status !== "due") });
    check("nothing due", (await page.isVisible("#nothing-due")) && (await page.textContent("#due-heading")) === "Due · 0");
    await ctx.close();
  }

  {
    // A bounce for several people, one of them not named in your email; and one
    // that doesn't say for whom.
    const many = {
      ...REMINDERS.find(r => r.id === "r-sofia"),
      bounced: { at: local(2026, 12, 8, 14, 31), recipients: ["sofia.marin@example.com", "GIULIA.CONTI@example.com", "old@example.com"] },
    };
    const unknown = { ...REMINDERS.find(r => r.id === "r-sofia"), id: "r-unknown", subject: "Unknown", bounced: { at: 1, recipients: [] } };
    const { ctx, page } = await open(browser, { reminders: [many, unknown] });
    const hints = await texts(page, "#due-list .rem-hint");
    check(
      `bounced for three: ${hints[0]}`,
      hints[0] === "A delivery report says it couldn't be delivered to Sofia Marin <sofia.marin@example.com>, Giulia Conti <giulia.conti@example.com> and old@example.com."
    );
    check(`bounced, nobody named: ${hints[1]}`, hints[1] === "A delivery report says it couldn't be delivered.");
    await ctx.close();
  }

  {
    const { ctx, page } = await open(browser, { reminders: [] });
    check("no reminders: explained", (await page.isVisible("#empty")) && (await page.isHidden("#due-section")) && (await page.isHidden("#waiting-section")));
    check("…and the full list is still offered, for the history", await page.isVisible("#show-all"));
    await shot(page, "reminders-empty");
    await ctx.close();
  }

  await browser.close();
  console.log(`all ${n} checks passed (screenshots in ${SHOTS})`);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
