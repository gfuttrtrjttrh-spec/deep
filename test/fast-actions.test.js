const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeTranscript,
  safeDomainUrl,
  parseFastAction,
  ActionDeduper,
} = require("../app/fast-actions");
const { windowsEnv } = require("../app/voice-helper");

test("normalizeTranscript handles EN, Hinglish, Devanagari, and spoken domains", () => {
  assert.equal(normalizeTranscript("Hey Deep, open you tube dot com!"), "open youtube.com");
  assert.equal(normalizeTranscript("vol up a little"), "volume up a little");
  assert.equal(normalizeTranscript("awaz thoda badhao"), "awaaz thoda badhao");
  assert.equal(normalizeTranscript("आवाज़ कम करो।"), "awaaz kam karo");
  assert.equal(normalizeTranscript("open example dot co dot in"), "open example.co.in");
  assert.equal(normalizeTranscript("Hi Deep, git hub kholo"), "github kholo");
});

test("websites resolve aliases and validated spoken domains without arbitrary schemes", () => {
  assert.deepEqual(parseFastAction("open youtube"), {
    kind: "url",
    site: "youtube",
    url: "https://www.youtube.com/",
  });
  assert.deepEqual(parseFastAction("open github"), {
    kind: "url",
    site: "github",
    url: "https://github.com/",
  });
  assert.deepEqual(parseFastAction("open whatsapp web"), {
    kind: "url",
    site: "whatsapp",
    url: "https://web.whatsapp.com/",
  });
  assert.deepEqual(parseFastAction("open openai dot com"), {
    kind: "url",
    site: "openai.com",
    url: "https://openai.com/",
  });
  assert.deepEqual(parseFastAction("reddit kholo"), {
    kind: "url",
    site: "reddit",
    url: "https://www.reddit.com/",
  });
  // Block executable extensions or invalid hosts
  assert.equal(safeDomainUrl("malware.exe"), null);
  assert.equal(safeDomainUrl("script.ps1"), null);
  assert.equal(safeDomainUrl("not a domain"), null);
  assert.equal(parseFastAction("open notepad.exe"), null);
  // Desktop apps should not be hijacked as URLs
  assert.equal(parseFastAction("open google chrome"), null);
});

test("instant search is context-aware and supports EN/Hinglish", () => {
  assert.deepEqual(parseFastAction("search on youtube lo-fi beats"), {
    kind: "url",
    site: "youtube",
    url: "https://www.youtube.com/results?search_query=lo-fi%20beats",
  });
  assert.deepEqual(parseFastAction("play interstellar theme on youtube"), {
    kind: "url",
    site: "youtube",
    url: "https://www.youtube.com/results?search_query=interstellar%20theme",
  });
  assert.deepEqual(parseFastAction("youtube par AI tutorials search karo"), {
    kind: "url",
    site: "youtube",
    url: "https://www.youtube.com/results?search_query=AI%20tutorials",
  });
  assert.deepEqual(parseFastAction("search weather today"), {
    kind: "url",
    site: "google",
    url: "https://www.google.com/search?q=weather%20today",
  });
  // Follow-up context: when lastSite is youtube, plain "search <query>" hits YouTube!
  assert.deepEqual(parseFastAction("search jazz", { lastSite: "youtube" }), {
    kind: "url",
    site: "youtube",
    url: "https://www.youtube.com/results?search_query=jazz",
  });
  // Bare "youtube search" triggers warm dictation mode instead of cold spawn
  assert.deepEqual(parseFastAction("youtube search"), {
    kind: "dictate",
    target: "youtube",
  });
});

test("fast typing preserves exact casing, Unicode Hindi, and negations", () => {
  assert.deepEqual(parseFastAction("type Hello World!"), {
    kind: "type",
    text: "Hello World!",
  });
  assert.deepEqual(parseFastAction("likho नमस्ते दुनिया"), {
    kind: "type",
    text: "नमस्ते दुनिया",
  });
  assert.deepEqual(parseFastAction("write don't open chrome"), {
    kind: "type",
    text: "don't open chrome",
  });
  assert.deepEqual(parseFastAction("enter"), {
    kind: "hotkey",
    name: "enter",
  });
});

test("remove/delete/undo map safely and clear_all requires confirmation", () => {
  assert.deepEqual(parseFastAction("delete last word"), {
    kind: "hotkey",
    name: "delete_word",
  });
  assert.deepEqual(parseFastAction("remove this"), {
    kind: "hotkey",
    name: "backspace",
  });
  assert.deepEqual(parseFastAction("isko hatao"), {
    kind: "hotkey",
    name: "backspace",
  });
  assert.deepEqual(parseFastAction("मिटाओ"), {
    kind: "hotkey",
    name: "backspace",
  });
  assert.deepEqual(parseFastAction("undo"), {
    kind: "hotkey",
    name: "undo",
  });
  const clearAll = parseFastAction("clear all");
  assert.equal(clearAll.confirm, true);
});

test("exact & relative Core Audio volume steps and mute controls", () => {
  assert.deepEqual(parseFastAction("increase volume a little"), {
    kind: "volume",
    delta: 5,
  });
  assert.deepEqual(parseFastAction("volume thoda badhao"), {
    kind: "volume",
    delta: 5,
  });
  assert.deepEqual(parseFastAction("volume up"), {
    kind: "volume",
    delta: 10,
  });
  assert.deepEqual(parseFastAction("volume up a lot"), {
    kind: "volume",
    delta: 20,
  });
  assert.deepEqual(parseFastAction("decrease volume a little"), {
    kind: "volume",
    delta: -5,
  });
  assert.deepEqual(parseFastAction("awaaz kam karo"), {
    kind: "volume",
    delta: -10,
  });
  assert.deepEqual(parseFastAction("set volume to 40 percent"), {
    kind: "volume",
    set: 40,
  });
  assert.deepEqual(parseFastAction("volume 75%"), {
    kind: "volume",
    set: 75,
  });
  assert.deepEqual(parseFastAction("full volume"), {
    kind: "volume",
    set: 100,
  });
  assert.deepEqual(parseFastAction("mute"), {
    kind: "volume",
    mute: true,
  });
  assert.deepEqual(parseFastAction("unmute"), {
    kind: "volume",
    mute: false,
  });
  // Clamping above 100
  assert.deepEqual(parseFastAction("set volume to 150 percent"), {
    kind: "volume",
    set: 100,
  });
});

test("media controls, stop barge-in, negation guard, and risky system confirmations", () => {
  assert.deepEqual(parseFastAction("pause video"), {
    kind: "media",
    action: "toggle",
  });
  assert.deepEqual(parseFastAction("video roko"), {
    kind: "media",
    action: "toggle",
  });
  assert.deepEqual(parseFastAction("next song"), {
    kind: "media",
    action: "next",
  });
  assert.deepEqual(parseFastAction("agla gaana"), {
    kind: "media",
    action: "next",
  });
  assert.deepEqual(parseFastAction("pichla gaana"), {
    kind: "media",
    action: "prev",
  });
  assert.deepEqual(parseFastAction("ruko"), {
    kind: "stop",
    priority: "interrupt",
  });
  assert.deepEqual(parseFastAction("bas"), {
    kind: "stop",
    priority: "interrupt",
  });
  // Negation must never execute!
  assert.equal(parseFastAction("don't open youtube"), null);
  assert.equal(parseFastAction("volume mat badhao"), null);
  assert.equal(parseFastAction("never mute"), null);
  // Risky system commands require confirmation!
  assert.equal(parseFastAction("shutdown pc").confirm, true);
  assert.equal(parseFastAction("restart computer").confirm, true);
});

test("ActionDeduper blocks immediate double echo while allowing rapid intentional repeats", () => {
  const deduper = new ActionDeduper(180);
  assert.equal(deduper.shouldRun("volume:up", 1000), true);
  assert.equal(deduper.shouldRun("volume:up", 1050), false);
  assert.equal(deduper.shouldRun("volume:next", 1060), true);
  assert.equal(deduper.shouldRun("volume:up", 1200), true);
});

test("windowsEnv strips API keys and secrets from helper child process environment", () => {
  process.env.OPENAI_API_KEY = "sk-test-secret";
  process.env.GEMINI_API_KEY = "gm-test-secret";
  try {
    const env = windowsEnv();
    assert.equal(env.OPENAI_API_KEY, undefined);
    assert.equal(env.GEMINI_API_KEY, undefined);
  } finally {
    delete process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;
  }
});
