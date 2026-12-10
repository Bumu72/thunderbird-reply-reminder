# Reply Reminder tests

Two kinds of tests:

| Folder | What it checks | Needs |
| --- | --- | --- |
| `node/` | Working days and due times, formats and settings; recognising replies, automatic replies, receipts and bounces from sample headers; the background script with a fake Thunderbird (setting a reminder, what's stored when an email is sent, the Outbox, failed sends, closed windows; new mail in any folder, due reminders, the last search, tags, the count and the notification); reminders on emails you already sent: the Remind button above an email, the right-click item and its window, replies that were already there; the Remind and Reminders popups in a browser with a fake Thunderbird API; the installable file. A few seconds. | Node.js and Playwright |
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

Each run keeps Thunderbird's profile and log in `TEST_HOME/runs/compose/`,
`TEST_HOME/runs/replies/` and `TEST_HOME/runs/sent/` for a look afterwards.

## Files

| File | What it is |
| --- | --- |
| `node/time.test.js` | Due times (working days, weekends, weeks, clock changes, test mode), formats, typed times, settings. |
| `node/replies.test.js` | Recognising replies: references, automatic replies in five languages, read receipts, delivery reports and bounces, subjects. |
| `node/background.test.js` | The background script, loaded the way Thunderbird loads it, with `fake-thunderbird.js` standing in for Thunderbird: setting reminders and sending. |
| `node/watch.test.js` | The same, with emails in folders: new mail, bounces, due reminders, the last search, tags, the count, the notification, a search that never answers. |
| `node/compose-popup.test.js` | The Remind popup: choices and dates, the note, Pick date & time, Don't remind me, errors. |
| `node/sent.test.js` | Reminders on emails you already sent, with the fake Thunderbird: the Remind button above an email (on, off, its label), setting and changing reminders from it, a hidden email header, replies that were already there, the right-click item and its window. |
| `node/display-popup.test.js` | The Remind popup above an email, and the window for several emails: the email, "already replied", choices, notes, Don't remind me, errors. |
| `node/reminders-popup.test.js` | The Reminders popup: due and waiting, names with addresses, bounces, "wrote to you separately", "auto-reply ignored", open, remove and Undo. |
| `node/package.test.js` | The installable file: `build.sh` packages every file of the add-on and nothing else (no tests, notes or icon source), every file the manifest, pages and scripts refer to is in it, and every text they ask for exists. It runs `build.sh`. |
| `node/fake-thunderbird.js`, `node/popup-fake.js` | The fakes of Thunderbird's add-on API used above. |
| `setup.sh` | Installs Thunderbird 153 ESR and the test mail server (Linux, root). |
| `run-all.sh` | Runs everything, or with `--quick` only the Node tests. |
| `thunderbird/test_compose.py` | Step 1 in a real Thunderbird: the Remind popup, sending, a failed send, the Reminders popup, the bells on light and dark themes. |
| `thunderbird/test_replies.py` | Step 2 in a real Thunderbird: replies in any folder, out-of-office replies, bounces, due reminders, tags, the count, opening emails in a window. |
| `thunderbird/test_sent.py` | Step 3 in a real Thunderbird: the Remind button above an email and its popup, replies that were already there, the right-click item and its window for two emails. |
| `thunderbird/harness.py` | Starts Thunderbird and the test servers; checks, waits, IMAP helpers. |
| `thunderbird/rpc.js` | The test channel added to the installed copy of the add-on. |
| `thunderbird/mn.py` | A small Marionette client. |
| `thunderbird/paths.py` | Where things are, and the ports. |
| `thunderbird/user.js` | Thunderbird settings for the test profile: the account, identities and servers. |
| `thunderbird/dovecot.conf.in` | The test IMAP server's settings. |
