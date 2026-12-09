#!/bin/bash
# Prepares a Linux machine for the Thunderbird tests. Run it as root on
# Ubuntu 22.04/24.04 or Debian 12 (a cloud session, VM or container you can
# throw away). It installs:
#   - Thunderbird 153 ESR from Mozilla (unpacked into $TEST_HOME, not installed
#     system-wide) and the libraries it needs. Set TB_BIN to use a Thunderbird
#     153+ you already have.
#   - Dovecot, started as a test IMAP server on 127.0.0.1:1144
#     (user@example.com / secret), with its mail in $TEST_HOME.
#   - aiosmtpd (Python), for the test SMTP server the tests start themselves,
#     and Pillow, to check the toolbar icons in screenshots.
# The ports differ from Schedule Send's tests, so both can be set up on one
# machine. Safe to run again.
#
# With --install-only it installs everything but doesn't start the IMAP server
# (for a setup script that runs before a session starts). Run it again without
# --install-only before the Thunderbird tests; that takes a few seconds.
set -euo pipefail

TEST_HOME=${TEST_HOME:-/var/tmp/reply-reminder-tests}
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$TEST_HOME"
chmod 755 "$TEST_HOME"

echo "Installing packages…"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q >/dev/null
if apt-cache show libgtk-3-0t64 >/dev/null 2>&1; then
  LIBS="libgtk-3-0t64 libasound2t64"
else
  LIBS="libgtk-3-0 libasound2"
fi
apt-get install -y -q curl xz-utils zip dovecot-imapd libdbus-glib-1-2 libx11-xcb1 libxtst6 fonts-dejavu-core $LIBS >/dev/null
python3 -c "import aiosmtpd, PIL" 2>/dev/null ||
  python3 -m pip install -q aiosmtpd pillow 2>/dev/null ||
  python3 -m pip install -q --break-system-packages aiosmtpd pillow

TB="$TEST_HOME/thunderbird/thunderbird"
if [ -n "${TB_BIN:-}" ]; then
  echo "Using Thunderbird at $TB_BIN"
elif [ -x "$TB" ]; then
  echo "Thunderbird already unpacked at $TB"
else
  RELEASES=https://archive.mozilla.org/pub/thunderbird/releases/
  VERSION=$(curl -fsS "$RELEASES" | grep -oE '153\.[0-9.]+esr' | sort -uV | tail -1)
  [ -n "$VERSION" ] || { echo "No Thunderbird 153 ESR found at $RELEASES" >&2; exit 1; }
  echo "Downloading Thunderbird $VERSION…"
  curl -fsS -o "$TEST_HOME/thunderbird.tar.xz" "$RELEASES$VERSION/linux-x86_64/en-US/thunderbird-$VERSION.tar.xz"
  rm -rf "$TEST_HOME/thunderbird"
  tar -xJf "$TEST_HOME/thunderbird.tar.xz" -C "$TEST_HOME"
  rm "$TEST_HOME/thunderbird.tar.xz"
fi
"${TB_BIN:-$TB}" --version

if [ "${1:-}" = "--install-only" ]; then
  echo "Installed. Run $HERE/setup.sh again (without --install-only) to start the test IMAP server."
  exit 0
fi

echo "Starting the test IMAP server…"
id mailtest >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin mailtest
DV="$TEST_HOME/dovecot"
CONF="$DV/dovecot.conf"
if pgrep -f "dovecot -c $CONF" >/dev/null; then
  echo "Already running."
else
  mkdir -p "$DV/mail" "$DV/run/state"
  chown mailtest: "$DV/mail"
  echo 'user@example.com:{PLAIN}secret' > "$DV/users"
  chmod 644 "$DV/users"
  sed -e "s#@DV@#$DV#g" -e "s#@UID@#$(id -u mailtest)#g" -e "s#@GID@#$(id -g mailtest)#g" \
    "$HERE/thunderbird/dovecot.conf.in" > "$CONF"
  # Keep the daemon off this script's output, or a pipe reading it never ends.
  dovecot -c "$CONF" </dev/null >"$DV/start.log" 2>&1 || { cat "$DV/start.log" >&2; exit 1; }
  sleep 1
fi
python3 - <<'EOF'
import imaplib
m = imaplib.IMAP4("127.0.0.1", 1144)
m.login("user@example.com", "secret")
print("Test IMAP server OK:", ", ".join(line.decode().split(' "/" ')[-1] for line in m.list()[1]))
m.logout()
EOF
echo "Done. Run the tests with: $HERE/run-all.sh"
