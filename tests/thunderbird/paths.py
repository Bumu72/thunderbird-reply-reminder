"""Where the Thunderbird tests find things.

Everything is found relative to this repository, except:
  TEST_HOME  where setup.sh installs Thunderbird and the test mail server, and
             where test runs keep their profiles, logs and screenshots
             (default /var/tmp/reply-reminder-tests)
  TB_BIN     a Thunderbird 153+ binary to use instead of the one setup.sh installs
"""
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ADDON = os.path.abspath(os.path.join(HERE, "..", ".."))
TEST_HOME = os.environ.get("TEST_HOME", "/var/tmp/reply-reminder-tests")
TB = os.environ.get("TB_BIN") or os.path.join(TEST_HOME, "thunderbird", "thunderbird")

# Ports: not the ones Schedule Send's tests use, so both can live on one machine.
IMAP_PORT = 1144
SMTP_PORT = 2527
BROKEN_SMTP_PORT = 2598  # a server that's down; a test starts one here to "bring it back"
SERVER_SMTP_PORT = 2529  # the mail server Schedule Send's server script sends through (it logs in)
MARIONETTE_PORT = 2829
RPC_PORT = 8766


def work_dir(name):
    """A fresh folder per test run, e.g. /var/tmp/reply-reminder-tests/runs/compose."""
    return os.path.join(TEST_HOME, "runs", name)
