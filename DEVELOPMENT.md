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

## Sending

- A failed send can be reported as sent: `compose.onAfterSend` without an
  error and without a Message-ID. The add-on keeps the reminder set until a
  Message-ID is known.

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
