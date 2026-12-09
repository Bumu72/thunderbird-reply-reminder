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

## Files

| File | What it is |
| --- | --- |
| `node/time.test.js` | Due times (working days, weekends, weeks, clock changes, test mode), formats, typed times, settings. |
| `node/background.test.js` | The background script, loaded the way Thunderbird loads it, with `fake-thunderbird.js` standing in for Thunderbird. |
| `node/compose-popup.test.js` | The Remind popup: choices and dates, the note, Pick date & time, Don't remind me, errors. |
| `node/reminders-popup.test.js` | The Reminders popup: due and waiting, names with addresses, open, remove and Undo. |
| `node/fake-thunderbird.js`, `node/popup-fake.js` | The fakes of Thunderbird's add-on API used above. |
