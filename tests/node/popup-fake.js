/* The fake Thunderbird API inside a popup page (Playwright). The popup talks
 * to the background only through runtime.sendMessage; `handler` (the source of
 * a function) answers those messages, and every message is kept in
 * window.__sent. */
"use strict";
const path = require("path");
const fs = require("fs");
const { ADDON, MESSAGES, getMessage } = require("./fake-thunderbird");

function fakeMessenger({ tab = { id: 7, type: "messageCompose" }, handler }) {
  return `
    const MESSAGES = ${JSON.stringify(MESSAGES)};
    ${getMessage.toString()}
    window.__sent = [];
    window.__closed = false;
    window.__windowUpdates = [];
    window.close = () => { window.__closed = true; };
    const __handler = ${handler};
    window.messenger = {
      i18n: { getMessage },
      tabs: { query: async () => [${JSON.stringify(tab)}] },
      windows: {
        getCurrent: async () => ({ id: 3, height: window.__windowHeight ?? window.outerHeight }),
        update: async (id, props) => {
          window.__windowUpdates.push({ id, ...props });
          window.__windowHeight = props.height ?? window.__windowHeight;
          return { id, ...props };
        },
      },
      runtime: {
        sendMessage: async message => {
          window.__sent.push(JSON.parse(JSON.stringify(message)));
          return __handler(message);
        },
      },
    };`;
}

const SHOTS = path.join(process.env.TEST_HOME || "/var/tmp/reply-reminder-tests", "runs", "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });

module.exports = { ADDON, SHOTS, fakeMessenger };
