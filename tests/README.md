# Reply Reminder tests

Two kinds of tests:

| Folder | What it checks | Needs |
| --- | --- | --- |
| `node/` | Working days and due times, formats and settings; recognising replies, automatic replies, receipts and bounces from sample headers; the background script with a fake Thunderbird (setting a reminder, what's stored when an email is sent, the Outbox, failed sends, closed windows; new mail in any folder, due reminders, the last search, tags, the count and the notification); reminders on emails you already sent: the Remind button above an email, the right-click item and its window, replies that were already there; Snooze, Done, Remove, Undo and the history; Write follow-up, Remind on for every new email, and settings taking effect; reminders on emails scheduled with Schedule Send; the Remind and Reminders popups, the full list and the settings page in a browser with a fake Thunderbird API; the installable file. Under a minute. | Node.js and Playwright |
| `thunderbird/` | The real thing: a headless Thunderbird 153 with the add-on installed and a test mail server. | Linux, root, and `setup.sh` once |

## Run them

Quick tests only (no setup):

```bash
tests/run-all.sh --quick
```

Everything, on a Linux machine where you're root (for example a VM or a
throwaway container):

```bash
tests/setup.sh
```

```bash
tests/run-all.sh
```

`run-all.sh` prints `PASS` or `FAIL` for each part and exits with an error if
anything failed.

Playwright: run `npm install playwright` and `npx playwright install chromium`
in this folder first.

The popup tests save screenshots (light and dark) in
`/var/tmp/reply-reminder-tests/runs/screenshots/`. Set `TEST_HOME` to use
another folder than `/var/tmp/reply-reminder-tests`.

## The Thunderbird tests

`setup.sh` downloads Thunderbird 153 ESR from Mozilla into `TEST_HOME` (not
installed system-wide) and starts Dovecot as a test IMAP server. Set `TB_BIN` to
use a Thunderbird 153+ you already have. `setup.sh --install-only` installs
without starting the IMAP server, for a setup script that runs before a cloud
session starts; run `setup.sh` again before the Thunderbird tests.

`thunderbird/test_compose.py` then starts Thunderbird headless with a fresh
profile, an IMAP account on the test server and a test SMTP server, installs
the add-on and drives it through Marionette, Thunderbird's remote control. It
checks:

- the Remind popup and the label on the Remind button
- what's stored when an email is sent: right away, through the Outbox, or after
  a failed try
- that the sent email has exactly the same headers as one without a reminder
- closing without sending
- the Reminders popup, and opening an email from it
- that the Remind and Reminders bells stand out on light and dark themes

`thunderbird/test_replies.py` turns on test mode (a day is a minute) and
"check all folders for new mail", sends six emails with reminders, then puts
emails into the test server's folders the way a mail server would. It checks:

- a reply in the Inbox, and one the server filed into another folder, clear
  their reminders
- an out-of-office reply doesn't, and is noted
- a bounce makes its reminder due right away, with the No reply tag (in
  Thunderbird and on the IMAP server), the count on the Reminders button and
  the notification
- reminders become due on time; a reply already read on another device (not
  new mail) is found by the last search instead
- the Reminders popup: what's due, the bounce, "auto-reply ignored"
- a reply after a reminder became due removes it, its tag and its count
- a new email from a recipient is noted as "wrote to you separately"
- opening an email from the Reminders popup, in a window as on a Mac: the
  copy in Sent rather than one you also sent to yourself; for an email moved
  on another device, a message instead of an empty window, and after Get
  Messages the copy in its new folder

The installed copy of the add-on has a test channel added (`rpc.js`, with two
extra permissions), so the test can call the add-on's code and read what it
stored. The add-on you install never has it. Thunderbird stops the add-on's
background page after 30 idle seconds, and the channel with it; the harness
wakes it up again when it needs it.

It uses these ports on 127.0.0.1. They differ from Schedule Send's tests, so
both can live on one machine:

| Port | What |
| --- | --- |
| 1144 | Test IMAP server (Dovecot): `user@example.com` / `secret` |
| 2527 | Test SMTP server, started by the test |
| 2598 | A mail server that's down, for the failed send. The test starts one here later to send again |
| 2529 | The mail server Schedule Send's server script sends through (it logs in), started by `test_schedule_send.py` |
| 2829 | Marionette |
| 8766 | Test channel between the test and the add-on |

`thunderbird/test_sent.py` puts emails into the test server's Sent folder, as
if they had been sent from another device, and checks:

- the Remind button above an email is on for an email you sent and greyed out
  for one sent to you, through the add-on API and in the email's header
- its popup shows the email, who it went to and when, and a reply that's
  already there; a reminder set from it counts from now, keeps its note and
  ignores that reply, and the button then shows the day
- the reminder becomes due, with the No reply tag on the IMAP server, and a
  new reply ends it
- right-clicking two sent emails gives "Remind me if no reply…", whose window
  shows both and sets both reminders; a reply to one ends only its reminder,
  while both are still selected
- the item isn't there for an email sent to you

`thunderbird/test_list.py` sets reminders on three emails in Sent, makes two
of them due, and checks:

- the Reminders popup offers Open, Write follow-up, Snooze and Done on due
  reminders, and "Show all reminders"
- Done and Snooze in the popup take the No reply tag off, also on the IMAP
  server, and change the count; Undo puts the reminder and its tag back
- "Show all reminders" opens the full list in a window of its own, without an
  address bar, and later brings that same window back rather than opening
  another
- the list shows every reminder in order, with the counts, and loads again by
  itself when a reply comes in
- an email opened from the list comes to the front
- Done on two selected rows ends only the one still waiting; Remove and Undo
- with 30 days of history, a reminder done 40 days ago is cleared out, also
  from the open list
- after a resize, the list's next window opens at that size
- set to open in a tab, the list does, and "Show all reminders" brings that
  same tab to the front; after the tab is closed, it opens a new one

`thunderbird/test_settings.py` puts an email to Anna, with Lucía in Cc, into
Sent, makes its reminder due, and checks:

- Write follow-up in the Reminders popup opens Reply all to that email: to
  Anna, Cc Lucía, from the same identity, with Remind already on for the same
  delay and the same note, and a line saying what it follows
- while it's open, the popup says "Follow-up open" and doesn't open a second
  one
- sending it: the email answers yours (In-Reply-To, References), goes to both,
  and has nothing added; the reminder moves to it, the first one ends as
  followed up, and its No reply tag comes off, also on the IMAP server; the
  full list shows both
- a late reply to the first email, dated before the follow-up, doesn't end
  the follow-up's reminder; a newer one does
- closing a follow-up without sending leaves the reminder due
- with Remind on for every new email, a new email starts with the chosen
  delay and sending it sets the reminder; Don't remind me still turns it off
- the settings open in a window of their own without an address bar, show
  the settings as they are, and come back to that window; choosing "Open the
  full list" there makes a click on the Reminders button open the list; a
  changed choice shows in the Remind popup; the window reopens at the size you
  left it; set to, the settings open in a tab
- the settings also show inside Add-ons and Themes

`thunderbird/test_schedule_send.py` installs Schedule Send too, from its
source next to this repository (or `SCHEDULE_SEND_SRC`), with a small test
hook (`schedule-send-hook.js`) so the test can schedule emails through it.
It skips itself if that source isn't there. It checks:

- Reply Reminder sees Schedule Send as connected
- a reminder set while writing waits with the email when it's scheduled, and
  starts when Thunderbird sends it, on the email that went out, counted from
  then; a reply ends it
- Schedule Send's server script (run like cron does) sends it with the same
  Message-ID; the reminder starts at the scheduled time plus two minutes,
  counted from the scheduled time, and a reply ends it
- Schedule Send 1.7.2's server script (from git) sends it with a new
  Message-ID; the reminder takes the Message-ID of the copy in Sent, and a
  reply to it ends it
- a scheduled email opened again shows its reminder on the Remind button,
  counted from when it goes out; a changed reminder stays with the email when
  the window closes, on the copy Schedule Send puts back in Scheduled
- moved back to Drafts, it gets no reminder

Each run keeps Thunderbird's profile and log in `TEST_HOME/runs/compose/`,
`TEST_HOME/runs/replies/`, `TEST_HOME/runs/sent/`, `TEST_HOME/runs/list/`
(with a screenshot of the list's window), `TEST_HOME/runs/settings/` (with
screenshots of the follow-up, the settings window and Add-ons and Themes) and
`TEST_HOME/runs/schedule-send/` for a look afterwards.

## Files

| File | What it is |
| --- | --- |
| `node/time.test.js` | Due times (working days, weekends, weeks, clock changes, test mode, at the time it started counting), formats, typed times, settings and their defaults. |
| `node/replies.test.js` | Recognising replies: references, automatic replies (samples in each of the 39 languages, and replies that only look like one), read receipts, delivery reports and bounces, subjects. |
| `node/background.test.js` | The background script, loaded the way Thunderbird loads it, with `fake-thunderbird.js` standing in for Thunderbird: setting reminders and sending, and which of your addresses an email went out from (also for reminders made before 0.5.1). |
| `node/watch.test.js` | The same, with emails in folders: new mail, bounces, due reminders, the last search, tags (also for an email that waited in the Outbox), the count, the notification, a search that never answers, "wrote separately" and opening that email. |
| `node/compose-popup.test.js` | The Remind popup: choices and dates, the note, Pick date & time, Don't remind me, the line in a follow-up, errors. |
| `node/received.test.js` | Reminders on emails you received, with the fake Thunderbird: the Remind button above any email, the right-click item and its window, setting and changing a reminder, End the reminder when I reply, which of your addresses it came to, due with the Reminder tag and the notification, Reply, others' replies that don't end it, and yours that do (sent from Thunderbird, in Sent from another device, found by the last search; not a forward, a draft, or one from before). |
| `node/sent.test.js` | Reminders on emails you already sent, with the fake Thunderbird: the Remind button above an email (on, off, its label), setting and changing reminders from it, a hidden email header, replies that were already there, the right-click item and its window. |
| `node/display-popup.test.js` | The Remind popup above an email, and the window for several emails: the email, "already replied", choices, notes, Don't remind me, errors. |
| `node/actions.test.js` | Snooze, Done, Remove and Undo in the background, with the fake Thunderbird, one reminder or several: what changes, what Undo puts back, a reply meanwhile; opening the full list in its window (where you left it) or a tab, or coming back to it; clearing out the history. |
| `node/followup.test.js` | Write follow-up with the fake Thunderbird: Reply all with the same delay and note, coming back to an open one, sending it (the reminder moves, the first one ends), replies to either email and late ones, follow-ups of follow-ups, Don't remind me in a follow-up, closing it; Remind on for every new email; settings taking effect (what the Reminders button opens, tags, count, history) and opening the settings. |
| `node/schedule-send.test.js` | Scheduled emails with the fake Thunderbird and a fake Schedule Send: the reminder waiting with the email; sent by Thunderbird (also after a failed try, and with Remind on for every new email); sent by your server, with the same Message-ID or a new one (the copy in Sent, by its subject and recipients); opened again, changed, rescheduled, filed again, cancelled, open at the scheduled time; follow-ups; leftovers; messages from other add-ons. |
| `node/reminders-popup.test.js` | The Reminders popup: due and waiting, names with addresses, the address you sent from (only with more than one), bounces, "… wrote separately" (opening to its details, and that email), "auto-reply ignored", open, remove and Undo; Open, Write follow-up (or Follow-up open), Snooze (with Pick date & time) and Done on due reminders; Show all reminders and the settings gear. |
| `node/list-page.test.js` | The full list: what each row shows (the address you sent from only with more than one; "… wrote separately", opening to its details, and staying open when the list loads again), the order, search, All, Due, Waiting and History, selecting, Snooze, Done and Remove with Undo, Write follow-up and its traces ("followed up", "follow-up"), the Settings link, opening an email, 100 rows at a time, loading again after a change, its window's size and place, a narrow tab. |
| `node/options-page.test.js` | The settings page: the defaults, the time of day (a set time, or the time the email went out), how automatic replies are recognised (the (i)), switches and choices saving at once, wrong or repeated choices, adding and removing choices, which choice new emails start with, the time, a shorter history asking first, changes made elsewhere, a failed save, where it's open (window, tab, Add-ons and Themes), narrow layouts, dark mode. |
| `node/package.test.js` | The installable file: `build.sh` packages every file of the add-on and nothing else (no tests, notes or icon source), every file the manifest, pages and scripts refer to is in it, and every text the manifest, pages and scripts ask for exists. It runs `build.sh`. |
| `node/fake-thunderbird.js`, `node/popup-fake.js` | The fakes of Thunderbird's add-on API used above. |
| `setup.sh` | Installs Thunderbird 153 ESR and the test mail server (Linux, root). |
| `run-all.sh` | Runs everything, or with `--quick` only the Node tests. |
| `thunderbird/test_compose.py` | Step 1 in a real Thunderbird, with the settings a new user gets: the Remind popup, sending, the Waiting for reply tag (also after the Outbox), a failed send, the Reminders popup, the bells on light and dark themes. The other Thunderbird tests start with the settings they were written with (`OLD_DEFAULTS` in `harness.py`). |
| `thunderbird/test_replies.py` | Step 2 in a real Thunderbird: replies in any folder, out-of-office replies, bounces, due reminders, tags, the count, "… wrote separately", opening emails in a window. |
| `thunderbird/test_sent.py` | Step 3 in a real Thunderbird: the Remind button above an email and its popup, replies that were already there, the right-click item and its window for two emails; and a reminder on an email you received: its popup, due with the Reminder tag, Reply sent from Thunderbird ending it, and a reply from another device ending another. |
| `thunderbird/test_list.py` | Step 4 in a real Thunderbird: Snooze, Done and Undo in the Reminders popup, the full list in its window (or a tab), a reply while it's open, opening an email from it, Done and Remove on selected rows, the history, the window's size. |
| `thunderbird/test_settings.py` | Step 4 in a real Thunderbird: Write follow-up (Reply all, sending it, replies to either email, closing it), Remind on for every new email, the settings page in its window, a tab and Add-ons and Themes, and changes taking effect. |
| `thunderbird/test_schedule_send.py` | Step 5 in a real Thunderbird with Schedule Send installed too: reminders on scheduled emails sent by Thunderbird, by Schedule Send's server script and by its older one, opened again and changed, cancelled. |
| `thunderbird/harness.py` | Starts Thunderbird and the test servers, with other add-ons if a test needs them; checks, waits, IMAP helpers. |
| `thunderbird/rpc.js` | The test channel added to the installed copy of the add-on. |
| `thunderbird/schedule-send-hook.js` | Added to a test copy of Schedule Send, so `test_schedule_send.py` can schedule emails through it. |
| `thunderbird/mn.py` | A small Marionette client. |
| `thunderbird/paths.py` | Where things are, and the ports. |
| `thunderbird/user.js` | Thunderbird settings for the test profile: the account, identities and servers. |
| `thunderbird/dovecot.conf.in` | The test IMAP server's settings. |
