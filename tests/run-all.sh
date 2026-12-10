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
run "Remind popup" node node/compose-popup.test.js
run "Reminders popup" node node/reminders-popup.test.js

if [ "${1:-}" != "--quick" ]; then
  run "Thunderbird: setting reminders and sending" python3 -u thunderbird/test_compose.py
  run "Thunderbird: replies, bounces and due reminders" python3 -u thunderbird/test_replies.py
fi

echo
echo "=== Summary"
printf '%s\n' "${results[@]}"
exit $status
