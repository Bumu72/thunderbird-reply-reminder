// The Remind popup, in a browser with a fake Thunderbird.
process.env.TZ = "Europe/Berlin";
const { chromium } = require("playwright");
const assert = require("assert");
const path = require("path");
const { ADDON, SHOTS, fakeMessenger } = require("./popup-fake");
const { TEST_SETTINGS } = require("./fake-thunderbird");
const S = require(path.join(ADDON, "shared", "settings.js"));

const URL = "file://" + path.join(ADDON, "compose", "popup.html");
const NOW = new Date(2026, 11, 9, 10, 0); // Wednesday 9 Dec 2026, 10:00
const local = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const SETTINGS = S.normalize({ ...TEST_SETTINGS, dateFormat: "d-mon", timeFormat: "24h" });

let n = 0;
const check = (name, cond) => {
  assert.ok(cond, name);
  n++;
};

async function open(browser, { pending = null, settings = SETTINGS, scheme = "light", tab, followUpOf = null, startsAt = null } = {}) {
  const ctx = await browser.newContext({
    colorScheme: scheme,
    viewport: { width: 312, height: 600 },
    locale: "en-GB",
    timezoneId: "Europe/Berlin",
  });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(NOW);
  const handler = `message => {
    if (message.type === "composeState") return ${JSON.stringify({ pending, settings, followUpOf, startsAt })};
    if (message.type === "setChoice") return window.__setChoiceReply || { ok: true };
    return { ok: true };
  }`;
  await page.addInitScript(fakeMessenger({ handler, tab }));
  await page.goto(URL);
  await page.waitForSelector("#choices .item");
  return { ctx, page };
}

const sent = page => page.evaluate(() => window.__sent);
const lastOf = async (page, type) => (await sent(page)).filter(m => m.type === type).pop();
const texts = (page, selector) => page.$$eval(selector, els => els.map(el => el.textContent.trim()));
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });

(async () => {
  const browser = await chromium.launch();

  // Screenshots for a look (not checked automatically)
  for (const scheme of ["light", "dark"]) {
    let { ctx, page } = await open(browser, { scheme });
    await shot(page, `remind-${scheme}`);
    await page.click("#opt-pick");
    await page.click("#date-button");
    await shot(page, `remind-${scheme}-calendar`);
    await ctx.close();
    ({ ctx, page } = await open(browser, { scheme, pending: { choice: { n: 3, u: "d" }, note: "Waiting for Anna to confirm the offer" } }));
    await shot(page, `remind-${scheme}-set`);
    await ctx.close();
  }

  // Nothing set yet: the choices with their dates
  {
    const { ctx, page } = await open(browser);
    check("five choices", (await page.$$("#choices .item")).length === 5);
    const names = await texts(page, "#choices .choice-name");
    check(`names ${names}`, names.join("|") === "Tomorrow|In 2 days|In 3 days|In 1 week|In 2 weeks");
    const dates = await texts(page, "#choices .item-date");
    check(`dates ${dates}`, dates.join("|") === "Thu 10 Dec|Fri 11 Dec|Mon 14 Dec|Wed 16 Dec|Wed 23 Dec");
    const tiles = await texts(page, "#choices .tile-num");
    check(`tiles ${tiles}`, tiles.join() === "10,11,14,16,23");
    check("times", (await texts(page, "#choices .item-time")).every(t => t === "09:00"));
    check("screen reader label", (await page.getAttribute("#choices .item:nth-child(3)", "aria-label")) === "In 3 days, Mon 14 Dec, 09:00");
    check("none selected", (await page.$$eval("#choices .item", els => els.map(e => e.getAttribute("aria-pressed")))).every(v => v === "false"));
    check("no 'Reminder set'", await page.isHidden("#armed"));
    check("note closed", (await page.isHidden("#note-field")) && (await page.isVisible("#add-note")));
    check(`foot ${await page.textContent("#foot")}`, (await page.textContent("#foot")) === "Counted from when the email goes out. Working days only, at 09:00.");
    check("heading", (await page.textContent("#heading")) === "Remind me if nobody has replied by");

    // A note first, then a choice: both are saved, and the popup closes.
    await page.click("#add-note");
    check("note opens", await page.isVisible("#note-field"));
    check("placeholder", (await page.getAttribute("#note", "placeholder")) === "What are you waiting for?");
    await page.fill("#note", "Waiting for Anna");
    const note = await lastOf(page, "setNote");
    check("note saved while typing", note?.note === "Waiting for Anna" && note.tabId === 7);
    await page.click("#choices .item:nth-child(3)");
    const set = await lastOf(page, "setChoice");
    check("choice sent", set.tabId === 7 && set.choice.n === 3 && set.choice.u === "d" && set.note === "Waiting for Anna");
    check("popup closes", await page.evaluate(() => window.__closed));
    await ctx.close();
  }

  // A reminder already set
  {
    const { ctx, page } = await open(browser, { pending: { choice: { n: 3, u: "d" }, note: "Waiting for Anna to confirm the offer" } });
    check("'Reminder set' shown", await page.isVisible("#armed"));
    check(`'Reminder set' text: ${await page.textContent("#armed-when")}`, (await page.textContent("#armed-when")) === "Mon 14 Dec, 09:00");
    const pressed = await page.$$eval("#choices .item", els => els.map(e => e.getAttribute("aria-pressed")));
    check(`selected row ${pressed}`, pressed.join() === "false,false,true,false,false");
    check("note shown", (await page.isVisible("#note-field")) && (await page.inputValue("#note")) === "Waiting for Anna to confirm the offer");
    await page.click("#clear");
    check("clear sent", (await lastOf(page, "clearChoice"))?.tabId === 7);
    check("'Reminder set' gone", await page.isHidden("#armed"));
    check("nothing selected", (await page.$$eval("#choices .item", els => els.map(e => e.getAttribute("aria-pressed")))).every(v => v === "false"));
    check("note emptied and closed", (await page.inputValue("#note")) === "" && (await page.isHidden("#note-field")));
    check("popup stays open", !(await page.evaluate(() => window.__closed)));
    await ctx.close();
  }

  // Pick date & time
  {
    const { ctx, page } = await open(browser);
    check("picker closed", await page.isHidden("#picker"));
    await page.click("#opt-pick");
    check("picker opens", (await page.isVisible("#picker")) && (await page.getAttribute("#opt-pick", "aria-expanded")) === "true");
    check(`starts tomorrow 09:00: ${await page.textContent("#date-text")} ${await page.inputValue("#time-input")}`,
      (await page.textContent("#date-text")) === "Thu 10 Dec" && (await page.inputValue("#time-input")) === "09:00");
    check(`hint ${await page.textContent("#pick-hint")}`, (await page.textContent("#pick-hint")) === "Reminds you Thu 10 Dec, 09:00 if nobody has replied.");
    await page.click("#date-button");
    check("calendar opens", await page.isVisible("#calendar"));
    check("past days disabled", await page.isDisabled('[data-date="2026-12-08"]'));
    await page.click('[data-date="2026-12-17"]');
    check("calendar closes", await page.isHidden("#calendar"));
    check("date picked", (await page.textContent("#date-text")) === "Thu 17 Dec");
    await page.fill("#time-input", "2:30 pm");
    await page.press("#time-input", "Enter");
    check(`typed time applied: ${await page.inputValue("#time-input")}`, (await page.inputValue("#time-input")) === "14:30");
    check("hint follows", (await page.textContent("#pick-hint")) === "Reminds you Thu 17 Dec, 14:30 if nobody has replied.");
    await page.click("#pick-submit");
    const set = await lastOf(page, "setChoice");
    check("picked time sent", set.choice.at === local(2026, 12, 17, 14, 30));
    check("popup closes", await page.evaluate(() => window.__closed));
    await ctx.close();
  }

  // Pick date & time: a time that has passed, and one that isn't a time
  {
    const { ctx, page } = await open(browser);
    await page.click("#opt-pick");
    await page.click("#date-button");
    await page.click('[data-date="2026-12-09"]');
    await page.fill("#time-input", "8:00");
    await page.press("#time-input", "Enter");
    check(`past: ${await page.textContent("#pick-hint")}`, (await page.textContent("#pick-hint")) === "That time has already passed.");
    await page.click("#pick-submit");
    check("past: nothing sent", !(await lastOf(page, "setChoice")));
    await page.fill("#time-input", "25:99");
    await page.click("#pick-submit");
    check(`not a time: ${await page.textContent("#pick-hint")}`, (await page.textContent("#pick-hint")) === "Type a time like 14:30 or 2:30 pm.");
    check("not a time: marked", (await page.getAttribute("#time-input", "aria-invalid")) === "true");
    check("not a time: nothing sent", !(await lastOf(page, "setChoice")));
    // Time list
    await page.fill("#time-input", "9:00");
    await page.press("#time-input", "Enter");
    await page.click("#time-input");
    check("time list opens", await page.isVisible("#time-list"));
    await page.click('#time-list li:has-text("16:45")');
    check("time from the list", (await page.inputValue("#time-input")) === "16:45" && (await page.isHidden("#time-list")));
    check("today 16:45 is fine", (await page.textContent("#pick-hint")) === "Reminds you Wed 9 Dec, 16:45 if nobody has replied.");
    await ctx.close();
  }

  // A picked reminder already set: the picker starts there
  {
    const at = local(2026, 12, 17, 14, 30);
    const { ctx, page } = await open(browser, { pending: { choice: { at }, note: "" } });
    check("'Reminder set' for a picked time", (await page.textContent("#armed-when")) === "Thu 17 Dec, 14:30");
    check("Pick date & time marked", (await page.getAttribute("#opt-pick", "aria-pressed")) === "true");
    check("note closed when empty", await page.isHidden("#note-field"));
    await page.click("#opt-pick");
    check("picker starts at the picked time", (await page.textContent("#date-text")) === "Thu 17 Dec" && (await page.inputValue("#time-input")) === "14:30");
    await ctx.close();
  }

  // Other settings: every day counts, another time, test mode, other formats
  {
    let { ctx, page } = await open(browser, { settings: S.normalize({ ...TEST_SETTINGS, workingDaysOnly: false, time: "17:30", dateFormat: "mon-d", timeFormat: "12h" }) });
    const dates = await texts(page, "#choices .item-date");
    check(`every day counts: ${dates}`, dates.join("|") === "Thu, Dec 10|Fri, Dec 11|Sat, Dec 12|Wed, Dec 16|Wed, Dec 23");
    check("12-hour times", (await texts(page, "#choices .item-time")).every(t => /^5:30\sPM$/.test(t)));
    check(`foot ${await page.textContent("#foot")}`, /^Counted from when the email goes out, at 5:30\sPM\.$/.test(await page.textContent("#foot")));
    await ctx.close();
    ({ ctx, page } = await open(browser, { settings: S.normalize({ ...TEST_SETTINGS, testMode: true, dateFormat: "d-mon", timeFormat: "24h" }) }));
    check("test mode foot", (await page.textContent("#foot")) === "Test mode: each day counts as one minute.");
    const times = await texts(page, "#choices .item-time");
    check(`test mode times ${times}`, times.join() === "10:01,10:02,10:03,10:07,10:14");
    await ctx.close();
    // At the time the email goes out: not known yet, so the popup says so.
    ({ ctx, page } = await open(browser, { settings: S.normalize({ ...TEST_SETTINGS, timeMode: "same", dateFormat: "d-mon", timeFormat: "24h" }) }));
    check(`same time: ${await page.textContent("#foot")}`, (await page.textContent("#foot")) === "Counted from when the email goes out. Working days only, at that time of day.");
    const kept = await texts(page, "#choices .item-time");
    check(`…each choice at this time of day, as if it went out now: ${kept}`, kept.join() === "10:00,10:00,10:00,10:00,10:00");
    await ctx.close();
    // A scheduled email: its send time is known.
    const sendAt = local(2026, 12, 11, 7, 45);
    const later = { id: "s2", messageIds: ["s2@example.com"], sendAt, sender: "server" };
    ({ ctx, page } = await open(browser, { startsAt: sendAt, pending: { choice: null, note: "", schedule: later }, settings: S.normalize({ ...TEST_SETTINGS, timeMode: "same", dateFormat: "d-mon", timeFormat: "24h" }) }));
    check(`same time, scheduled: ${await page.textContent("#foot")}`, (await page.textContent("#foot")) === "Counted from when the email goes out: Fri 11 Dec, 07:45. Working days only, at 07:45.");
    check("…its choices at 07:45", (await texts(page, "#choices .item-time")).every(t => t === "07:45"));
    await ctx.close();
  }

  // A follow-up: says which email it follows, and what happens to its reminder.
  {
    const earlier = { subject: "Photos for the brochure", sentAt: local(2026, 12, 7, 11, 20) };
    let { ctx, page } = await open(browser, { followUpOf: earlier, pending: { choice: { n: 3, u: "d" }, note: "", followUpOf: "r1" } });
    check(
      `follow-up with a reminder: ${await page.textContent("#follow-note")}`,
      (await page.isVisible("#follow-note")) &&
        (await page.textContent("#follow-note")) === "Follow-up to “Photos for the brochure”, sent Mon 7 Dec. When you send it, the reminder moves to this email."
    );
    check(
      "…above the reminder it will get",
      await page.evaluate(() => document.getElementById("follow-note").getBoundingClientRect().bottom <= document.getElementById("armed").getBoundingClientRect().top)
    );
    await shot(page, "remind-follow-up");
    await ctx.close();
    ({ ctx, page } = await open(browser, { followUpOf: { subject: "", sentAt: local(2026, 12, 7, 11, 20) }, pending: { choice: null, note: "", followUpOf: "r1" } }));
    check(
      `follow-up without one: ${await page.textContent("#follow-note")}`,
      (await page.textContent("#follow-note")) === "Follow-up to “(no subject)”, sent Mon 7 Dec. When you send it, that email's reminder ends."
    );
    await ctx.close();
    ({ ctx, page } = await open(browser, { pending: { choice: { n: 3, u: "d" }, note: "" } }));
    check("not a follow-up: no such line", await page.isHidden("#follow-note"));
    await ctx.close();
  }

  // A scheduled email (Schedule Send): counted from when it goes out.
  {
    const startsAt = local(2026, 12, 11, 8); // Friday 8:00
    const schedule = { id: "s1", messageIds: ["s1@example.com"], sendAt: startsAt, sender: "server" };
    let { ctx, page } = await open(browser, { startsAt, pending: { choice: { n: 3, u: "d" }, note: "", schedule } });
    const names = await texts(page, "#choices .choice-name");
    check(`scheduled: names ${names}`, names.join("|") === "In 1 day|In 2 days|In 3 days|In 1 week|In 2 weeks");
    const dates = await texts(page, "#choices .item-date");
    check(`scheduled: dates from Friday ${dates}`, dates.join("|") === "Mon 14 Dec|Tue 15 Dec|Wed 16 Dec|Fri 18 Dec|Fri 25 Dec");
    check(`scheduled: foot ${await page.textContent("#foot")}`, (await page.textContent("#foot")) === "Counted from when the email goes out: Fri 11 Dec, 08:00. Working days only, at 09:00.");
    check(`scheduled: 'Reminder set' ${await page.textContent("#armed-when")}`, (await page.textContent("#armed-when")) === "Wed 16 Dec, 09:00");
    await shot(page, "remind-scheduled");
    await page.click("#opt-pick");
    check(
      `scheduled: the picker starts the day after it goes out (${await page.textContent("#date-text")})`,
      (await page.textContent("#date-text")) === "Sat 12 Dec" && (await page.inputValue("#time-input")) === "09:00"
    );
    await page.click("#date-button");
    await page.click('[data-date="2026-12-11"]');
    await page.fill("#time-input", "7:30");
    await page.press("#time-input", "Enter");
    check(`scheduled: a time before it goes out (${await page.textContent("#pick-hint")})`, (await page.textContent("#pick-hint")) === "Pick a time after the email goes out, Fri 11 Dec, 08:00.");
    await page.click("#pick-submit");
    check("…isn't sent", !(await lastOf(page, "setChoice")));
    await page.fill("#time-input", "15:00");
    await page.press("#time-input", "Enter");
    check("…but one after it is fine", (await page.textContent("#pick-hint")) === "Reminds you Fri 11 Dec, 15:00 if nobody has replied.");
    await page.evaluate(at => (window.__setChoiceReply = { ok: false, beforeSend: at }), startsAt);
    await page.click("#pick-submit");
    check(`refused by the add-on all the same: told (${await page.textContent("#status")})`, (await page.textContent("#status")) === "Pick a time after the email goes out, Fri 11 Dec, 08:00.");
    await ctx.close();
    ({ ctx, page } = await open(browser, { startsAt: NOW.getTime() - 60 * 1000, pending: null }));
    check("its time has passed: counted from now, as usual", (await texts(page, "#choices .choice-name"))[0] === "Tomorrow" && (await page.textContent("#foot")) === "Counted from when the email goes out. Working days only, at 09:00.");
    await ctx.close();
  }

  // Errors
  {
    let { ctx, page } = await open(browser);
    await page.evaluate(() => (window.__setChoiceReply = { ok: false }));
    await page.click("#choices .item:nth-child(1)");
    check("save failed: told", (await page.textContent("#status")) === "Couldn't save the reminder. Please try again.");
    check("save failed: stays open and usable", !(await page.evaluate(() => window.__closed)) && !(await page.isDisabled("#choices .item")));
    await ctx.close();
    ctx = await browser.newContext();
    page = await ctx.newPage();
    await page.addInitScript(fakeMessenger({ handler: "() => ({})", tab: { id: 3, type: "mail" } }));
    await page.goto(URL);
    await page.waitForSelector("#status:not([hidden])");
    check("not a compose window: told", (await page.textContent("#status")) === "Open this from an email you're writing.");
    check("not a compose window: disabled", await page.isDisabled("#opt-pick"));
    await ctx.close();
  }

  await browser.close();
  console.log(`all ${n} checks passed (screenshots in ${SHOTS})`);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
