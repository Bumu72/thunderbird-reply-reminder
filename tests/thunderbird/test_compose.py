"""Step 1 in a real Thunderbird 153: setting a reminder while writing, what's
stored when the email is sent (right away or through the Outbox), closing
without sending, a failed send, the Reminders popup, and the toolbar bells on
light and dark themes.

An IMAP account on the test IMAP server (Sent copies) and a test SMTP server.
"""
import os
import sys
import time
from datetime import date, datetime, timedelta
from datetime import time as dtime

sys.path.insert(0, os.path.dirname(__file__))
from aiosmtpd.controller import Controller  # noqa: E402
from harness import (  # noqa: E402
    Session, Sink, check, icon_ink, imap_flags, mails_with, make_theme, message_ids, rpc, summary, wait_until)
from paths import BROKEN_SMTP_PORT, work_dir  # noqa: E402

WORK = work_dir("compose")


def working_days_after(start, n):
    day, found = start, 0
    while found < n:
        day += timedelta(days=1)
        if day.weekday() < 5:
            found += 1
    return day


def weeks_after(start, n):
    day = start + timedelta(days=7 * n)
    while day.weekday() >= 5:
        day += timedelta(days=1)
    return day


def at_nine(day):
    return int(datetime.combine(day, dtime(9)).timestamp() * 1000)


def at_eight(day):
    """The default time of day since 0.5.2."""
    return int(datetime.combine(day, dtime(8)).timestamp() * 1000)


def us_date(day):
    """Thunderbird's default date format in English (US): "Mon, Dec 14", and
    "Fri, Jan 1, 2027" for a day in another year."""
    year = f", {day.year}" if day.year != date.today().year else ""
    return f"{day.strftime('%a')}, {day.strftime('%b')} {day.day}{year}"


def plain(text):
    """Times like "9:00 AM" may use a narrow no-break space."""
    return (text or "").replace(" ", " ").replace(" ", " ")


def main():
    s = Session(WORK)
    try:
        identities = wait_until(lambda: rpc("identities"), 60, 1)
        check("Thunderbird runs with the add-on and the test account", any(i["email"] == "user@example.com" for i in identities), identities)
        today = date.today()
        due = {
            "In 3 days": working_days_after(today, 3),
            "In 1 week": weeks_after(today, 1),
            "In 2 weeks": weeks_after(today, 2),
        }

        print("Setting a reminder in the compose window")
        anna = rpc("newCompose", {
            "to": ["Anna Weber <anna.weber@example.com>"],
            "cc": ["Sofia Marin <sofia.marin@example.com>"],
            "subject": "Offer for the spring catalogue",
            "body": "<p>Hi Anna,</p><p>here is the offer.</p>",
        })
        time.sleep(1.5)
        popup = rpc("remindPopup", anna["windowId"], {"note": "Waiting for Anna to confirm the offer", "choose": 0})
        check("the Remind popup shows the three choices a new user gets", popup.get("names") == list(due), popup)
        check("…each with its date (working days, weeks)", popup.get("dates") == [us_date(d) for d in due.values()], (popup.get("dates"), [us_date(d) for d in due.values()]))
        check("…at 8:00 AM", all(plain(t) == "8:00 AM" for t in popup.get("times", [])), popup.get("times"))
        check("…nothing set yet", popup.get("armed") is None and set(popup.get("pressed", [])) == {"false"}, popup)
        check("…its texts come from _locales", popup.get("heading") == "Remind me if nobody has replied by" and plain(popup.get("foot")) == "Counted from when the email goes out. Working days only, at 8:00 AM.", popup)
        check("…no sideways scrolling", popup.get("overflowX") is False, popup)
        check("clicking In 3 days closes the popup", popup.get("closed") is True, popup)
        label = rpc("label", anna["tabId"])
        want = f"Remind · {due['In 3 days'].strftime('%a')} {due['In 3 days'].day}"
        check(f"the button shows the day: {label['label']}", label["label"] == want, label)
        check("…and the tooltip says when", plain(label["title"]) == f"Reminds you {us_date(due['In 3 days'])}, 8:00 AM if nobody has replied", label)
        ui = s.m.js("""
          const out = [];
          for (const win of Services.wm.getEnumerator("msgcompose")) {
            const button = win.document.querySelector('toolbarbutton[id*="a97de7b7"]');
            out.push(button ? { label: button.label, hidden: button.hidden } : null);
          }
          return out;
        """)
        check("…in the compose window's toolbar", bool(ui) and ui[0] and ui[0]["label"] == want and not ui[0]["hidden"], ui)
        pending = rpc("pending", anna["tabId"])
        check("choice and note wait with the window", pending and pending["choice"] == {"n": 3, "u": "d"} and pending["note"] == "Waiting for Anna to confirm the offer", pending)
        again = rpc("remindPopup", anna["windowId"], {})
        check("reopened: Reminder set, with the date", plain(again.get("armed")) == f"{us_date(due['In 3 days'])}, 8:00 AM", again)
        check("reopened: In 3 days is selected", again.get("pressed") == ["true", "false", "false"], again)
        check("reopened: the note is there", again.get("note") == "Waiting for Anna to confirm the offer", again)
        compose_windows = [h for h in s.m.handles() if h != s.main_window]
        if compose_windows:
            s.screenshot("compose-window", compose_windows[-1])

        print("Sending it")
        started = time.time()
        sent = rpc("send", anna["tabId"], "sendNow")
        check("sent", sent["ok"], sent)
        mail = wait_until(lambda: mails_with("Offer for the spring catalogue"), 30)
        reminders = wait_until(lambda: rpc("reminders"), 30)
        check("one reminder", len(reminders) == 1, reminders)
        rem = reminders[0] if reminders else {}
        check("its Message-ID is the one the email went out with", bool(mail) and rem.get("messageId") == mail[0]["message_id"], (rem.get("messageId"), mail and mail[0]["message_id"]))
        check("…and the one Thunderbird reports", rem.get("messageId") == sent.get("headerMessageId"), (rem.get("messageId"), sent))
        check("subject", rem.get("subject") == "Offer for the spring catalogue", rem)
        check("to: name and address", rem.get("to") == [{"name": "Anna Weber", "email": "anna.weber@example.com"}], rem.get("to"))
        check("cc: name and address", rem.get("cc") == [{"name": "Sofia Marin", "email": "sofia.marin@example.com"}], rem.get("cc"))
        check("note", rem.get("note") == "Waiting for Anna to confirm the offer", rem)
        check("identity", rem.get("identityId") == "id5", rem)
        check("the address it went out from", rem.get("from") == {"name": "Test User", "email": "user@example.com"}, rem.get("from"))
        check("counted from sending", started * 1000 - 2000 <= rem.get("sentAt", 0) <= time.time() * 1000 + 2000, rem)
        check("due 3 working days later at 8:00", rem.get("dueAt") == at_eight(due["In 3 days"]), (rem.get("dueAt"), at_eight(due["In 3 days"])))
        check("waiting, sent right away", rem.get("status") == "waiting" and rem.get("mode") == "sendNow", rem)
        check("the window's choice is used up", rpc("pending", anna["tabId"]) is None)
        check("the copy in Sent has the same Message-ID", wait_until(lambda: rem.get("messageId") in message_ids("Sent"), 30), message_ids("Sent"))
        check("…and the Waiting for reply tag, on by default, also on the mail server",
              wait_until(lambda: "rr_waiting" in imap_flags("Sent", rem["messageId"]), 30, 1), imap_flags("Sent", rem["messageId"]))

        print("Nothing added to the email")
        other = rpc("newCompose", {
            "to": ["Anna Weber <anna.weber@example.com>"],
            "cc": ["Sofia Marin <sofia.marin@example.com>"],
            "subject": "Without a reminder",
            "body": "<p>Hi Anna,</p><p>here is the offer.</p>",
        })
        time.sleep(1)
        rpc("send", other["tabId"], "sendNow")
        without = wait_until(lambda: mails_with("Without a reminder"), 30)
        names = lambda m: sorted(k.lower() for k in m["msg"].keys())  # noqa: E731
        check("an email with a reminder has the same headers as one without", bool(without) and names(mail[0]) == names(without[0]),
              (names(mail[0]), without and names(without[0])))
        check("…and nothing in it mentions a reminder", b"remind" not in mail[0]["raw"].lower())
        check("…and an email without a reminder makes none", len(rpc("reminders")) == 1)

        print("Closing without sending")
        draft = rpc("newCompose", {"to": ["carmen.ruiz@example.com"], "subject": "Never sent"})
        time.sleep(1)
        rpc("handle", "setChoice", {"tabId": draft["tabId"], "choice": {"n": 1, "u": "d"}})
        rpc("closeTab", draft["tabId"])
        time.sleep(2)
        check("closed without sending: no reminder", len(rpc("reminders")) == 1)
        left = rpc("pending", draft["tabId"])
        check("…the choice is marked for dropping", bool(left) and bool(left.get("closedAt")), left)

        print("The Outbox")
        later = rpc("newCompose", {"to": ["Elena Popescu <elena.popescu@example.com>"], "subject": "Photos for the brochure", "body": "<p>Hi Elena</p>"})
        time.sleep(1)
        rpc("handle", "setChoice", {"tabId": later["tabId"], "choice": {"n": 1, "u": "w"}, "note": ""})
        queued = rpc("send", later["tabId"], "sendLater")
        check("queued in the Outbox", queued["ok"] and queued["mode"] == "sendLater", queued)
        both = wait_until(lambda: (lambda r: r if len(r) == 2 else None)(rpc("reminders")), 20) or []
        outbox = [r for r in both if r["subject"] == "Photos for the brochure"]
        check("a reminder for the email in the Outbox", len(outbox) == 1, both)
        outbox = outbox[0] if outbox else {}
        check("…counted from clicking Send", outbox.get("dueAt") == at_eight(due["In 1 week"]) and outbox.get("mode") == "sendLater", outbox)
        check("…not sent yet", not mails_with("Photos for the brochure"))
        s.m.js("""
          const sendLater = Cc["@mozilla.org/messengercompose/sendlater;1"].getService(Ci.nsIMsgSendLater);
          sendLater.sendUnsentMessages(MailServices.accounts.getIdentity("id5"));
          return true;
        """)
        out_mail = wait_until(lambda: mails_with("Photos for the brochure"), 60)
        check("sent from the Outbox with the Message-ID the reminder has", bool(out_mail) and out_mail[0]["message_id"] == outbox.get("messageId"),
              (out_mail and out_mail[0]["message_id"], outbox.get("messageId")))
        # Thunderbird drops the Outbox copy's tags when it sends it; the copy in
        # Sent gets the Waiting for reply tag as soon as the Outbox copy goes,
        # not at the next regular check (half an hour later at most).
        check("…its copy in Sent gets the Waiting for reply tag right away",
              wait_until(lambda: "rr_waiting" in imap_flags("Sent", outbox.get("messageId")), 20, 1), imap_flags("Sent", outbox.get("messageId")))

        print("The Reminders popup")
        rpc("updateReminder", rem["id"], {"dueAt": int(time.time() * 1000) - 60000})
        listed = rpc("remindersPopup")
        check("one due", listed.get("dueHeading") == "Due · 1", listed)
        check("one waiting", listed.get("waitingHeading") == "Waiting for a reply · 1", listed)
        first = (listed.get("due") or [{}])[0]
        check("due: subject", first.get("subject") == "Offer for the spring catalogue", first)
        check("due: name and address", first.get("to") == "To Anna Weber <anna.weber@example.com> and 1 more", first)
        check("due: which of your two addresses it went out from", first.get("from") == "From user@example.com", first)
        check("due: since when", (first.get("when") or "").startswith(f"No reply since {us_date(today)}"), first)
        check("due: note", first.get("note") == "“Waiting for Anna to confirm the offer”", first)
        waiting = (listed.get("waiting") or [{}])[0]
        check("waiting: name and address", waiting.get("to") == "To Elena Popescu <elena.popescu@example.com>", waiting)
        check("waiting: when", plain(waiting.get("when")) == f"Sent {us_date(today)} · reminds you {us_date(due['In 1 week'])}, 8:00 AM", waiting)
        check("remove button named", waiting.get("removeLabel") == "Remove reminder", waiting)

        print("Opening an email from the list")
        opened = rpc("handle", "open", {"id": rem["id"]})
        check("opens", opened.get("ok"), opened)
        shown = wait_until(lambda: rpc("displayedMessages"), 20) or []
        check("…your sent email", rem["messageId"] in shown, shown)

        print("A failed send")
        before = len(rpc("reminders"))
        broken = rpc("newCompose", {"identityId": "id6", "to": ["nobody@example.com"], "subject": "Server is down"})
        time.sleep(1)
        rpc("handle", "setChoice", {"tabId": broken["tabId"], "choice": {"n": 2, "u": "d"}})
        rpc("sendNoWait", broken["tabId"], "sendNow")
        alerts = wait_until(s.dismiss_alerts, 90, 1) or []
        check("Thunderbird says sending failed", any("Sending of the message failed" in a for a in alerts),
              [a[:160] for a in alerts])
        failed_send = wait_until(lambda: rpc("sendResult", broken["tabId"]), 60, 1) or {}
        # Thunderbird 153 reports this failed send as done, without naming an email.
        check("…and doesn't name a sent email", not failed_send.get("headerMessageId"), failed_send)
        time.sleep(1)
        check("…makes no reminder", len(rpc("reminders")) == before)
        check("…the email stays open", broken["tabId"] in rpc("composeTabs"))
        still = rpc("pending", broken["tabId"])
        check("…and the reminder stays set for the next try",
              bool(still) and still.get("choice") == {"n": 2, "u": "d"} and not still.get("closedAt"), still)

        print("Sending again once the server is back")
        server_back = Controller(Sink(), hostname="127.0.0.1", port=BROKEN_SMTP_PORT)
        server_back.start()
        try:
            rpc("sendNoWait", broken["tabId"], "sendNow")
            again = wait_until(lambda: rpc("sendResult", broken["tabId"]), 60, 1) or {}
            arrived = wait_until(lambda: mails_with("Server is down"), 30, 1) or []
            check("the email goes out", len(arrived) == 1 and bool(again.get("headerMessageId")), again)
            made = wait_until(lambda: [r for r in rpc("reminders") if r["subject"] == "Server is down"], 20, 1) or []
            check("…and now gets its reminder", len(made) == 1 and len(rpc("reminders")) == before + 1, made)
            if made and arrived:
                check("…matching the email that went out", made[0]["messageId"] == arrived[0]["message_id"],
                      (made[0]["messageId"], arrived[0]["message_id"]))
                check("…with the choice made before the failed try", made[0]["choice"] == {"n": 2, "u": "d"},
                      made[0]["choice"])
        finally:
            server_back.stop()

        print("The bells on light and dark themes")
        # Thunderbird 153 shows an add-on's light and dark icon the wrong way
        # round, so the bell changes colour by itself. Bigger pixels make the
        # thin lines easy to measure.
        s.m.js("Services.prefs.setStringPref('layout.css.devPixelsPerPx', '2'); return true;")
        before = set(s.m.handles())
        themed = rpc("newCompose", {"identityId": "id5", "to": ["elena@example.com"], "subject": "Themes"})
        compose = wait_until(lambda: [h for h in s.m.handles() if h not in before], 20) or [None]
        light_theme = make_theme(WORK, "light", {
            "frame": "#f3e9c6", "tab_background_text": "#3a2f10", "toolbar": "#fbf5df", "toolbar_text": "#3a2f10"})
        dark_theme = make_theme(WORK, "dark", {
            "frame": "#1f2430", "tab_background_text": "#e8eaf0", "toolbar": "#2a3140", "toolbar_text": "#e8eaf0"})
        for name, theme, dark in (("Thunderbird's Dark theme", "thunderbird-compact-dark@mozilla.org", True),
                                  ("a dark theme", dark_theme, True),
                                  ("a light theme", light_theme, False),
                                  ("the default theme", "default-theme@mozilla.org", False)):
            active = s.use_theme(theme)
            time.sleep(2)
            for window, label, handle in (("main", "Reminders", None), ("compose", "Remind", compose[0])):
                rect = s.icon_rect(window, label)
                shot = s.screenshot(f"theme-{label}-{os.path.basename(theme).split('@')[0]}", handle)
                ink, background = icon_ink(shot, rect) if rect else (None, None)
                ok = rect is not None and abs(ink - background) > 100 and (ink > background) == dark
                check(f"{name}: the {label} bell is {'light' if dark else 'dark'} and stands out", ok,
                      {"theme": active, "bell": ink, "background": background, "icon": rect})
        rpc("closeTab", themed["tabId"])
        s.m.js("Services.prefs.clearUserPref('layout.css.devPixelsPerPx'); return true;")
    finally:
        s.close()
    return summary()


if __name__ == "__main__":
    sys.exit(main())
