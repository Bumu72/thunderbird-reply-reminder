"""Step 2 in a real Thunderbird 153: replies clear reminders, also when the
mail server files them into another folder; out-of-office replies don't; a
bounce makes the reminder due right away; reminders become due on time, with
the "No reply" tag (also on the IMAP server), the count on the Reminders
button and the Reminders popup; a reply read on another device first is found
by the last search; a reply after a reminder became due takes it all back.
Opening an email from the Reminders popup opens your copy in Sent, never an
empty window for a copy Thunderbird can't load.

Test mode is on, so "days" are minutes. Thunderbird checks all folders for new
mail (mail.check_all_imap_folders_for_new) and opens emails in a window, as
the user has set it up.
"""
import email.utils
import os
import sys
import time
import uuid

sys.path.insert(0, os.path.dirname(__file__))
from harness import OLD_DEFAULTS  # noqa: E402
from harness import Session, append, check, imap, imap_flags, message_ids, rpc, summary, wait_until  # noqa: E402
from paths import work_dir  # noqa: E402

WORK = work_dir("replies")
SOON = {"n": 1, "u": "d"}  # one minute in test mode
LATER = {"n": 2, "u": "w"}  # fourteen minutes in test mode
ANNA = "Anna Weber <anna.weber@example.com>"
SOFIA = "Sofia Marin <sofia.marin@example.com>"


def mail(subject, sender=ANNA, refs=None, extra=(), body="Thanks, that works for us.", content_type="text/plain; charset=UTF-8"):
    lines = [
        f"From: {sender}",
        "To: Test User <user@example.com>",
        f"Subject: {subject}",
        f"Date: {email.utils.formatdate(localtime=True)}",
        f"Message-ID: <{uuid.uuid4()}@example.com>",
    ]
    if refs:
        lines += [f"In-Reply-To: <{refs}>", f"References: <{refs}>"]
    lines += ["MIME-Version: 1.0", f"Content-Type: {content_type}", *extra, "", body, ""]
    return "\r\n".join(lines).encode()


def bounce(message_id, subject, who="anna.weber@example.com"):
    body = "\r\n".join([
        "--dsn",
        "Content-Type: text/plain; charset=us-ascii",
        "",
        "I'm sorry to have to inform you that your message could not be delivered.",
        "",
        "--dsn",
        "Content-Type: message/delivery-status",
        "",
        "Reporting-MTA: dns; mx.example.com",
        "",
        f"Final-Recipient: rfc822; {who}",
        f"Original-Recipient: rfc822;{who}",
        "Action: failed",
        "Status: 5.1.1",
        f"Diagnostic-Code: smtp; 550 5.1.1 <{who}>: Recipient address rejected: User unknown",
        "",
        "--dsn",
        "Content-Type: text/rfc822-headers",
        "",
        "From: Test User <user@example.com>",
        f"Subject: {subject}",
        f"Message-ID: <{message_id}>",
        "",
        "--dsn--",
    ])
    return mail(
        "Undelivered Mail Returned to Sender",
        sender="Mail Delivery System <MAILER-DAEMON@mx.example.com>",
        extra=["Return-Path: <>", "Auto-Submitted: auto-replied"],
        content_type='multipart/report; report-type=delivery-status; boundary="dsn"',
        body=body,
    )


# The message windows open: which copy each shows, and whether it has loaded.
# A window can hold a copy Thunderbird has since dropped.
MESSAGE_WINDOWS = """
  const read = get => { try { return get() ?? ""; } catch (e) { return "(dropped)"; } };
  return [...Services.wm.getEnumerator("mail:messageWindow")].map(win => {
    const about = win.messageBrowser?.contentWindow;
    return {
      subject: read(() => about.gMessage.mime2DecodedSubject),
      folder: read(() => about.gMessage.folder.URI),
      loaded: !!about?.msgLoaded,
    };
  });
"""
CLOSE_MESSAGE_WINDOWS = """
  for (const win of [...Services.wm.getEnumerator("mail:messageWindow")]) win.close();
  return true;
"""
# From now on, sent emails are kept on the mail server only, not on the computer too.
SERVER_ONLY = """
  const server = MailServices.accounts.getIncomingServer("server3");
  for (const folder of server.rootFolder.descendants) folder.clearFlag(Ci.nsMsgFolderFlags.Offline);
  server.offlineDownload = false;
  return true;
"""


def raw_copy(folder, message_id):
    m = imap()
    m.select(folder, readonly=True)
    _, ids = m.search(None, "HEADER", "Message-ID", f"<{message_id}>")
    _, data = m.fetch(ids[0].split()[0], "(RFC822)")
    m.logout()
    return data[0][1]


def move_on_server(message_id, source, target):
    """What another device does when you move an email: Thunderbird isn't told."""
    m = imap()
    m.select(source)
    _, ids = m.search(None, "HEADER", "Message-ID", f"<{message_id}>")
    for num in ids[0].split():
        m.copy(num, target)
        m.store(num, "+FLAGS", "\\Deleted")
    m.expunge()
    m.logout()


def main():
    s = Session(WORK, prefs={"mail.check_all_imap_folders_for_new": True, "mail.openMessageBehavior": 0})
    try:
        identities = wait_until(lambda: rpc("identities"), 60, 1)
        rpc("setSettings", OLD_DEFAULTS)
        check("Thunderbird runs with the add-on and the test account", any(i["email"] == "user@example.com" for i in identities), identities)
        rpc("setSettings", {"testMode": True, "notify": True})
        # A first check, while the folders are empty.
        s.get_new_mail()
        time.sleep(3)

        def send(subject, choice):
            tab = rpc("newCompose", {"to": [ANNA], "cc": [SOFIA], "subject": subject, "body": "<p>Hi Anna,</p><p>here it is.</p>"})
            time.sleep(1)
            rpc("handle", "setChoice", {"tabId": tab["tabId"], "choice": choice})
            sent = rpc("send", tab["tabId"], "sendNow")
            mid = sent.get("headerMessageId")
            return wait_until(lambda: next((r for r in rpc("reminders") if r["messageId"] == mid), None), 30) or {"messageId": mid, "id": None}

        def now(rem):
            return next((r for r in rpc("allReminders") if r["id"] == rem["id"]), {})

        def tags_on_copy(rem):
            return [tag for copy in rpc("copies", rem["messageId"]) if "sent" in copy["specialUse"] for tag in copy["tags"]]

        print("Sending six emails with reminders")
        inbox = send("Reply test: inbox", LATER)
        filtered = send("Reply test: filtered", LATER)
        away = send("Reply test: out of office", LATER)
        bounced = send("Reply test: bounce", LATER)
        silent = send("Reply test: no reply", SOON)
        phone = send("Reply test: read on the phone", SOON)
        everything = [inbox, filtered, away, bounced, silent, phone]
        check("six reminders, waiting", all(r.get("id") and r.get("status") == "waiting" for r in everything), everything)
        check("their copies are in Sent", wait_until(lambda: all(r["messageId"] in message_ids("Sent") for r in everything), 30))
        check("nothing due yet: no count", not rpc("badge")["text"], rpc("badge"))

        print("Replies come in")
        append("INBOX", mail("Re: Reply test: inbox", refs=inbox["messageId"]))
        append("Clients", mail("AW: Reply test: filtered", sender=SOFIA, refs=filtered["messageId"]))
        append("INBOX", mail("Automatic reply: Reply test: out of office", refs=away["messageId"], extra=["Auto-Submitted: auto-replied"],
                             body="I'm out of the office until Monday."))
        append("INBOX", bounce(bounced["messageId"], "Reply test: bounce"))
        # Read on another device before Thunderbird saw it: not new mail.
        append("Clients", mail("Re: Reply test: read on the phone", refs=phone["messageId"]), seen=True)
        s.get_new_mail()

        check("a reply in the Inbox clears its reminder", wait_until(lambda: now(inbox).get("status") == "replied", 60, 1), now(inbox))
        check("…and says who replied", now(inbox).get("replyFrom") == {"name": "Anna Weber", "email": "anna.weber@example.com"}, now(inbox))
        check("a reply the server filed into Clients clears its reminder too", wait_until(lambda: now(filtered).get("status") == "replied", 60, 1), now(filtered))
        check("an out-of-office reply doesn't count", wait_until(lambda: now(away).get("autoReply"), 60, 1) and now(away).get("status") == "waiting", now(away))
        check("a bounce makes its reminder due right away", wait_until(lambda: now(bounced).get("status") == "due", 60, 1), now(bounced))
        b = now(bounced)
        check("…as bounced, for the address that failed", b.get("reason") == "bounced" and b.get("bounced", {}).get("recipients") == ["anna.weber@example.com"], b)
        check("…the No reply tag on the copy in Sent", wait_until(lambda: "rr_noreply" in tags_on_copy(bounced), 30, 1), rpc("copies", bounced["messageId"]))
        check("…named No reply", any(t["key"] == "rr_noreply" and t["tag"] == "No reply" for t in rpc("tags")), rpc("tags"))
        check("…also on the mail server", wait_until(lambda: "rr_noreply" in imap_flags("Sent", bounced["messageId"]), 30, 1),
              imap_flags("Sent", bounced["messageId"]))
        badge = rpc("badge")
        check(f"…the Reminders button counts 1 ({badge['text']})", badge["text"] == "1", badge)
        check(f"…and says so: {badge['title']}", badge["title"] == "Emails waiting for a reply · 1 due", badge)
        # Headless Thunderbird can't show notifications; the add-on notes the
        # reminders it notified about once Thunderbird has accepted one.
        notified = rpc("session").get("notified")
        check("…a notification, since it's turned on", notified == [bounced["id"]], notified)
        check("a reply read on another device first isn't new mail: still waiting", now(phone).get("status") == "waiting", now(phone))
        check("the other reminders are untouched", now(silent).get("status") == "waiting")

        print("Waiting for two reminders to become due (a day is a minute)")
        check("due on time", wait_until(lambda: now(silent).get("status") == "due", 150, 2), now(silent))
        check("…as due by time", now(silent).get("reason") == "time", now(silent))
        check("the last search finds the reply read on another device", wait_until(lambda: now(phone).get("status") == "replied", 30, 1), now(phone))
        check("…so it never became due", not now(phone).get("dueSince"), now(phone))
        check("the No reply tag on the email due by time", wait_until(lambda: "rr_noreply" in tags_on_copy(silent), 30, 1), rpc("copies", silent["messageId"]))
        check("no tag on the email that got its reply", "rr_noreply" not in tags_on_copy(phone), rpc("copies", phone["messageId"]))
        badge = rpc("badge")
        check(f"the Reminders button counts 2 ({badge['text']})", badge["text"] == "2", badge)

        print("The Reminders popup")
        popup = rpc("remindersPopup")
        due = {item["subject"]: item for item in popup.get("due", [])}
        waiting = {item["subject"]: item for item in popup.get("waiting", [])}
        check(f"due: {sorted(due)}", sorted(due) == ["Reply test: bounce", "Reply test: no reply"], popup)
        check(f"waiting: {sorted(waiting)}", sorted(waiting) == ["Reply test: out of office"], popup)
        check(f"the bounce says so: {due.get('Reply test: bounce', {}).get('when')}", due.get("Reply test: bounce", {}).get("when", "").startswith("Couldn't be delivered · sent "))
        check(
            "…and for whom",
            due.get("Reply test: bounce", {}).get("hints") == ["A delivery report says it couldn't be delivered to Anna Weber <anna.weber@example.com>."],
            due.get("Reply test: bounce"),
        )
        check(f"the one due by time: {due.get('Reply test: no reply', {}).get('when')}", due.get("Reply test: no reply", {}).get("when", "").startswith("No reply since "))
        check("the out-of-office is noted", waiting.get("Reply test: out of office", {}).get("to", "").endswith(" · auto-reply ignored"), waiting)

        print("A reply after the reminder became due")
        append("Clients", mail("Re: Reply test: no reply", sender=SOFIA, refs=silent["messageId"]))
        s.get_new_mail()
        check("it clears the due reminder", wait_until(lambda: now(silent).get("status") == "replied", 60, 1), now(silent))
        check("…takes the tag off in Thunderbird", wait_until(lambda: "rr_noreply" not in tags_on_copy(silent), 30, 1), rpc("copies", silent["messageId"]))
        check("…and on the mail server", wait_until(lambda: "rr_noreply" not in imap_flags("Sent", silent["messageId"]), 30, 1),
              imap_flags("Sent", silent["messageId"]))
        check("…and counts one less", wait_until(lambda: rpc("badge")["text"] == "1", 10, 0.5), rpc("badge"))

        print("A recipient writes separately")
        append("INBOX", mail("New phone number", sender=SOFIA, body="My new number is +49 30 1234567."))
        s.get_new_mail()
        check("a new email from a recipient is noted on their reminder", wait_until(lambda: (now(away).get("separately") or {}).get("subject") == "New phone number", 60, 1), now(away))
        check("…without clearing it", now(away).get("status") == "waiting", now(away))
        check("…knowing which email it was", bool((now(away).get("separately") or {}).get("messageId")), now(away).get("separately"))
        listed = rpc("remindersPopup")
        row = next((r for r in listed.get("waiting", []) if r.get("subject") == now(away).get("subject")), {})
        check(f"…and the Reminders popup says so, in short ({row.get('separately')})", row.get("separately") == "Sofia Marin wrote separately", listed)

        print("Checking mail again")
        before = {r["id"]: r["status"] for r in rpc("allReminders")}
        check("nothing is lost or changed by checking mail again", (s.get_new_mail(), time.sleep(3), {r["id"]: r["status"] for r in rpc("allReminders")})[2] == before)
        log = open(os.path.join(WORK, "tb.log"), errors="replace").read()
        problems = [line for line in log.splitlines() if "Email Reminder" in line and ("Error" in line or "could not" in line)]
        check("no errors from the add-on in Thunderbird's log", not problems, problems[:5])

        print("Opening an email from the Reminders popup, in a window")

        def windows():
            return s.m.js(MESSAGE_WINDOWS)

        def loaded_window():
            return wait_until(lambda: [w for w in windows() if w["loaded"]] or None, 20, 0.5) or windows()

        # You sent it to yourself too: Thunderbird itself would open the first
        # copy it comes across, the one in the Inbox.
        append("INBOX", raw_copy("Sent", bounced["messageId"]))
        s.get_new_mail()
        wait_until(lambda: len(rpc("copies", bounced["messageId"])) == 2, 60, 1)
        answer = rpc("handle", "open", {"id": bounced["id"]})
        shown = loaded_window()
        check(f"it opens in a window, loaded, from Sent ({shown})",
              answer.get("ok") and len(shown) == 1 and shown[0]["loaded"] and shown[0]["folder"].endswith("/Sent")
              and shown[0]["subject"] == "Reply test: bounce", (answer, shown))
        s.m.js(CLOSE_MESSAGE_WINDOWS)

        # Open this email, under "Sofia Marin wrote separately".
        answer = rpc("handle", "openSeparate", {"id": away["id"]})
        shown = loaded_window()
        check(f"Open this email under “wrote separately”: Sofia's email, loaded ({shown})",
              answer.get("ok") and len(shown) == 1 and shown[0]["loaded"] and shown[0]["subject"] == "New phone number"
              and shown[0]["folder"].endswith("/INBOX"), (answer, shown))
        s.m.js(CLOSE_MESSAGE_WINDOWS)

        # Moved out of Sent on another device, and Thunderbird hasn't checked
        # Sent since: it still lists it there, but can't load it.
        s.m.js(SERVER_ONLY)
        moved = send("Reply test: moved on the phone", LATER)
        wait_until(lambda: any(c["folder"].endswith("/Sent") for c in rpc("copies", moved["messageId"])), 60, 1)
        move_on_server(moved["messageId"], "Sent", "Clients")
        answer = rpc("handle", "open", {"id": moved["id"]})
        time.sleep(2)
        check(f"an email Thunderbird can't load isn't opened as an empty window ({answer})", not answer.get("ok") and not windows(), (answer, windows()))
        check("…the popup says Thunderbird can't load it right now", answer.get("reason") == "unreadable", answer)
        s.get_new_mail()
        wait_until(lambda: [c["folder"] for c in rpc("copies", moved["messageId"])] == ["/Clients"], 60, 1)
        answer = rpc("handle", "open", {"id": moved["id"]})
        shown = loaded_window()
        check(f"after Get Messages it opens from its new folder ({shown})",
              answer.get("ok") and len(shown) == 1 and shown[0]["loaded"] and shown[0]["folder"].endswith("/Clients"), (answer, shown))
        s.m.js(CLOSE_MESSAGE_WINDOWS)
    finally:
        s.close()
    return summary()


if __name__ == "__main__":
    sys.exit(main())
