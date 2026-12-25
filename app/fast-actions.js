// Unified fast-action deterministic command parser for Deep (EN / Hindi / Hinglish).
// Runs locally in <5 ms with zero AI round-trip for common actions.
// Deliberately leaves negated, risky, or ambiguous utterances unexecuted (or flagged confirm: true).

const { wake } = require("./wake.json");

const wakeNames = [...new Set(wake.map((w) => w.split(" ").slice(1).join(" ")))];
const wakePrefixRe = new RegExp(
  "^(?:(?:hey|hi|hello|okay|ok)\\s+)?(?:" +
    wakeNames.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") +
    ")[,\\s]+",
  "i",
);

const SITE_ALIASES = Object.freeze({
  youtube: "https://www.youtube.com/",
  yt: "https://www.youtube.com/",
  google: "https://www.google.com/",
  github: "https://github.com/",
  "git hub": "https://github.com/",
  instagram: "https://www.instagram.com/",
  insta: "https://www.instagram.com/",
  reddit: "https://www.reddit.com/",
  whatsapp: "https://web.whatsapp.com/",
  "whatsapp web": "https://web.whatsapp.com/",
  gmail: "https://mail.google.com/",
  twitter: "https://x.com/",
  x: "https://x.com/",
  linkedin: "https://www.linkedin.com/",
  facebook: "https://www.facebook.com/",
  netflix: "https://www.netflix.com/",
  spotify: "https://open.spotify.com/",
  chatgpt: "https://chatgpt.com/",
  "chat gpt": "https://chatgpt.com/",
  maps: "https://maps.google.com/",
  "google maps": "https://maps.google.com/",
  wikipedia: "https://www.wikipedia.org/",
  wiki: "https://www.wikipedia.org/",
  amazon: "https://www.amazon.in/",
  flipkart: "https://www.flipkart.com/",
  stackoverflow: "https://stackoverflow.com/",
  "stack overflow": "https://stackoverflow.com/",
  drive: "https://drive.google.com/",
  "google drive": "https://drive.google.com/",
});

const WORD_NUMBERS = Object.freeze({
  zero: 0,
  five: 5,
  ten: 10,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100,
  full: 100,
  max: 100,
  maximum: 100,
  half: 50,
});

function stripWakePrefix(text) {
  return String(text || "")
    .trim()
    .replace(wakePrefixRe, "")
    .trim();
}

// Shared normalization helper for imperfect STT transcripts across EN / HI / Hinglish.
function normalizeTranscript(raw) {
  if (typeof raw !== "string") return "";
  let s = raw
    .trim()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, " ");
  s = stripWakePrefix(s);
  s = s.replace(/[.!?।,]+$/u, "").trim();

  // Normalize Devanagari common voice terms & Romanized Hinglish variants (Unicode-safe boundaries).
  const replaceTerms = [
    [/\byou\s+tube\b/gi, "youtube"],
    [/\bgit\s+hub\b/gi, "github"],
    [/\bwhat(?:'s|s)?\s*app\b/gi, "whatsapp"],
    [/\bvol\.?\s+(up|down|\d+)\b/gi, "volume $1"],
    [/(?:^|(?<=\s))(?:awaz|awaaz|aawaz|awaj|आवाज़|आवाज|वॉल्यूम)(?=$|\s)/giu, "awaaz"],
    [/(?:^|(?<=\s))(?:badao|badhaoo|bada do|badha do|बढ़ाओ|बढ़ा दो|बड़ाओ)(?=$|\s)/giu, "badhao"],
    [/(?:^|(?<=\s))(?:kam kar do|kam karo|ghatao|कम करो|कम कर दो|घटाओ)(?=$|\s)/giu, "kam karo"],
    [/(?:^|(?<=\s))(?:thoda sa|thoda|थोड़ा सा|थोड़ा)(?=$|\s)/giu, "thoda"],
    [/(?:^|(?<=\s))(?:zyada|jyada|bahut|ज़्यादा|ज्यादा)(?=$|\s)/giu, "zyada"],
    [/(?:^|(?<=\s))(?:khol do|khol de|khol lo|खोल दो|खोलो|ओपन करो)(?=$|\s)/giu, "kholo"],
    [/(?:^|(?<=\s))(?:band karo|band kar do|बंद कर दो|बंद करो)(?=$|\s)/giu, "band karo"],
    [/(?:^|(?<=\s))(?:chalu karo|chalu kar do|चालू कर दो|चालू करो)(?=$|\s)/giu, "chalu karo"],
    [/(?:^|(?<=\s))(?:hatao|hata do|हटा दो|हटाओ)(?=$|\s)/giu, "hatao"],
    [/(?:^|(?<=\s))(?:mitao|mita do|मिटा दो|मिटाओ)(?=$|\s)/giu, "mitao"],
    [/(?:^|(?<=\s))(?:roko|rok do|रोक दो|रोको)(?=$|\s)/giu, "roko"],
    [/(?:^|(?<=\s))(?:chalao|chala do|चला दो|चलाओ)(?=$|\s)/giu, "chalao"],
    [/(?:^|(?<=\s))(?:agla gaana|agla gana|अगला गाना)(?=$|\s)/giu, "next song"],
    [/(?:^|(?<=\s))(?:pichla gaana|pichhla gaana|pichla gana|पिछला गाना)(?=$|\s)/giu, "previous song"],
    [/(?:^|(?<=\s))(?:ruko|रुको)(?=$|\s)/giu, "ruko"],
    [/(?:^|(?<=\s))(?:bas|बस)(?=$|\s)/giu, "bas"],
    [/(?:^|(?<=\s))(?:अनडू|वापस लाओ)(?=$|\s)/giu, "undo"],
    [/\bdot\s+co\s+dot\s+in\b/gi, ".co.in"],
    [/\bdot\s+(com|in|org|net|io|ai|co|dev|app|edu|gov)\b/gi, ".$1"],
    [/\s+\.(com|in|org|net|io|ai|co\.in|co|dev|app|edu|gov)\b/gi, ".$1"],
  ];
  for (const [re, repl] of replaceTerms) s = s.replace(re, repl);
  s = s.replace(/\s+/g, " ").trim();

  return s;
}

function isNegated(lower) {
  return /\b(?:don't|do not|dont|never|not|mat|nahi|nahin|naa?)\b|(?:^| )(?:मत|नहीं|नही)(?: |$)/u.test(
    lower,
  );
}

function parsePercentToken(token) {
  if (!token) return null;
  const clean = token.trim().toLowerCase();
  if (/^\d{1,3}$/.test(clean)) return Math.max(0, Math.min(100, Number(clean)));
  if (Object.hasOwn(WORD_NUMBERS, clean)) return WORD_NUMBERS[clean];
  return null;
}

function safeDomainUrl(rawHost) {
  const host = String(rawHost || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");
  if (
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
      host,
    )
  ) {
    return null;
  }
  const tld = host.split(".").pop();
  if (tld.length < 2 || tld.length > 10 || /^\d+$/.test(tld)) return null;
  // Block executable / local file extensions spoken as dots.
  if (["exe", "bat", "cmd", "ps1", "msi", "dll", "js", "py", "sh"].includes(tld))
    return null;
  return "https://" + host + "/";
}

/**
 * Parse a spoken or typed command into a fast deterministic action descriptor.
 * Returns null if the command should fall through to desktop-voice / AI / fallback.
 *
 * @param {string} raw
 * @param {object} [context]
 * @param {string} [context.lastSite] - "youtube" | "google" | undefined
 * @param {string} [context.activeTitle] - active window/tab title
 * @returns {object|null}
 */
function parseFastAction(raw, context = {}) {
  if (typeof raw !== "string") return null;
  const trimmed = stripWakePrefix(raw.trim());
  if (!trimmed || trimmed.length > 5000) return null;

  // 1. Literal typing / writing FIRST (preserves exact casing, Hindi, punctuation, and "don't"/negations!)
  const typeMatch = /^(?:type|write|likho|लिखो|type\s+karo)\s+(.+)$/isu.exec(
    trimmed,
  );
  if (typeMatch) {
    const text = typeMatch[1];
    if (/^(?:text|something)$/i.test(text.trim())) {
      return { kind: "dictate", target: "type" };
    }
    return { kind: "type", text };
  }

  const norm = normalizeTranscript(trimmed);
  const lower = norm.toLowerCase();
  if (!lower) return null;

  // 2. Highest priority interrupt / stop / barge-in (always allowed, even if mixed phrasing)
  if (
    /^(?:stop|stop listening|cancel|ruko|bas|go to sleep|sleep mode)$/.test(
      lower,
    )
  ) {
    return {
      kind: lower === "go to sleep" || lower === "sleep mode" ? "sleep" : "stop",
      priority: "interrupt",
    };
  }

  // Guard against negated commands for everything else.
  if (isNegated(lower)) return null;

  // 3. Risky system actions (always require explicit confirmation!)
  if (
    /^(?:shut ?down|turn off|power off)(?: (?:the )?(?:pc|computer|laptop|system))?$/.test(
      lower,
    )
  ) {
    return { kind: "system", action: "shutdown", confirm: true };
  }
  if (
    /^(?:restart|reboot)(?: (?:the )?(?:pc|computer|laptop|system))?$/.test(
      lower,
    )
  ) {
    return { kind: "system", action: "restart", confirm: true };
  }

  // 4. Volume controls (exact & relative Core Audio API)
  if (/^(?:unmute(?: (?:the )?(?:volume|sound|audio))?|awaaz chalu karo)$/.test(lower)) {
    return { kind: "volume", mute: false };
  }
  if (/^(?:mute(?: (?:the )?(?:volume|sound|audio))?|awaaz band karo)$/.test(lower)) {
    return { kind: "volume", mute: true };
  }
  if (/^toggle mute$/.test(lower)) {
    return { kind: "volume", mute: "toggle" };
  }
  if (/^(?:full|max|maximum) (?:volume|awaaz)$/.test(lower)) {
    return { kind: "volume", set: 100 };
  }
  const exactVol =
    /^(?:set (?:the )?(?:volume|awaaz) (?:to )?|volume (?:to )?|awaaz )(\d{1,3}|zero|five|ten|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|full|max|half)(?: ?%| percent| प्रतिशत)?(?: karo)?$/.exec(
      lower,
    );
  if (exactVol) {
    const pct = parsePercentToken(exactVol[1]);
    if (pct !== null) return { kind: "volume", set: pct };
  }
  if (
    /^(?:(?:increase|raise|turn up) (?:the )?volume|volume up|awaaz badhao|volume badhao) (?:a little|a bit|slightly|thoda)$/.test(
      lower,
    ) ||
    /^(?:(?:volume|awaaz) thoda badhao|thoda (?:volume|awaaz )?badhao|make it a little louder)$/.test(
      lower,
    )
  ) {
    return { kind: "volume", delta: 5 };
  }
  if (
    /^(?:(?:increase|raise|turn up) (?:the )?volume|volume up|awaaz badhao|volume badhao) (?:a lot|much|zyada)$/.test(
      lower,
    ) ||
    /^(?:(?:volume|awaaz) zyada badhao|make it much louder)$/.test(lower)
  ) {
    return { kind: "volume", delta: 20 };
  }
  if (
    /^(?:(?:increase|raise|turn up) (?:the )?volume|turn volume up|volume up|awaaz badhao|volume badhao|sound badhao|make it louder)$/.test(
      lower,
    )
  ) {
    return { kind: "volume", delta: 10 };
  }
  if (
    /^(?:(?:decrease|lower|reduce|turn down) (?:the )?volume|volume down|awaaz kam karo|volume kam karo) (?:a little|a bit|slightly|thoda)$/.test(
      lower,
    ) ||
    /^(?:(?:volume|awaaz) thoda kam karo|thoda (?:volume|awaaz )?kam karo|make it a little quieter)$/.test(
      lower,
    )
  ) {
    return { kind: "volume", delta: -5 };
  }
  if (
    /^(?:(?:decrease|lower|reduce|turn down) (?:the )?volume|volume down|awaaz kam karo|volume kam karo) (?:a lot|much|zyada)$/.test(
      lower,
    ) ||
    /^(?:(?:volume|awaaz) zyada kam karo|make it much quieter)$/.test(lower)
  ) {
    return { kind: "volume", delta: -20 };
  }
  if (
    /^(?:(?:decrease|lower|reduce|turn down) (?:the )?volume|turn volume down|volume down|awaaz kam karo|volume kam karo|sound kam karo|make it quieter)$/.test(
      lower,
    )
  ) {
    return { kind: "volume", delta: -10 };
  }

  // 5. Media transport keys
  if (
    /^(?:pause|pause (?:video|music|song|media)|resume|resume (?:video|music|song|media)|play (?:music|video|pause)|video roko|gaana roko|video chalao|gaana chalao)$/.test(
      lower,
    )
  ) {
    return { kind: "media", action: "toggle" };
  }
  if (/^(?:next (?:song|track|video)|skip(?: song| track)?)$/.test(lower)) {
    return { kind: "media", action: "next" };
  }
  if (/^(?:previous (?:song|track|video)|prev (?:song|track))$/.test(lower)) {
    return { kind: "media", action: "prev" };
  }

  // 6. Fast editing keys (remove / delete / undo / enter / dictate)
  if (/^(?:undo|ctrl z|control z)$/.test(lower)) {
    return { kind: "hotkey", name: "undo" };
  }
  if (/^(?:enter|press enter|new line|newline)$/.test(lower)) {
    return { kind: "hotkey", name: "enter" };
  }
  if (/^(?:delete|remove|erase) (?:the )?last word$/.test(lower)) {
    return { kind: "hotkey", name: "delete_word" };
  }
  if (/^(?:delete|remove|erase) (?:the )?last sentence$/.test(lower)) {
    return { kind: "hotkey", name: "delete_word", note: "word" };
  }
  if (/^(?:clear all|clear everything|delete everything|sab mitao|sab hatao)$/.test(lower)) {
    return { kind: "hotkey", name: "clear_all", confirm: true };
  }
  if (
    /^(?:remove this|delete this|delete that|erase|clear|backspace|isko hatao|ye delete karo|ye hatao|mitao)$/.test(
      lower,
    )
  ) {
    return { kind: "hotkey", name: "backspace" };
  }
  if (/^dictate$/.test(lower)) {
    return { kind: "dictate", target: "type" };
  }

  // 7. Brightness controls
  const exactBright = /^(?:set )?brightness (?:to )?(\d{1,3})(?: ?%| percent)?$/.exec(
    lower,
  );
  if (exactBright) {
    return {
      kind: "brightness",
      set: Math.max(5, Math.min(100, Number(exactBright[1]))),
    };
  }
  if (/^(?:brightness up|increase brightness|raise brightness)$/.test(lower)) {
    return { kind: "brightness", delta: 10 };
  }
  if (/^(?:brightness down|decrease brightness|lower brightness)$/.test(lower)) {
    return { kind: "brightness", delta: -10 };
  }

  // 8. Instant YouTube / Google search (context-aware!)
  if (
    /^(?:youtube search|search youtube|search on youtube|youtube search karo)$/.test(
      lower,
    )
  ) {
    return { kind: "dictate", target: "youtube" };
  }
  if (/^(?:google search|search google|search on google|google search karo)$/.test(lower)) {
    return { kind: "dictate", target: "google" };
  }
  if (/^search$/.test(lower)) {
    const onYt =
      context.lastSite === "youtube" || /youtube/i.test(context.activeTitle || "");
    return { kind: "dictate", target: onYt ? "youtube" : "google" };
  }

  const playYt = /^play (.+?) on youtube$/.exec(norm);
  if (playYt && playYt[1].trim()) {
    return {
      kind: "url",
      site: "youtube",
      url:
        "https://www.youtube.com/results?search_query=" +
        encodeURIComponent(playYt[1].trim().toWellFormed()),
    };
  }
  const searchOn = /^(?:search (?:for )?(.+?) on (youtube|google))$/.exec(norm);
  if (searchOn && searchOn[1].trim()) {
    const site = searchOn[2].toLowerCase();
    const q = encodeURIComponent(searchOn[1].trim().toWellFormed());
    return {
      kind: "url",
      site,
      url:
        site === "youtube"
          ? "https://www.youtube.com/results?search_query=" + q
          : "https://www.google.com/search?q=" + q,
    };
  }
  const siteSearch =
    /^(?:search (?:on )?)?(youtube|google)(?: par| pe| mein| me| for)? (.+?)(?: search karo| search)?$/i.exec(
      norm,
    );
  if (siteSearch && !/^chrome\b/i.test(siteSearch[2])) {
    const site = siteSearch[1].toLowerCase();
    const rawQ = siteSearch[2]
      .replace(/^(?:kholo|khol ke|open karo)(?: (?:aur|and|then))? /i, "")
      .replace(/^search (?:for )?/i, "")
      .replace(/^(?:usmein|usme|uspe) /i, "")
      .replace(/ (?:chalao|play karo|lagao|dikhao|dhundo|search karo)$/i, "")
      .trim();
    if (rawQ && rawQ !== "kholo") {
      const q = encodeURIComponent(rawQ.toWellFormed());
      return {
        kind: "url",
        site,
        url:
          site === "youtube"
            ? "https://www.youtube.com/results?search_query=" + q
            : "https://www.google.com/search?q=" + q,
      };
    }
  }
  const genericSearch = /^search(?: for)? (.+)$/i.exec(norm);
  if (genericSearch && genericSearch[1].trim()) {
    const qText = genericSearch[1].replace(/ search karo$/i, "").trim();
    if (qText) {
      const onYt =
        context.lastSite === "youtube" ||
        /youtube/i.test(context.activeTitle || "");
      const q = encodeURIComponent(qText.toWellFormed());
      return {
        kind: "url",
        site: onYt ? "youtube" : "google",
        url: onYt
          ? "https://www.youtube.com/results?search_query=" + q
          : "https://www.google.com/search?q=" + q,
      };
    }
  }

  // 9. Websites (aliases + validated domains)
  const siteOpen =
    /^(?:(?:please )?(?:open|launch|start|go to) (?:the )?(.+?)|(.+?) kholo)$/i.exec(
      lower,
    );
  if (siteOpen) {
    const rawTarget = (siteOpen[1] || siteOpen[2] || "")
      .replace(/\s+website$/, "")
      .trim();
    // Don't hijack "open google chrome" or desktop app names!
    if (rawTarget && Object.hasOwn(SITE_ALIASES, rawTarget)) {
      return {
        kind: "url",
        site: rawTarget.replace(/\s+web$/, ""),
        url: SITE_ALIASES[rawTarget],
      };
    }
    if (rawTarget && rawTarget.includes(".")) {
      const url = safeDomainUrl(rawTarget);
      if (url) {
        return { kind: "url", site: rawTarget, url };
      }
    }
  }

  // 10. Quick system shortcuts (delegated cleanly)
  if (/^(?:take (?:a )?screenshot|screenshot lo)$/.test(lower)) {
    return { kind: "app_command", command: "take screenshot" };
  }
  if (/^lock screen$/.test(lower)) {
    return { kind: "hotkey_os", action: "lock" };
  }

  return null;
}

// Per-command deduplication: prevents echoing the same event twice inside 180ms,
// while letting rapid intentional repeats ("volume up, volume up", "next song, next song") pass cleanly!
class ActionDeduper {
  constructor(windowMs = 180) {
    this.windowMs = windowMs;
    this.lastByKey = new Map();
  }
  shouldRun(key, now = Date.now()) {
    const prev = this.lastByKey.get(key) || 0;
    if (now - prev < this.windowMs) return false;
    this.lastByKey.set(key, now);
    if (this.lastByKey.size > 64) {
      for (const [k, t] of this.lastByKey) {
        if (now - t > 5000) this.lastByKey.delete(k);
      }
    }
    return true;
  }
}

module.exports = {
  SITE_ALIASES,
  normalizeTranscript,
  stripWakePrefix,
  safeDomainUrl,
  parseFastAction,
  ActionDeduper,
};
