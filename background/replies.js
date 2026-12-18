/* Email Reminder – recognising replies.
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

  // Letters that don't come apart into a letter and an accent.
  const LETTERS = { ß: "ss", ł: "l", đ: "d", ð: "d", ø: "o", æ: "ae", œ: "oe", þ: "th", ı: "i", ς: "σ", "\u2018": "'", "\u2019": "'" };

  /**
   * Lower case without accents, so "Răspuns automat" matches "raspuns
   * automat", "Außer Haus" matches "ausser haus" and "Otomatik yanıt"
   * matches "otomatik yanit".
   */
  function fold(text) {
    return String(text ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[ßłđðøæœþıς\u2018\u2019]/g, letter => LETTERS[letter])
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

  // Out-of-office subjects, by language. Phrases count anywhere in what the
  // subject adds to yours; words only at its start ("Abwesend: Offer"), as a
  // whole word ("Отпуск", not "Отпускные"). Mail programs mostly mark their
  // automatic replies with a header too (isAutomatic), in any language: the
  // subject is for those that don't. Each language has a test in
  // tests/node/replies.test.js; the settings page lists them.
  const AUTO_SUBJECTS = {
    en: {
      phrases: ["automatic reply", "automatic response", "auto reply", "auto-reply", "autoreply", "auto response", "auto-response", "autoresponse", "out of office", "out of the office", "out-of-office", "away from the office", "away from office", "vacation reply"],
      words: ["auto", "ooo", "oof"],
    },
    de: {
      phrases: ["automatische Antwort", "Auto-Antwort", "Autoantwort", "Abwesenheitsnotiz", "Abwesenheitsmeldung", "Abwesenheitsnachricht", "nicht im Büro", "außer Haus"],
      words: ["abwesend", "Abwesenheit", "Urlaub"],
    },
    fr: {
      phrases: ["réponse automatique", "absent du bureau", "absente du bureau", "absence du bureau", "hors du bureau", "message d'absence", "en congés"],
      words: ["absent", "absente", "absence", "congés", "congé", "vacances"],
    },
    it: { phrases: ["risposta automatica", "fuori sede", "fuori ufficio", "fuori dall'ufficio", "messaggio di assenza"], words: ["assente", "assenza", "ferie"] },
    es: { phrases: ["respuesta automática", "fuera de la oficina", "fuera de oficina", "mensaje de ausencia"], words: ["ausente", "ausencia", "vacaciones"] },
    pt: {
      phrases: ["resposta automática", "fora do escritório", "ausente do escritório", "mensagem de ausência", "resposta de ausência"],
      words: ["ausente", "ausência", "férias"],
    },
    ca: { phrases: ["resposta automàtica", "fora de l'oficina", "missatge d'absència"], words: ["absent", "absència", "vacances"] },
    gl: { phrases: ["resposta automática", "fóra da oficina", "mensaxe de ausencia"], words: ["ausente", "ausencia", "vacacións"] },
    eu: { phrases: ["erantzun automatikoa", "bulegotik kanpo"], words: ["oporretan"] },
    nl: { phrases: ["automatisch antwoord", "afwezigheidsbericht", "afwezigheidsmelding", "niet op kantoor", "buiten kantoor"], words: ["afwezig", "afwezigheid", "vakantie"] },
    lb: { phrases: ["automatesch Äntwert"], words: [] },
    ro: { phrases: ["răspuns automat", "în afara biroului", "mesaj automat"], words: ["absent", "absentă", "concediu"] },
    pl: {
      phrases: ["odpowiedź automatyczna", "automatyczna odpowiedź", "poza biurem", "wiadomość automatyczna", "nieobecność w biurze"],
      words: ["nieobecny", "nieobecna", "nieobecność", "urlop"],
    },
    cs: { phrases: ["automatická odpověď", "mimo kancelář", "nepřítomnost v kanceláři", "automatická zpráva"], words: ["nepřítomen", "nepřítomna", "nepřítomnost", "dovolená"] },
    sk: { phrases: ["automatická odpoveď", "mimo kancelárie", "mimo úradu", "neprítomnosť v kancelárii"], words: ["neprítomný", "neprítomná", "neprítomnosť", "dovolenka"] },
    hu: { phrases: ["automatikus válasz", "házon kívül", "irodán kívül", "automatikus üzenet"], words: ["távol", "távollét", "szabadságon"] },
    sl: { phrases: ["samodejni odgovor", "izven pisarne", "odsotnost z dela"], words: ["odsoten", "odsotna", "odsotnost", "dopust"] },
    hr: { phrases: ["automatski odgovor", "izvan ureda", "godišnji odmor"], words: ["odsutan", "odsutna", "odsutnost"] },
    bs: { phrases: ["automatski odgovor", "van ureda", "izvan ureda"], words: ["odsutan", "odsutna"] },
    sr: { phrases: ["automatski odgovor", "van kancelarije", "аутоматски одговор", "ван канцеларије"], words: ["odsutan", "odsutna", "одсутан", "одсутна", "одсуство"] },
    mk: { phrases: ["автоматски одговор", "надвор од канцеларија"], words: ["отсутен", "отсутна", "отсуство"] },
    bg: { phrases: ["автоматичен отговор", "извън офиса"], words: ["отсъстващ", "отсъстваща", "отсъствие", "отпуск"] },
    ru: { phrases: ["автоматический ответ", "автоответ", "нет на месте", "вне офиса", "в отпуске"], words: ["отсутствую", "отсутствие", "отпуск"] },
    uk: { phrases: ["автоматична відповідь", "автовідповідь", "поза офісом", "у відпустці"], words: ["відсутній", "відсутня", "відсутність", "відпустка"] },
    be: { phrases: ["аўтаматычны адказ", "па-за офісам", "у адпачынку"], words: ["адсутнічаю", "адсутнасць", "адпачынак"] },
    el: { phrases: ["αυτόματη απάντηση", "εκτός γραφείου", "σε άδεια"], words: ["απουσία"] },
    sv: { phrases: ["automatiskt svar", "inte på kontoret", "ej på kontoret", "frånvaromeddelande", "autosvar"], words: ["frånvarande", "frånvaro"] },
    da: { phrases: ["automatisk svar", "ikke på kontoret", "fraværsmeddelelse", "autosvar"], words: ["fraværende", "fravær", "ferie"] },
    no: { phrases: ["automatisk svar", "ikke på kontoret", "ute av kontoret", "fraværsmelding", "autosvar"], words: ["fraværende", "fravær", "ferie"] },
    is: { phrases: ["sjálfvirkt svar"], words: ["fjarverandi", "fjarvera"] },
    fi: { phrases: ["automaattinen vastaus", "automaattivastaus", "poissa toimistolta", "poissa toimistosta", "poissaoloilmoitus"], words: ["poissa", "poissaolo", "lomalla"] },
    et: { phrases: ["automaatvastus", "automaatne vastus", "kontorist eemal"], words: ["eemal", "puhkusel"] },
    lv: { phrases: ["automātiskā atbilde", "automātiska atbilde", "ārpus biroja"], words: ["prombūtnē", "prombūtne", "atvaļinājumā"] },
    lt: { phrases: ["automatinis atsakymas", "nėra biure", "ne biure"], words: ["atostogose", "išvykęs", "išvykusi"] },
    ga: { phrases: ["freagra uathoibríoch", "as an oifig"], words: [] },
    mt: { phrases: ["tweġiba awtomatika", "barra mill-uffiċċju"], words: [] },
    cy: { phrases: ["ateb awtomatig", "allan o'r swyddfa"], words: [] },
    sq: { phrases: ["përgjigje automatike", "jashtë zyrës"], words: [] },
    tr: { phrases: ["otomatik yanıt", "otomatik cevap", "ofis dışında", "ofiste değilim", "izindeyim"], words: ["izinde", "izindeyim"] },
  };
  // The languages above, as codes (en, de, …).
  const LANGUAGES = Object.freeze(Object.keys(AUTO_SUBJECTS));
  const AUTO_PHRASES = [...new Set(Object.values(AUTO_SUBJECTS).flatMap(language => language.phrases.map(fold)))];
  const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const AUTO_WORDS = new RegExp(
    `^(?:${[...new Set(Object.values(AUTO_SUBJECTS).flatMap(language => language.words.map(fold)))].map(escape).join("|")})(?![\\p{L}\\p{N}])`,
    "u"
  );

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
    LANGUAGES,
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
