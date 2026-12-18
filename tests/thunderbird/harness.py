"""Shared parts of the Thunderbird tests: a test copy of the add-on with the
test channel (rpc.js), the channel itself, a test SMTP server, starting
Thunderbird, and PASS/FAIL lines.

Needs setup.sh first (Thunderbird 153 and the test IMAP server).
"""
import email
import email.policy
import imaplib
import json
import os
import queue
import shutil
import subprocess
import sys
import threading
import time
import zipfile
from collections import defaultdict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from aiosmtpd.controller import Controller

from mn import Marionette
from paths import ADDON, HERE, IMAP_PORT, MARIONETTE_PORT, RPC_PORT, SMTP_PORT, TB

USER, PASSWORD = "user@example.com", "secret"

# The settings the tests were written with: today's defaults, except these,
# which were the defaults before 0.5.2. Every test but test_compose.py, which
# checks what a new user gets, starts with them.
OLD_DEFAULTS = {
    "choices": [{"n": 1, "u": "d"}, {"n": 2, "u": "d"}, {"n": 3, "u": "d"}, {"n": 1, "u": "w"}, {"n": 2, "u": "w"}],
    "time": "09:00",
    "tagWaiting": False,
    "historyDays": 365,
}
EXT_ID = json.load(open(os.path.join(ADDON, "manifest.json")))["browser_specific_settings"]["gecko"]["id"]

# --------------------------------------------------------------------------- PASS / FAIL
passed, failed = [], []


def check(name, cond, detail=""):
    (passed if cond else failed).append(name)
    print(("  PASS " if cond else "  FAIL ") + name + (f"  [{detail}]" if detail and not cond else ""), flush=True)
    return cond


def wait_until(fn, timeout, interval=0.5):
    end = time.time() + timeout
    while time.time() < end:
        value = fn()
        if value:
            return value
        time.sleep(interval)
    return fn()


# --------------------------------------------------------------------------- the test channel
commands = queue.Queue()
results = {}
result_events = defaultdict(threading.Event)
next_id = [0]
instances = {"seen": set(), "latest": None}
# Which background page took which command: one that Thunderbird stopped
# right after taking it never answers, so the command is given out again.
taken = {}


class RpcHandler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _send(self, body):
        data = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        inst = self.path.split("i=")[-1]
        if inst not in instances["seen"]:
            instances["seen"].add(inst)
            instances["latest"] = inst
        cmd = None
        end = time.time() + 15
        # Only the newest background page gets commands.
        while cmd is None and time.time() < end and instances["latest"] == inst:
            try:
                cmd = commands.get(timeout=0.5)
            except queue.Empty:
                pass
        if cmd is not None and instances["latest"] != inst:
            commands.put(cmd)
            cmd = None
        if cmd is not None:
            taken[cmd["id"]] = inst
        try:
            self._send(cmd)
        except (BrokenPipeError, ConnectionResetError):
            if cmd is not None:
                taken.pop(cmd["id"], None)
                commands.put(cmd)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        results[body["id"]] = body
        result_events[body["id"]].set()
        try:
            self._send(True)
        except (BrokenPipeError, ConnectionResetError):
            pass


# Thunderbird stops an add-on's background page after 30 idle seconds, and the
# test channel stops with it. Session sets this to wake it up again, the way
# an event would.
wake_background = [None]
describe_background = [None]


def rpc(name, *args, timeout=90):
    next_id[0] += 1
    cid = next_id[0]
    result_events[cid] = threading.Event()
    cmd = {"id": cid, "name": name, "args": list(args)}
    commands.put(cmd)
    end = time.time() + timeout
    while not result_events[cid].wait(min(3, max(0, end - time.time()))):
        if time.time() >= end:
            state = describe_background[0]() if describe_background[0] else "unknown"
            raise TimeoutError(f"rpc {name} timed out (background page: {state})")
        if wake_background[0]:
            wake_background[0]()
        if taken.get(cid) not in (None, instances["latest"]):
            taken.pop(cid, None)
            commands.put(cmd)
    taken.pop(cid, None)
    res = results.pop(cid)
    if not res["ok"]:
        raise RuntimeError(f"rpc {name} failed: {res['error']}\n{res.get('stack', '')}")
    return res["value"]


# --------------------------------------------------------------------------- SMTP
sent_mail = []


class Sink:
    async def handle_DATA(self, server, session, envelope):
        msg = email.message_from_bytes(envelope.content, policy=email.policy.default)
        sent_mail.append({"subject": str(msg["subject"]), "message_id": str(msg["Message-ID"]).strip().strip("<>"),
                          "msg": msg, "raw": envelope.content, "rcpt": list(envelope.rcpt_tos), "at": time.time()})
        return "250 OK"


def mails_with(subject):
    return [m for m in sent_mail if m["subject"] == subject]


# --------------------------------------------------------------------------- IMAP
def imap():
    try:
        m = imaplib.IMAP4("127.0.0.1", IMAP_PORT)
    except ConnectionRefusedError:
        sys.exit(f"The test IMAP server isn't running on port {IMAP_PORT}: run tests/setup.sh first.")
    m.login(USER, PASSWORD)
    return m


def reset_mailbox():
    m = imap()
    for folder in ("Drafts", "Drafts/Scheduled", "Sent", "INBOX", "Clients", "Trash"):
        typ, data = m.select(folder)
        if typ == "OK" and int(data[0]) > 0:
            m.store("1:*", "+FLAGS.SILENT", "(\\Deleted)")
            m.expunge()
    m.logout()


def append(folder, raw, seen=False):
    """Puts an email into an IMAP folder, as a mail server (or its filter) would."""
    m = imap()
    typ, data = m.append(folder, "(\\Seen)" if seen else "", imaplib.Time2Internaldate(time.time()), raw)
    m.logout()
    return typ == "OK"


def imap_flags(folder, message_id):
    """The IMAP flags and keywords of the emails with this Message-ID in a folder."""
    m = imap()
    flags = []
    if m.select(folder, readonly=True)[0] == "OK":
        _, ids = m.search(None, "HEADER", "Message-ID", f"<{message_id}>")
        for num in ids[0].split():
            _, d = m.fetch(num, "(FLAGS)")
            flags.append(d[0].decode())
    m.logout()
    return " ".join(flags)


def message_ids(folder):
    """Message-IDs (without < >) of the messages in an IMAP folder."""
    m = imap()
    out = []
    typ, _ = m.select(folder, readonly=True)
    if typ == "OK":
        _, ids = m.search(None, "UNDELETED")
        for num in ids[0].split():
            _, d = m.fetch(num, "(BODY.PEEK[HEADER.FIELDS (MESSAGE-ID)])")
            msg = email.message_from_bytes(d[0][1])
            out.append(str(msg["Message-ID"]).strip().strip("<>"))
    m.logout()
    return out


# --------------------------------------------------------------------------- Thunderbird
def make_theme(work, name, colors):
    """A theme file with these colours, like one from the add-on site."""
    path = os.path.join(work, f"theme-{name}.xpi")
    manifest = {"manifest_version": 2, "name": f"Test theme {name}", "version": "1.0",
                "browser_specific_settings": {"gecko": {"id": f"{name}-theme@tests.example.com"}},
                "theme": {"colors": colors}}
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("manifest.json", json.dumps(manifest))
    return path


def icon_ink(png, rect):
    """How an icon stands out: (its strongest pixel, the background), as
    brightness 0-255, from a screenshot and the icon's place in it."""
    from PIL import Image  # only the theme check needs it

    k = rect["scale"]
    box = (int(rect["x"] * k), int(rect["y"] * k), int((rect["x"] + rect["w"]) * k), int((rect["y"] + rect["h"]) * k))
    pixels = sorted(Image.open(png).convert("L").crop(box).getdata())
    background = pixels[len(pixels) // 2]
    ink = max(pixels[0], pixels[-1], key=lambda v: abs(v - background))
    return ink, background


def build_test_xpi(work, path):
    """The add-on plus rpc.js, with the extra permissions the tests use."""
    build = os.path.join(work, "build")
    shutil.rmtree(build, ignore_errors=True)
    shutil.copytree(ADDON, build, ignore=shutil.ignore_patterns("dist", "tests", "__pycache__", ".git", "*.md", "build.sh", "node_modules"))
    shutil.copy(os.path.join(HERE, "rpc.js"), build)
    manifest = json.load(open(os.path.join(build, "manifest.json")))
    manifest["background"]["scripts"].append("rpc.js")
    # Test-only: send emails and list identities; reach the test channel over plain http.
    manifest["permissions"] += ["compose.send", "accountsRead"]
    manifest["content_security_policy"] = {"extension_pages": "script-src 'self';"}
    json.dump(manifest, open(os.path.join(build, "manifest.json"), "w"), indent=2)
    with zipfile.ZipFile(path, "w") as z:
        for root, _, files in os.walk(build):
            for f in files:
                z.write(os.path.join(root, f), os.path.relpath(os.path.join(root, f), build))


class Session:
    """A test profile, the test channel, the SMTP server and a running Thunderbird."""

    def __init__(self, work, prefs=None, addons=None):
        """`addons`: other add-ons to install, {add-on ID: function(work) that builds its .xpi and returns the path}."""
        self.work = work
        shutil.rmtree(work, ignore_errors=True)
        self.profile = os.path.join(work, "profile")
        os.makedirs(os.path.join(self.profile, "extensions"))
        build_test_xpi(work, os.path.join(self.profile, "extensions", EXT_ID + ".xpi"))
        for addon_id, build in (addons or {}).items():
            shutil.copy(build(work), os.path.join(self.profile, "extensions", addon_id + ".xpi"))
        shutil.copy(os.path.join(HERE, "user.js"), os.path.join(self.profile, "user.js"))
        with open(os.path.join(self.profile, "user.js"), "a") as f:
            for name, value in (prefs or {}).items():
                f.write(f"user_pref({json.dumps(name)}, {json.dumps(value)});\n")
        reset_mailbox()
        self.rpc_server = ThreadingHTTPServer(("127.0.0.1", RPC_PORT), RpcHandler)
        threading.Thread(target=self.rpc_server.serve_forever, daemon=True).start()
        self.smtp = Controller(Sink(), hostname="127.0.0.1", port=SMTP_PORT)
        self.smtp.start()
        self.proc = subprocess.Popen(
            [TB, "--headless", "--marionette", "-remote-allow-system-access", "-no-remote", "-profile", self.profile],
            stdout=open(os.path.join(work, "tb.log"), "w"), stderr=subprocess.STDOUT, env=dict(os.environ, MOZ_HEADLESS="1"))
        self.m = Marionette(port=MARIONETTE_PORT)
        self.main_window = self.m.handles()[0]
        self.m.switch(self.main_window)
        self.wakeups = 0
        wake_background[0] = self.wake_background
        describe_background[0] = lambda: f"{self.background_state()}, woken {self.wakeups} times, channel {sorted(instances['seen'])[:0] or len(instances['seen'])} instances"
        # The IMAP password, and the folder list.
        self.m.js("""
          const server = MailServices.accounts.getIncomingServer("server3");
          server.password = "secret";
          server.performExpand(null);
          return true;
        """)

    def background_state(self):
        return self.m.js("return WebExtensionPolicy.getByID(arguments[0])?.extension?.backgroundState ?? null;", [EXT_ID])

    def wake_background(self):
        """Starts the add-on's background page again if Thunderbird stopped it."""
        if self.background_state() == "stopped":
            self.wakeups += 1
            self.m.js("WebExtensionPolicy.getByID(arguments[0]).extension.wakeupBackground(); return true;", [EXT_ID])

    def get_new_mail(self):
        """What Get Messages does for the IMAP account: checks the Inbox, and
        every folder if mail.check_all_imap_folders_for_new is on."""
        return self.m.js("""
          const server = MailServices.accounts.getIncomingServer("server3");
          const inbox = server.rootFolder.getFolderWithFlags(Ci.nsMsgFolderFlags.Inbox);
          server.getNewMessages(inbox, null, null);
          return true;
        """)

    def screenshot(self, name, handle=None):
        path = os.path.join(self.work, name + ".png")
        if handle:
            self.m.switch(handle)
        self.m.screenshot(path)
        if handle:
            self.m.switch(self.main_window)
        return path

    def use_theme(self, theme):
        """Switches Thunderbird's theme: a built-in one by its ID, or a theme
        file (installed until Thunderbird quits)."""
        return self.m.js("""
          const resolve = arguments[arguments.length - 1];
          const theme = arguments[0];
          (async () => {
            const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
            if (theme.endsWith(".xpi")) {
              const { FileUtils } = ChromeUtils.importESModule("resource://gre/modules/FileUtils.sys.mjs");
              await AddonManager.installTemporaryAddon(new FileUtils.File(theme));
            } else {
              await (await AddonManager.getAddonByID(theme)).enable();
            }
            return (await AddonManager.getAddonsByTypes(["theme"])).filter(a => a.isActive).map(a => a.id);
          })().then(resolve, e => resolve({ error: String(e) }));
        """, [theme])

    def icon_rect(self, window, label):
        """Where the icon of the toolbar button with this label is, in CSS
        pixels of its window ("main" or "compose")."""
        return self.m.js("""
          const [type, label] = arguments;
          const win = type == "main" ? window : Services.wm.getMostRecentWindow("msgcompose");
          const button = [...win.document.querySelectorAll("toolbarbutton, button")]
            .find(e => (e.getAttribute("label") || "") == label);
          if (!button) {
            return null;
          }
          const icon = button.querySelector(".toolbarbutton-icon, .button-icon")
            || button.shadowRoot?.querySelector(".button-icon");
          const r = (icon || button).getBoundingClientRect();
          return { x: r.x, y: r.y, w: icon ? r.width : Math.min(r.width, 24), h: r.height,
                   scale: win.devicePixelRatio, found: Boolean(icon) };
        """, [window, label])

    def dismiss_alerts(self):
        """Thunderbird's open alerts, dismissed the way a person would (OK).
        Returns their texts, or None if none is open. Runs as a script in
        the main window: switching Marionette to the alert's window hangs."""
        texts = self.m.js("""
          const texts = [];
          for (const win of Services.wm.getEnumerator(null)) {
            if (win.location.href != "chrome://global/content/commonDialog.xhtml") {
              continue;
            }
            const doc = win.document;
            const dialog = doc.querySelector("dialog");
            if (doc.readyState != "complete" || !dialog) {
              continue;  // still opening: the next try gets it
            }
            texts.push([doc.title, doc.getElementById("infoTitle")?.textContent,
                        doc.getElementById("infoBody")?.textContent]
              .filter(Boolean).join(" | "));
            dialog.acceptDialog();
          }
          return texts;
        """)
        return texts or None

    def close(self):
        try:
            self.m.js("Services.startup.quit(Ci.nsIAppStartup.eForceQuit); return true;")
        except Exception:
            pass
        try:
            self.proc.wait(timeout=20)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        wake_background[0] = None
        self.smtp.stop()
        self.rpc_server.shutdown()


def summary():
    print()
    print(f"{len(passed)} passed, {len(failed)} failed")
    for name in failed:
        print("  FAILED:", name)
    return 1 if failed else 0
