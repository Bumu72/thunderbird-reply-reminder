"""Step 4b in a real Thunderbird 153: Write follow-up, Remind for every new
email, and the settings page.

Write follow-up in the Reminders popup opens Reply all to your own email: to
the same people, from the same address, with Remind already on for the same
delay and the same note. While it's open, the button brings it back rather
than opening another. Sending it moves the reminder to the follow-up and ends
the first one, whose No reply tag comes off, also on the mail server; nothing
is added to the email. A reply to either email then ends it, except a reply
written before the follow-up went out. Closing the follow-up without sending
it leaves the reminder as it was.

With Remind on for every new email, a new email starts with the chosen delay,
and "Don't remind me" still turns it off.

The settings page opens in a window of its own, without an address bar, comes
back to that window rather than opening another, and reopens at the size you
left it; it opens in a tab if you prefer, and it is also inside Add-ons and
Themes. What you change there applies at once: the Reminders button then
opens the full list, and the Remind popup offers the choices you typed.

Thunderbird checks all folders for new mail (mail.check_all_imap_folders_for_new),
as the user has set it up.
"""
import email.utils
import os
import sys
import time
from datetime import date

sys.path.insert(0, os.path.dirname(__file__))
from harness import OLD_DEFAULTS  # noqa: E402
from harness import Session, append, check, imap_flags, mails_with, rpc, summary, wait_until  # noqa: E402
from paths import work_dir  # noqa: E402
from test_compose import at_nine, working_days_after  # noqa: E402
from test_sent import ANNA, LUCIA, ME, new_id, raw  # noqa: E402

WORK = work_dir("settings")
SETTINGS_TITLE = "Reply Reminder settings"

# Address bars in the windows showing the settings: Thunderbird's content
# tabs have one, a window of the add-on's own doesn't.
ADDRESS_BARS = """
  const out = [];
  for (const win of Services.wm.getEnumerator(null)) {
    if (win.document.title.startsWith(arguments[0])) {
      out.push({
        windowType: win.document.documentElement.getAttribute("windowtype"),
        addressBars: [...win.document.querySelectorAll(".contentTabUrlInput, .contentTabAddress, #urlbar")].filter(el => el.checkVisibility()).length,
      });
    }
  }
  return out;
"""

# A click on the Reminders button in the main window's toolbar.
CLICK_REMINDERS = """
  const button = [...document.querySelectorAll("toolbarbutton, button")].find(el => (el.getAttribute("label") || "") == "Reminders");
  if (!button) {
    return false;
  }
  button.click();
  return true;
"""

# The settings inside Add-ons and Themes.
EMBEDDED = """
  const tabmail = document.getElementById("tabmail");
  const info = tabmail.tabInfo.find(t => t.browser?.currentURI?.spec.startsWith("about:addons"));
  if (!info) {
    return { tab: false };
  }
  const doc = info.browser.contentDocument;
  const inline = doc?.querySelector("inline-options-browser browser, browser#addon-inline-options");
  return {
    tab: true,
    selected: tabmail.currentTabInfo === info,
    url: inline?.currentURI?.spec ?? null,
    title: inline?.contentTitle ?? null,
    height: inline ? Math.round(inline.getBoundingClientRect().height) : null,
  };
"""


def sent_email(subject, message_id, days_ago):
    """An email you sent to Anna, with Lucía in Cc."""
    lines = [
        f"From: {ME}",
        f"To: {ANNA}",
        f"Cc: {LUCIA}",
        f"Subject: {subject}",
        f"Date: {email.utils.formatdate(time.time() - days_ago * 86400, localtime=True)}",
        f"Message-ID: <{message_id}>",
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=UTF-8",
        "",
        "Hi Anna, could you send the final photos?",
        "",
    ]
    return "\r\n".join(lines).encode()


def main():
    s = Session(WORK, prefs={"mail.check_all_imap_folders_for_new": True})
    try:
        identities = wait_until(lambda: rpc("identities"), 60, 1)
        rpc("setSettings", OLD_DEFAULTS)
        check("Thunderbird runs with the add-on and the test account", any(i["email"] == "user@example.com" for i in identities), identities)
        s.get_new_mail()
        time.sleep(3)
        today = date.today()

        def by_mid(mid):
            return next((r for r in rpc("allReminders") if r["messageId"] == mid), {})

        def make_due(subject, days_ago, note=""):
            mid = new_id()
            append("Sent", sent_email(subject, mid, days_ago), seen=True)
            s.get_new_mail()
            check(f"Thunderbird has “{subject}”", wait_until(lambda: rpc("copies", mid), 90, 1))
            tab = rpc("mailTab")
            numbers = rpc("select", tab["tabId"], [mid])
            rpc("handle", "setSent", {"messageIds": numbers, "choice": {"n": 3, "u": "d"}, "note": note, "earlierReplies": []})
            rpc("updateReminder", by_mid(mid)["id"], {"dueAt": int(time.time() * 1000) - 60_000})
            rpc("handle", "listAll", {})
            check(f"…its reminder is due", wait_until(lambda: by_mid(mid).get("status") == "due", 30, 1), by_mid(mid))
            return mid

        print("An email you sent to Anna, Lucía in Cc, with a reminder that is due")
        original = make_due("Follow-up test: brochure", 4, note="Need the final photos")
        first = by_mid(original)
        check("…with the No reply tag, also on the mail server", wait_until(lambda: "rr_noreply" in imap_flags("Sent", original), 30, 1), imap_flags("Sent", original))

        print("Write follow-up")
        rpc("focusMain")
        before = rpc("composeWindows")
        r = rpc("popupFollow", {"subject": "Follow-up test: brochure"})
        check(f"the button: {r.get('label')}", r.get("label") == "Write follow-up" and r.get("primary"), r)
        check("…closes the popup", r.get("closed"), r)
        opened = wait_until(lambda: [w for w in rpc("composeWindows") if w not in before] or None, 30, 0.5) or []
        check("…and opens a compose window", len(opened) == 1, (before, rpc("composeWindows")))
        compose = opened[0] if opened else {"tabId": -1, "windowId": -1}
        details = wait_until(lambda: (d := rpc("composeDetails", compose["tabId"])) and d.get("to") and d, 30, 0.5) or {}
        check(f"…Reply all to your email: {details.get('subject')}", details.get("type") == "reply" and details.get("subject") == "Re: Follow-up test: brochure", details)
        check(f"…to the same people: {details.get('to')} / Cc {details.get('cc')}", details.get("to") == [ANNA] and details.get("cc") == [LUCIA] and not details.get("bcc"), details)
        check("…from the same address", details.get("identityId") == "id5", details)
        due3 = working_days_after(today, 3)
        want = f"Remind · {due3.strftime('%a')} {due3.day}"
        label = wait_until(lambda: (x := rpc("label", compose["tabId"])) and x["label"] == want and x, 20, 0.5) or rpc("label", compose["tabId"])
        check(f"…Remind already on, the same delay counted from now: {label.get('label')}", label.get("label") == want, (label, want))
        pending = rpc("pending", compose["tabId"]) or {}
        check("…with the same note", pending.get("followUpOf") == first["id"] and pending.get("choice") == {"n": 3, "u": "d"} and pending.get("note") == "Need the final photos", pending)
        note = rpc("followNote", compose["windowId"])
        check(f"…and its popup says what it follows: {note.get('note')}",
              (note.get("note") or "").startswith("Follow-up to “Follow-up test: brochure”, sent ") and note["note"].endswith("When you send it, the reminder moves to this email."), note)
        if opened:
            added = [h for h in s.m.handles() if h != s.main_window]
            if added:
                s.screenshot("follow-up-compose", added[-1])

        print("While it's open")
        rpc("focusMain")
        popup = rpc("remindersPopup")
        item = next((i for i in popup.get("due", []) if i["subject"] == "Follow-up test: brochure"), {})
        check(f"the popup offers it back: {item.get('actions')}", item.get("actions") == ["Open", "Follow-up open", "Snooze", "Done"], popup)
        r = rpc("popupFollow", {"subject": "Follow-up test: brochure"})
        check("…clicking it closes the popup", r.get("label") == "Follow-up open" and r.get("closed"), r)
        time.sleep(2)
        check("…and doesn't open a second one", len(rpc("composeWindows")) == len(before) + 1, rpc("composeWindows"))

        print("Sending it")
        sent = rpc("send", compose["tabId"], "sendNow")
        check("sent", sent.get("ok"), sent)
        mail = wait_until(lambda: mails_with("Re: Follow-up test: brochure"), 30) or []
        msg = mail[0]["msg"] if mail else {}
        check(f"it answers your email: In-Reply-To {msg.get('In-Reply-To') if mail else None}",
              bool(mail) and msg.get("In-Reply-To", "").strip() == f"<{original}>" and f"<{original}>" in msg.get("References", ""), mail and str(msg)[:400])
        check(f"…and goes to both: {mail[0]['rcpt'] if mail else None}",
              bool(mail) and sorted(mail[0]["rcpt"]) == ["anna.weber@example.com", "lucia.fernandez@example.com"], mail and mail[0]["rcpt"])
        names = [name.lower() for name in msg.keys()] if mail else []
        check("…with nothing added to it", bool(mail) and not any("remind" in n for n in names) and b"Reply Reminder" not in mail[0]["raw"], names)
        follow_mid = mail[0]["message_id"] if mail else None
        follow = wait_until(lambda: by_mid(follow_mid) or None, 30, 0.5) or {}
        check("the reminder moves to the follow-up", follow.get("status") == "waiting" and follow.get("followUpOf") == first["id"], follow)
        check(f"…due {due3.strftime('%a')} {due3.day}, 9:00, with the note", follow.get("dueAt") == at_nine(due3) and follow.get("note") == "Need the final photos", (follow.get("dueAt"), at_nine(due3), follow.get("note")))
        check("…and still knows your first email", follow.get("alsoIds") == [original], follow)
        earlier = by_mid(original)
        check("the first one ends, marked as followed up", earlier.get("status") == "done" and earlier.get("followedUpAt") and earlier.get("followedUpBy") == follow.get("id"), earlier)
        check("…its No reply tag comes off, also on the mail server", wait_until(lambda: "rr_noreply" not in imap_flags("Sent", original), 30, 1), imap_flags("Sent", original))
        check("…and nothing is due", wait_until(lambda: rpc("badge")["text"] == "", 10, 0.5), rpc("badge"))
        rpc("handle", "openList", {})
        page = rpc("listPage", {"waitFor": {"id": follow.get("id"), "status": "Waiting"}})
        rows = {row["id"]: row for row in page.get("rows", [])}
        check(f"the full list shows both: {rows.get(follow.get('id'), {}).get('note')} / {rows.get(first['id'], {}).get('note')}",
              rows.get(follow.get("id"), {}).get("note") == "follow-up" and (rows.get(first["id"], {}).get("note") or "").startswith("followed up "), page)
        rpc("closeList")

        print("A late reply to your first email, written before the follow-up")
        append("INBOX", raw("Re: Follow-up test: brochure", ANNA, ME, new_id(), refs=original, days_ago=0.05, body="Sorry, missed this."))
        s.get_new_mail()
        time.sleep(10)
        check("it doesn't end the follow-up's reminder", by_mid(follow_mid).get("status") == "waiting", by_mid(follow_mid))

        print("A reply to your first email, after the follow-up")
        append("INBOX", raw("Re: Follow-up test: brochure", LUCIA, ME, new_id(), refs=original, body="Here they are."))
        s.get_new_mail()
        check("it ends the follow-up's reminder", wait_until(lambda: by_mid(follow_mid).get("status") == "replied", 60, 1), by_mid(follow_mid))
        check("…from Lucía", (by_mid(follow_mid).get("replyFrom") or {}).get("email") == "lucia.fernandez@example.com", by_mid(follow_mid))

        print("Closing a follow-up without sending it")
        contract = make_due("Follow-up test: contract", 5)
        rpc("focusMain")
        before = rpc("composeWindows")
        r = rpc("popupFollow", {"subject": "Follow-up test: contract"})
        opened = wait_until(lambda: [w for w in rpc("composeWindows") if w not in before] or None, 30, 0.5) or []
        check("Write follow-up opens it", r.get("closed") and len(opened) == 1, (r, opened))
        if opened:
            rpc("closeTab", opened[0]["tabId"])
        check("closed", wait_until(lambda: rpc("composeWindows") == before, 20, 0.5), rpc("composeWindows"))
        rpc("focusMain")
        popup = rpc("remindersPopup")
        item = next((i for i in popup.get("due", []) if i["subject"] == "Follow-up test: contract"), {})
        check(f"the reminder is due as before: {item.get('actions')}", item.get("actions") == ["Open", "Write follow-up", "Snooze", "Done"], popup)
        check("…and no other reminder", by_mid(contract).get("status") == "due" and len(rpc("reminders")) == 1, rpc("reminders"))
        rpc("handle", "done", {"ids": [by_mid(contract)["id"]]})

        print("Remind for every new email")
        rpc("setSettings", {"remindByDefault": True, "defaultChoice": {"n": 2, "u": "d"}})
        due2 = working_days_after(today, 2)
        want = f"Remind · {due2.strftime('%a')} {due2.day}"
        new = rpc("newCompose", {"to": [ANNA], "subject": "Default test: on", "body": "<p>Hi Anna</p>"})
        label = wait_until(lambda: (x := rpc("label", new["tabId"])) and x["label"] == want and x, 20, 0.5) or rpc("label", new["tabId"])
        check(f"a new email starts with Remind on, In 2 days: {label.get('label')}", label.get("label") == want, (label, want))
        check("…as the setting says", (rpc("pending", new["tabId"]) or {}).get("byDefault") is True, rpc("pending", new["tabId"]))
        rpc("send", new["tabId"], "sendNow")
        mail = wait_until(lambda: mails_with("Default test: on"), 30) or []
        rem = wait_until(lambda: mail and by_mid(mail[0]["message_id"]) or None, 30, 0.5) or {}
        check("…and sending it sets the reminder", rem.get("status") == "waiting" and rem.get("dueAt") == at_nine(due2), rem)
        off = rpc("newCompose", {"to": [ANNA], "subject": "Default test: off", "body": "<p>Hi Anna</p>"})
        wait_until(lambda: rpc("label", off["tabId"])["label"] == want, 20, 0.5)
        popup = rpc("remindPopup", off["windowId"], {"clear": True})
        check("Don't remind me turns it off", popup.get("armedAfterClear") is False and rpc("label", off["tabId"])["label"] == "Remind", (popup, rpc("label", off["tabId"])))
        rpc("send", off["tabId"], "sendNow")
        mail = wait_until(lambda: mails_with("Default test: off"), 30) or []
        time.sleep(2)
        check("…then no reminder", bool(mail) and not by_mid(mail[0]["message_id"]), mail and by_mid(mail[0]["message_id"]))
        rpc("setSettings", {"remindByDefault": False})

        print("The settings page")
        rpc("handle", "openSettings", {})
        places = wait_until(lambda: rpc("settingsPlaces") or None, 30, 0.5) or []
        check(f"it opens in a window of its own ({places})", len(places) == 1 and places[0]["in"] == "window" and places[0]["type"] == "popup" and places[0]["title"] == SETTINGS_TITLE, places)
        bars = s.m.js(ADDRESS_BARS, [SETTINGS_TITLE])
        check(f"…without an address bar ({bars})", bars and all(b["addressBars"] == 0 for b in bars), bars)
        check(f"…at its usual size ({places[0].get('width') if places else None} × {places[0].get('height') if places else None})",
              places and places[0]["width"] == 760 and places[0]["height"] == 760, places)
        page = rpc("settingsPage", {})
        check(f"…showing the settings: {page.get('heading')}", page.get("heading") == SETTINGS_TITLE and page.get("choices") == ["1d", "2d", "3d", "1w", "2w"], page)
        check(f"…as they are ({page.get('switches')})",
              page.get("switches") == {"badge": True, "tagNoReply": True, "tagWaiting": False, "notify": False, "remindByDefault": False,
                                       "workingDaysOnly": True, "bounceDue": True, "endOnReply": True, "testMode": False}
              and page.get("clickOpens") == "popup" and page.get("listOpensIn") == "window", page)
        check("…without a sideways scrollbar", page.get("overflowX") is False, page)
        added = [h for h in s.m.handles() if h != s.main_window]
        if added:
            s.screenshot("settings-window", added[-1])
        rpc("focusMain")
        rpc("handle", "openSettings", {})
        time.sleep(1)
        again = rpc("settingsPlaces")
        check(f"opening the settings again comes back to that window ({again})", [p["id"] for p in again] == [places[0]["id"]] if places else False, again)

        print("A change applies at once: the Reminders button opens the full list")
        r = rpc("settingsPage", {"click": "label:has(input[name='clickOpens'][value='list'])"})
        check(f"clicked: {r.get('after', {}).get('saved')}", r.get("after", {}).get("clickOpens") == "list" and r["after"]["saved"] == "Saved", r)
        check("…saved", (rpc("stored", "settings") or {}).get("clickOpens") == "list", rpc("stored", "settings"))
        check("…the button has no popup now", wait_until(lambda: rpc("actionPopup") == "", 10, 0.5), rpc("actionPopup"))
        rpc("focusMain")
        check("clicking the Reminders button", s.m.js(CLICK_REMINDERS))
        lists = wait_until(lambda: rpc("listPlaces") or None, 30, 0.5) or []
        check(f"…opens the full list ({lists})", len(lists) == 1 and lists[0]["title"] == "Reminders", lists)
        rpc("closeList")
        r = rpc("settingsPage", {"click": "label:has(input[name='clickOpens'][value='popup'])"})
        check("back to the popup", wait_until(lambda: (rpc("actionPopup") or "").endswith("reminders/popup.html"), 10, 0.5), rpc("actionPopup"))

        print("The choices")
        r = rpc("settingsPage", {"choice": {"index": 1, "n": 4}})
        check(f"In 2 days → In 4 days: saved ({r.get('after', {}).get('saved')})",
              [f"{c['n']}{c['u']}" for c in (rpc("stored", "settings") or {}).get("choices", [])] == ["1d", "3d", "4d", "1w", "2w"], rpc("stored", "settings"))
        new = rpc("newCompose", {"to": [ANNA], "subject": "Choices test"})
        time.sleep(1.5)
        popup = rpc("remindPopup", new["windowId"], {})
        check(f"the Remind popup offers them: {popup.get('names')}", popup.get("names") == ["Tomorrow", "In 3 days", "In 4 days", "In 1 week", "In 2 weeks"], popup)
        rpc("closeTab", new["tabId"])

        print("The window's size is remembered")
        rpc("resizeSettingsWindow", 700, 600)
        saved = wait_until(lambda: (x := rpc("stored", "settingsBounds")) and x.get("width") == 700 and x, 15, 0.5) or rpc("stored", "settingsBounds")
        check(f"the settings note their new size ({saved})", saved and saved.get("width") == 700 and saved.get("height") == 600, saved)
        rpc("closeSettings")
        check("closed", wait_until(lambda: rpc("settingsPlaces") == [], 10, 0.5), rpc("settingsPlaces"))
        rpc("handle", "openSettings", {})
        later = wait_until(lambda: rpc("settingsPlaces") or None, 30, 0.5) or []
        check(f"opening them again: a new window, at that size ({later})",
              len(later) == 1 and later[0]["in"] == "window" and later[0]["width"] == 700 and later[0]["height"] == 600, later)
        rpc("closeSettings")
        wait_until(lambda: rpc("settingsPlaces") == [], 10, 0.5)

        print("In a tab, if you prefer")
        rpc("setSettings", {"listOpensIn": "tab"})
        rpc("handle", "openSettings", {})
        tabs = wait_until(lambda: rpc("settingsPlaces") or None, 30, 0.5) or []
        check(f"the settings open in a tab ({tabs})", len(tabs) == 1 and tabs[0]["in"] == "tab" and tabs[0]["type"] == "content" and tabs[0]["active"], tabs)
        check("…showing the settings", rpc("settingsPage", {}).get("heading") == SETTINGS_TITLE)
        rpc("closeSettings")
        wait_until(lambda: rpc("settingsPlaces") == [], 10, 0.5)
        rpc("setSettings", {"listOpensIn": "window"})

        print("Inside Add-ons and Themes")
        keys = ("settingsTab", "settingsWindow")
        before = {k: v for k, v in rpc("session").items() if k in keys}
        rpc("openOptionsPage")
        embedded = wait_until(lambda: (x := s.m.js(EMBEDDED)) and x.get("title") == SETTINGS_TITLE and x, 30, 0.5) or s.m.js(EMBEDDED)
        check(f"the settings show there too ({embedded})",
              embedded.get("tab") and (embedded.get("url") or "").endswith("/options/options.html") and embedded.get("title") == SETTINGS_TITLE, embedded)
        time.sleep(1)
        after = {k: v for k, v in rpc("session").items() if k in keys}
        check(f"…without taking it for a tab or a window of their own ({before} → {after})", after == before, (before, after))
        s.screenshot("settings-addons-manager")

        log = open(os.path.join(WORK, "tb.log"), errors="replace").read()
        problems = [line for line in log.splitlines() if "Reply Reminder" in line and ("Error" in line or "could not" in line)]
        check("no errors from the add-on in Thunderbird's log", not problems, problems[:5])
    finally:
        s.close()
    return summary()


if __name__ == "__main__":
    sys.exit(main())
