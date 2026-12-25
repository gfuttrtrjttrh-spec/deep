const spec = require("./wake.json");
const sortedWake = [...spec.wake].sort((a, b) => b.length - a.length);

// Safe fast commands allowed when wake-less fast commands are enabled.
const WAKELESS_SAFE = new Set([
  "stop",
  "volume up",
  "volume up a little",
  "volume up a lot",
  "volume down",
  "volume down a little",
  "volume down a lot",
  "full volume",
  "mute",
  "unmute",
  "pause",
  "resume",
  "next song",
  "previous song",
]);

class Listener {
  constructor({ followUpMs = 20000, wakeLessFast = true } = {}) {
    this.until = 0;
    this.followUpMs = followUpMs;
    this.wakeLessFast = wakeLessFast;
  }
  armFollowUp(now = Date.now()) {
    this.until = now + this.followUpMs;
  }
  hear(raw, now = Date.now(), requirePrefix = false) {
    let s = String(raw || "")
      .trim()
      .toLowerCase()
      .replace(/[,.!?।]+/gu, "")
      .replace(/\s+/g, " ");
    const prefix = sortedWake.find((p) => s === p || s.startsWith(p + " "));
    if (prefix) s = s.slice(prefix.length).trim();
    const command = Object.keys(spec.commands).find((k) =>
      spec.commands[k].includes(s),
    );
    if (command === "stop") return "stop";
    // Allow exact volume commands (e.g. "volume 40 percent", "set volume to 60 percent")
    const isExactVolume =
      /^(?:set (?:the )?volume (?:to )?|volume (?:to )?)\d{1,3}(?: ?%| percent)?$/.test(
        s,
      );
    if (isExactVolume && !requirePrefix && (this.wakeLessFast || now < this.until || prefix)) {
      if (now < this.until || prefix) this.until = now + this.followUpMs;
      return s;
    }
    if (
      !prefix &&
      !requirePrefix &&
      this.wakeLessFast &&
      command &&
      WAKELESS_SAFE.has(command)
    ) {
      return command;
    }
    if (!prefix && (requirePrefix || now >= this.until)) return;
    if (command === "sleep") {
      this.until = 0;
      return command;
    }
    if (!command && (!prefix || s)) return;
    this.until = now + this.followUpMs;
    return command || "wake";
  }
  doubt(raw) {
    const s = String(raw || "")
      .trim()
      .toLowerCase()
      .replace(/[,.!?।]+/gu, "")
      .replace(/\s+/g, " ");
    const prefix = sortedWake.find((p) => s.startsWith(p + " "));
    const rest = prefix ? s.slice(prefix.length).trim() : s;
    const command = Object.keys(spec.commands).find((k) =>
      spec.commands[k].includes(rest),
    );
    if (command === "stop") return "stop";
    if (prefix && command) return command;
  }
}
module.exports = { Listener, WAKELESS_SAFE };
