"""Step 3 in a real Thunderbird 153: reminders on emails you already sent.

The Remind button above an email is on for emails you sent and off for the
others, and shows the day of the reminder. Its popup says who the email went
to, finds a reply that is already there, and sets a reminder counted from now;
that earlier reply doesn't end it, a new one does. Right-clicking emails you
sent offers "Remind me if no reply…", which opens a small window for all of
them; it isn't offered for emails someone sent you.

Test mode is on, so "days" are minutes. Thunderbird checks all folders for new
mail (mail.check_all_imap_folders_for_new), as the user has set it up.
"""
import datetime
import email.utils
import os
import sys
import time
import uuid

sys.path.insert(0, os.path.dirname(__file__))
from harness import OLD_DEFAULTS  # noqa: E402
from harness import Session, append, check, imap_flags, rpc, summary, wait_until  # noqa: E402
from paths import work_dir  # noqa: E402

WORK = work_dir("sent")
ANNA = "Anna Weber <anna.weber@example.com>"
LUCIA = "Lucía Fernández <lucia.fernandez@example.com>"
ME = "Test User <user@example.com>"


def raw(subject, sender, to, message_id, refs=None, days_ago=0.0, body="Thanks, that works for us."):
    lines = [
        f"From: {sender}",
        f"To: {to}",
        f"Subject: {subject}",
        f"Date: {email.utils.formatdate(time.time() - days_ago * 86400, localtime=True)}",
        f"Message-ID: <{message_id}>",
    ]
    if refs:
        lines += [f"In-Reply-To: <{refs}>", f"References: <{refs}>"]
    lines += ["MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "", body, ""]
    return "\r\n".join(lines).encode()


def new_id():
    return f"{uuid.uuid4()}@example.com"


# The Remind button in the header of the email shown in the mail tab.
BUTTON = """
  const about3Pane = document.getElementById("tabmail").currentAbout3Pane;
  const doc = about3Pane.messageBrowser?.contentDocument;
  const button = doc && [...doc.querySelectorAll("toolbarbutton, button")].find(el => el.id.endsWith("-messageDisplayAction-toolbarbutton"));
  return button ? { disabled: button.disabled || button.hasAttribute("disabled"), label: button.getAttribute("label") } : null;
"""
# Right-clicking the selected emails in the message list (as the menu key does).
OPEN_MENU = """
  const about3Pane = document.getElementById("tabmail").currentAbout3Pane;
  const tree = about3Pane.threadTree;
  const row = tree.getRowAtIndex(tree.currentIndex);
  if (!row) return "no row";
  row.dispatchEvent(new about3Pane.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 0 }));
  return about3Pane.document.getElementById("mailContext").state;
"""
MENU_ITEM = """
  const about3Pane = document.getElementById("tabmail").currentAbout3Pane;
  const popup = about3Pane.document.getElementById("mailContext");
  const item = [...popup.querySelectorAll("menuitem")].find(el => el.id.endsWith("-menuitem-_remind-sent") && !el.hidden);
  return { state: popup.state, label: item?.getAttribute("label") ?? null };
"""
CLICK_ITEM = """
  const about3Pane = document.getElementById("tabmail").currentAbout3Pane;
  const popup = about3Pane.document.getElementById("mailContext");
  const item = [...popup.querySelectorAll("menuitem")].find(el => el.id.endsWith("-menuitem-_remind-sent") && !el.hidden);
  if (item) item.doCommand();
  popup.hidePopup();
  return Boolean(item);
"""
CLOSE_MENU = """
  document.getElementById("tabmail").currentAbout3Pane.document.getElementById("mailContext").hidePopup();
  return true;
"""


def short_day(ms):
    """The day on the Remind button: "Thu 10"."""
    day = datetime.datetime.fromtimestamp(ms / 1000)
    return f"{day.strftime('%a')} {day.day}"


def main():
    s = Session(WORK, prefs={"mail.check_all_imap_folders_for_new": True})
    try:
        identities = wait_until(lambda: rpc("identities"), 60, 1)
        rpc("setSettings", OLD_DEFAULTS)
        check("Thunderbird runs with the add-on and the test account", any(i["email"] == "user@example.com" for i in identities), identities)
        rpc("setSettings", {"testMode": True})
        s.get_new_mail()
        time.sleep(3)

        print("Emails sent from another device, a reply, and an email to you")
        notes, photos, invoice = new_id(), new_id(), new_id()
        reply_id = new_id()
        append("Sent", raw("Sent test: meeting notes", ME, LUCIA, notes, days_ago=3), seen=True)
        append("INBOX", raw("Re: Sent test: meeting notes", LUCIA, ME, reply_id, refs=notes, days_ago=2), seen=True)
        append("Sent", raw("Sent test: photos", ME, ANNA, photos, days_ago=1), seen=True)
        append("Sent", raw("Sent test: invoice", ME, ANNA, invoice, days_ago=1), seen=True)
        hello = new_id()
        append("INBOX", raw("Sent test: hello", ANNA, ME, hello, body="Hi, how are you?"))
        s.get_new_mail()
        everything = [notes, reply_id, photos, invoice, hello]
        check("Thunderbird has them all", wait_until(lambda: all(rpc("copies", mid) for mid in everything), 90, 1),
              {mid: rpc("copies", mid) for mid in everything})
        tab = rpc("mailTab")

        def button():
            return rpc("displayButton", tab["tabId"])

        print("The Remind button above an email")
        rpc("select", tab["tabId"], [photos])
        b = wait_until(lambda: (x := button())["enabled"] and x, 30, 0.5) or button()
        check(f"it's on above an email you sent ({b})", b["enabled"] and b["label"] == "Remind", b)
        dom = wait_until(lambda: (x := s.m.js(BUTTON)) and not x["disabled"] and x, 10, 0.5) or s.m.js(BUTTON)
        check(f"…in the email's header ({dom})", dom and not dom["disabled"] and dom["label"] == "Remind", dom)
        rpc("select", tab["tabId"], [hello])
        b = wait_until(lambda: (x := button()) and x["title"] == "Remind me about this email" and x, 30, 0.5) or button()
        check(f"it's on above an email someone sent you too ({b})", b["enabled"] and b["label"] == "Remind", b)
        check("…for a reminder about it", b["title"] == "Remind me about this email", b)
        dom = wait_until(lambda: (x := s.m.js(BUTTON)) and not x["disabled"] and x, 10, 0.5) or s.m.js(BUTTON)
        check(f"…in the email's header ({dom})", dom and not dom["disabled"], dom)

        print("Its popup, on an email that already has a reply")
        rpc("select", tab["tabId"], [notes])
        wait_until(lambda: button()["enabled"], 30, 0.5)
        popup = rpc("sentPopup", tab["windowId"], {"waitReplied": True})
        check(f"it shows the email: {popup.get('subject')}", popup.get("subject") == "Sent test: meeting notes", popup)
        check(f"…who it went to and when: {popup.get('meta')}",
              (popup.get("meta") or "").startswith("To Lucía Fernández <lucia.fernandez@example.com>, sent "), popup)
        check(f"…that Lucía already replied: {popup.get('replied')}",
              (popup.get("replied") or "").startswith("Lucía Fernández already replied on ") and popup["replied"].endswith("You can still set a reminder."), popup)
        check("…the choices", popup.get("names") == ["Tomorrow", "In 2 days", "In 3 days", "In 1 week", "In 2 weeks"], popup)
        check(f"…in test mode: {popup.get('foot')}", popup.get("foot") == "Test mode: each day counts as one minute.", popup)
        check(f"…without a sideways scrollbar ({popup.get('width')} px)", popup.get("width", 0) >= 300 and not popup.get("overflowX"), popup)
        popup = rpc("sentPopup", tab["windowId"], {"waitReplied": True, "note": "Waiting for the minutes", "choose": 1})
        check("choosing closes the popup", popup.get("closed"), popup)
        rem = wait_until(lambda: next((r for r in rpc("reminders") if r["messageId"] == notes), None), 30)
        check("the reminder is set", rem and rem["status"] == "waiting" and rem["mode"] == "sent", rem)
        check("…counted from now", rem and 100_000 < rem["dueAt"] - rem["createdAt"] <= 120_000, rem)
        check("…with the note", rem and rem["note"] == "Waiting for the minutes", rem)
        check("…knowing about the reply that was there", rem and rem.get("earlierReplies") == [reply_id], rem)
        b = wait_until(lambda: (x := button())["label"] != "Remind" and x, 20, 0.5) or button()
        check(f"the button shows the day: {b['label']}", b["label"] == f"Remind · {short_day(rem['dueAt'])}", (b, rem))
        again = rpc("sentPopup", tab["windowId"], {})
        check(f"opened again, it shows the reminder: {again.get('armed')}", (again.get("armed") or "").startswith("Reminder set: "), again)
        check("…its choice", again.get("pressed") == ["false", "true", "false", "false", "false"], again)
        check("…and its note", again.get("note") == "Waiting for the minutes", again)

        def now(mid):
            return next((r for r in rpc("allReminders") if r["messageId"] == mid), {})

        print("Waiting for it to become due (a day is a minute)")
        check("it becomes due although a reply was there before", wait_until(lambda: now(notes).get("status") == "due", 180, 2), now(notes))
        check("…with the No reply tag, also on the mail server", wait_until(lambda: "rr_noreply" in imap_flags("Sent", notes), 30, 1), imap_flags("Sent", notes))
        b = wait_until(lambda: (x := button())["label"] == "Remind · due" and x, 20, 0.5) or button()
        check(f"the button says it's due ({b['label']})", b["label"] == "Remind · due", b)
        append("INBOX", raw("Re: Sent test: meeting notes", LUCIA, ME, new_id(), refs=notes, body="Here are the minutes."))
        s.get_new_mail()
        check("a new reply ends it", wait_until(lambda: now(notes).get("status") == "replied", 60, 1), now(notes))
        b = wait_until(lambda: (x := button())["label"] == "Remind" and x, 20, 0.5) or button()
        check(f"…and the button is plain Remind again ({b['label']})", b["label"] == "Remind" and b["enabled"], b)

        print("Right-clicking emails you sent")
        rpc("select", tab["tabId"], [photos, invoice])
        time.sleep(1)
        state = s.m.js(OPEN_MENU)
        item = wait_until(lambda: (x := s.m.js(MENU_ITEM))["label"] and x, 15, 0.5) or s.m.js(MENU_ITEM)
        check(f"the menu offers it ({state}, {item})", item["label"] == "Remind me if no reply…", (state, item))
        check("clicking it opens a window", s.m.js(CLICK_ITEM))
        win = rpc("sentWindow", {"wait": 1500})
        check(f"…for both emails: {win.get('count')}", win.get("count") == "2 emails", win)
        check(f"…listing them: {win.get('subjects')}", sorted(win.get("subjects") or []) == ["Sent test: invoice", "Sent test: photos"], win)
        check(f"…a small window of its own: {win.get('windowType')}, {win.get('title')}", win.get("windowType") == "popup" and win.get("title") == "Remind me if no reply", win)
        check(f"…as tall as what's in it ({win.get('inner')} for {win.get('content')})", abs((win.get("inner") or 0) - (win.get("content") or 0)) <= 4, win)
        check("…without a sideways scrollbar", not win.get("overflowX"), win)
        win = rpc("sentWindow", {"note": "Chase both", "choose": 0})
        check("choosing closes the window", win.get("closed"), win)
        both = wait_until(lambda: [r for r in rpc("reminders") if r["messageId"] in (photos, invoice)] if len([r for r in rpc("reminders") if r["messageId"] in (photos, invoice)]) == 2 else None, 30)
        check("both get a reminder", both and len(both) == 2, both)
        check("…with the note, no replies before", both and all(r["note"] == "Chase both" and r.get("earlierReplies") == [] for r in both), both)
        # Both emails are still selected, so the header above them is hidden:
        # Thunderbird never answers changes to its button then.
        append("INBOX", raw("Re: Sent test: photos", ANNA, ME, new_id(), refs=photos, body="Lovely, thanks!"))
        s.get_new_mail()
        check("with several emails selected, a new reply still ends its reminder", wait_until(lambda: now(photos).get("status") == "replied", 60, 1), now(photos))
        check("…and the other one keeps waiting", now(invoice).get("status") == "waiting", now(invoice))

        rpc("select", tab["tabId"], [hello])
        time.sleep(1)
        s.m.js(OPEN_MENU)
        time.sleep(2)
        item = s.m.js(MENU_ITEM)
        check(f"for an email someone sent you, it offers a reminder about it ({item})", item["label"] == "Remind me about this email…", item)
        s.m.js(CLOSE_MENU)

        print("A reminder on an email you received")
        rpc("select", tab["tabId"], [hello])
        wait_until(lambda: button()["title"] == "Remind me about this email", 30, 0.5)
        popup = rpc("sentPopup", tab["windowId"], {})
        check(f"its popup: {popup.get('heading')}", popup.get("heading") == "Remind me about this email", popup)
        check(f"…who sent it: {popup.get('meta')}", (popup.get("meta") or "").startswith("From Anna Weber <anna.weber@example.com>, "), popup)
        check("…no check for others' replies", popup.get("replied") is None, popup)
        check("…End the reminder when I reply, ticked", popup.get("endOnReply") is True, popup)
        popup = rpc("sentPopup", tab["windowId"], {"note": "Answer Anna", "choose": 0})
        check("choosing closes it", popup.get("closed"), popup)
        rem = wait_until(lambda: next((r for r in rpc("reminders") if r["messageId"] == hello), None), 30) or {}
        check("a reminder on an email you received", rem.get("kind") == "received" and rem.get("endOnReply") is True and rem.get("note") == "Answer Anna", rem)
        check("…knowing who sent it, and to which of your addresses", (rem.get("from") or {}).get("email") == "anna.weber@example.com" and rem.get("identityId") == "id5", rem)
        b = wait_until(lambda: (x := button())["label"] != "Remind" and x, 20, 0.5) or button()
        check(f"the button shows the day: {b['label']}", b["label"] == f"Remind · {short_day(rem.get('dueAt', 0))}" and b["title"].startswith("Reminds you "), (b, rem))

        print("Waiting for it to become due (a day is a minute)")
        check("it becomes due", wait_until(lambda: now(hello).get("status") == "due", 150, 2), now(hello))
        check("…with the Reminder tag, also on the mail server", wait_until(lambda: "rr_reminder" in imap_flags("INBOX", hello), 30, 1), imap_flags("INBOX", hello))
        listed = rpc("remindersPopup")
        row = next((r for r in listed.get("due", []) if r.get("subject") == "Sent test: hello"), {})
        check(f"the Reminders popup: from Anna, with Reply ({row})",
              row.get("from") == "From Anna Weber <anna.weber@example.com>" and row.get("actions") == ["Open", "Reply", "Snooze", "Done"], listed)

        print("Replying to it in Thunderbird")
        before = rpc("composeWindows")
        answer = rpc("handle", "reply", {"id": rem.get("id")})
        opened = wait_until(lambda: [w for w in rpc("composeWindows") if w not in before] or None, 30, 0.5) or []
        check("Reply opens a reply", answer.get("ok") and len(opened) == 1, (answer, opened))
        compose = opened[0] if opened else {"tabId": -1}
        details = wait_until(lambda: (d := rpc("composeDetails", compose["tabId"])) and d.get("to") and d, 30, 0.5) or {}
        check(f"…to Anna: {details.get('to')}", details.get("type") == "reply" and details.get("to") == [ANNA], details)
        sent = rpc("send", compose["tabId"], "sendNow")
        check("…sent", sent.get("ok"), sent)
        check("sending it ends the reminder", wait_until(lambda: now(hello).get("status") == "replied", 30, 1), now(hello))
        check("…and the Reminder tag comes off", wait_until(lambda: "rr_reminder" not in imap_flags("INBOX", hello), 30, 1), imap_flags("INBOX", hello))

        print("A reply from another device")
        question = new_id()
        append("INBOX", raw("Sent test: question", ANNA, ME, question, body="Can you check this?"))
        s.get_new_mail()
        wait_until(lambda: rpc("copies", question), 60, 1)
        rpc("select", tab["tabId"], [question])
        wait_until(lambda: button()["title"] == "Remind me about this email", 30, 0.5)
        rpc("sentPopup", tab["windowId"], {"choose": 1})
        wait_until(lambda: now(question).get("status") == "waiting", 30, 1)
        time.sleep(2)  # the reply's Date has whole seconds: written after the reminder was set
        append("Sent", raw("Re: Sent test: question", ME, ANNA, new_id(), refs=question, body="Checked it."), seen=True)
        s.get_new_mail()
        check("your reply in Sent, from another device, ends it, by the time it would be due",
              wait_until(lambda: now(question).get("status") == "replied", 180, 2), now(question))

        log = open(os.path.join(WORK, "tb.log"), errors="replace").read()
        problems = [line for line in log.splitlines() if "Reply Reminder" in line and ("Error" in line or "could not" in line)]
        check("no errors from the add-on in Thunderbird's log", not problems, problems[:5])
    finally:
        s.close()
    return summary()


if __name__ == "__main__":
    sys.exit(main())
