#!/bin/bash
# Runs every test and prints a summary. The Thunderbird tests need setup.sh
# first; with --quick only the Node tests run (a few seconds, no setup).
cd "$(dirname "$0")"
results=()
status=0

run() {
  local name=$1
  shift
  echo
  echo "=== $name"
  if "$@"; then
    results+=("PASS  $name")
  else
    results+=("FAIL  $name")
    status=1
  fi
}

run "dates, working days and settings" node node/time.test.js
run "recognising replies" node node/replies.test.js
run "background (fake Thunderbird)" node node/background.test.js
run "watching mail and due reminders (fake Thunderbird)" node node/watch.test.js
run "reminders on emails you sent (fake Thunderbird)" node node/sent.test.js
run "reminders on emails you received (fake Thunderbird)" node node/received.test.js
run "Snooze, Done, Remove, Undo and the history (fake Thunderbird)" node node/actions.test.js
run "Write follow-up, Remind by default and settings taking effect (fake Thunderbird)" node node/followup.test.js
run "scheduled emails, with Schedule Send (fake Thunderbird)" node node/schedule-send.test.js
run "Remind popup" node node/compose-popup.test.js
run "Remind popup for emails you sent" node node/display-popup.test.js
run "Reminders popup" node node/reminders-popup.test.js
run "the full list" node node/list-page.test.js
run "the settings page" node node/options-page.test.js
run "the installable file" node node/package.test.js

if [ "${1:-}" != "--quick" ]; then
  run "Thunderbird: setting reminders and sending" python3 -u thunderbird/test_compose.py
  run "Thunderbird: replies, bounces and due reminders" python3 -u thunderbird/test_replies.py
  run "Thunderbird: reminders on emails you sent" python3 -u thunderbird/test_sent.py
  run "Thunderbird: Snooze, Done and the full list" python3 -u thunderbird/test_list.py
  run "Thunderbird: Write follow-up and the settings" python3 -u thunderbird/test_settings.py
  run "Thunderbird: scheduled emails, with Schedule Send" python3 -u thunderbird/test_schedule_send.py
fi

echo
echo "=== Summary"
printf '%s\n' "${results[@]}"
exit $status
