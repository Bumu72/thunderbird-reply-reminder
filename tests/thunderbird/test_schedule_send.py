"""Step 5 in a real Thunderbird 153, with Schedule Send 1.8 installed too:
a reminder set while writing waits with the scheduled email and starts when
it goes out. Thunderbird sends it; your server sends it with Schedule Send
1.8's script (same Message-ID) and with an older one (new Message-ID);
opened again and changed; cancelled by moving it back to Drafts.

Needs Schedule Send's source next to this repository (or SCHEDULE_SEND_SRC)
with git history for the older server script. A test copy of Schedule Send
gets schedule-send-hook.js, so this test can schedule emails through it.
"""
import datetime
import email.utils
import json
import os
import shutil
import subprocess
import sys
import time
import uuid
import zipfile

sys.path.insert(0, os.path.dirname(__file__))
from aiosmtpd.controller import Controller  # noqa: E402
from aiosmtpd.smtp import AuthResult, LoginPassword  # noqa: E402
from harness import OLD_DEFAULTS  # noqa: E402
from harness import (  # noqa: E402
    PASSWORD, USER, Session, Sink, append, check, mails_with, message_ids, rpc, summary, wait_until)
from paths import ADDON, HERE, IMAP_PORT, SERVER_SMTP_PORT, work_dir  # noqa: E402

WORK = work_dir("schedule-send")
SS_SRC = os.environ.get("SCHEDULE_SEND_SRC") or os.path.abspath(os.path.join(ADDON, "..", "thunderbird-schedule-send"))
SS_ID = "{0a290503-a759-4cb6-88a9-3ae89045dbe5}"
# Schedule Send 1.7.2: its server script gives the email a new Message-ID.
OLD_SERVER_COMMIT = "acae549"
ANNA = "Anna Weber <anna.weber@example.com>"
SOFIA = "Sofia Marin <sofia.marin@example.com>"
THREE_DAYS = {"n": 3, "u": "d"}
ONE_WEEK = {"n": 1, "u": "w"}


def now_ms():
    return int(time.time() * 1000)


def working_days_after(day, n):
    found = 0
    while found < n:
        day += datetime.timedelta(days=1)
        if day.weekday() < 5:
            found += 1
    return day


def due_after(ms, choice):
    """When a reminder set as `choice` is due, counted from `ms`: 9:00, working days only."""
    start = datetime.datetime.fromtimestamp(ms / 1000).date()
    if choice["u"] == "d":
        day = working_days_after(start, choice["n"])
    else:
        day = start + datetime.timedelta(days=7 * choice["n"])
        while day.weekday() >= 5:
            day += datetime.timedelta(days=1)
    return int(datetime.datetime.combine(day, datetime.time(9)).timestamp() * 1000)


def short_day(ms):
    """The day on the Remind button: "Thu 10"."""
    day = datetime.datetime.fromtimestamp(ms / 1000)
    return f"{day.strftime('%a')} {day.day}"


def reply_to(message_id, subject):
    lines = [
        f"From: {ANNA}",
        "To: Test User <user@example.com>",
        f"Subject: Re: {subject}",
        f"Date: {email.utils.formatdate(localtime=True)}",
        f"Message-ID: <{uuid.uuid4()}@example.com>",
        f"In-Reply-To: <{message_id}>",
        f"References: <{message_id}>",
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=UTF-8",
        "",
        "Thanks, that works for us.",
        "",
    ]
    return "\r\n".join(lines).encode()


def build_schedule_send(work):
    """A test copy of Schedule Send, with schedule-send-hook.js."""
    out = work + "-addons"
    shutil.rmtree(out, ignore_errors=True)
    build = os.path.join(out, "build")
    shutil.copytree(SS_SRC, build, ignore=shutil.ignore_patterns("dist", "tests", "server", "__pycache__", ".git", "*.md", "build.sh"))
    shutil.copy(os.path.join(HERE, "schedule-send-hook.js"), build)
    manifest = json.load(open(os.path.join(build, "manifest.json")))
    manifest["background"]["scripts"].append("schedule-send-hook.js")
    json.dump(manifest, open(os.path.join(build, "manifest.json"), "w"), indent=2)
    path = os.path.join(out, "schedule-send-test.xpi")
    with zipfile.ZipFile(path, "w") as z:
        for root, _, files in os.walk(build):
            for f in files:
                z.write(os.path.join(root, f), os.path.relpath(os.path.join(root, f), build))
    return path


def old_server_script():
    """Schedule Send 1.7.2's server script, from git; None if git can't give it."""
    r = subprocess.run(["git", "-C", SS_SRC, "show", f"{OLD_SERVER_COMMIT}:server/schedule_send_server.py"], capture_output=True, text=True)
    if r.returncode:
        return None
    path = os.path.join(WORK, "schedule_send_server_1_7.py")
    with open(path, "w") as f:
        f.write(r.stdout)
    return path


# What the server script sent, through its own mail server, which wants a login as a real one does.
server_mail = []


class ServerSink(Sink):
    async def handle_DATA(self, server, session, envelope):
        msg = email.message_from_bytes(envelope.content)
        server_mail.append({"subject": str(msg["subject"]), "message_id": str(msg["Message-ID"]).strip().strip("<>"),
                            "rcpt": list(envelope.rcpt_tos), "at": time.time()})
        return "250 OK"


def login(server, session, envelope, mechanism, data):
    return AuthResult(success=isinstance(data, LoginPassword) and data.password == PASSWORD.encode())


def from_server(subject):
    return [x for x in server_mail if x["subject"] == subject]


def run_server(script):
    """One run of the server script, as cron does every minute."""
    cfg = os.path.join(WORK, "server.ini")
    with open(cfg, "w") as f:
        f.write(f"""[general]
timezone = Europe/Berlin
state_dir = {WORK}/server-state
[account test]
username = {USER}
password = {PASSWORD}
imap_host = 127.0.0.1
imap_port = {IMAP_PORT}
imap_security = none
smtp_host = 127.0.0.1
smtp_port = {SERVER_SMTP_PORT}
smtp_security = none
""")
    r = subprocess.run([sys.executable, script, "--config", cfg], capture_output=True, text=True, timeout=120)
    if r.returncode:
        print(r.stdout, r.stderr, flush=True)
    return r.returncode == 0


def main():
    if not os.path.exists(os.path.join(SS_SRC, "manifest.json")):
        print(f"SKIP: Schedule Send's source isn't at {SS_SRC} (set SCHEDULE_SEND_SRC)")
        return 0
    ss_version = json.load(open(os.path.join(SS_SRC, "manifest.json")))["version"]
    new_server = os.path.join(SS_SRC, "server", "schedule_send_server.py")
    s = Session(WORK, prefs={"mail.check_all_imap_folders_for_new": True}, addons={SS_ID: build_schedule_send})
    m = s.m
    server_smtp = Controller(ServerSink(), hostname="127.0.0.1", port=SERVER_SMTP_PORT, authenticator=login, auth_require_tls=False)
    server_smtp.start()

    def open_as_draft(header_id):
        """Opens a scheduled email for editing, as double-clicking it in Scheduled does."""
        m.switch(s.main_window)
        return m.js("""
          for (const folder of MailServices.accounts.allFolders) {
            if (folder.name !== "Scheduled" || folder.server.type !== "imap") continue;
            const hdr = folder.msgDatabase.getMsgHdrForMessageID(arguments[0]);
            if (hdr) {
              ComposeMessage(Ci.nsIMsgCompType.Draft, Ci.nsIMsgCompFormat.Default, folder, [folder.getUriForMsg(hdr)]);
              return folder.URI;
            }
          }
          return null;
        """, [header_id])

    def close_compose(subject):
        m.switch(s.main_window)
        return m.js("""
          for (const w of Services.wm.getEnumerator("msgcompose")) {
            if (w.document.getElementById("msgSubject").value === arguments[0]) { w.close(); return true; }
          }
          return false;
        """, [subject])

    def sync(*paths):
        """Thunderbird looks at these IMAP folders again ("Sent", "Drafts/Scheduled")."""
        m.switch(s.main_window)
        return m.js("""
          const root = MailServices.accounts.getIncomingServer("server3").rootFolder;
          for (const path of arguments[0]) {
            let folder = root;
            for (const name of path.split("/")) folder = folder?.getChildNamed(name);
            folder?.updateFolder(null);
          }
          return true;
        """, [list(paths)])

    def compose_tab(subject):
        def find():
            for tab in rpc("composeTabs"):
                try:
                    if rpc("composeDetails", tab)["subject"] == subject:
                        return tab
                except RuntimeError:
                    pass
            return None
        return wait_until(find, 30, 1)

    def record(subject):
        return next((r for r in rpc("scheduledEmails") if r["subject"] == subject), None)

    def reminder(subject, active_only=True):
        return next((r for r in rpc("reminders" if active_only else "allReminders") if r["subject"] == subject), None)

    def write(subject, choice=THREE_DAYS, note=""):
        tab = rpc("newCompose", {"to": [ANNA], "cc": [SOFIA], "subject": subject, "body": "<p>Hi Anna,</p><p>here it is.</p>"})
        time.sleep(1.5)
        if choice:
            rpc("handle", "setChoice", {"tabId": tab["tabId"], "choice": choice, "note": note})
        return tab

    try:
        identities = wait_until(lambda: rpc("identities"), 60, 1)
        rpc("setSettings", OLD_DEFAULTS)
        check("Thunderbird runs with both add-ons and the test account", any(i["email"] == "user@example.com" for i in identities), identities)
        hello = wait_until(lambda: (lambda a: a if a.get("connected") else None)(rpc("handle", "scheduleSend", {})), 30, 1)
        check(f"Reply Reminder sees Schedule Send {ss_version}", bool(hello) and hello["version"] == ss_version, hello)
        rpc("ss", "setSettings", {"dateFormat": "d-mon"})

        # ------------------------------------------------------------ Thunderbird sends it
        print("\nThunderbird sends it at the scheduled time", flush=True)
        rpc("ss", "setSettings", {"sender": "local"})
        tab = write("Local one", note="Waiting for the quote")
        send_at = now_ms() + 25000
        entry = rpc("ss", "schedule", tab["tabId"], send_at)
        rec = wait_until(lambda: record("Local one"), 20, 0.5)
        check("scheduled: the reminder waits with the email", bool(rec) and rec["messageId"] == entry["headerMessageId"]
              and rec["choice"] == THREE_DAYS and rec["note"] == "Waiting for the quote" and rec["sender"] == "local", rec)
        check("…with its recipients", bool(rec) and [p["email"] for p in rec["to"]] == ["anna.weber@example.com"]
              and [p["email"] for p in rec["cc"]] == ["sofia.marin@example.com"], rec)
        check("…its window closed", wait_until(lambda: tab["tabId"] not in rpc("composeTabs"), 20, 0.5))
        check("…and it's not in the list yet", reminder("Local one", False) is None)
        wait_until(lambda: now_ms() > send_at + 1000, 40, 0.5)
        rpc("ss", "processDue")
        sent = wait_until(lambda: mails_with("Local one"), 90, 1)
        check("Schedule Send sent it", bool(sent))
        rem = wait_until(lambda: reminder("Local one"), 30, 1)
        check("sent: the reminder starts, on the email that went out", bool(rem and sent) and rem["messageId"] == sent[0]["message_id"], (rem, sent and sent[0]["message_id"]))
        check("…counted from when it went out", bool(rem and sent) and abs(rem["sentAt"] - sent[0]["at"] * 1000) < 20000 and rem["dueAt"] == due_after(rem["sentAt"], THREE_DAYS), rem)
        check("…with its note", bool(rem) and rem["note"] == "Waiting for the quote", rem)
        check("…and no longer waits with the scheduled email", record("Local one") is None)
        append("INBOX", reply_to(rem["messageId"], "Local one"))
        s.get_new_mail()
        check("a reply ends it", wait_until(lambda: (reminder("Local one", False) or {}).get("status") == "replied", 60, 1))

        # ------------------------------------------------------------ your server sends it (1.8 script)
        print("\nYour server sends it, with Schedule Send 1.8's script", flush=True)
        rpc("ss", "setSettings", {"sender": "server"})
        tab = write("Server new", note="Call if no answer")
        send_at = now_ms() + 5000
        entry = rpc("ss", "schedule", tab["tabId"], send_at)
        check("filed in Scheduled", wait_until(lambda: entry["headerMessageId"] in message_ids("Drafts/Scheduled"), 30, 1))
        rec = wait_until(lambda: record("Server new"), 20, 0.5)
        check("the reminder waits with it", bool(rec) and rec["sender"] == "server" and rec["sendAt"] == send_at, rec)
        wait_until(lambda: now_ms() > send_at + 1000, 20, 0.5)
        check("the server script runs", run_server(new_server))
        sent = from_server("Server new")
        check("your server sent it, keeping its Message-ID", [x["message_id"] for x in sent] == [entry["headerMessageId"]], [x["message_id"] for x in sent])
        check("…and saved a copy in Sent with it", entry["headerMessageId"] in message_ids("Sent"))
        sync("Sent", "Drafts/Scheduled")
        wait_until(lambda: any("sent" in c["specialUse"] for c in rpc("copies", entry["headerMessageId"])), 60, 1)
        check("not started before your server has had two minutes", rpc("scheduledCheck", 0) == 0 and record("Server new") is not None)
        rpc("scheduledCheck", 3 * 60 * 1000)
        rem = reminder("Server new")
        check("then its reminder starts, on that Message-ID", bool(rem) and rem["messageId"] == entry["headerMessageId"] and not rem.get("lookForCopy"), rem)
        check("…counted from the scheduled time", bool(rem) and rem["sentAt"] == send_at and rem["dueAt"] == due_after(send_at, THREE_DAYS), rem)
        check("…with its note and its copy in Sent", bool(rem) and rem["note"] == "Call if no answer" and bool(rem.get("copyFolderId")), rem)
        check("…and no longer waits with the scheduled email", record("Server new") is None)
        append("INBOX", reply_to(entry["headerMessageId"], "Server new"))
        s.get_new_mail()
        check("a reply ends it", wait_until(lambda: (reminder("Server new", False) or {}).get("status") == "replied", 60, 1))

        # ------------------------------------------------------------ an older server script
        old_server = old_server_script()
        if old_server:
            print("\nYour server sends it, with an older script (new Message-ID)", flush=True)
            tab = write("Server old")
            send_at = now_ms() + 5000
            entry = rpc("ss", "schedule", tab["tabId"], send_at)
            wait_until(lambda: entry["headerMessageId"] in message_ids("Drafts/Scheduled"), 30, 1)
            wait_until(lambda: now_ms() > send_at + 1000, 20, 0.5)
            check("the older script runs", run_server(old_server))
            sent = from_server("Server old")
            check("it went out with a new Message-ID", len(sent) == 1 and sent[0]["message_id"] != entry["headerMessageId"], [x["message_id"] for x in sent])
            sync("Sent", "Drafts/Scheduled")
            wait_until(lambda: sent and rpc("copies", sent[0]["message_id"]), 60, 1)
            rpc("scheduledCheck", 3 * 60 * 1000)
            rem = reminder("Server old")
            check("its reminder starts and takes the Message-ID of the copy in Sent", bool(rem and sent) and rem["messageId"] == sent[0]["message_id"]
                  and entry["headerMessageId"] in rem.get("alsoIds", []) and not rem.get("lookForCopy"), rem)
            check("…counted from the scheduled time", bool(rem) and rem["sentAt"] == send_at, rem)
            append("INBOX", reply_to(sent[0]["message_id"], "Server old"))
            s.get_new_mail()
            check("a reply to the email that went out ends it", wait_until(lambda: (reminder("Server old", False) or {}).get("status") == "replied", 60, 1))
        else:
            print(f"SKIP: no git history in {SS_SRC} for the older server script", flush=True)

        # ------------------------------------------------------------ opened again and changed
        print("\nOpened again, the reminder changed, closed", flush=True)
        tab = write("Reopened")
        send_at = now_ms() + 30 * 60 * 1000
        entry = rpc("ss", "schedule", tab["tabId"], send_at)
        wait_until(lambda: entry["headerMessageId"] in message_ids("Drafts/Scheduled"), 30, 1)
        sync("Drafts/Scheduled")
        wait_until(lambda: rpc("copies", entry["headerMessageId"]), 30, 1)
        check("opened from Scheduled", open_as_draft(entry["headerMessageId"]) is not None)
        edit = compose_tab("Reopened")
        pending = wait_until(lambda: (lambda p: p if p and p.get("schedule") else None)(rpc("pending", edit)), 30, 1) if edit else None
        check("Remind shows the reminder kept with it", bool(pending) and pending["choice"] == THREE_DAYS, pending)
        label = rpc("label", edit)["label"] if edit else None
        check("…counted from when it goes out", label == f"Remind · {short_day(due_after(send_at, THREE_DAYS))}", label)
        rpc("handle", "setChoice", {"tabId": edit, "choice": ONE_WEEK, "note": "Ask about the date"})
        close_compose("Reopened")

        def settled():
            r = record("Reopened")
            ids = message_ids("Drafts/Scheduled")
            return r if r and r["choice"] == ONE_WEEK and r["messageId"] in ids else None
        rec = wait_until(settled, 40, 1)
        check("closed: the email keeps the changed reminder, on its copy back in Scheduled", bool(rec), (record("Reopened"), message_ids("Drafts/Scheduled")))
        check("…with its note", bool(rec) and rec["note"] == "Ask about the date", rec)

        # ------------------------------------------------------------ cancelled
        print("\nCancelled: moved back to Drafts", flush=True)
        sync("Drafts/Scheduled")
        moved = wait_until(lambda: rpc("ss", "moveToDrafts", rec["messageId"]) if rec else None, 30, 1)
        check("moved back to Drafts", bool(moved))
        wait_until(lambda: any("drafts" in c["specialUse"] for c in rpc("copies", rec["messageId"])), 30, 1)
        rpc("scheduledCheck", 35 * 60 * 1000)
        check("at the scheduled time: no reminder starts, and none waits", record("Reopened") is None and reminder("Reopened", False) is None,
              (record("Reopened"), reminder("Reopened", False)))
        errors = [line for line in open(os.path.join(WORK, "tb.log"), errors="replace") if "Reply Reminder" in line and ("Error" in line or "could not" in line)]
        check("no errors from Reply Reminder in Thunderbird's log", not errors, errors[:5])
    finally:
        s.close()
        server_smtp.stop()
    return summary()


if __name__ == "__main__":
    sys.exit(main())
