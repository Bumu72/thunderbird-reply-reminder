// The Remind popup for emails you already sent, in a browser with a fake
// Thunderbird: above an open email, and in the window from the right-click.
process.env.TZ = "Europe/Berlin";
const { chromium } = require("playwright");
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { ADDON, SHOTS, fakeMessenger } = require("./popup-fake");
const { TEST_SETTINGS } = require("./fake-thunderbird");
const S = require(path.join(ADDON, "shared", "settings.js"));

const PAGE = "file://" + path.join(ADDON, "display", "popup.html");
const NOW = new Date(2026, 11, 9, 10, 0); // Wednesday 9 Dec 2026, 10:00
const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const SETTINGS = S.normalize({ ...TEST_SETTINGS, dateFormat: "d-mon", timeFormat: "24h" });
const TAB = { id: 5, type: "mail" };

let n = 0;
const check = (name, cond) => {
  assert.ok(cond, name);
  n++;
};

const ANNA = { name: "Anna Weber", email: "anna.weber@example.com" };
const SOFIA = { name: "Sofia Marin", email: "sofia.marin@example.com" };
const LUCIA = { name: "Lucía Fernández", email: "lucia.fernandez@example.com" };

const anEmail = (id, subject, extra = {}) => ({ id, subject, to: [ANNA], cc: [], sentAt: local(2026, 12, 7, 17, 15), reminder: null, ...extra });
const reminderOn = (extra = {}) => ({
  id: "r1",
  status: "waiting",
  choice: { n: 3, u: "d" },
  dueAt: local(2026, 12, 14, 9),
  note: "",
  ...extra,
});

/**
 * Opens the popup. `emails` is what the background says about them, `checks`
 * what the check for replies finds (it answers when `window.__answerCheck()`
 * is called, or at once with `checkAtOnce`).
 */
async function open(browser, { emails = [anEmail(41, "Photos for the brochure")], checks = {}, checkAtOnce = true, settings = SETTINGS, scheme = "light", query = "", viewport } = {}) {
  const ctx = await browser.newContext({
    colorScheme: scheme,
    viewport: viewport ?? (query ? { width: 380, height: 560 } : { width: 312, height: 600 }),
    locale: "en-GB",
    timezoneId: "Europe/Berlin",
  });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(NOW);
  const handler = `message => {
    if (message.type === "emailState") return ${JSON.stringify({ settings, emails })};
    if (message.type === "repliedCheck") {
      const answer = { results: ${JSON.stringify(checks)} };
      if (${checkAtOnce}) return answer;
      return new Promise(resolve => (window.__answerCheck = () => resolve(answer)));
    }
    if (message.type === "setSent") return window.__setSentReply || { ok: true };
    if (message.type === "setReceived") return window.__setSentReply || { ok: true };
    return { ok: true };
  }`;
  await page.addInitScript(fakeMessenger({ handler, tab: TAB }));
  await page.goto(PAGE + query);
  await page.waitForFunction(() => window.__sent.some(m => m.type === "emailState"));
  await page.waitForFunction(() => document.querySelector("#choices .item") || !document.querySelector("#status").hidden);
  return { ctx, page };
}

const sent = page => page.evaluate(() => window.__sent);
const lastOf = async (page, type) => (await sent(page)).filter(m => m.type === type).pop();
const texts = (page, selector) => page.$$eval(selector, els => els.map(el => el.textContent.trim()));
const text = async (page, selector) => (await page.textContent(selector)).trim();
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const pressed = page => page.$$eval("#choices .item", els => els.map(e => e.getAttribute("aria-pressed")).join());

const REPLIED = { 41: { replies: ["m1@example.com", "m2@example.com"], latest: { ...LUCIA, at: local(2026, 12, 4, 9) } } };
const SEVERAL = [
  anEmail(51, "Invoice 2026-118", { reminder: reminderOn({ id: "ra" }) }),
  anEmail(52, "Quote request: print run"),
  anEmail(53, "Offer for the new website", { reminder: reminderOn({ id: "rc", status: "due", dueSince: local(2026, 12, 8, 9) }) }),
  anEmail(54, "Meeting notes, Dec 3"),
];

(async () => {
  const browser = await chromium.launch();

  // Screenshots for a look (not checked automatically)
  for (const scheme of ["light", "dark"]) {
    let { ctx, page } = await open(browser, { scheme, checks: REPLIED });
    await page.waitForSelector("#replied:not([hidden])");
    await shot(page, `sent-${scheme}-replied`);
    await ctx.close();
    ({ ctx, page } = await open(browser, { scheme, emails: [anEmail(41, "Photos for the brochure", { reminder: reminderOn({ note: "Waiting for the photos" }) })] }));
    await shot(page, `sent-${scheme}-set`);
    await ctx.close();
    ({ ctx, page } = await open(browser, { scheme, emails: SEVERAL, query: "?ids=51,52,53,54&total=4", checks: { 54: REPLIED[41] } }));
    await page.waitForSelector("#replied:not([hidden])");
    await shot(page, `sent-${scheme}-several`);
    await ctx.close();
  }

  // The pages share the form: what's below the email is the same markup
  {
    const form = file => {
      const html = fs.readFileSync(path.join(ADDON, file, "popup.html"), "utf8");
      return html.slice(html.indexOf('<p class="heading"'), html.indexOf("</body>"));
    };
    check("both Remind popups have the same choices, picker and note", form("display") === form("compose") && form("compose").length > 1000);
  }

  // One email you sent, without a reminder
  {
    const { ctx, page } = await open(browser, { checks: REPLIED, checkAtOnce: false });
    const state = await lastOf(page, "emailState");
    check("it asks for the email shown in the tab", state.tabId === 5 && !("messageIds" in state));
    check("the subject is shown", (await text(page, "#email-subject")) === "Photos for the brochure");
    check(`who it went to and when: ${await text(page, "#email-meta")}`, (await text(page, "#email-meta")) === "To Anna Weber <anna.weber@example.com>, sent Mon 7 Dec, 17:15");
    check("the list for several emails is hidden", await page.isHidden("#emails"));
    check("no reminder yet", await page.isHidden("#armed"));
    check(`counted from now: ${await text(page, "#foot")}`, (await text(page, "#foot")) === "Counted from now. Working days only, at 09:00.");
    const keep = await open(browser, { settings: S.normalize({ ...TEST_SETTINGS, timeMode: "same", dateFormat: "d-mon", timeFormat: "24h" }) });
    check(`same time: counted from now, at this time (${await text(keep.page, "#foot")})`, (await text(keep.page, "#foot")) === "Counted from now. Working days only, at 10:00.");
    check("…its choices at 10:00", (await texts(keep.page, "#choices .item-time")).every(t => t === "10:00"));
    await keep.ctx.close();
    const dates = await texts(page, "#choices .item-date");
    check(`dates from today: ${dates}`, dates.join("|") === "Thu 10 Dec|Fri 11 Dec|Mon 14 Dec|Wed 16 Dec|Wed 23 Dec");
    check("it looks for replies", (await lastOf(page, "repliedCheck"))?.messageIds.join() === "41");
    check("the choices work while it looks", await page.isEnabled("#choices .item"));
    check("nothing about replies until it knows", await page.isHidden("#replied"));
    await page.evaluate(() => window.__answerCheck());
    await page.waitForSelector("#replied:not([hidden])");
    check(`then it says who replied: ${await text(page, "#replied")}`, (await text(page, "#replied")) === "Lucía Fernández already replied on Fri 4 Dec. You can still set a reminder.");

    await page.click("#add-note");
    await page.fill("#note", "Waiting for the photos");
    check("the note isn't saved on its own before there's a reminder", !(await lastOf(page, "noteSent")));
    await page.click("#choices .item:nth-child(3)");
    const set = await lastOf(page, "setSent");
    check("the reminder is set on this email", set.messageIds.join() === "41" && set.choice.n === 3 && set.choice.u === "d");
    check("...with the note", set.note === "Waiting for the photos");
    check("...and the replies that are already there", set.earlierReplies["41"].join() === "m1@example.com,m2@example.com");
    check("the popup closes", await page.evaluate(() => window.__closed));
    await ctx.close();
  }

  // One email with a reminder
  {
    const reminder = reminderOn({ note: "Waiting for the photos" });
    const { ctx, page } = await open(browser, { emails: [anEmail(41, "Photos for the brochure", { to: [ANNA, SOFIA], reminder })] });
    check(`two people: ${await text(page, "#email-meta")}`, (await text(page, "#email-meta")) === "To Anna Weber <anna.weber@example.com> and 1 more, sent Mon 7 Dec, 17:15");
    check("'Reminder set' with the day", (await text(page, "#armed-label")) === "Reminder set:" && (await text(page, "#armed-when")) === "Mon 14 Dec, 09:00");
    check("its choice is marked", (await pressed(page)) === "false,false,true,false,false");
    check("its note is shown", (await page.inputValue("#note")) === "Waiting for the photos" && (await page.isVisible("#note-field")));
    check("no replies, no line about them", await page.isHidden("#replied"));
    await page.fill("#note", "Photos and the invoice");
    const note = await lastOf(page, "noteSent");
    check("the note is saved as you type", note?.id === "r1" && note.note === "Photos and the invoice");
    await page.click("#clear");
    check("Don't remind me removes it", (await lastOf(page, "clearSent"))?.ids.join() === "r1");
    check("'Reminder set' goes", await page.isHidden("#armed"));
    check("no choice is marked", (await pressed(page)) === "false,false,false,false,false");
    check("the note is emptied", (await page.inputValue("#note")) === "" && (await page.isHidden("#note-field")));
    check("the popup stays open", !(await page.evaluate(() => window.__closed)));
    await ctx.close();
  }

  // A reminder that is due, and an email without recipients
  {
    const reminder = reminderOn({ status: "due", dueAt: local(2026, 12, 8, 9), dueSince: local(2026, 12, 8, 9) });
    const { ctx, page } = await open(browser, { emails: [anEmail(41, "", { to: [], reminder })] });
    check("'Reminder due' with when it became due", (await text(page, "#armed-label")) === "Reminder due:" && (await text(page, "#armed-when")) === "Tue 8 Dec, 09:00");
    check("no subject", (await text(page, "#email-subject")) === "(no subject)");
    check("no recipients", (await text(page, "#email-meta")) === "Sent Mon 7 Dec, 17:15");
    await ctx.close();
  }

  // Several emails, in the window from the right-click
  {
    const { ctx, page } = await open(browser, { emails: SEVERAL, query: "?ids=51,52,53,54&total=4", checks: { 52: { replies: ["m3@example.com"], latest: { ...SOFIA, at: local(2026, 12, 8, 12) } }, 54: REPLIED[41] } });
    const state = await lastOf(page, "emailState");
    check("it asks for the emails you right-clicked", state.messageIds.join() === "51,52,53,54" && !("tabId" in state));
    check("the window has a title", (await page.title()) === "Remind me if no reply");
    check("it says how many", (await text(page, "#emails-count")) === "4 emails");
    check(`the first subjects: ${await texts(page, "#emails-list li")}`, (await texts(page, "#emails-list li")).join("|") === "Invoice 2026-118|Quote request: print run|Offer for the new website|and 1 more");
    check("the single-email line is hidden", await page.isHidden("#email"));
    check(`which have a reminder: ${await text(page, "#armed-label")}`, (await text(page, "#armed-label")) === "2 of these emails have a reminder." && (await text(page, "#armed-when")) === "");
    await page.waitForSelector("#replied:not([hidden])");
    check(`which have replies: ${await text(page, "#replied")}`, (await text(page, "#replied")) === "2 of them already have a reply. You can still set reminders.");
    check("no choice is marked", (await pressed(page)) === "false,false,false,false,false");
    check("the window fits what's in it", (await page.evaluate(() => window.__windowUpdates.length)) > 0);
    const before = await page.evaluate(() => window.__windowHeight);
    await page.click("#opt-pick");
    await page.waitForFunction(h => window.__windowHeight > h, before);
    check("...and grows when Pick date & time opens", (await page.evaluate(() => window.__windowHeight)) > before);

    await page.click("#add-note");
    await page.fill("#note", "Chase them");
    check("typing a note for several emails saves nothing yet", !(await lastOf(page, "noteSent")));
    await page.fill("#note", "");
    await page.click("#choices .item:nth-child(4)");
    const set = await lastOf(page, "setSent");
    check("the reminder is set on all of them", set.messageIds.join() === "51,52,53,54" && set.choice.n === 1 && set.choice.u === "w");
    check("...an empty note leaves the notes they have", !("note" in set));
    check("...with the replies already there", set.earlierReplies["52"].join() === "m3@example.com" && set.earlierReplies["54"].length === 2);
    check("the window closes", await page.evaluate(() => window.__closed));
    await ctx.close();
  }

  // Several emails: a note, Don't remind me, one with a reminder, a capped selection
  {
    let { ctx, page } = await open(browser, { emails: SEVERAL, query: "?ids=51,52,53,54&total=4" });
    await page.click("#add-note");
    await page.fill("#note", "Chase them");
    await page.click("#choices .item:nth-child(1)");
    check("a note for several emails goes to all of them", (await lastOf(page, "setSent")).note === "Chase them");
    await ctx.close();
    ({ ctx, page } = await open(browser, { emails: SEVERAL, query: "?ids=51,52,53,54&total=4" }));
    await page.click("#clear");
    check("Don't remind me removes the reminders these emails have", (await lastOf(page, "clearSent")).ids.join() === "ra,rc");
    check("...and the line goes", await page.isHidden("#armed"));
    await ctx.close();
    const two = [SEVERAL[0], SEVERAL[1]];
    ({ ctx, page } = await open(browser, { emails: two, query: "?ids=51,52&total=150" }));
    check("one of several with a reminder", (await text(page, "#armed-label")) === "One of these emails has a reminder.");
    check(`more than it takes: ${await text(page, "#emails-count")}`, (await text(page, "#emails-count")) === "The first 2 of the 150 emails you selected");
    await ctx.close();
  }

  // Escape closes the window, unless it's closing the calendar
  {
    const { ctx, page } = await open(browser, { emails: SEVERAL, query: "?ids=51,52,53,54&total=4" });
    await page.click("#opt-pick");
    await page.click("#date-button");
    await page.keyboard.press("Escape");
    check("Escape closes the calendar first", (await page.isHidden("#calendar")) && !(await page.evaluate(() => window.__closed)));
    await page.keyboard.press("Escape");
    check("then the window", await page.evaluate(() => window.__closed));
    await ctx.close();
  }

  // Errors
  {
    let { ctx, page } = await open(browser);
    await page.evaluate(() => (window.__setSentReply = { ok: false }));
    await page.click("#choices .item:nth-child(1)");
    check("save failed: told", (await text(page, "#status")) === "Couldn't save the reminder. Please try again.");
    check("save failed: stays open and usable", !(await page.evaluate(() => window.__closed)) && (await page.isEnabled("#choices .item")));
    await page.evaluate(() => (window.__setSentReply = { ok: false, past: true }));
    await page.click("#choices .item:nth-child(1)");
    check("a time that has passed: told", (await text(page, "#status")) === "That time has already passed.");
    await ctx.close();
    ({ ctx, page } = await open(browser, { emails: [] }));
    check("not your email: told", (await text(page, "#status")) === "Drafts and emails waiting to go out can't have reminders.");
    check("not your email: nothing to click", await page.isDisabled("#opt-pick"));
    check("not your email: no check for replies", !(await lastOf(page, "repliedCheck")));
    await ctx.close();
  }

  // An email you received: a reminder about it, ending when you reply unless you untick that.
  {
    const theirs = anEmail(61, "Invoice for the brochure", { kind: "received", from: ANNA, to: [{ name: "Me", email: "me@example.com" }], sentAt: local(2026, 12, 8, 16, 20) });
    let { ctx, page } = await open(browser, { emails: [theirs] });
    check(`received: its heading (${await text(page, "#heading")})`, (await text(page, "#heading")) === "Remind me about this email");
    check(`received: who sent it and when (${await text(page, "#email-meta")})`, (await text(page, "#email-meta")) === "From Anna Weber <anna.weber@example.com>, Tue 8 Dec, 16:20");
    check("received: no check for replies from others", !(await lastOf(page, "repliedCheck")) && (await page.isHidden("#replied")));
    check("received: End the reminder when I reply, ticked as the settings say", (await page.isVisible("#end-on-reply")) && (await page.isChecked("#end-on-reply")));
    check("received: the same choices, counted from now", (await texts(page, "#choices .choice-name")).join("|") === "Tomorrow|In 2 days|In 3 days|In 1 week|In 2 weeks" && (await text(page, "#foot")) === "Counted from now. Working days only, at 09:00.");
    await shot(page, "received-light");
    await page.click("#end-on-reply");
    check("unticking it saves nothing on its own without a reminder", !(await lastOf(page, "setEndOnReply")));
    await page.click("#add-note");
    await page.fill("#note", "Pay by Friday");
    await page.click("#choices .item:nth-child(3)");
    const set = await lastOf(page, "setReceived");
    check(
      `received: choosing sets it, with the note and the box (${JSON.stringify(set)})`,
      set?.messageIds.join() === "61" && set.choice.n === 3 && set.choice.u === "d" && set.note === "Pay by Friday" && set.endOnReply === false && !(await lastOf(page, "setSent"))
    );
    check("…and the popup closes", await page.evaluate(() => window.__closed));
    await ctx.close();

    // Set already, not ending when you reply: the box says so; changing it saves at once.
    const withOne = { ...theirs, reminder: reminderOn({ id: "r7", endOnReply: false, note: "Pay by Friday" }) };
    ({ ctx, page } = await open(browser, { emails: [withOne] }));
    check("set already: Reminder set, with the date", (await page.isVisible("#armed")) && (await text(page, "#armed-when")) === "Mon 14 Dec, 09:00");
    check("…the box as it was set", !(await page.isChecked("#end-on-reply")));
    await page.click("#end-on-reply");
    await page.waitForFunction(() => window.__sent.some(m => m.type === "setEndOnReply"));
    check("ticking it saves at once", (await lastOf(page, "setEndOnReply"))?.id === "r7" && (await lastOf(page, "setEndOnReply")).endOnReply === true);
    await ctx.close();

    // Several, in the window from the right-click.
    const second = anEmail(62, "Contract", { kind: "received", from: SOFIA });
    ({ ctx, page } = await open(browser, { emails: [theirs, second], query: "?ids=61,62&total=2" }));
    check(`several received: the heading (${await text(page, "#heading")})`, (await text(page, "#heading")) === "Remind me about these emails");
    check("…and the window's title", (await page.title()) === "Remind me about these emails");
    check("…the box, ticked", await page.isChecked("#end-on-reply"));
    await page.click("#choices .item:nth-child(4)");
    check("…one choice for both", (await lastOf(page, "setReceived"))?.messageIds.join() === "61,62" && (await lastOf(page, "setReceived")).endOnReply === true);
    await ctx.close();

    // The settings say not to end it when you reply.
    ({ ctx, page } = await open(browser, { emails: [theirs], settings: { ...SETTINGS, endOnReply: false } }));
    check("unticked to start with when the settings say so", !(await page.isChecked("#end-on-reply")));
    await ctx.close();

    // Emails you sent: no such box.
    ({ ctx, page } = await open(browser));
    check("an email you sent: no End the reminder when I reply", await page.isHidden("#end-on-reply-field"));
    await ctx.close();
  }

  await browser.close();
  console.log(`all ${n} checks passed (screenshots in ${SHOTS})`);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
