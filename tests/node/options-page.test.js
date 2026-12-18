// The settings page, in a browser with a fake Thunderbird.
process.env.TZ = "Europe/Berlin";
const { chromium } = require("playwright");
const assert = require("assert");
const path = require("path");
const { ADDON, SHOTS, fakeMessenger } = require("./popup-fake");
const { TEST_SETTINGS } = require("./fake-thunderbird");
// Saved settings with five choices, 09:00 and a year of history (the defaults before 0.5.2).
const FIVE = () => S.normalize({ ...TEST_SETTINGS });
const S = require(path.join(ADDON, "shared", "settings.js"));

const URL = "file://" + path.join(ADDON, "options", "options.html");
const NOW = new Date(2026, 11, 9, 10, 0); // Wednesday 9 Dec 2026, 10:00

let n = 0;
const check = (name, cond) => {
  assert.ok(cond, name);
  n++;
};

/**
 * Opens the settings with `stored` as the saved settings (none: the
 * defaults). `where` is the page's ?in= ("window", "tab", or "" inside Add-ons
 * and Themes); `older` is how many history reminders the background counts as
 * older than a shorter history.
 */
async function open(browser, { stored, scheme = "light", width = 760, height = 900, where = "", older = 0, tab = { id: 55, type: "content" }, scheduleSend = null } = {}) {
  const ctx = await browser.newContext({ colorScheme: scheme, viewport: { width, height }, locale: "en-GB", timezoneId: "Europe/Berlin" });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(NOW);
  const handler = `message => {
    if (message.type === "historyOlderThan") return { count: window.__older ?? ${older} };
    if (message.type === "scheduleSend") return ${JSON.stringify(scheduleSend ?? { connected: false, version: null })};
    return { ok: true };
  }`;
  await page.addInitScript(fakeMessenger({ handler, tab, local: stored ? { settings: stored } : {} }));
  await page.goto(where ? `${URL}?in=${where}` : URL);
  await page.waitForSelector("#choice-list .choice-row");
  return { ctx, page };
}

const texts = (page, selector) => page.$$eval(selector, els => els.map(el => el.textContent.trim()));
const sent = page => page.evaluate(() => window.__sent);
const saved = page => page.evaluate(() => window.__local.settings);
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const switchOn = (page, id) => page.isChecked(`#${id}`);
const choiceRow = i => `#choice-list .choice-row:nth-child(${i})`;
const values = page => page.$$eval("#choice-list .choice-row", rows => rows.map(r => `${r.querySelector(".choice-n").value}${r.querySelector(".choice-u").value}`));
const savedChoices = async page => ((await saved(page))?.choices ?? []).map(c => `${c.n}${c.u}`);
const settle = page => page.waitForTimeout(30);

(async () => {
  const browser = await chromium.launch();

  {
    // Nothing saved yet: the defaults.
    const { ctx, page } = await open(browser);
    check(`title: ${await page.title()}`, (await page.title()) === "Email Reminder settings");
    check(`heading: ${await page.textContent("h1")}`, (await page.textContent("h1")) === "Email Reminder settings");
    check(
      `sections: ${await texts(page, ".card h2, .card summary")}`,
      (await texts(page, ".card h2, .card summary")).join("|") === "Where reminders show|New emails|Choices in the popup|Timing|Replies|History|Setup|For testing"
    );
    const on = {};
    for (const id of ["badge", "tagNoReply", "tagWaiting", "notify", "remindByDefault", "workingDaysOnly", "bounceDue", "endOnReply", "testMode"]) {
      on[id] = await switchOn(page, id);
    }
    check(
      `switches as the defaults (${JSON.stringify(on)})`,
      JSON.stringify(on) ===
        JSON.stringify({ badge: true, tagNoReply: true, tagWaiting: true, notify: false, remindByDefault: false, workingDaysOnly: true, bounceDue: true, endOnReply: true, testMode: false })
    );
    check("the button opens the popup", await page.isChecked('input[name="clickOpens"][value="popup"]'));
    await page.waitForFunction(() => document.getElementById("schedule-send-state").textContent !== "Checking…");
    check(`Schedule Send not there: ${await page.textContent("#schedule-send-state")}`, (await page.textContent("#schedule-send-state")) === "Not connected");
    check(
      "…says what that means",
      (await page.textContent("#schedule-send-desc")).startsWith("Only matters if you schedule emails with Schedule Send. With version 1.8 or newer,")
    );
    check("…asked the add-on", (await sent(page)).some(m => m.type === "scheduleSend"));
    check("the list opens in a window", await page.isChecked('input[name="listOpensIn"][value="window"]'));
    check(`choices: ${await values(page)}`, (await values(page)).join() === "3d,1w,2w");
    check(
      `…as the popup names them: ${await texts(page, ".choice-preview")}`,
      (await texts(page, ".choice-preview")).join("|") === "Shown as “In 3 days”|Shown as “In 1 week”|Shown as “In 2 weeks”"
    );
    check(`the limit: ${await page.textContent("#choices-sub")}`, (await page.textContent("#choices-sub")).startsWith("Up to 6, shown from the soonest."));
    check(
      `new emails start with: ${await texts(page, "#default-choice option")}`,
      (await texts(page, "#default-choice option")).join("|") === "In 3 days|In 1 week|In 2 weeks" && (await page.inputValue("#default-choice")) === "3d"
    );
    check("time 08:00", (await page.inputValue("#time")) === "08:00");
    check("history forever", (await page.inputValue("#history")) === "0");
    check("For testing starts closed", !(await page.$eval("details.testing", d => d.open)));
    check("nothing saved just by opening", (await saved(page)) === undefined && (await page.textContent("#saved")) === "");
    check(
      "the privacy line",
      (await page.textContent(".lead")) === "Everything stays in Thunderbird on this computer. Nothing is added to the emails you send."
    );
    check(
      "the folder setting, spelled out",
      (await page.textContent(".card:has(#h-setup) .row-desc")).includes("mail.check_all_imap_folders_for_new")
    );
    // Every control has a name a screen reader can read.
    const unnamed = await page.$$eval("input, select, button", els =>
      els
        .filter(el => el.offsetParent !== null || el.closest("details"))
        .filter(el => {
          const label = el.getAttribute("aria-label") || (el.id && document.querySelector(`label[for="${el.id}"]`)?.textContent.trim()) || el.closest("label")?.textContent.trim() || el.textContent.trim();
          return !label;
        })
        .map(el => el.outerHTML.slice(0, 80))
    );
    check(`every control is labelled (${unnamed.join(" ; ")})`, unnamed.length === 0);
    check("switches are switches", (await page.$$eval("input.switch", els => els.every(el => el.getAttribute("role") === "switch"))) === true);
    const badge = await page.evaluate(() => {
      const el = document.getElementById("badge");
      return {
        name: document.querySelector('label[for="badge"]').textContent,
        description: el.getAttribute("aria-describedby").split(" ").map(id => document.getElementById(id).textContent).join(" "),
      };
    });
    check(
      `a switch's name is short, its description separate (${JSON.stringify(badge)})`,
      badge.name === "Count on the Reminders button" && badge.description === "The Reminders button in the main toolbar shows how many reminders are due."
    );
    check(
      "every setting with a description points to it",
      await page.$$eval(".row .row-desc[id]", descs => descs.every(d => document.querySelector(`[aria-describedby~="${d.id}"]`)))
    );
    await page.waitForFunction(() => document.body.classList.contains("ready"));
    check(
      "they don't slide into place when the page opens, only when clicked",
      await page.evaluate(() => {
        const el = document.getElementById("badge");
        return el.getAnimations().length === 0 && getComputedStyle(el).transitionDuration !== "0s";
      })
    );
    await shot(page, "settings-light");
    await ctx.close();
  }

  {
    // Switches and the radio buttons save at once, and say so.
    const { ctx, page } = await open(browser);
    await page.click("#notify");
    await settle(page);
    check("Show a notification: saved", (await saved(page))?.notify === true);
    check(`…and said (${await page.textContent("#saved")})`, (await page.textContent("#saved")) === "Saved");
    check("the rest kept their defaults", JSON.stringify(await saved(page)) === JSON.stringify(S.normalize({ notify: true })));
    await page.click("#badge");
    await page.click("#tagWaiting");
    await page.click("#remindByDefault");
    await settle(page);
    const s = await saved(page);
    check("three more switches", s.badge === false && s.tagWaiting === false && s.remindByDefault === true && s.notify === true);
    await page.click("label:has(input[name='clickOpens'][value='list'])");
    await page.click("label:has(input[name='listOpensIn'][value='tab'])");
    await settle(page);
    check("the button opens the list; pages open in a tab", (await saved(page)).clickOpens === "list" && (await saved(page)).listOpensIn === "tab");
    await page.click("details.testing summary");
    await page.click("#testMode");
    await settle(page);
    check("test mode, inside For testing", (await saved(page)).testMode === true);
    await page.waitForTimeout(2600);
    check("Saved fades out after a moment", (await page.textContent("#saved")) === "");
    await ctx.close();
  }

  {
    // Saved settings are shown as saved.
    const stored = S.normalize({
      notify: true,
      badge: false,
      clickOpens: "list",
      listOpensIn: "tab",
      choices: [{ n: 2, u: "d" }, { n: 5, u: "d" }, { n: 3, u: "w" }],
      defaultChoice: { n: 5, u: "d" },
      time: "08:30",
      historyDays: 90,
      remindByDefault: true,
    });
    const { ctx, page } = await open(browser, { stored });
    check("switches as saved", (await switchOn(page, "notify")) && !(await switchOn(page, "badge")) && (await switchOn(page, "remindByDefault")));
    check("radios as saved", (await page.isChecked('input[name="clickOpens"][value="list"]')) && (await page.isChecked('input[name="listOpensIn"][value="tab"]')));
    check(`choices as saved: ${await values(page)}`, (await values(page)).join() === "2d,5d,3w");
    check("starts with In 5 days", (await page.inputValue("#default-choice")) === "5d");
    check("time and history as saved", (await page.inputValue("#time")) === "08:30" && (await page.inputValue("#history")) === "90");
    await ctx.close();
  }

  {
    // The choices: typing saves a valid list; a bad one says why and waits.
    const { ctx, page } = await open(browser, { stored: FIVE() });
    await page.fill(`${choiceRow(2)} .choice-n`, "4");
    await settle(page);
    check(`In 2 days → In 4 days: ${await savedChoices(page)}`, (await savedChoices(page)).join() === "1d,3d,4d,1w,2w");
    check("its preview follows", (await page.textContent(`${choiceRow(2)} .choice-preview`)) === "Shown as “In 4 days”");
    check("the rows stay where they are while you type", (await values(page)).join() === "1d,4d,3d,1w,2w");
    await page.fill(`${choiceRow(2)} .choice-n`, "3");
    await settle(page);
    check(`twice: ${await page.textContent("#choices-error")}`, (await page.isVisible("#choices-error")) && (await page.textContent("#choices-error")) === "“In 3 days” is already a choice.");
    check(
      "…the field is marked and points to why",
      (await page.getAttribute(`${choiceRow(2)} .choice-n`, "aria-invalid")) === "true" && (await page.getAttribute(`${choiceRow(2)} .choice-n`, "aria-describedby")) === "choices-error"
    );
    check("…and nothing is saved", (await savedChoices(page)).join() === "1d,3d,4d,1w,2w");
    await shot(page, "settings-choice-twice");
    await page.fill(`${choiceRow(2)} .choice-n`, "");
    await settle(page);
    check(`empty: ${await page.textContent("#choices-error")}`, (await page.textContent("#choices-error")) === "Use a number from 1 to 99." && (await page.textContent(`${choiceRow(2)} .choice-preview`)) === "");
    await page.fill(`${choiceRow(2)} .choice-n`, "0");
    await settle(page);
    check("0: the same", (await page.textContent("#choices-error")) === "Use a number from 1 to 99.");
    await page.fill(`${choiceRow(2)} .choice-n`, "10");
    await settle(page);
    check(
      `fixed: the message goes, it saves (${await savedChoices(page)})`,
      (await page.isHidden("#choices-error")) && !(await page.getAttribute(`${choiceRow(2)} .choice-n`, "aria-invalid")) && (await savedChoices(page)).join() === "1d,3d,1w,10d,2w"
    );
    await page.selectOption(`${choiceRow(2)} .choice-u`, "w");
    await settle(page);
    check(`10 days → 10 weeks: ${await savedChoices(page)}`, (await savedChoices(page)).join() === "1d,3d,1w,2w,10w" && (await page.textContent(`${choiceRow(2)} .choice-preview`)) === "Shown as “In 10 weeks”");
    await ctx.close();
  }

  {
    // Adding and removing choices.
    const { ctx, page } = await open(browser, { stored: FIVE() });
    await page.click("#add-choice");
    await settle(page);
    check(`a sixth choice, the next free day: ${await values(page)}`, (await values(page)).join() === "1d,2d,3d,1w,2w,4d");
    check("…saved", (await savedChoices(page)).join() === "1d,2d,3d,4d,1w,2w");
    check("…its number is ready to change", await page.evaluate(() => document.activeElement === document.querySelector("#choice-list .choice-row:nth-child(6) .choice-n")));
    check("six is the most: Add is off", await page.isDisabled("#add-choice"));
    check("…and the new emails' choice offers it", (await texts(page, "#default-choice option")).includes("In 4 days"));
    check(`remove buttons say which (${await page.getAttribute(`${choiceRow(3)} .choice-remove`, "aria-label")})`, (await page.getAttribute(`${choiceRow(3)} .choice-remove`, "aria-label")) === "Remove choice 3");
    await page.click(`${choiceRow(3)} .choice-remove`);
    await settle(page);
    check(`In 3 days removed: ${await values(page)}`, (await values(page)).join() === "1d,2d,1w,2w,4d" && (await savedChoices(page)).join() === "1d,2d,4d,1w,2w");
    check("Add is back", await page.isEnabled("#add-choice"));
    check(
      `new emails started with In 3 days, now gone: they start with ${await page.inputValue("#default-choice")}`,
      (await page.inputValue("#default-choice")) === "1d" && JSON.stringify((await saved(page)).defaultChoice) === JSON.stringify({ n: 1, u: "d" })
    );
    check("the focus stays in the list", await page.evaluate(() => document.activeElement.classList.contains("choice-n")));
    for (let i = 0; i < 4; i++) {
      await page.click(`${choiceRow(1)} .choice-remove`);
    }
    await settle(page);
    check(`down to one: ${await values(page)}`, (await values(page)).join() === "4d" && (await savedChoices(page)).join() === "4d");
    check("the last one can't be removed", await page.isDisabled(`${choiceRow(1)} .choice-remove`));
    await page.click("#add-choice");
    await settle(page);
    check(`then Add offers 5 days: ${await values(page)}`, (await values(page)).join() === "4d,5d");
    await ctx.close();
  }

  {
    // Which choice new emails start with.
    const { ctx, page } = await open(browser, { stored: FIVE() });
    await page.selectOption("#default-choice", "1w");
    await settle(page);
    check("In 1 week: saved", JSON.stringify((await saved(page)).defaultChoice) === JSON.stringify({ n: 1, u: "w" }));
    await page.fill(`${choiceRow(4)} .choice-n`, "3");
    await settle(page);
    check(
      `the week changes to 3 weeks: new emails start with ${await page.inputValue("#default-choice")}`,
      (await page.inputValue("#default-choice")) === "3d" && JSON.stringify((await saved(page)).defaultChoice) === JSON.stringify({ n: 3, u: "d" })
    );
    await ctx.close();
  }

  {
    // Time of day.
    const { ctx, page } = await open(browser, { stored: FIVE() });
    await page.fill("#time", "08:30");
    await page.dispatchEvent("#time", "change");
    await settle(page);
    check("08:30: saved", (await saved(page)).time === "08:30");
    await page.$eval("#time", el => {
      el.value = "";
      el.dispatchEvent(new Event("change"));
    });
    await settle(page);
    check(`no time: ${await page.textContent("#time-error")}`, (await page.isVisible("#time-error")) && (await page.textContent("#time-error")) === "Type a time like 09:00.");
    check("…marked, and still 08:30", (await page.getAttribute("#time", "aria-invalid")) === "true" && (await saved(page)).time === "08:30");
    check("…and the message is read with the field", (await page.getAttribute("#time", "aria-describedby")) === "time-desc time-error");
    await page.fill("#time", "07:45");
    await page.dispatchEvent("#time", "change");
    await settle(page);
    check(
      "a time again: the message goes",
      (await page.isHidden("#time-error")) && !(await page.getAttribute("#time", "aria-invalid")) && (await page.getAttribute("#time", "aria-describedby")) === "time-desc" && (await saved(page)).time === "07:45"
    );
    await ctx.close();
  }

  {
    // How automatic replies are recognised: behind the (i) after the fact.
    const { ctx, page } = await open(browser);
    check(
      `the fact: ${await page.textContent(".facts li:nth-child(3) > span")}`,
      (await page.textContent(".facts li:nth-child(3) > span")) === "Out-of-office and other automatic replies, read receipts and delivery reports don't count."
    );
    check("its details start closed", (await page.isHidden("#auto-info")) && (await page.getAttribute("#auto-info-toggle", "aria-expanded")) === "false");
    check("the (i) is named", (await page.getAttribute("#auto-info-toggle", "aria-label")) === "How automatic replies are recognised");
    await page.click("#auto-info-toggle");
    check("a click opens them", (await page.isVisible("#auto-info")) && (await page.getAttribute("#auto-info-toggle", "aria-expanded")) === "true");
    const languages = await page.textContent("#auto-languages");
    check(
      `every language, by name, sorted (${languages})`,
      languages ===
        "By their subject, such as “Automatic reply” or “Out of office”, in 39 languages: Albanian, Basque, Belarusian, Bosnian, Bulgarian, Catalan, Croatian, Czech, Danish, Dutch, English, Estonian, Finnish, French, Galician, German, Greek, Hungarian, Icelandic, Irish, Italian, Latvian, Lithuanian, Luxembourgish, Macedonian, Maltese, Norwegian, Polish, Portuguese, Romanian, Russian, Serbian, Slovak, Slovenian, Spanish, Swedish, Turkish, Ukrainian and Welsh."
    );
    check(
      "…and the rest of it",
      (await page.textContent("#auto-info li:first-child")).startsWith("By the mark mail programs put on them") && (await page.textContent("#auto-info > p:last-child")).includes("auto-reply ignored")
    );
    await page.locator(".card:has(#h-replies)").screenshot({ path: `${SHOTS}/settings-auto-info.png` });
    await page.click("#auto-info-toggle");
    check("another click closes them", await page.isHidden("#auto-info"));
    await ctx.close();
  }

  {
    // Time of day: at a set time, or at the time the email went out.
    const { ctx, page } = await open(browser);
    check("at a set time by default", (await page.isChecked('input[name="timeMode"][value="set"]')) && (await page.isEnabled("#time")));
    check(
      `the other choice, with an example: ${await page.textContent("#time-same-desc")}`,
      (await page.textContent("#time-same-desc")) === "An email sent at 15:32 is due at 15:32. On an email you'd already sent, and for Snooze: the time you set it."
    );
    await page.click("label:has(input[name='timeMode'][value='same'])");
    await settle(page);
    check("at the time it went out: saved, the set time greyed out", (await saved(page))?.timeMode === "same" && (await page.isDisabled("#time")));
    await shot(page, "settings-time-same");
    await page.click("label:has(input[name='timeMode'][value='set'])");
    await settle(page);
    check("back to a set time", (await saved(page)).timeMode === "set" && (await page.isEnabled("#time")));
    await ctx.close();
  }

  {
    // A shorter history asks first when it would delete reminders.
    const { ctx, page } = await open(browser, { older: 3 });
    await page.selectOption("#history", "30");
    await page.waitForSelector("#history-confirm:not([hidden])");
    check(`asks: ${await page.textContent("#history-confirm-text")}`, (await page.textContent("#history-confirm-text")) === "3 reminders in the history are older than that. They'll be deleted now.");
    check("…counted by the background", (await sent(page)).some(m => m.type === "historyOlderThan" && m.days === 30));
    check("…nothing saved yet", (await saved(page)) === undefined);
    check("…Cancel has the focus", await page.evaluate(() => document.activeElement.id === "history-keep"));
    check("…a dialog a screen reader announces", (await page.getAttribute("#history-confirm", "role")) === "alertdialog");
    await shot(page, "settings-history-confirm");
    await page.click("#history-keep");
    check("Cancel: back to Forever, the default, nothing saved", (await page.inputValue("#history")) === "0" && (await page.isHidden("#history-confirm")) && (await saved(page)) === undefined);
    await page.selectOption("#history", "30");
    await page.waitForSelector("#history-confirm:not([hidden])");
    await page.click("#history-delete");
    await settle(page);
    check("Delete: 30 days saved", (await saved(page)).historyDays === 30 && (await page.isHidden("#history-confirm")));
    await page.selectOption("#history", "0");
    await settle(page);
    check("longer, Forever: saved without asking", (await saved(page)).historyDays === 0 && (await page.isHidden("#history-confirm")));
    await page.evaluate(() => (window.__older = 1));
    await page.selectOption("#history", "90");
    await page.waitForSelector("#history-confirm:not([hidden])");
    check(`from Forever, one older: ${await page.textContent("#history-confirm-text")}`, (await page.textContent("#history-confirm-text")) === "One reminder in the history is older than that. It'll be deleted now.");
    await page.click("#history-keep");
    check("Cancel: Forever again", (await page.inputValue("#history")) === "0");
    await page.evaluate(() => (window.__older = 0));
    await page.selectOption("#history", "90");
    await settle(page);
    check("nothing older: saved without asking", (await saved(page)).historyDays === 90 && (await page.isHidden("#history-confirm")));
    await ctx.close();
  }

  {
    // Changed elsewhere, such as in a second settings page: shown here.
    const { ctx, page } = await open(browser);
    await page.evaluate(settings => window.__changeLocal({ settings }), S.normalize({ notify: true, choices: [{ n: 4, u: "d" }], time: "10:15" }));
    await page.waitForFunction(() => document.getElementById("notify").checked);
    check(`redrawn: ${await values(page)}`, (await values(page)).join() === "4d" && (await page.inputValue("#time")) === "10:15");
    await ctx.close();
  }

  {
    // Can't save: says so.
    const { ctx, page } = await open(browser);
    await page.evaluate(() => (window.__failLocalSet = true));
    await page.click("#notify");
    await settle(page);
    check(`save failed: ${await page.textContent("#saved")}`, (await page.textContent("#saved")) === "Couldn't save. Please try again.");
    await ctx.close();
  }

  {
    // Where it is: a window notes its size and place, a tab its tab, and
    // inside Add-ons and Themes, neither.
    let { ctx, page } = await open(browser, { where: "window" });
    await page.setViewportSize({ width: 700, height: 640 });
    await page.waitForFunction(() => window.__local.settingsBounds, null, { timeout: 5000 });
    const bounds = await page.evaluate(() => window.__local.settingsBounds);
    check(`in a window: its size and place noted (${JSON.stringify(bounds)})`, bounds.width > 0 && bounds.height > 0 && !("settingsTab" in (await page.evaluate(() => window.__session))));
    await ctx.close();
    ({ ctx, page } = await open(browser, { where: "tab" }));
    await page.waitForFunction(() => "settingsTab" in window.__session);
    check("in a tab: the tab noted", (await page.evaluate(() => window.__session.settingsTab)) === 55);
    await ctx.close();
    ({ ctx, page } = await open(browser, { where: "" }));
    await page.waitForTimeout(100);
    check(
      "inside Add-ons and Themes: neither",
      !("settingsTab" in (await page.evaluate(() => window.__session))) && !("settingsBounds" in (await page.evaluate(() => window.__local)))
    );
    await ctx.close();
  }

  for (const width of [420, 640]) {
    // Narrow, as in a small window or inside Add-ons and Themes.
    const { ctx, page } = await open(browser, { width });
    const sizes = await page.evaluate(() => ({ page: document.documentElement.scrollWidth, view: window.innerWidth }));
    check(`${width}px wide: nothing sideways (${JSON.stringify(sizes)})`, sizes.page <= sizes.view);
    const overlaps = await page.$$eval("#choice-list .choice-row", rows =>
      rows.filter(row => {
        const boxes = [...row.querySelectorAll(".choice-n, .choice-u, .choice-remove")].map(el => el.getBoundingClientRect());
        return boxes.some((a, i) => boxes.some((b, j) => i < j && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
      }).length
    );
    check(`${width}px: the choice fields don't overlap`, overlaps === 0);
    await shot(page, `settings-${width}`);
    await ctx.close();
  }

  {
    // Dark, with the history question open.
    const { ctx, page } = await open(browser, { scheme: "dark", stored: S.normalize({ notify: true }), older: 2 });
    await page.selectOption("#history", "90");
    await page.waitForSelector("#history-confirm:not([hidden])");
    await shot(page, "settings-dark");
    await ctx.close();
  }

  // Schedule Send 1.8 installed.
  {
    const { ctx, page } = await open(browser, { scheduleSend: { connected: true, version: "1.8.0" } });
    await page.waitForFunction(() => document.getElementById("schedule-send-state").textContent === "Connected");
    check("Schedule Send there: Connected", await page.$eval("#schedule-send-state", el => el.classList.contains("on")));
    check(
      `…and what it does: ${await page.textContent("#schedule-send-desc")}`,
      (await page.textContent("#schedule-send-desc")) ===
        "Reminders on scheduled emails start when the email is actually sent, whether Thunderbird or your server sends it."
    );
    await page.$eval("#h-setup", el => el.scrollIntoView());
    await page.screenshot({ path: `${SHOTS}/settings-setup.png`, clip: await page.$eval("#h-setup", el => { const r = el.closest(".card").getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }) });
    await ctx.close();
  }

  await browser.close();
  console.log(`all ${n} checks passed (screenshots in ${SHOTS})`);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
