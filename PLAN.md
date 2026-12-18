# Email Reminder: plan for version 1

Draft for your OK, December 9, 2026.
Clickable mockup: https://claude.ai/artifact/9EJKZfCRmzfUL88nXsgwTW

## 1. What it does

Email Reminder reminds you when nobody replies to an email you sent. You turn
it on for a single email, either while writing it (the **Remind** button) or
afterwards (right-click a sent email). If no reply has arrived by the time you
picked, the reminder becomes due and shows up in Thunderbird.

It is a separate add-on that sits next to Schedule Send. The two talk to each
other, so a reminder on a scheduled email starts counting when the email
actually goes out.

### In version 1

- A **Remind** button next to Schedule in the window where you write an email,
  with In 3 days, In 1 week, In 2 weeks (you can change these), Pick date &
  time, and an optional note.
- Reminders on emails you already sent: "Remind me if no reply…" when you
  right-click one or more sent emails, and a **Remind** button above an open
  sent email.
- Reply detection in all folders and accounts. Out-of-office replies, read
  receipts and delivery reports don't count. If your email bounces, you're
  reminded right away.
- When a reminder is due: a **Reminders** toolbar button showing how many are
  due, a popup (Open, Write follow-up, Snooze, Done), the full list in a tab,
  a "No reply" tag on your email, and a notification if you want one.
- A settings page in its own tab.
- Works with Schedule Send, whether Thunderbird or your server sends the
  scheduled email.

### Not in version 1 (maybe later)

- Reminders to answer emails you received, or snoozing incoming mail. Now
  planned for the next version: see section 11.
- Ready-made follow-up texts (a follow-up starts empty).
- Repeating reminders (each email gets one reminder; Snooze brings it back).
- Showing reminders in the calendar or task list.
- Interface languages other than English (the add-on is ready for
  translations).
- Syncing reminders between computers (everything stays on this computer).

## 2. How it behaves

### Setting a reminder while writing

- The Remind button is off for new emails. A setting turns it on for every new
  email instead, and you turn it off when you don't need it.
- Picking a time turns it on. The button then shows the date, for example
  "Remind · Mon 14". "Don't remind me" removes it.
- Nothing is added to your email: no text, and no hidden header.
- The countdown starts when you send the email. If you're offline and it waits
  in the Outbox, it still counts from when you clicked Send. A scheduled email
  counts from when Schedule Send sends it, whether Thunderbird or your server
  does the sending.
- If you close the window without sending, the reminder is dropped. This
  includes keeping the email as a normal draft; when you open the draft
  again, Remind is off and you can turn it on again. Scheduled emails are the
  exception: their reminder is kept (see section 6).

### Setting a reminder on a sent email

- Right-click one or more sent emails, then "Remind me if no reply…", or open
  one and click **Remind** above it. Both offer the same choices as when
  writing.
- It only appears for emails you sent, from any of your identities.
- It counts from now, not from when the email was sent.
- If someone has already replied, you're told so, and can still set the
  reminder.

### Counting

- By default only working days count (Monday to Friday). Choices in weeks stay
  calendar weeks. Reminders become due at 8:00, or, if you choose, at the time
  the email went out (sent at 15:32, due at 15:32). You can change both.
- Example: an email sent on Friday with "In 3 days" is due Wednesday at 8:00.
- "Pick date & time" is exact.

### What counts as a reply

- A reply in the same conversation from anyone but you clears the reminder,
  silently. One reply is enough. Thunderbird marks a reply with a reference to
  your email, and that reference is what the add-on looks for.
- If a recipient writes to you in a separate email (a new email, not a reply
  to anything), the reminder stays and says so: "Elena Popescu wrote
  separately". A click shows that email's subject and when it came, and opens
  it.
- Out-of-office and other automatic replies don't count. They're recognised by
  their standard headers and by their subject in 39 European languages (the
  settings page lists them). The full list shows "auto-reply ignored".
- Read receipts and delivery reports don't count. A report that your email
  couldn't be delivered makes the reminder due right away.
- If you write again in the conversation yourself, the reminder stays. If you
  turn on Remind for that new email, it replaces the old reminder, so each
  conversation has at most one.
- If a reply arrives after a reminder became due, the reminder and its "No
  reply" tag are removed, silently.
- Replies your server moves into other folders are only seen if Thunderbird
  checks those folders for new mail. You have turned this on; the settings page
  explains it for other users. Just before a reminder becomes due, the add-on
  searches all folders once more for a reply.

### When a reminder is due

- The Reminders toolbar button shows how many reminders are due. Clicking it
  opens the popup (or the full list, if you choose that in settings).
- Your sent email gets the tag "No reply". Optionally, emails get "Waiting for
  reply" as soon as you set a reminder.
- A notification, if turned on. Several reminders due at the same time give
  one notification.
- **Open** opens your sent email.
- **Write follow-up** opens Reply All to your own email, with an empty text.
  When you send it, the reminder moves to the follow-up, with the same delay as
  the original.
- **Snooze**: Tomorrow, In 3 days, In 1 week, or Pick date & time.
- **Done** removes the reminder.
- A due reminder you ignore stays in the list quietly, with no repeated
  notifications.
- Replied and done reminders stay in the history for good. You can choose to
  delete them after 30 days, 90 days or 1 year instead.

## 3. Screens

All six screens are in the mockup:

1. Writing an email: the Remind button and its popup.
2. An email already sent: the right-click menu, the Remind button above the
   email, and the "already replied" warning.
3. When a reminder is due: the Reminders button and its popup.
4. The notification.
5. All reminders: search, filters, and actions on several reminders at once.
6. Settings.

Wherever a person is named, their email address is shown next to the name.
If you send from more than one address, each reminder also says which one
it went out from.

## 4. Settings and their defaults

| Setting | Default |
| --- | --- |
| Toolbar button with a count | On |
| When you click it | Open the short popup |
| Tag "No reply" when due | On |
| Tag "Waiting for reply" while waiting | On |
| Notification | Off |
| Remind on for every new email | Off |
| …starting with | In 3 days (one of the choices) |
| Choices in the popup | 3 days, 1 week, 2 weeks (up to six) |
| Count working days only | On |
| Time of day | 8:00 (or the time the email went out) |
| Remind right away if the email bounces | On |
| Keep history for | Forever (or 30 days, 90 days, 1 year) |
| Open the full list and the settings | In a window of their own (or in a tab, with Thunderbird's address bar) |
| Test mode (a day is a minute) | Off |

## 5. Privacy

- Reminders are stored by Thunderbird on this computer. Nothing is sent
  anywhere: the add-on makes no network requests and collects no statistics.
- To recognise replies, it reads the headers of new emails. It only reads more
  of an email when that email is a delivery report, to see which email
  bounced.
- Nothing is added to the emails you send.
- The permissions it asks Thunderbird for, and why:
  - read your accounts and identities, to know which emails are yours;
  - read emails, to recognise replies;
  - update emails, to set tags;
  - create tags;
  - the compose window, for the Remind button and the follow-up;
  - menus, notifications, storage and alarms, for the right-click menu, the
    notification, keeping your reminders, and waking up when one is due.

## 6. Working with Schedule Send

Schedule Send 1.8 tells Email Reminder when you schedule, reopen,
reschedule or cancel a scheduled email, and when it sends one. If Reply
Reminder isn't installed, Schedule Send works exactly as it does now.

- **When Thunderbird sends:** right after sending, Email Reminder learns
  which email went out, and the countdown starts. Schedule Send opens the
  scheduled email in a compose window to send it; it tells Email Reminder that
  this window is one of its own, so the reminder chosen when you scheduled the
  email applies, not "Remind on for every new email".
- **When your server sends:** Thunderbird isn't involved, so Email Reminder
  has to know beforehand how the email will be identified. Today the server
  gives every email a new ID when it sends it. The change: the server keeps
  the ID that Schedule Send already gives the scheduled draft. That's a
  one-line change in `schedule_send_server.py`. It adds no header, so
  recipients see nothing new. The countdown starts at the scheduled time.
- **Update order doesn't matter: nothing breaks.** With the old server, Reply
  Reminder finds the sent copy in your Sent folder (same subject and
  recipients, sent at the scheduled time) and uses its ID. Until Schedule Send
  is updated to 1.8, reminders on scheduled emails don't work yet. The
  settings page shows whether Schedule Send is connected.
- If the sent copy never appears, for example because the server couldn't
  send the email, the reminder still becomes due on time, so you'd notice.
- To update the server you replace that one file: run step 4 of Schedule
  Send's server/README again. Your configuration and the server's state file
  stay as they are.
- The two add-ons only accept these messages from each other.

## 7. For the code (technical)

- Thunderbird 153 or newer (the current ESR). Manifest V3, plain JavaScript,
  no build tools, no Experiment APIs (addons.thunderbird.net no longer accepts
  new ones). MIT licence, like Schedule Send.
- Layout of the repository:
  - `manifest.json`
  - `background/`: reminder store, due times, reply detection, Schedule Send
    link
  - `compose/`: the Remind button's popup
  - `display/`: the Remind button above an open email
  - `reminders/`: the toolbar popup and the full list tab
  - `options/`: the settings tab
  - `shared/`: working-day maths, shared styles
  - `_locales/en/`: all texts, ready for translation
  - `tests/`
- The background page sleeps when idle and is woken by Thunderbird events
  and alarms. Everything it needs is kept in add-on storage, never only in
  memory.
- Main Thunderbird features used:
  - `compose_action` for the Remind button; `compose.onAfterSend` for the
    sent email's ID, recipients and send time.
  - `message_display_action` for the Remind button above an email; `menus`
    (message list) for the right-click item.
  - `action` for the Reminders button and its count.
  - `messages.onNewMailReceived` watching all folders, and `messages.getHeaders`
    (new in Thunderbird 153) to read In-Reply-To and References.
  - `messages.query` for the searches before a reminder is due, for "already
    replied", and for finding sent copies.
  - `messages.tags` and `messages.update` for the tags.
  - `compose.beginReply` (Reply All) for the follow-up.
  - `alarms`, `notifications`, `storage.local`, `identities`.
  - `runtime.onMessageExternal` for the link with Schedule Send, accepting
    messages only from Schedule Send's add-on ID.
- Automatic replies are recognised by `Auto-Submitted`, `X-Autoreply`,
  `X-Autorespond` and `Precedence` headers, and by subject words in 39
  languages. Receipts and delivery reports by their `multipart/report` type.
- The full list shows reminders a page at a time, so a long history stays
  fast.
- Hidden test mode: "days" become minutes, for trying it out quickly.

## 8. Testing

- Quick tests, like Schedule Send's: working-day maths, recognising replies,
  automatic replies (all 39 languages), receipts and bounces from sample
  emails, and the settings.
- Tests in a real Thunderbird with a test mail server, reusing Schedule Send's
  test setup (moved up to Thunderbird 153):
  - send, reply, reminder cleared;
  - a reply filtered into another folder;
  - an out-of-office reply is ignored;
  - a bounce makes the reminder due;
  - a scheduled email, sent by Thunderbird and by the server script;
  - follow-up, snooze, done, tags and the toolbar count.
- Your own use, with the test mode for quick checks.

## 9. Steps

1. Basics: the Remind button and its popup, a reminder stored when you send,
   and the Reminders popup listing it.
2. Reply detection, due times, tags, the toolbar count and the notification.
3. Sent emails: the right-click menu, the Remind button above an email, and
   the "already replied" check.
4. Follow-up, snooze, done, history, the full list and the settings page, in
   two installable files: first the full list, Snooze, Done and the history;
   then Write follow-up and the settings page.
5. Schedule Send 1.8 and the server change, on a branch in Schedule Send's
   repository, tested both ways.
6. A couple of weeks of your own use, then the listing on
   addons.thunderbird.net (description, privacy note, screenshots). The
   texts and the checklist are in [docs/publishing.md](docs/publishing.md).

After each step you get an installable file to try. The work is pushed to a
branch in thunderbird-reply-reminder.

## 10. Known limits

- Thunderbird has to be running to notice replies. Replies that came in while
  it was closed are found when it starts again.
- A response written as a new email instead of a reply doesn't clear the
  reminder; it shows up as "wrote to you separately".
- Other users need "check all folders for new messages" if their server
  files replies into other folders. The add-on can't change that setting
  itself.
- The name "Email Reminder" still has to be checked on addons.thunderbird.net
  before publishing: another add-on there is called "Email Reminders".
- An email your server sends counts as sent at its scheduled time, even if
  the server sent it later (for example, it was down for a while).
- With Schedule Send's older server script (before 1.8), the email goes out
  with a new Message-ID. Email Reminder learns it from the copy in Sent, so
  Thunderbird must see that folder; until then, a reply is only found by the
  last search before the reminder becomes due.
- Write follow-up is Thunderbird's Reply all on your own email. If one of your
  other addresses was in To or Cc, Thunderbird treats it as a normal reply:
  check the recipients before sending.

## 11. Next: reminders on any email

Draft for your OK, December 18, 2026, from our brainstorm. Steps 1 and 2 are
in 0.6.0, step 3 (the name) in 0.6.1. Thunderbird has
nothing like Outlook's Follow Up flag ("remind me about this email in a
week"); this adds it to the same add-on.

### What it does

- Right-click any email, or click **Remind** above it, and pick when: the
  same choices as for your own emails (In 3 days, In 1 week, In 2 weeks, Pick
  date & time, all changeable in the settings), with a note.
- The time of day follows the same setting: a set time (8:00), or the time
  you set the reminder.
- **On an email you received**, the reminder ends when you reply to it,
  unless you untick "End it when I reply" in the popup. The settings decide
  whether that starts ticked (it does, unless you change it).
- **On an email you sent**, nothing changes: the reminder is for when nobody
  replies.
- When it's due, it shows up in Reminders like the others: the popup, the full
  list, the count on the button, and the notification if it's on. The email
  stays where it is; nothing is moved.
- A due reminder on an email you received offers **Open**, **Reply**,
  **Snooze** and **Done**.

### How it ends when you reply

- A reply you write in Thunderbird ends it as you send it.
- A reply sent from another device ends it once Thunderbird sees it in your
  Sent folder, or at the latest with a last search just before the reminder
  is due, as for replies to your own emails.

### In the lists

- Both kinds side by side. A reminder on an email you received shows who it's
  from ("From Elena Popescu <elena.popescu@example.com>") where yours show who
  they went to.

### Name

- **Email Reminder**, from December 18, 2026: the old name, "Reply
  Reminder", no longer covered what it does. Another add-on on
  addons.thunderbird.net is called "Email Reminders": see how the add-on site
  takes the name before you submit. The name is in the add-on's texts, the
  README, the publishing texts and Schedule Send's mention of it. The add-on
  keeps its ID, so your reminders, settings and tags stay. You rename the
  repository on GitHub (thunderbird-email-reminder); links to the old name
  keep working.

### Settled

- No tag while it waits, and a "Reminder" tag (orange) once it's due, with
  the same setting as No reply.

### Steps

1. The popup and the right-click item for any email, the reminder kept and
   coming due, with Open, Reply, Snooze and Done.
2. Ending it when you reply, from Thunderbird or another device.
3. The new name.

After each step you get an installable file to try.
