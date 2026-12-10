# Reply Reminder for Thunderbird

Get reminded when nobody replies to an email you sent. Turn it on for a single
email while you write it, with the **Remind** button next to Schedule.

Made by [bumu.studio](https://bumu.studio), built with
[Claude Code](https://claude.com/claude-code). A companion to
[Schedule Send](https://github.com/Bumu72/thunderbird-schedule-send).

> **Work in progress.** This is step 2 of 6 (see [PLAN.md](PLAN.md)). Replies
> are noticed, and reminders become due when nobody replies. Still to come:
> reminders on emails you already sent (step 3); Snooze, Done, Write
> follow-up, the full list and the settings page (step 4); working with
> Schedule Send (step 5).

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
remove it (with Undo). If you've just moved the email, for example on your
phone, Thunderbird may not be able to load it until it has checked your
folders again: the list then says so. Click Get Messages and try again.

## When someone replies, or nobody does

A reply from anyone but you clears the reminder, silently, in whichever folder
it lands. Thunderbird marks a reply with a reference to your email, and that's
what the add-on looks for. These don't count as replies:

- out-of-office and other automatic replies, recognised by their standard
  headers and by their subject in English, German, Italian, Spanish and
  Romanian. The reminder says "auto-reply ignored";
- read receipts and delivery reports;
- your own emails in the conversation.

If a recipient sends you a new email instead of replying, the reminder stays
and says so: "Elena Popescu wrote to you separately on Tue 8 Dec".

When the time comes and nobody has replied, the reminder becomes **due**:

- the **Reminders** button shows how many are due;
- your sent email gets the tag **No reply**;
- a notification, if you turn it on (off by default; the settings page comes
  in step 4).

Just before that, the add-on searches all folders once more, so a reply you
already read on your phone still counts. If your email bounces, the reminder
becomes due right away and says for which address. A reply that arrives after
the reminder became due removes it, and the tag, silently.

**Replies in other folders:** if your mail server files emails into folders
other than the Inbox, Thunderbird has to check those folders for new mail. In
each folder's **Properties**, tick "When getting new messages for this
account, always check this folder", or set
`mail.check_all_imap_folders_for_new` to `true` in **Settings → General →
Config Editor** to check all folders. Without it, a reply in such a folder is
still found by the last search before the reminder becomes due, as long as
Thunderbird has looked into the folder by then.

## Privacy

- Reminders are kept by Thunderbird on this computer. The add-on makes no
  network requests and collects no data.
- Nothing is added to the emails you send: no text, no hidden header.
- To recognise replies, it reads the headers of new emails. It only reads a
  whole email when that email is a delivery report, to see which email
  bounced.
- The tags **No reply** and **Waiting for reply** are kept on your emails like
  any other tag. With IMAP your mail server stores them too, where only your
  own mail apps see them.

## Permissions

| Permission | Why |
| --- | --- |
| `accountsRead` | Know which emails are yours (your identities), and watch all folders for replies. |
| `alarms` | Wake up when a reminder is due. |
| `compose` | Know when you send an email that has a reminder, and which email it was. |
| `messagesRead` | Recognise replies, find your sent email (also when it waits in the Outbox), and open it from the Reminders list. |
| `messagesTags`, `messagesTagsList` | Create the No reply and Waiting for reply tags. |
| `messagesUpdate` | Put those tags on your sent email, and take them off again. |
| `notifications` | The notification when a reminder is due, if you turn it on. |
| `storage` | Keep your reminders. |

Later steps add a few more, each explained in [PLAN.md](PLAN.md).

## Files

```
manifest.json        add-on manifest (Manifest V3)
background/          keeps reminders (store.js), recognises replies (replies.js), and notices
                     sent emails, new mail and due reminders (background.js)
compose/             the Remind popup in the compose window
reminders/           the Reminders popup in the main window
shared/              dates and times, the date & time picker, settings, texts, popup styles
_locales/en/         every text the add-on shows, ready for translation
icons/               the bell (light or dark by itself) and add-on icons (addon.svg is the source of the PNGs)
tests/               automated tests (see tests/README.md)
DEVELOPMENT.md       notes for developers: Thunderbird quirks the code works around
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
