# Reply Reminder for Thunderbird

Get reminded when nobody replies to an email you sent, or about any email you
received. Turn it on for a single email while you write it, with the
**Remind** button next to Schedule, afterwards for emails you already sent, or
on any email someone sent you.

Made by [bumu.studio](https://bumu.studio), built with
[Claude Code](https://claude.com/claude-code). A companion to
[Schedule Send](https://github.com/Bumu72/thunderbird-schedule-send).

> **Work in progress.** Replies are noticed, reminders become due when nobody
> replies, you can set them on emails you already sent or schedule with
> Schedule Send, and on emails you received, snooze them, mark them done,
> write a follow-up, see them all in a full list, and change how it all works
> in the settings. Still to come: a new name (see [PLAN.md](PLAN.md), section
> 11), a couple of weeks of use, then publishing on addons.thunderbird.net.

## Install

1. Build the `.xpi` with `./build.sh` (needs `zip` and `python3`); it appears
   in `dist/`.
2. In Thunderbird open **≡ → Add-ons and Themes**.
3. Click the gear icon ⚙ → **Install Add-on From File…**, choose the `.xpi`
   file and confirm.

Requires **Thunderbird 153 or newer**. The **Remind** button appears in the
compose window toolbar and above the emails you read, and **Reminders** in the
main window toolbar. If you don't see one in a toolbar, right-click the
toolbar → Customize… and drag it in.

## Using it

While you write an email, click **Remind** and pick when you want to be
reminded if nobody has replied:

| Choice | Due |
| --- | --- |
| **In 3 days** | Three working days after the email goes out, at 8:00. An email sent on a Friday is due on Wednesday. |
| **In 1 week**, **In 2 weeks** | The same weekday one or two weeks later, at 8:00. |
| **Pick date & time** | Exactly the day and time you pick. |

In the settings you can change the choices (Tomorrow, In 2 days, up to six of
them), and have reminders come due at the time the email went out instead of
at 8:00: an email sent at 15:32 is due at 15:32.

Each choice shows its date before you click it. Once a reminder is set, the
button shows its day, for example **Remind · Mon 14**. Click it again to
change the choice, add a note ("What are you waiting for?"), or click
**Don't remind me**.

The countdown starts when you send the email. If you close the window
without sending, the reminder is dropped.

### Scheduled emails

With [Schedule Send](https://github.com/Bumu72/thunderbird-schedule-send) 1.8
or newer, the reminder stays with an email you schedule, and the countdown
starts when the email goes out:

- **Thunderbird sends it:** from when Schedule Send sends it.
- **Your server sends it:** from the scheduled time. Schedule Send 1.8's
  server script keeps the email's Message-ID, so replies are recognised
  straight away. With an older script, the email goes out with a new
  Message-ID: Reply Reminder finds the copy your server saved in Sent (same
  subject and recipients) and uses its Message-ID. It looks for that copy for
  three days.

In the Remind popup of a scheduled email the choices count from when it goes
out ("In 1 day" instead of "Tomorrow"), and a picked time must be after that.
Open a scheduled email to see or change its reminder; closing it keeps the
change. Moving it back to Drafts or deleting it drops the reminder. It appears
in your reminders once the email has gone out.

The settings page shows under **Setup** whether Schedule Send is connected.
With an older Schedule Send, scheduling an email drops its reminder.

Remind starts off for every new email. If you'd rather have it on, turn on
**Turn on Remind for every new email** in the settings and choose which
choice new emails start with; **Don't remind me** turns it off for one email.

### Emails you already sent

Open an email you sent and click **Remind** above it, next to Reply and
Forward. Or right-click one or more emails you sent and choose **Remind me if
no reply…**: a small window opens for all of them. Both offer the same
choices, counted from now rather than from when you sent the email.

- The menu item appears when every email you right-clicked is yours (for a
  mix of yours and others', it doesn't). The button is greyed out above
  drafts and emails waiting to go out.
- If someone has already replied, the popup says so ("Lucía Fernández already
  replied on Fri 4 Dec") and you can still set the reminder. Replies that were
  already there don't end it; a new one does.
- Once a reminder is set, the button above the email shows its day, or
  **Remind · due**. Click it to change the reminder, its note, or click
  **Don't remind me**.

### Emails you received

Open an email someone sent you and click **Remind** above it, or right-click
one or more and choose **Remind me about this email…**. Pick when, as for
your own emails, and add a note if you like. When the time comes, the email
shows up in your reminders like the others; it stays where it is.

- **End the reminder when I reply** is ticked to start with: a reply you send,
  from Thunderbird or from another device, ends the reminder. A reply anywhere
  in the conversation counts, but not one from before you set the reminder.
  Untick it for an email you want to come back to anyway; in the settings you
  can have it unticked to start with.
- A due reminder offers **Open**, **Reply**, **Snooze** and **Done**. The
  email gets the tag **Reminder** (orange) while it's due.
- Nobody else's reply ends it, and it doesn't get the Waiting for reply tag.

## Your reminders

Click **Reminders** in the main window for a quick look: what's due, and what's
still waiting for a reply. If you send from more than one address, each
reminder also says which one it went out from ("From office@example.com").

- If a recipient wrote to you in a new email instead of replying, the
  reminder says so: **Elena Popescu wrote separately**. Click it for that
  email's subject and when it came, and **Open this email**.
- A due reminder offers **Open**, **Write follow-up**, **Snooze** and
  **Done**. Snooze lets you choose Tomorrow, In 3 days, In 1 week, or Pick
  date & time, and the reminder waits again until then. Done ends it. Either
  way the No reply tag comes off your email.
- Click a waiting reminder to open your email, or × to remove it.
- Each of these offers **Undo** for a few seconds.

**Show all reminders**, at the top right, opens the full list in a window of
its own: every reminder, including the history, the ones that got a reply or
that you marked done. Clicking it again brings that window to the front, and
the window opens at the size and place you left it. In the settings you can
open it in a tab instead, where Thunderbird shows an address bar above it, or
have the Reminders button open the full list straight away.

- Search by subject, recipient, note or the address you sent from, and show
  **All**, **Due**, **Waiting** or **History**.
- Tick reminders to **Snooze** them, mark them **Done** or **Remove** them,
  several at once, with Undo. Remove deletes the reminders, never your emails.
  With one ticked, **Write follow-up** is there too.
- Click a subject to open the email.
- The list updates by itself, for example when a reply comes in.

The history keeps replied and done reminders for good. In the settings you can
choose 30 days, 90 days or 1 year instead. Choosing a shorter time asks first
if it would delete reminders.

If you've just moved an email, for example on your phone, Thunderbird may not
be able to load it until it has checked your folders again: the list then says
so. Click Get Messages and try again.

## Write follow-up

When nobody has replied, **Write follow-up** opens a reply to your own email,
to everyone you wrote to (Reply all), from the same address. Remind is already
on, with the same delay as before, counted from when the follow-up goes out,
and your note comes along.

- When you send it, the reminder moves to the follow-up, and the first one
  ends: the list shows it as "followed up". A reply to either email then
  counts, except a reply written before the follow-up went out.
- If you turn Remind off in the follow-up, sending it ends the reminder.
- If you close the follow-up without sending it, nothing changes.
- While the follow-up is open, the button says **Follow-up open** and brings
  it back to the front.

## When someone replies, or nobody does

A reply from anyone but you clears the reminder, silently, in whichever folder
it lands. Thunderbird marks a reply with a reference to your email, and that's
what the add-on looks for. These don't count as replies:

- out-of-office and other automatic replies, recognised by the mark mail
  programs put on them (in any language), and by their subject in 39 European
  languages. The reminder says "auto-reply ignored". The (i) next to this on
  the settings page lists the languages;
- read receipts and delivery reports;
- your own emails in the conversation.

If a recipient sends you a new email instead of replying, the reminder stays
and says so: "Elena Popescu wrote separately", in the Reminders popup and the
full list. Click it for that email's subject and when it came, and to open it.

When the time comes and nobody has replied, the reminder becomes **due**:

- the **Reminders** button shows how many are due;
- your sent email gets the tag **No reply**, in place of **Waiting for
  reply**, which it has while it waits (you can turn either off);
- a notification, if you turn it on in the settings (off by default).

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

## Settings

Click the gear ⚙ at the top right of the Reminders popup, or **Settings** in
the full list. They're also in **≡ → Add-ons and Themes**: click the wrench
next to Reply Reminder, or open Reply Reminder and its **Preferences** tab.
Every change is saved as you make it and applies right away.

- **Where reminders show:** the count on the Reminders button, the No reply
  and Waiting for reply tags, a notification, what the Reminders button opens
  (the short popup or the full list), and whether the full list and the
  settings open in a window of their own or in a tab.
- **New emails:** Remind on for every new email, and which choice they start
  with.
- **Choices in the popup:** up to 6, in days or weeks. "Pick date & time" is
  always offered too.
- **Timing:** working days only, and when on the day reminders become due:
  at a set time (8:00), or at the time the email went out.
- **Replies:** what counts as a reply, whether a bounce makes the reminder
  due right away, and whether reminders on emails you received end when you
  reply (on to start with).
- **History:** how long replied and done reminders are kept.
- **Setup:** checking replies in other folders, and whether Schedule Send is
  connected.
- **For testing:** a test mode where each day counts as one minute.

## Privacy

- Reminders are kept by Thunderbird on this computer. The add-on makes no
  network requests and collects no data.
- With Schedule Send installed, the two add-ons tell each other about
  scheduled emails (their subject, recipients and Message-ID) inside
  Thunderbird, and accept such messages only from each other.
- Nothing is added to the emails you send: no text, no hidden header.
- To recognise replies, it reads the headers of new emails, and of emails
  with the same subject when it looks for replies that are already there. It
  only reads a whole email when that email is a delivery report, to see which
  email bounced.
- The tags **No reply** and **Waiting for reply** are kept on your emails like
  any other tag. With IMAP your mail server stores them too, where only your
  own mail apps see them.

## Permissions

| Permission | Why |
| --- | --- |
| `accountsRead` | Know which emails are yours (your identities), and watch all folders for replies. |
| `alarms` | Wake up when a reminder is due. |
| `compose` | Know when you send an email that has a reminder, and which email it was. |
| `menus` | The item "Remind me if no reply…" when you right-click emails you sent. |
| `messagesRead` | Recognise replies, find your sent email (also when it waits in the Outbox), open it from the Reminders list, and know which email the Remind button above an email is for. |
| `messagesTags`, `messagesTagsList` | Create the No reply and Waiting for reply tags. |
| `messagesUpdate` | Put those tags on your sent email, and take them off again. |
| `notifications` | The notification when a reminder is due, if you turn it on. |
| `storage` | Keep your reminders. |

Working with Schedule Send needs no extra permission.

## Files

```
manifest.json        add-on manifest (Manifest V3)
background/          keeps reminders (store.js), recognises replies (replies.js), notices
                     sent emails, new mail and due reminders (background.js), and keeps
                     reminders on emails scheduled with Schedule Send (schedule-send.js)
compose/             the Remind popup in the compose window
display/             the Remind popup for emails you already sent: above an email, or in the
                     window from the right-click menu
reminders/           the Reminders popup in the main window (popup.*), and the full list
                     (list.*)
options/             the settings page
shared/              dates and times, the date & time picker, the choices both Remind popups
                     share (remind-form.js), the Snooze menu (snooze.js), "… wrote
                     separately" (separately.js), settings, texts, popup styles, and what
                     the full list and the settings share when they open in a window or a
                     tab (page.js)
_locales/en/         every text the add-on shows, ready for translation
icons/               the bell (light or dark by itself) and add-on icons (addon.svg is the source of the PNGs)
tests/               automated tests (see tests/README.md)
docs/                how to publish a version, with the texts for the add-on site (publishing.md)
DEVELOPMENT.md       notes for developers: Thunderbird quirks the code works around
build.sh             builds dist/reply-reminder-<version>.xpi from the folders it lists: add a new
                     folder there (tests/node/package.test.js checks nothing is left out)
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
