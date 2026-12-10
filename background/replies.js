/* Reply Reminder – recognising replies.
 *
 * Plain functions with no Thunderbird calls, so they can be tested on their
 * own. They look at an email's headers as messages.getHeaders() returns them
 * (lower-case names, each with a list of values) and, for delivery reports
 * only, at the email's raw text.
 *
 * In this order, an email that refers to yours is:
 *   a delivery report  "report"     multipart/report (delivery-status), or a
 *                                   bounce from a mail server; it only counts
 *                                   if it says delivery failed
 *   a read receipt     "receipt"    multipart/report (disposition-notification)
 *   an automatic reply "automatic"  out-of-office and other autoresponders,
 *                                   by their headers or their subject
 *   a reply            "reply"      anything else
 */
"use strict";

var ReplyCheck = (() => {
  const first = (headers, name) => String(headers?.[name]?.[0] ?? "").trim();
  const values = (headers, name) => (Array.isArray(headers?.[name]) ? headers[name] : []).map(String);
  const has = (headers, name) => Array.isArray(headers?.[name]) && headers[name].length > 0;

  /** Lower case without accents, so "Răspuns automat" matches "raspuns automat". */
  function fold(text) {
    return String(text ?? "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  /** "Name <user@example.com>" → "user@example.com". */
  function addressOf(mailbox) {
    const text = String(mailbox ?? "");
    const match = /<([^<>]+)>/.exec(text);
    return (match ? match[1] : text).trim().toLowerCase();
  }

  // -------------------------------------------------------------------------
  // Which emails it refers to

  /** The Message-IDs in In-Reply-To and References, without < >. */
  function referencedIds(headers) {
    const ids = new Set();
    for (const value of [...values(headers, "in-reply-to"), ...values(headers, "references")]) {
      const bracketed = [...value.matchAll(/<([^<>\s]+)>/g)].map(match => match[1]);
      // Some mail programs leave out the < >.
      const found = bracketed.length ? bracketed : value.split(/[\s,]+/).filter(token => token.includes("@"));
      for (const id of found) {
        ids.add(id.trim());
      }
    }
    return ids;
  }

  // -------------------------------------------------------------------------
  // Subjects

  // Reply and forward prefixes: English, German, Italian, Spanish, Romanian
  // (whose mail programs mostly use the English ones), and a few others.
  const PREFIX = /^\s*(?:(?:re|aw|antw|antwort|r|rif|ris|rv|res|sv|vs|wg|fw|fwd|i|tr|enc|ref)\s*(?:\[\d+\]|\(\d+\))?\s*:\s*)+/i;

  /** The subject without "Re:", "AW:", "Fwd:" and the like in front. */
  function baseSubject(subject) {
    return String(subject ?? "")
      .replace(PREFIX, "")
      .trim();
  }

  /** What a subject adds to yours: "Automatic reply: Offer" → "automatic reply:". */
  function subjectExtra(subject, yourSubject) {
    const theirs = fold(subject);
    const yours = fold(baseSubject(yourSubject));
    if (!yours) {
      return theirs;
    }
    // Your subject comes last in "Automatic reply: Offer" and "Re: Offer".
    const at = theirs.lastIndexOf(yours);
    return at === -1 ? theirs : fold(theirs.slice(0, at) + " " + theirs.slice(at + yours.length));
  }

  // Out-of-office subjects. Phrases count anywhere in what the subject adds to
  // yours; single words only at its start ("Abwesend: Offer").
  const AUTO_PHRASES = [
    // English
    "automatic reply",
    "automatic response",
    "auto reply",
    "auto-reply",
    "autoreply",
    "auto response",
    "auto-response",
    "autoresponse",
    "out of office",
    "out of the office",
    "out-of-office",
    "away from the office",
    "away from office",
    "vacation reply",
    // German
    "automatische antwort",
    "auto-antwort",
    "autoantwort",
    "abwesenheitsnotiz",
    "abwesenheitsmeldung",
    "abwesenheitsnachricht",
    "nicht im buro",
    "ausser haus",
    "außer haus",
    // Italian
    "risposta automatica",
    "fuori sede",
    "fuori ufficio",
    "fuori dall'ufficio",
    // Spanish
    "respuesta automatica",
    "fuera de la oficina",
    "fuera de oficina",
    // Romanian
    "raspuns automat",
    "in afara biroului",
    "mesaj automat",
  ];
  const AUTO_WORDS = /^(?:auto|ooo|oof|abwesend|abwesenheit|urlaub|assente|assenza|ferie|ausente|ausencia|vacaciones|absent|absenta|concediu)(?![a-z])/;

  // Read receipts sent as ordinary emails ("Read: Offer").
  const RECEIPT_WORDS = /^(?:read|not read|gelesen|ungelesen|letto|non letto|leido|no leido|citit|necitit)\s*:/;

  // -------------------------------------------------------------------------
  // Kinds of email

  function reportType(headers) {
    const type = fold(first(headers, "content-type"));
    if (!type.startsWith("multipart/report")) {
      return "";
    }
    const match = /report-type\s*=\s*"?([\w.-]+)/.exec(type);
    return match ? match[1] : "";
  }

  const BOUNCE_SENDER = /^(?:mailer-daemon|mailerdaemon|mail-daemon|postmaster)@/;
  const BOUNCE_SUBJECT = [
    "undeliverable",
    "undelivered",
    "not delivered",
    "delivery failure",
    "delivery failed",
    "delivery has failed",
    "delivery status notification",
    "mail delivery failed",
    "mail delivery subsystem",
    "returned mail",
    "returned to sender",
    "failure notice",
    "could not be delivered",
    "nicht zustellbar",
    "unzustellbar",
    "non recapitabile",
    "mancato recapito",
    "impossibile recapitare",
    "no se puede entregar",
    "no entregado",
    "error de entrega",
    "nu a putut fi livrat",
    "nelivrat",
  ];
  const DELAY_SUBJECT = [
    "delay",
    "still being retried",
    "could not send message for past",
    "verzogert",
    "ritardat",
    "ritardo",
    "retrasad",
    "retraso",
    "intarziat",
  ];

  const isBounceSubject = subject => BOUNCE_SUBJECT.some(words => subject.includes(words));
  const isDelaySubject = subject => DELAY_SUBJECT.some(words => subject.includes(words));

  /** A report that isn't a standard one: from a mail server, or a bounce sent from no address. */
  function looksLikeBounce(headers) {
    if (BOUNCE_SENDER.test(addressOf(first(headers, "from")))) {
      return true;
    }
    return first(headers, "return-path") === "<>" && isBounceSubject(fold(first(headers, "subject")));
  }

  function isAutomatic(headers) {
    const submitted = fold(first(headers, "auto-submitted"));
    if (submitted && submitted !== "no") {
      return true;
    }
    for (const name of ["x-autoreply", "x-autorespond", "x-autoreply-from", "x-mail-autoreply"]) {
      if (has(headers, name) && !/^(?:no|false|0)$/.test(fold(first(headers, name)))) {
        return true;
      }
    }
    if (/^(?:auto[_-]?reply|bulk|junk)$/.test(fold(first(headers, "precedence")))) {
      return true;
    }
    if (fold(first(headers, "x-autogenerated")) === "reply") {
      return true;
    }
    // Autoresponders send with an empty return address, so their own replies
    // can't start a loop.
    return first(headers, "return-path") === "<>";
  }

  /** "report", "receipt", "automatic" or "email", from the headers alone. */
  function kind(headers) {
    const report = reportType(headers);
    if (report === "delivery-status") {
      return "report";
    }
    if (report === "disposition-notification" || fold(first(headers, "content-class")) === "urn:content-classes:mdn") {
      return "receipt";
    }
    if (looksLikeBounce(headers)) {
      return "report";
    }
    return isAutomatic(headers) ? "automatic" : "email";
  }

  /** How an email relates to yours (subject `yourSubject`): "report", "receipt", "automatic" or "reply". */
  function classify(headers, yourSubject = "") {
    const k = kind(headers);
    if (k !== "email") {
      return k;
    }
    const extra = subjectExtra(first(headers, "subject"), yourSubject);
    if (RECEIPT_WORDS.test(extra)) {
      return "receipt";
    }
    if (AUTO_WORDS.test(extra) || AUTO_PHRASES.some(phrase => extra.includes(phrase))) {
      return "automatic";
    }
    return "reply";
  }

  // -------------------------------------------------------------------------
  // Delivery reports

  /**
   * Whether a delivery report (kind "report") says delivery failed. Returns
   * { recipients } with the addresses it failed for (possibly none known), or
   * null for delay warnings and delivery confirmations.
   */
  function reportFailure(headers, raw) {
    const text = String(raw ?? "").replace(/\r\n?/g, "\n");
    if (reportType(headers) === "delivery-status") {
      // One block of "Field: value" lines per recipient.
      const recipients = new Set();
      let failed = false;
      for (const block of text.split(/\n[ \t]*\n/)) {
        const action = /^action:[ \t]*([a-z]+)/im.exec(block);
        if (!action || action[1].toLowerCase() !== "failed") {
          continue;
        }
        failed = true;
        const recipient =
          /^final-recipient:[^;\n]*;[ \t]*<?([^\s<>;]+@[^\s<>;]+?)>?[ \t]*$/im.exec(block) ||
          /^original-recipient:[^;\n]*;[ \t]*<?([^\s<>;]+@[^\s<>;]+?)>?[ \t]*$/im.exec(block);
        if (recipient) {
          recipients.add(recipient[1].toLowerCase());
        }
      }
      return failed ? { recipients: [...recipients] } : null;
    }
    // A plain bounce: its subject says it failed, and isn't only a warning
    // about a delay.
    const subject = fold(first(headers, "subject"));
    return isBounceSubject(subject) && !isDelaySubject(subject) ? { recipients: [] } : null;
  }

  /** Whether a delivery report is about the email with this Message-ID. */
  function mentions(raw, messageId) {
    return !!messageId && String(raw ?? "").includes(messageId);
  }

  return {
    fold,
    addressOf,
    referencedIds,
    baseSubject,
    subjectExtra,
    kind,
    classify,
    reportFailure,
    mentions,
  };
})();

if (typeof module !== "undefined") {
  module.exports = ReplyCheck;
}
