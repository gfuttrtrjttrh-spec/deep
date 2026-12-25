const test = require("node:test"),
  assert = require("node:assert/strict");
const { Listener } = require("../app/wake");
const { local } = require("../app/commands");
test("live wake accepts a named shortcut but never arms unprefixed follow-ups", () => {
  const s = new Listener();
  assert.equal(s.hear("Hey Deep, open Chrome", 1, true), "open chrome");
  assert.equal(s.hear("open calculator", 2, true), undefined);
  assert.equal(s.hear("Hey Deep", 3, true), "wake");
  assert.equal(s.hear("stop", 4, true), "stop");
});
test("standby ignores incidental commands while wake-less safe commands pass", () => {
  const s = new Listener({ wakeLessFast: true });
  assert.equal(s.hear("open chrome"), undefined);
  assert.equal(s.hear("hey deep don't open chrome"), undefined);
  // Wake-less safe fast commands work immediately without wake prefix
  assert.equal(s.hear("volume up"), "volume up");
  assert.equal(s.hear("volume 40 percent"), "volume 40 percent");
  assert.equal(s.hear("mute"), "mute");
  assert.equal(s.hear("next song"), "next song");
  // When disabled, non-stop wake-less commands are ignored
  const strict = new Listener({ wakeLessFast: false });
  assert.equal(strict.hear("volume up"), undefined);
  assert.equal(strict.hear("stop"), "stop");
});
test("wake and follow-ups expire after configurable silence window", () => {
  const s = new Listener({ followUpMs: 20000 });
  assert.equal(s.hear("Hey deap", 0), "wake");
  assert.equal(s.hear("open calculator", 19000), "open calculator");
  assert.equal(s.hear("scroll down", 38000), "scroll down");
  assert.equal(s.hear("open chrome", 58001), undefined);
});
test("combined, capability question, sleep and stop", () => {
  const s = new Listener();
  assert.equal(s.hear("Hey Deep, notepad kholo"), "open notepad");
  assert.equal(s.hear("what can you do"), "help");
  assert.equal(s.hear("go to sleep"), "sleep");
  assert.equal(s.hear("open notepad"), undefined);
  assert.equal(s.hear("stop"), "stop");
  assert.equal(s.hear("ruko"), "stop");
});
test("only known non-destructive shortcuts accepted", () => {
  const s = new Listener();
  s.hear("hey deep");
  for (const x of [
    "open notepad",
    "open calculator",
    "open chrome",
    "scroll down",
    "scroll up",
  ])
    assert.ok(local(s.hear(x)));
  for (const x of ["click", "type yes", "press enter", "delete", "send"])
    assert.equal(s.hear(x), undefined);
});
test("Hi Deep, Hello Deep, and OK Deep wake Deep while legacy Jiwa/Aru prefixes are removed", () => {
  const listener = new Listener();
  assert.equal(listener.hear("Hi Deep", 0), "wake");
  assert.equal(listener.hear("hello deep open notepad", 1), "open notepad");
  assert.equal(listener.hear("ok deep open chrome", 2), "open chrome");
  const cold = new Listener();
  assert.equal(cold.hear("Hey Jiwa", 0), undefined);
  assert.equal(cold.hear("Hey Aru", 0), undefined);
});
