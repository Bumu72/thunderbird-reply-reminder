# Reply Reminder tests

Two kinds of tests:

| Folder | What it checks | Needs |
| --- | --- | --- |
| `node/` | Working days and due times, formats and settings; the background script with a fake Thunderbird (setting a reminder, what's stored when an email is sent, the Outbox, failed sends, closed windows); the Remind and Reminders popups in a browser with a fake Thunderbird API. A few seconds. | Node.js and Playwright |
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

The installed copy of the add-on has a test channel added (`rpc.js`, with two
extra permissions), so the test can call the add-on's code and read what it
stored. The add-on you install never has it.

It uses these ports on 127.0.0.1. They differ from Schedule Send's tests, so
both can live on one machine:

| Port | What |
| --- | --- |
| 1144 | Test IMAP server (Dovecot): `user@example.com` / `secret` |
| 2527 | Test SMTP server, started by the test |
| 2598 | A mail server that's down, for the failed send. The test starts one here later to send again |
| 2829 | Marionette |
| 8766 | Test channel between the test and the add-on |

Each run keeps Thunderbird's profile and log in
`TEST_HOME/runs/compose/` for a look afterwards.

## Files

| File | What it is |
| --- | --- |
| `node/time.test.js` | Due times (working days, weekends, weeks, clock changes, test mode), formats, typed times, settings. |
| `node/background.test.js` | The background script, loaded the way Thunderbird loads it, with `fake-thunderbird.js` standing in for Thunderbird. |
| `node/compose-popup.test.js` | The Remind popup: choices and dates, the note, Pick date & time, Don't remind me, errors. |
| `node/reminders-popup.test.js` | The Reminders popup: due and waiting, names with addresses, open, remove and Undo. |
| `node/fake-thunderbird.js`, `node/popup-fake.js` | The fakes of Thunderbird's add-on API used above. |
| `setup.sh` | Installs Thunderbird 153 ESR and the test mail server (Linux, root). |
| `run-all.sh` | Runs everything, or with `--quick` only the Node tests. |
| `thunderbird/test_compose.py` | Step 1 in a real Thunderbird: the Remind popup, sending, a failed send, the Reminders popup, the bells on light and dark themes. |
| `thunderbird/harness.py` | Starts Thunderbird and the test servers; checks, waits, IMAP helpers. |
| `thunderbird/rpc.js` | The test channel added to the installed copy of the add-on. |
| `thunderbird/mn.py` | A small Marionette client. |
| `thunderbird/paths.py` | Where things are, and the ports. |
| `thunderbird/user.js` | Thunderbird settings for the test profile: the account, identities and servers. |
| `thunderbird/dovecot.conf.in` | The test IMAP server's settings. |
