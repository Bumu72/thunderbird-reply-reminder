# Reply Reminder for Thunderbird

Get reminded when nobody replies to an email you sent. Turn it on for a single
email while you write it, with the **Remind** button next to Schedule.

Made by [bumu.studio](https://bumu.studio), built with
[Claude Code](https://claude.com/claude-code). A companion to
[Schedule Send](https://github.com/Bumu72/thunderbird-schedule-send).

> **Work in progress.** This is step 1 of 6 (see [PLAN.md](PLAN.md)). You can
> set reminders and see them in the Reminders list, but nothing notices
> replies or reminds you yet: that comes in step 2.

## Install

1. Build the `.xpi` with `./build.sh` (needs `zip` and `python3`); it appears
   in `dist/`.
2. In Thunderbird open **≡ → Add-ons and Themes**.
3. Click the gear icon ⚙ → **Install Add-on From File…**, choose the `.xpi`
   file and confirm.

Requires **Thunderbird 153 or newer**. The **Remind** button appears in the
compose window toolbar, and **Reminders** in the main window toolbar. If you
don't see one, right-click the toolbar → Customize… and drag it in.

## Using it

While you write an email, click **Remind** and pick when you want to be
reminded if nobody has replied:

| Choice | Due |
| --- | --- |
| **Tomorrow**, **In 2 days**, **In 3 days** | That many working days after the email goes out, at 9:00. An email sent on a Friday with "Tomorrow" is due on Monday. |
| **In 1 week**, **In 2 weeks** | The same weekday one or two weeks later, at 9:00. |
| **Pick date & time** | Exactly the day and time you pick. |

Each choice shows its date before you click it. Once a reminder is set, the
button shows its day, for example **Remind · Mon 14**. Click it again to
change the choice, add a note ("What are you waiting for?"), or click
**Don't remind me**.

The countdown starts when you send the email. If you close the window
without sending, the reminder is dropped.

Click **Reminders** in the main window to see your reminders: what's due, and
what's still waiting for a reply. Click one to open your email; click × to
remove it (with Undo).

## Privacy

- Reminders are kept by Thunderbird on this computer. The add-on makes no
  network requests and collects no data.
- Nothing is added to the emails you send: no text, no hidden header.

## Permissions

| Permission | Why |
| --- | --- |
| `compose` | Know when you send an email that has a reminder, and which email it was. |
| `messagesRead` | Find your sent email (also when it waits in the Outbox), and open it from the Reminders list. |
| `storage` | Keep your reminders. |

Later steps add a few more, each explained in [PLAN.md](PLAN.md).

## Files

```
manifest.json        add-on manifest (Manifest V3)
background/          keeps reminders (store.js) and notices sent emails (background.js)
compose/             the Remind popup in the compose window
reminders/           the Reminders popup in the main window
shared/              dates and times, the date & time picker, settings, texts, popup styles
_locales/en/         every text the add-on shows, ready for translation
icons/               the bell (light or dark by itself) and add-on icons (addon.svg is the source of the PNGs)
tests/               automated tests (see tests/README.md)
build.sh             builds dist/reply-reminder-<version>.xpi
PLAN.md              what version 1 does, and the steps to get there
```

## How this was made

Like Schedule Send, this add-on was **vibe coded**: I described what I wanted
in plain language, and an AI coding assistant (Claude Code) wrote the code. It
comes with automated tests (see [tests/README.md](tests/README.md)). Read the
code before you trust it with your email, and please report anything odd as an
issue.

## Licence

[MIT](LICENSE). Use it, change it, share it.
