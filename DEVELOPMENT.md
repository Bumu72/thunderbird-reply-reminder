# Notes for developers

Thunderbird behaviour the code depends on or works around, found while
building and testing against Thunderbird 153 ESR.

## The background page

- **Thunderbird stops the background page after 30 idle seconds**
  (`extensions.background.idle.timeout`), and starts it again for the next
  event it listens to: new mail, an alarm, a popup's request, a sent email.
  Nothing lives only in memory: reminders, compose-window choices and the tag
  keys are all in storage. A listener's unfinished work only delays the stop
  once, so `processDue()` first sets an alarm a minute ahead; if Thunderbird
  stops the page halfway, that alarm brings it back to finish, and the
  right alarm replaces it at the end.
- **Alarms don't survive a restart of Thunderbird.** `runtime.onStartup` and
  `runtime.onInstalled` set up the half-hourly check again and catch up on
  reminders that became due while Thunderbird was closed.
- **Turning the add-on off and on again** fires neither of them, and drops
  its alarms and what the Reminders button opens. So each time the background
  page starts, it sets up the half-hourly check if it's missing and applies
  the Reminders button setting again.
- The test channel (`tests/thunderbird/rpc.js`) stops with the page too. The
  harness wakes the page (`extension.wakeupBackground()`) and hands a command
  out again if the page that took it was stopped before answering.

## Searching

- **`messages.query({ fromMe: false })` breaks in Thunderbird 153**: it
  only prepares the list of your addresses when `fromMe` (or `toMe`) is true,
  then reads that list for `false` as well, throws a TypeError and never
  finishes. The add-on doesn't pass `fromMe` and skips your own emails
  itself. Each page of a search also has a time limit
  (`SEARCH_PAGE_TIMEOUT_MS`), so a search that never finishes can't hold up
  the add-on.
- **`messages.query` looks at every email in every folder**, also when
  searching by Message-ID: there is no index. The add-on remembers the folder
  your copy of an email was last found in (`copyFolderId`) and searches there
  first.
- Subjects are compared exactly, case included, with Thunderbird's stored
  subject, which has "Re:" removed. The last search before a reminder becomes
  due uses your subject without its "Re:", "AW:" or "Fwd:".

## Opening an email

- **`messageDisplay.open({ headerMessageId })` opens the first copy with that
  Message-ID that Thunderbird comes across** (`MailUtils.getMsgHdrForMsgId`,
  account by account, folder by folder). For an email you also sent to
  yourself, that's the one in the Inbox. It can also be a copy Thunderbird
  can't load.
- **After another device or a server rule moves an email, Thunderbird still
  lists it in the old folder** until it checks that folder again. If the copy
  isn't kept on the computer, `messages.getHeaders` comes back empty or
  throws "Error reading message", and opening it shows an empty window.
  `messageDisplay.open` only answers once the email has loaded (`MsgLoaded`),
  so for such a copy it never does.
- So the add-on picks the copy itself (`copyToOpen`): the one in
  `copyFolderId` first, then others, with Drafts, Trash and the like last. It
  skips copies whose headers come back empty, waits at most `OPEN_WAIT_MS` for
  the open, and tries another copy if Thunderbird drops the one it's loading
  in the meantime. If Thunderbird lists the email only where it can't load
  it, the popup says to click Get Messages.
- **Not covered:** a copy kept on the computer reads fine through every API
  even when the server no longer has it. The add-on can't tell in advance, and
  Thunderbird shows an empty window until it has checked that folder again.

## New mail

- **`messages.onNewMailReceived` only reports emails Thunderbird flags as
  new**, and an email you already read on another device arrives without that
  flag. Such a reply is found by the last search just before the reminder
  becomes due. The listener is added with `monitorAllFolders: true`, so
  folders your server files emails into are watched too, provided Thunderbird
  checks them for new mail (`mail.check_all_imap_folders_for_new`, or the
  folder's own setting).
- **`messages.getHeaders()`** (new in Thunderbird 153) stops reading at the
  end of the headers, so it is cheap even for big emails. Header names come in
  lower case, each with a list of values. `messages.getRaw()` reads the whole
  email; the add-on only calls it for delivery reports.

## The Remind button above an email

- **Changes to the button never answer while the email's header is hidden.**
  `messageDisplayAction.enable()`, `disable()`, `setLabel()` and
  `setTitle()` change the button, then wait for the next frame of every
  email header (about:message) in the window (`updateWindow` in
  `ExtensionToolbarButtons.sys.mjs`). When several emails are selected, the
  header is hidden and never draws a frame, so the call never answers; even
  `disable()` for all tabs waits on such a header. The add-on makes these
  calls without waiting for the answer (`showOnDisplayButton`), and
  Thunderbird still applies them in order. Waiting would stop all other work
  of the add-on (new mail, due reminders), which runs one job at a time.
- The button can't be hidden for some emails, only turned off. It starts off
  (a call at the top of `background.js`, made each time the page starts) and
  is set for each email in `messageDisplay.onMessagesDisplayed`, which wakes
  the background page for every email shown. What's set for a tab stays until
  it's changed, so every email shown sets all three: on or off, label and
  tooltip.
- In Manifest V3, `messageDisplay.getDisplayedMessages()` and
  `onMessagesDisplayed` give a message list with pages, not an array.

## The right-click item

- **An event page's menu items are kept when Thunderbird restarts**, so the
  item is made in `runtime.onInstalled` only, after `menus.removeAll()`.
- Once an add-on listens to `menus.onShown`, it's told about every menu that
  opens anywhere in Thunderbird, and the background page is woken for it. The
  item starts hidden; `onShown` shows it when every email on the first page of
  the selection is yours, then calls `menus.refresh()`. `onHidden` hides it
  again, so it doesn't flash up in the next menu before `onShown` has run.
- `info.selectedMessages` is a message list. `onShown` only looks at its
  first page and aborts it; `onClicked` reads all of it.
- The window is `windows.create({ type: "popup" })`. The page fits the window
  to what's in it with `windows.update()`, and closes it after a choice
  (`allowScriptsToClose`).

## Reminders on emails you already sent

- A reply that was already there when you set the reminder doesn't end it:
  you set it knowing about that reply. The popup looks for such replies with
  the same search as the last one before a reminder becomes due
  (`answersTo`), and passes their Message-IDs on (`earlierReplies`). If you
  choose before that search is done, replies dated before the reminder count
  as already there.

## Snooze, Done, Undo and the full list

- **Pages hear about changes** through `runtime.sendMessage` from the
  background, which reaches the add-on's open pages and rejects when none is
  open (the background ignores that). Pages also receive what other pages send
  to the background, so the list reacts only to `{ type: "changed" }`, and
  loads again after a short pause, once for several changes in a row.
- **Thunderbird shows an address bar above every add-on page in a tab**, with
  its `moz-extension://` address: a content tab gets `tabtoolbar="true"` for any
  page that isn't an `about:` page (`specialTabs.js`). An add-on can't hide it,
  and a space in the left-hand bar opens a content tab too. So the full list
  opens in a window of its own (`windows.create`, type `popup`), unless
  `listOpensIn` is `"tab"`.
- **"Show all reminders" comes back to the list.** The background notes the
  list's window in session storage (`listWindow`) when it opens one; in a tab,
  the list notes its tab (`listTab`). `openList` brings that window or tab to
  the front, or opens a new one if it was closed. The settings page works the
  same way (`openSettings`, `settingsWindow`, `settingsTab`): both go through
  `openPage`, and both pages use `shared/page.js`.
- **The list's window opens where you left it.** In its own window, the list
  notes its size and place (`listBounds`) after a resize and every two seconds,
  since a page hears nothing when its window is moved. The next window opens
  there if it fits on the screen the background sees (`screen.avail*`); a
  window left on a monitor that's gone opens where Thunderbird puts it. The
  settings note theirs in `settingsBounds`.
- **A page knows where it is from its address**: `?in=window` or `?in=tab`,
  as the background opens it. The list without either is in a tab (one
  Thunderbird restored, for example). The settings without either are inside
  Add-ons and Themes (`options_ui` with `open_in_tab: false`), and note
  nothing.
- **An email opened in a tab stays behind the list's window**:
  `messageDisplay.open` doesn't bring the main window forward. The add-on
  focuses the window the email opened in.
- **Undo puts reminders back as they were** (`restore`), with two exceptions: a
  reply that came in meanwhile wins, and putting back a reminder from the
  history never replaces the active reminder of the same email. Putting back
  an active one does (`ReminderStore.add`).
- **The history** is replied and done reminders. `cleanHistory` removes those
  that ended (`endedAt`; older reminders fall back to `doneAt`, `repliedAt`,
  `dueSince` and so on) more than `historyDays` ago, `0` meaning never. It runs
  with the regular check, at most once a day.
- **Headless screenshots leave out faded elements.** In the tests' headless
  Thunderbird, screenshots don't draw anything in an add-on page with
  `opacity` below 1 (0.99 draws; 0.8 and 0.5 don't). Text that must show uses a
  colour instead, such as the counts on the filter buttons. Disabled buttons
  still fade with `opacity`, so they only go missing from test screenshots.

## Which address you sent from

- **A reminder notes the address its email went out from** (`from`): the
  copy's sender in `compose.onAfterSend` (else the compose details' `from`),
  the email's author for a reminder set on a sent email, and the copy in Sent
  for an email your server sent. That's the real address, even if you edited
  the From field. Reminders made before 0.5.1 only have `identityId`: for
  them `forPages` puts in that identity's address when the pages ask, without
  storing it. If the identity has been deleted, the address stays unknown.
- **The pages only show it when it tells something apart** (`showFrom`):
  when your identities, together with the reminders' own addresses, make more
  than one address. Two identities with the same address count as one.

## Settings

- **The settings page saves every change at once** (`storage.local`,
  `settings`), normalised the way the background reads them
  (`ReminderSettings.normalize`), and the background applies a change through
  `storage.onChanged`: what the Reminders button opens, the tags (added or
  taken off right away), the count, and a shorter history (cleaned at once,
  after the page asked you). A page that didn't make the change shows it,
  such as a second settings page.
- **The Reminders button opens the full list** with `action.setPopup({ popup:
  "" })`: without a popup, a click fires `action.onClicked`. The popup is set
  again at every start, since Thunderbird doesn't keep it.
- **Choices are kept as typed** while you type: they're sorted from the soonest
  when saved, but the rows don't move under your cursor. A number that's
  wrong or there twice isn't saved, and the field you changed is the one
  marked.
- **Remind on for every new email** is set when Thunderbird opens a compose
  window (`tabs.onCreated`), for new emails, replies, forwards and drafts, not
  for a redirect. A follow-up keeps its own reminder. Another add-on's compose
  window gets it too: Schedule Send opens a scheduled email with
  `compose.beginNew(draftId)` to send it, which Thunderbird reports as a new
  email (`EditAsNew`). Schedule Send 1.8's `sending` message then sets that
  window's reminder to the scheduled email's (or none). Both run in `serial()`,
  so it wins whichever comes first.

## Working with Schedule Send

`background/schedule-send.js`. Schedule Send 1.8 or newer tells this add-on
what happens to scheduled emails, with `runtime.sendMessage` to this add-on's
ID; `runtime.onMessageExternal` accepts messages only from Schedule Send's ID
(`{0a290503-a759-4cb6-88a9-3ae89045dbe5}`). Schedule Send's DEVELOPMENT.md
lists the messages. Message-IDs come without `< >`.

- **A reminder waiting with a scheduled email** is kept apart from the
  reminders, in `storage.local` "scheduledEmails" (an array): `id`,
  `messageId`, `sendAt`, `sender` ("local" or "server"), `choice`, `note`,
  `followUpOf`, and the scheduled copy's `subject`, `to`, `cc`, `bcc`,
  `identityId`. A follow-up scheduled with Remind off keeps one with
  `choice: null`, so it still ends the earlier email's reminder when it goes
  out. It isn't listed anywhere until the email goes out.
- **`scheduled`** (the window is about to close): the window's reminder (its
  `pending:<tabId>` entry) moves into a record; one for the email's earlier
  schedule (`replaces`, or the record the window was opened from) goes.
  Schedule Send waits up to 5 seconds for the answer before closing the window.
- **`opened`**: the window gets the record's reminder, plus `schedule`
  (`id`, `messageIds`, `sendAt`, `sender`, `email`). `setChoice` and
  `clearChoice` keep `schedule` (and `followUpOf`), so closing the window
  without scheduling it again saves the reminder as it is then
  (`keepWithScheduled`, from `tabs.onRemoved`). `countsFrom` makes the button
  and the Remind popup (`composeState.startsAt`) count from `sendAt`;
  `setChoice` refuses a picked time before it (`beforeSend`).
- **`refiled`**: Schedule Send filed an edited email back under a new
  Message-ID; the record and any open window's `schedule` follow. If its time
  has passed (it was open then), `startAt` is now: it goes out now.
- **`sending`** (Thunderbird sends it): the sending window gets the record's
  reminder with `schedule.sending`; `compose.onAfterSend` then saves it like
  any sent email (`recordSent`, `saveSent`), with the real send time and the
  new Message-ID Thunderbird gives it, and the record goes. If sending fails
  and the window closes, the record stays for the next try.
- **`cancelled`**: the record goes.
- **Your server sends it**: nothing tells this add-on. At `sendAt` (or
  `startAt`) plus `SERVER_GRACE_MS` (2 minutes) the regular check
  (`startScheduledEmails`, planned by `scheduleNext`) looks for copies with its
  Message-ID. A copy in Sent: sent. None in Sent or Scheduled but one in Drafts
  or Trash: cancelled, unless Schedule Send's `status` says it's open for
  editing (open in this Thunderbird: checked again 5 minutes later).
  Otherwise the reminder starts, counted from the scheduled time, with
  `lookForCopy` while its copy in Sent hasn't been seen.
- **`lookForCopy`**: `confirmSentCopies` runs at regular checks and on new
  mail. Schedule Send 1.8's script keeps the Message-ID, so the copy has it.
  An older script gives the email a new one: a copy in Sent with the same
  subject and To/Cc addresses, dated at most 10 minutes before the scheduled
  time, is taken as it. Its Message-ID becomes the reminder's, and the old
  one goes into `alsoIds`. After 3 days it stops looking.
- **Leftovers**: a record for an email Thunderbird was to send, a day past
  its time, goes if Schedule Send's `status` doesn't list it, or after 30 days
  if Schedule Send doesn't answer (it was removed).
- **`hello`** for the settings page's "Connected" (`scheduleSendStatus`).
  `runtime.sendMessage` to an add-on that isn't installed, or older than 1.8,
  fails with "Receiving end does not exist"; the question then counts as no
  answer.

## Write follow-up

- **It's Thunderbird's Reply all on your own email** (`compose.beginReply`,
  `replyToAll`): for an email from one of your identities, Thunderbird
  addresses the reply to the original To and Cc, from that identity
  (`isReplyToSelf` in `nsMsgCompose.cpp`). If one of your other addresses was
  in To or Cc, Thunderbird treats it as a normal reply, so it goes to you too.
- **The compose window remembers what it follows** (`followUpOf` in its
  pending entry), with the same delay (an exact date becomes the same number
  of days, counted from when you set the reminder) and the note. While it's open, Write follow-up brings that window
  to the front instead of opening another.
- **When it's sent, the reminder moves**: the new reminder notes the first
  email's Message-ID in `alsoIds` (the last 20, for follow-ups of follow-ups),
  so a reply to either email counts. A reply to the first email that's dated
  before the follow-up went out doesn't: it was written before your follow-up,
  and arrived late. The first reminder ends as done, with `followedUpAt` and
  `followedUpBy`. With Remind turned off in the follow-up, sending it only
  ends the first reminder.

## Sending

- A failed send can be reported as sent: `compose.onAfterSend` without an
  error and without a Message-ID. The add-on keeps the reminder set until a
  Message-ID is known.
- **An email that waited in the Outbox loses its tags when Thunderbird sends
  it**, and nothing tells the add-on about its copy in Sent: no
  `onNewMailReceived`, `onCopied` or `onMoved`, only `messages.onDeleted` for
  the Outbox copy. The add-on listens to that (`leftOutbox`) and tags the copy
  in Sent right away, so the Waiting for reply tag doesn't vanish until the
  reminder is due. If Thunderbird doesn't list that copy yet, the `retag` alarm
  looks again a minute later; the regular check catches anything left
  (`wantsTag`, `tagged`). `onDeleted` wakes the background page for every
  deletion anywhere, so it returns at once unless an Outbox copy went.

## Time of day

- **`timeMode`**: reminders become due at `time` ("set"), or at the time of
  day they started counting ("same"): when the email went out, when you set a
  reminder on an email you'd already sent, when you snoozed. `dueFor` takes it
  from `from`. The compose popup can't know when the email will go out, so its
  line at the bottom says "at that time of day"; the choices show today's time.

## Automatic replies

- **Their subjects, by language**, are in `AUTO_SUBJECTS` in
  `background/replies.js`: phrases count anywhere in what the subject adds to
  yours, words only at its start and as whole words (`\p{L}`, so "Отпуск"
  doesn't match "Отпускные"). Both sides are folded (`fold`): no accents, and
  ß, ł, đ, ø, æ, œ, ı, final ς and curly apostrophes as their plain letters.
  Mail programs mark most automatic replies with a header too (`isAutomatic`),
  which works in any language. Each language needs samples in
  `tests/node/replies.test.js`.
- **The settings page lists the languages** from `ReplyCheck.LANGUAGES` (it
  loads `background/replies.js`, which makes no Thunderbird calls), named with
  `Intl.DisplayNames` in the language of the add-on's texts (`langCode`).

## Reminders on emails you received

- **`kind: "received"`** marks them; reminders on your own emails have no
  `kind`. `from` is who sent it, `identityId` your identity it came to
  (`receiverOf`), `sentAt` the email's date, `endOnReply` whether your reply
  ends it. `forPages` adds `you`, the address of yours it came to.
- **Nobody else's email touches them**: `checkMessage` leaves them out of
  replies, automatic replies and "wrote separately", and `checkReport` out of
  bounces.
- **Your reply ends them** (`endsOnReply`), three ways:
  - as it goes out from Thunderbird (`endAnswered`, in `recordSent`): the email
    `details.relatedMessageId` names for a reply, and every Message-ID your
    copy's In-Reply-To and References name, so a reply anywhere in the
    conversation counts. A forward doesn't;
  - one of your emails arriving as new mail (`checkOwnReply`), also in Sent,
    which is otherwise skipped (`SKIP_FOLDERS`): `checkNewMail` looks there
    while such a reminder waits;
  - the last search before it's due (`findOwnReply`): your emails
    (`fromMe: true`, which works in Thunderbird 153, unlike `false`) with its
    subject, that refer to it.
  A reply dated before you set the reminder, a draft and one in the Outbox
  don't count (`sentByMe`, `createdAt`).
- **The Remind button and the right-click item** work for any email but drafts
  and emails waiting to go out (`remindable`). The right-click item is
  "Remind me if no reply…" or "Remind me about this email…", by the first page
  of the selection; a mix hides it. `emailState` answers the popup with emails
  of one kind, the first one's; `setReceived` sets their reminders.
- **Reply** is `compose.beginReply(…, "replyToSender")`; Write follow-up on
  such a reminder does the same.

## "… wrote separately"

- **The note keeps which email it was** (`separately.messageId`, `folderId`)
  from 0.5.2, for Open this email (`openSeparate`, through `openEmail`). Older
  notes are found by sender and time (one minute either side), preferring the
  same subject.
- **`shared/separately.js`** draws the note in the Reminders popup and the full
  list. It remembers which notes are open, so they stay open when a page draws
  its reminders again.

## Icons

- **`theme_icons` are shown the wrong way round in Thunderbird 153**: the
  toolkit swapped the meaning of `light` and `dark`, and Thunderbird's own
  styles still use the old one. The toolbar bell is a single SVG whose colours
  follow `prefers-color-scheme`, which Thunderbird sets from the theme.
  `context-fill` doesn't work in add-on icons (it comes out black).

## Notifications

- Headless Thunderbird can't show notifications (`nsIAlertsService` fails).
  The tests check what the add-on asked for instead: it notes the reminders
  of the last notification in session storage (`notified`), which is also
  what a click on the notification opens.
