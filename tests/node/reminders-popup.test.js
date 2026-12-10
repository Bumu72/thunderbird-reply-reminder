// The Reminders popup, in a browser with a fake Thunderbird.
process.env.TZ = "Europe/Berlin";
const { chromium } = require("playwright");
const assert = require("assert");
const path = require("path");
const { ADDON, SHOTS, fakeMessenger } = require("./popup-fake");
const S = require(path.join(ADDON, "shared", "settings.js"));

const URL = "file://" + path.join(ADDON, "reminders", "popup.html");
const NOW = new Date(2026, 11, 9, 10, 0); // Wednesday 9 Dec 2026, 10:00
const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const SETTINGS = S.normalize({ dateFormat: "d-mon", timeFormat: "24h" });

const person = (name, email) => ({ name, email });
const REMINDERS = [
  {
    id: "r-anna",
    messageId: "anna@example.com",
    subject: "Offer for the spring catalogue",
    to: [person("Anna Weber", "anna.weber@example.com")],
    cc: [person("Sofia Marin", "sofia.marin@example.com"), person("", "giulia.conti@example.com")],
    bcc: [],
    sentAt: local(2026, 12, 8, 16, 12),
    dueAt: local(2026, 12, 11, 9),
    choice: { n: 3, u: "d" },
    note: "",
    status: "waiting",
  },
  {
    id: "r-elena",
    messageId: "elena@example.com",
    subject: "Photos for the brochure",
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

let n = 0;
const check = (name, cond) => {
  assert.ok(cond, name);
  n++;
};

// The fake background keeps the reminders in the page, so remove and undo work.
async function open(browser, { reminders = REMINDERS, scheme = "light", openOk = true } = {}) {
  const ctx = await browser.newContext({ colorScheme: scheme, viewport: { width: 360, height: 600 }, locale: "en-GB", timezoneId: "Europe/Berlin" });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(NOW);
  const handler = `message => {
    window.__store = window.__store || ${JSON.stringify(reminders)};
    switch (message.type) {
      case "list": return { reminders: window.__store, settings: ${JSON.stringify(SETTINGS)} };
      case "remove": window.__store = window.__store.filter(r => r.id !== message.id); return { ok: true };
      case "restore": window.__store = [...window.__store, message.reminder]; return { ok: true };
      case "open": return { ok: ${openOk} };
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
    check(`due: when ${await page.textContent("#due-list .rem-when")}`, (await page.textContent("#due-list .rem-when")) === "No reply since Mon 7 Dec · due Wed 9 Dec, 09:00");
    check("due: note", (await page.textContent("#due-list .rem-note")) === "“Waiting for the final photo selection”");
    const hints = await texts(page, "#due-list .rem-hint");
    check(
      `a recipient wrote separately: ${hints[0]}`,
      hints[0] === "Elena Popescu <elena.popescu@example.com> wrote to you separately on Tue 8 Dec: “New phone number”"
    );
    check(`bounced: when ${(await texts(page, "#due-list .rem-when"))[1]}`, (await texts(page, "#due-list .rem-when"))[1] === "Couldn't be delivered · sent Tue 8 Dec");
    check(
      `bounced: for whom ${hints[1]}`,
      hints[1] === "A delivery report says it couldn't be delivered to Sofia Marin <sofia.marin@example.com>."
    );

    const subjects = await texts(page, "#waiting-list .rem-subject");
    check(`waiting, soonest first: ${subjects}`, subjects.join("|") === "Offer for the spring catalogue|Venue booking for March|(no subject)");
    const to = await texts(page, "#waiting-list .rem-to");
    check(
      `recipients ${to}`,
      to.join("|") === "To Anna Weber <anna.weber@example.com> and 2 more|To carmen.ruiz@example.com · auto-reply ignored|To Tomás Ortega <tomas.ortega@example.com>"
    );
    check("no hints while nothing happened", (await page.$$("#waiting-list .rem-hint")).length === 0);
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
    check("undo sends the reminder back", (await sent(page)).some(m => m.type === "restore" && m.reminder.id === "r-anna" && m.reminder.subject === "Offer for the spring catalogue"));
    check("toast gone", await page.isHidden("#toast"));

    // Open
    await page.click("#due-list .rem-open");
    check("open sent", (await sent(page)).some(m => m.type === "open" && m.id === "r-elena"));
    check("popup closes after opening", await page.evaluate(() => window.__closed));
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
    await shot(page, "reminders-empty");
    await ctx.close();
  }

  await browser.close();
  console.log(`all ${n} checks passed (screenshots in ${SHOTS})`);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
