"""Step 4 in a real Thunderbird 153: Snooze, Done and Undo in the Reminders
popup, "Show all reminders", and the full list.

Done and Snooze in the popup take the No reply tag off, also on the mail
server, and Undo puts it back. "Show all reminders" opens the full list in a
window of its own, without an address bar, and comes back to that window
rather than opening another; set to, it opens in a tab instead. The list
loads again by itself when a reply comes in; Done and Remove work on the
rows you select, with Undo. An email opened from it comes to the front. The
history keeps replied and done reminders for as long as the settings say,
and the window opens again at the size you left it.

Thunderbird checks all folders for new mail (mail.check_all_imap_folders_for_new),
as the user has set it up.
"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
from harness import OLD_DEFAULTS  # noqa: E402
from harness import Session, append, check, imap_flags, rpc, summary, wait_until  # noqa: E402
from paths import work_dir  # noqa: E402
from test_sent import ANNA, LUCIA, ME, new_id, raw  # noqa: E402

WORK = work_dir("list")
DAY_MS = 86_400_000

# Address bars in the windows showing the full list: Thunderbird's content
# tabs have one, a window of the add-on's own doesn't.
ADDRESS_BARS = """
  const out = [];
  for (const win of Services.wm.getEnumerator(null)) {
    if (win.document.title.startsWith("Reminders")) {
      out.push({
        windowType: win.document.documentElement.getAttribute("windowtype"),
        addressBars: [...win.document.querySelectorAll(".contentTabUrlInput, .contentTabAddress, #urlbar")].filter(el => el.checkVisibility()).length,
      });
    }
  }
  return out;
"""


def main():
    s = Session(WORK, prefs={"mail.check_all_imap_folders_for_new": True})
    try:
        identities = wait_until(lambda: rpc("identities"), 60, 1)
        rpc("setSettings", OLD_DEFAULTS)
        check("Thunderbird runs with the add-on and the test account", any(i["email"] == "user@example.com" for i in identities), identities)
        s.get_new_mail()
        time.sleep(3)

        print("Three emails you sent, each with a reminder")
        photos, contract, offer = new_id(), new_id(), new_id()
        append("Sent", raw("List test: photos", ME, ANNA, photos, days_ago=3), seen=True)
        append("Sent", raw("List test: contract", ME, LUCIA, contract, days_ago=2), seen=True)
        append("Sent", raw("List test: offer", ME, ANNA, offer, days_ago=1), seen=True)
        s.get_new_mail()
        check("Thunderbird has them", wait_until(lambda: all(rpc("copies", mid) for mid in (photos, contract, offer)), 90, 1))
        tab = rpc("mailTab")
        numbers = rpc("select", tab["tabId"], [photos, contract, offer])
        set_ = rpc("handle", "setSent", {"messageIds": numbers, "choice": {"n": 1, "u": "w"}, "note": "", "earlierReplies": []})
        check("reminders set on all three", set_.get("ok") and len(rpc("reminders")) == 3, (set_, rpc("reminders")))

        def now(mid):
            return next((r for r in rpc("allReminders") if r["messageId"] == mid), {})

        ids = {mid: now(mid)["id"] for mid in (photos, contract, offer)}

        print("Two become due")
        past = int(time.time() * 1000) - 60_000
        for mid in (photos, contract):
            rpc("updateReminder", ids[mid], {"dueAt": past})
        rpc("handle", "listAll", {})
        check("both are due", wait_until(lambda: now(photos).get("status") == "due" and now(contract).get("status") == "due", 30, 1), (now(photos), now(contract)))
        check("…with the No reply tag, also on the mail server",
              wait_until(lambda: "rr_noreply" in imap_flags("Sent", photos) and "rr_noreply" in imap_flags("Sent", contract), 30, 1),
              (imap_flags("Sent", photos), imap_flags("Sent", contract)))
        check("the Reminders button counts 2", wait_until(lambda: rpc("badge")["text"] == "2", 10, 0.5), rpc("badge"))

        print("The Reminders popup")
        popup = rpc("remindersPopup")
        due = {item["subject"]: item for item in popup.get("due", [])}
        check(f"due: {sorted(due)}", sorted(due) == ["List test: contract", "List test: photos"], popup)
        check("due ones offer Open, Write follow-up, Snooze and Done",
              due and all(i["actions"] == ["Open", "Write follow-up", "Snooze", "Done"] and i["removeLabel"] is None for i in due.values()), popup)
        check("the waiting one keeps its ×", [i["removeLabel"] for i in popup.get("waiting", [])] == ["Remove reminder"], popup)
        check(f"…and a link to the full list: {popup.get('showAll')}", popup.get("showAll") == "Show all reminders", popup)

        print("Done, then Undo")
        r = rpc("popupAct", {"subject": "List test: photos", "act": "done", "undo": True})
        check(f"Done says so: {r.get('toast')}", r.get("toast") == "“List test: photos” marked as done.", r)
        check("…the reminder leaves the popup", r.get("stillDue") is False, r)
        check("…and Undo brings it back", r.get("dueAfterUndo"), r)
        check("it's due again", wait_until(lambda: now(photos).get("status") == "due", 10, 0.5), now(photos))
        check("…with its tag, also on the mail server", wait_until(lambda: "rr_noreply" in imap_flags("Sent", photos), 30, 1), imap_flags("Sent", photos))
        check("…and counted", wait_until(lambda: rpc("badge")["text"] == "2", 10, 0.5), rpc("badge"))

        print("Snooze")
        r = rpc("popupAct", {"subject": "List test: photos", "act": "snooze", "choice": 0})
        check(f"the choices: {r.get('choices')}", r.get("choices") == ["Tomorrow", "In 3 days", "In 1 week", "Pick date & time"], r)
        check(f"Snooze says until when: {r.get('toast')}", r.get("toast") == f"Snoozed until {(r.get('dates') or ['?'])[0]}.", r)
        check("it waits again, until tomorrow or later",
              wait_until(lambda: now(photos).get("status") == "waiting", 10, 0.5) and now(photos)["dueAt"] > time.time() * 1000 + 3_600_000, now(photos))
        check("…its tag is off, also on the mail server", wait_until(lambda: "rr_noreply" not in imap_flags("Sent", photos), 30, 1), imap_flags("Sent", photos))
        check("…and the button counts 1", wait_until(lambda: rpc("badge")["text"] == "1", 10, 0.5), rpc("badge"))

        print("Done")
        r = rpc("popupAct", {"subject": "List test: contract", "act": "done"})
        check(f"Done: {r.get('toast')}", r.get("toast") == "“List test: contract” marked as done.", r)
        check("it's done", wait_until(lambda: now(contract).get("status") == "done", 10, 0.5), now(contract))
        check("…its tag is off, also on the mail server", wait_until(lambda: "rr_noreply" not in imap_flags("Sent", contract), 30, 1), imap_flags("Sent", contract))
        check("…and the button shows no count", wait_until(lambda: rpc("badge")["text"] == "", 10, 0.5), rpc("badge"))

        print("Show all reminders")
        handles = set(s.m.handles())
        r = rpc("showAll")
        check(f"the link: {r.get('label')}", r.get("label") == "Show all reminders", r)
        check("…closes the popup", r.get("closed"), r)
        places = wait_until(lambda: rpc("listPlaces") or None, 30, 0.5) or []
        check(f"…and opens the full list in a window of its own ({places})",
              len(places) == 1 and places[0]["in"] == "window" and places[0]["type"] == "popup" and places[0]["title"] == "Reminders", places)
        bars = s.m.js(ADDRESS_BARS)
        check(f"…without an address bar ({bars})", bars and all(b["addressBars"] == 0 for b in bars), bars)
        check(f"…at its usual size ({places[0].get('width') if places else None} × {places[0].get('height') if places else None})",
              places and places[0]["width"] == 1040 and places[0]["height"] == 720, places)
        page = rpc("listPage", {})
        order = [(row["subject"], row["status"]) for row in page.get("rows", [])]
        check(f"…titled {page.get('title')!r}", page.get("title") == "Reminders" and page.get("heading") == "All reminders", page)
        check(f"…waiting ones first, the soonest first: {order}",
              order == [("List test: photos", "Waiting"), ("List test: offer", "Waiting"), ("List test: contract", "Done")], page)
        check(f"…counted: {page.get('counts')}", page.get("counts") == {"all": "3", "due": "0", "waiting": "2", "history": "1"}, page)
        check(f"…with the address: {page['rows'][0]['to'] if page.get('rows') else None}",
              page.get("rows") and page["rows"][0]["to"] == "To Anna Weber <anna.weber@example.com>", page)
        check(f"…and how long the history is kept: {page.get('history')}", page.get("history") == "History keeps replied and done reminders for 1 year.", page)
        check("…without a sideways scrollbar", page.get("overflowX") is False, page)
        added = [h for h in s.m.handles() if h not in handles]
        if added:
            s.screenshot("list-window", added[0])

        rpc("focusMain")
        rpc("handle", "openList", {})
        time.sleep(1)
        again = rpc("listPlaces")
        check(f"Show all reminders again comes back to that window, rather than opening another ({again})",
              [p["id"] for p in again] == [places[0]["id"]], again)

        print("A reply comes in while the list is open")
        append("INBOX", raw("Re: List test: offer", ANNA, ME, new_id(), refs=offer, body="Yes, go ahead."))
        s.get_new_mail()
        check("the reply ends the reminder", wait_until(lambda: now(offer).get("status") == "replied", 60, 1), now(offer))
        page = rpc("listPage", {"waitFor": {"id": ids[offer], "status": "Replied"}})
        row = next((x for x in page.get("rows", []) if x["id"] == ids[offer]), {})
        check(f"…and the list shows it by itself: {row.get('status')}, {row.get('note')}", row.get("status") == "Replied" and row.get("note"), page)

        print("Opening an email from the list")
        shown_before = rpc("displayedMessages")
        status = rpc("listOpen", ids[offer])
        check("clicking its subject opens it", wait_until(lambda: offer in rpc("displayedMessages"), 20, 0.5) and status is None, (status, shown_before, rpc("displayedMessages")))
        front = rpc("focusedWindow")
        check(f"…in front of the list ({front})", front and front["type"] != "popup", front)

        print("Done and Remove on the rows you select")
        r = rpc("listPage", {"select": [ids[photos], ids[contract]], "click": "bulk-done"})
        check(f"two selected: {r.get('selected')}", r.get("selected") == "2 selected" and r.get("doneOff") is False, r)
        check(f"Done works on the one still waiting: {r.get('toast')}", r.get("toast") == "“List test: photos” marked as done.", r)
        check("it's done", wait_until(lambda: now(photos).get("status") == "done", 10, 0.5), now(photos))
        r = rpc("listPage", {"select": [ids[contract]], "click": "bulk-remove", "undo": True})
        check(f"Remove: {r.get('toast')}", r.get("toast") == "Reminder removed.", r)
        check("…the row goes", all(x["id"] != ids[contract] for x in (r.get("after") or {}).get("rows", [{"id": ids[contract]}])), r)
        check("…and Undo brings it back", any(x["id"] == ids[contract] and x["status"] == "Done" for x in (r.get("afterUndo") or {}).get("rows", [])), r)
        check("…as it was", now(contract).get("status") == "done", now(contract))

        print("The history")
        rpc("setSettings", {"historyDays": 30})
        long_ago = int(time.time() * 1000) - 40 * DAY_MS
        rpc("updateReminder", ids[contract], {"endedAt": long_ago, "doneAt": long_ago})
        removed = rpc("cleanHistoryNow")
        check(f"a reminder done 40 days ago goes, with 30 days of history ({removed} removed)", removed == 1 and not now(contract), now(contract))
        check("…the newer ones stay", now(photos).get("status") == "done" and now(offer).get("status") == "replied", (now(photos), now(offer)))
        page = rpc("listPage", {"waitFor": {"id": ids[contract], "status": None}})
        check(f"…and the list drops it: {page.get('counts')}", all(x["id"] != ids[contract] for x in page.get("rows", [{"id": ids[contract]}])), page)
        check(f"…saying so: {page.get('history')}", page.get("history") == "History keeps replied and done reminders for 30 days.", page)

        print("The window's size is remembered")
        rpc("resizeListWindow", 900, 640)
        saved = wait_until(lambda: (x := rpc("stored", "listBounds")) and x.get("width") == 900 and x, 15, 0.5) or rpc("stored", "listBounds")
        check(f"the list notes its new size ({saved})", saved and saved.get("width") == 900 and saved.get("height") == 640, saved)
        rpc("closeList")
        check("closed", wait_until(lambda: rpc("listPlaces") == [], 10, 0.5), rpc("listPlaces"))
        rpc("handle", "openList", {})
        later = wait_until(lambda: rpc("listPlaces") or None, 30, 0.5) or []
        check(f"Show all reminders then opens a new window, at that size ({later})",
              len(later) == 1 and later[0]["in"] == "window" and later[0]["id"] != places[0]["id"] and later[0]["width"] == 900 and later[0]["height"] == 640, later)

        print("In a tab, if you prefer")
        rpc("closeList")
        wait_until(lambda: rpc("listPlaces") == [], 10, 0.5)
        rpc("setSettings", {"listOpensIn": "tab"})
        rpc("handle", "openList", {})
        tabs = wait_until(lambda: rpc("listPlaces") or None, 30, 0.5) or []
        check(f"it opens in a tab ({tabs})", len(tabs) == 1 and tabs[0]["in"] == "tab" and tabs[0]["type"] == "content" and tabs[0]["active"], tabs)
        check("…with the list in it", rpc("listPage", {}).get("heading") == "All reminders")
        rpc("activate", tab["tabId"])
        check("the mail tab in front", wait_until(lambda: not rpc("listPlaces")[0]["active"], 10, 0.5), rpc("listPlaces"))
        rpc("handle", "openList", {})
        again = wait_until(lambda: (x := rpc("listPlaces")) and x[0]["active"] and x, 10, 0.5) or rpc("listPlaces")
        check(f"Show all reminders again brings the same tab to the front ({again})", [t["id"] for t in again] == [tabs[0]["id"]] and again[0]["active"], again)
        rpc("closeList")
        check("the tab is closed", wait_until(lambda: rpc("listPlaces") == [], 10, 0.5), rpc("listPlaces"))
        rpc("handle", "openList", {})
        later = wait_until(lambda: rpc("listPlaces") or None, 30, 0.5) or []
        check(f"Show all reminders then opens a new one ({later})", len(later) == 1 and later[0]["in"] == "tab" and later[0]["id"] != tabs[0]["id"] and later[0]["active"], later)

        log = open(os.path.join(WORK, "tb.log"), errors="replace").read()
        problems = [line for line in log.splitlines() if "Reply Reminder" in line and ("Error" in line or "could not" in line)]
        check("no errors from the add-on in Thunderbird's log", not problems, problems[:5])
    finally:
        s.close()
    return summary()


if __name__ == "__main__":
    sys.exit(main())
