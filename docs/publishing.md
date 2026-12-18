# Publishing a version

How to publish Email Reminder on GitHub and on
[addons.thunderbird.net](https://addons.thunderbird.net) (the add-on site),
with the texts to paste.

**Draft for step 6 of [PLAN.md](../PLAN.md).** The texts describe 0.6.0. They
get a last check, and the screenshots get made, once a couple of weeks of use
have settled the details.

## Checklist

1. Set `"version"` in `manifest.json`: **1.0.0** for the first public version.
   Put it into `main` and build it: `./build.sh` makes
   `dist/email-reminder-<version>.xpi`.
2. Run the tests (`tests/run-all.sh`) and Thunderbird's review linter on that
   file. It needs Node.js 24.11 or newer:

   ```bash
   npx @thunderbirdops/webext-linter dist/email-reminder-<version>.xpi
   ```

   For 0.5.0 it reports no issues.
3. **GitHub:** Releases › Draft a new release. Tag `v<version>`, created on
   publish from `main`; title "Email Reminder <version>"; the release notes
   below; attach the `.xpi`.
4. **Add-on site:** search it for "Email Reminder" first, to see whether the
   name is free. Then Developer Hub › Submit a New Add-on, choose "On this
   site", upload the same `.xpi`, and fill in the fields below. It's plain,
   unminified source with no build tools, so no source code upload is needed.
5. Once it's approved, link the add-on page in the README's Install section,
   and drop the "Work in progress" note.

For a later version: Developer Hub › your add-on › Upload New Version, with
its release notes and notes for reviewers.

## Listing

**Name:** Email Reminder

**Summary** (200 of 250 characters):

> Get reminded when nobody replies to an email you sent. Click Remind while
> writing, or on an email you already sent. If no reply comes in time, the
> reminder shows up and your email gets a No reply tag.

**Description:**

```
Get reminded when nobody replies to an email you sent.

WHILE YOU WRITE
Click Remind in the compose window and pick when you want to be reminded if nobody has replied: In 3 days, In 1 week, In 2 weeks, or a date and time you pick. Each choice shows its date, and you can change the choices. Reminders count working days and come due at 8:00, or at the time the email went out; you can change both. Add a note if you like: "What are you waiting for?"

EMAILS YOU ALREADY SENT
Click Remind above an email you sent, or right-click one or more of them and choose "Remind me if no reply…". If someone has already replied, it tells you.

EMAILS YOU RECEIVED
Click Remind above any email, or right-click it, and pick when to be reminded about it. The reminder ends when you reply, unless you untick that.

WHEN SOMEONE REPLIES
The reminder ends by itself, in whichever folder the reply lands. Out-of-office and other automatic replies don't count (their subjects are understood in 39 European languages), and neither do read receipts and delivery reports. If your email bounces, the reminder comes due right away.

WHEN NOBODY REPLIES
The reminder comes due: the Reminders button in the main window shows how many, and your sent email gets a "No reply" tag. A notification is optional. Then Open your email, Write follow-up (a reply to everyone, with a new reminder), Snooze it, or mark it Done.

ALL YOUR REMINDERS
Reminders in the main window gives a quick look. "Show all reminders" opens the full list, with search, filters and a history.

SETTINGS
Where reminders show, the choices in the popup, working days and the time of day, what counts as a reply, how long the history is kept, and Remind on for every new email if you prefer.

WITH SCHEDULE SEND
With Schedule Send 1.8 or newer, a reminder stays with an email you schedule, and starts when the email goes out.

PRIVACY
Your reminders are kept by Thunderbird on this computer. The add-on makes no network requests, collects no data, and adds nothing to the emails you send: no text, no hidden header. To recognise replies, it reads the headers of incoming emails.

Requires Thunderbird 153 or newer.
Source code and help: https://github.com/Bumu72/thunderbird-reply-reminder
```

**Category:** Message Composition.

**Homepage:** https://github.com/Bumu72/thunderbird-reply-reminder

**Support website:** https://github.com/Bumu72/thunderbird-reply-reminder/issues

**License:** MIT.

**Privacy policy:** none needed: the add-on collects and sends no data. The
description says so.

**Requires payment:** no.

**Screenshots** (to make once the details have settled, with sample emails):

1. The Remind popup in the compose window, next to Schedule.
2. The Reminders popup with a due reminder: Open, Write follow-up, Snooze,
   Done.
3. The full list.
4. Remind above an email you sent, saying who already replied.
5. The settings.

## Notes for reviewers

```
Email Reminder uses only Thunderbird's built-in WebExtension APIs, no Experiment. The package is the plain, unminified source with no third-party libraries; build.sh only zips the files. Source: https://github.com/Bumu72/thunderbird-reply-reminder

Files not reached from manifest.json: reminders/list.html, with list.js and list.css, is the full list of reminders. openPage("list") in background/background.js opens it at run time, in a window (windows.create) or a tab (tabs.create).

Permissions: messagesRead to recognise replies by their headers and to search for replies; accountsRead to know the user's own addresses and folders; compose to know which email was sent with a reminder, and for Write follow-up; menus for "Remind me if no reply…" on sent emails; messagesTags, messagesTagsList and messagesUpdate for the "No reply" and "Waiting for reply" tags; notifications only if the user turns them on; alarms and storage for due times and the reminders.

Messages to another add-on: background/schedule-send.js works with the companion add-on Schedule Send ({0a290503-a759-4cb6-88a9-3ae89045dbe5}). It asks it "hello" and "status" with runtime.sendMessage, and accepts its messages in runtime.onMessageExternal only from that ID. They carry a scheduled email's subject, recipients, identity id, Message-IDs and send time, and stay inside Thunderbird.

The add-on makes no network requests and adds nothing to the emails it sends.

To test quickly: open the settings (gear in the Reminders popup), and under For testing turn on Test mode, where each day counts as one minute. Write an email to an address you can reply from, click Remind › Tomorrow, and send it. About a minute later the Reminders button shows 1 and the sent email gets the "No reply" tag. A reply from the other address ends the reminder.
```

## Release notes

### For the add-on site (1.0.0)

```
First version.
```

### For GitHub (v1.0.0)

```markdown
First version: reminds you when nobody replies to an email you sent.

Requires Thunderbird 153 or newer. To install, download `email-reminder-1.0.0.xpi` below, then in Thunderbird open ≡ → Add-ons and Themes → ⚙ → Install Add-on From File…
```
