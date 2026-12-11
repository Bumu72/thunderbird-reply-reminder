// The installable file: build.sh packages every file the add-on uses, and
// nothing else. The other tests load the add-on from this folder, so they
// can't notice a file that build.sh leaves out.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const ADDON = path.resolve(__dirname, "..", "..");

let n = 0;
const check = (name, cond) => {
  assert.ok(cond, name);
  n++;
};

/** The names of the files in a zip file, read from its central directory. */
function zipNames(buf) {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  assert.ok(end >= 0, "the installable file isn't a zip file");
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const names = [];
  for (let k = 0; k < count; k++) {
    assert.strictEqual(buf.readUInt32LE(at), 0x02014b50, "the zip file's list of files is broken");
    const nameLength = buf.readUInt16LE(at + 28);
    const rest = buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    names.push(buf.toString("utf8", at + 46, at + 46 + nameLength));
    at += 46 + nameLength + rest;
  }
  return names.filter(name => !name.endsWith("/"));
}

/** Every file in the add-on's folders, as paths like "display/popup.js". */
function sourceFiles() {
  // Not part of the add-on: built files, tests, and the notes for publishing.
  const skip = new Set(["dist", "tests", "node_modules", "docs"]);
  const files = ["manifest.json"];
  const walk = dir => {
    for (const entry of fs.readdirSync(path.join(ADDON, dir), { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const rel = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) walk(rel);
      else files.push(rel);
    }
  };
  for (const entry of fs.readdirSync(ADDON, { withFileTypes: true })) {
    if (entry.isDirectory() && !skip.has(entry.name) && !entry.name.startsWith(".")) walk(entry.name);
  }
  return files;
}

const manifest = JSON.parse(fs.readFileSync(path.join(ADDON, "manifest.json"), "utf8"));
const out = execFileSync("bash", [path.join(ADDON, "build.sh")], { encoding: "utf8" });
const xpi = path.join(ADDON, "dist", `reply-reminder-${manifest.version}.xpi`);
check(`build.sh makes ${path.relative(ADDON, xpi)} (${out.trim()})`, fs.existsSync(xpi));
const packaged = new Set(zipNames(fs.readFileSync(xpi)));
check("manifest.json is at the top of the file", packaged.has("manifest.json"));

// Everything in the add-on's folders is packaged, except the icon's source.
const wanted = sourceFiles().filter(file => file !== "icons/addon.svg");
const missing = wanted.filter(file => !packaged.has(file));
check(`every file of the add-on is packaged; missing: ${missing.join(", ")}`, missing.length === 0);
const extra = [...packaged].filter(file => !wanted.includes(file));
check(`nothing else is packaged (no tests, notes or icon source); extra: ${extra.join(", ")}`, extra.length === 0);

// Every file the manifest, the pages and the scripts refer to is packaged.
const refs = [];
const add = (from, ref) => refs.push({ from, ref });
for (const script of manifest.background.scripts) add("manifest.json", script);
for (const icon of Object.values(manifest.icons)) add("manifest.json", icon);
for (const key of ["action", "compose_action", "message_display_action", "browser_action"]) {
  const button = manifest[key];
  if (!button) continue;
  if (button.default_popup) add("manifest.json", button.default_popup);
  const icons = button.default_icon;
  for (const icon of typeof icons === "string" ? [icons] : Object.values(icons || {})) add("manifest.json", icon);
  for (const pair of button.theme_icons || []) {
    add("manifest.json", pair.light);
    add("manifest.json", pair.dark);
  }
}
if (manifest.options_ui) add("manifest.json", manifest.options_ui.page);
add("manifest.json", `_locales/${manifest.default_locale}/messages.json`);

const local = ref => !/^[a-z][a-z0-9+.-]*:/i.test(ref) && !ref.startsWith("#");
for (const page of wanted.filter(file => file.endsWith(".html"))) {
  const html = fs.readFileSync(path.join(ADDON, page), "utf8");
  for (const [, ref] of html.matchAll(/<(?:script|img)\b[^>]*\ssrc="([^"]+)"/g)) {
    if (local(ref)) add(page, path.posix.join(path.posix.dirname(page), ref));
  }
  for (const [, ref] of html.matchAll(/<link\b[^>]*\shref="([^"]+)"/g)) {
    if (local(ref)) add(page, path.posix.join(path.posix.dirname(page), ref));
  }
}
for (const script of wanted.filter(file => file.endsWith(".js"))) {
  const js = fs.readFileSync(path.join(ADDON, script), "utf8");
  for (const [, ref] of js.matchAll(/getURL\(\s*[`"']([^`"'?$]+)/g)) add(script, ref);
}
const unresolved = refs.filter(({ ref }) => !packaged.has(ref));
check(
  `all ${refs.length} files referred to are packaged; missing: ${unresolved.map(({ from, ref }) => `${ref} (from ${from})`).join(", ")}`,
  unresolved.length === 0
);
check("the window for several emails is among them", refs.some(({ ref }) => ref === "display/popup.html"));

// The texts the manifest and the pages ask for exist.
const messages = JSON.parse(fs.readFileSync(path.join(ADDON, "_locales", manifest.default_locale, "messages.json"), "utf8"));
const keys = [];
for (const [, key] of JSON.stringify(manifest).matchAll(/__MSG_(\w+)__/g)) keys.push(["manifest.json", key]);
for (const page of wanted.filter(file => file.endsWith(".html"))) {
  const html = fs.readFileSync(path.join(ADDON, page), "utf8");
  for (const [, key] of html.matchAll(/data-i18n="([^"]+)"/g)) keys.push([page, key]);
  for (const [, list] of html.matchAll(/data-i18n-attrs="([^"]+)"/g)) {
    for (const pair of list.split(",")) keys.push([page, pair.split("=")[1].trim()]);
  }
}
const unknown = keys.filter(([, key]) => !messages[key]);
check(
  `all ${keys.length} texts the manifest and pages ask for exist; unknown: ${unknown.map(([from, key]) => `${key} (${from})`).join(", ")}`,
  unknown.length === 0
);

// The texts the scripts ask for by name, as in t("key") or t(due ? "a" : "b").
const asked = [];
for (const script of wanted.filter(file => file.endsWith(".js"))) {
  const js = fs.readFileSync(path.join(ADDON, script), "utf8");
  for (const match of js.matchAll(/\bt\(/g)) {
    // The first argument: up to a comma or the closing bracket at its level.
    let depth = 0;
    let end = match.index + 2;
    for (; end < js.length; end++) {
      const c = js[end];
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) {
        if (depth === 0) break;
        depth--;
      } else if (c === "," && depth === 0) break;
    }
    const first = js.slice(match.index + 2, end);
    for (const literal of first.matchAll(/(===?\s*|!==?\s*)?"([A-Za-z][A-Za-z0-9]*)"/g)) {
      if (!literal[1]) asked.push([script, literal[2]]);
    }
  }
}
const missingTexts = asked.filter(([, key]) => !messages[key]);
check(
  `all ${asked.length} texts the scripts ask for by name exist; unknown: ${missingTexts.map(([from, key]) => `${key} (${from})`).join(", ")}`,
  asked.length > 100 && missingTexts.length === 0
);

console.log(`all ${n} checks passed`);
