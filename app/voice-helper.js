const path = require("node:path");
const readline = require("node:readline");
const { spawn } = require("node:child_process");

const defaultScriptPath = () =>
  path
    .join(__dirname, "helper.ps1")
    .replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep);

function windowsEnv() {
  const {
    SystemRoot,
    APPDATA,
    LOCALAPPDATA,
    USERPROFILE,
    TEMP,
    TMP,
    PATH,
    PSModulePath,
  } = process.env;
  const env = {};
  for (const [k, v] of Object.entries({
    SystemRoot,
    APPDATA,
    LOCALAPPDATA,
    USERPROFILE,
    TEMP,
    TMP,
    PATH,
    PSModulePath,
  })) {
    if (typeof v === "string" && v) env[k] = v;
  }
  return env;
}

class VoiceHelper {
  constructor({
    platform = process.platform,
    spawnFn = spawn,
    scriptPath = defaultScriptPath(),
    onTtsStart = () => {},
    onTtsDone = () => {},
    onError = () => {},
  } = {}) {
    this.platform = platform;
    this.spawnFn = spawnFn;
    this.scriptPath = scriptPath;
    this.onTtsStart = onTtsStart;
    this.onTtsDone = onTtsDone;
    this.onError = onError;
    this.proc = null;
    this.ready = false;
    this.starting = null;
    this.nextId = 1;
    this.pending = new Map();
    this.disposed = false;
  }

  get available() {
    return this.platform === "win32";
  }

  start() {
    if (!this.available || this.disposed) return Promise.resolve(false);
    if (this.ready && this.proc) return Promise.resolve(true);
    if (this.starting) return this.starting;

    const systemRoot = process.env.SystemRoot || "C:\\Windows";
    const exe = path.win32.join(
      systemRoot,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );

    this.starting = new Promise((resolve) => {
      let settled = false;
      const done = (ok) => {
        if (!settled) {
          settled = true;
          this.starting = null;
          resolve(ok);
        }
      };

      const child = this.spawnFn(
        exe,
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-File",
          this.scriptPath,
        ],
        {
          env: windowsEnv(),
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
        },
      );
      this.proc = child;
      this.ready = false;

      let lastErr = "";
      if (child.stderr) {
        readline
          .createInterface({ input: child.stderr })
          .on("line", (line) => {
            const clean = line.trim();
            if (clean && !lastErr) lastErr = clean.slice(0, 180);
          });
      }

      if (child.stdout) {
        readline
          .createInterface({ input: child.stdout })
          .on("line", (line) => {
            if (this.proc !== child) return;
            let msg;
            try {
              msg = JSON.parse(line);
            } catch {
              return;
            }
            if (msg.event === "ready") {
              this.ready = true;
              done(true);
              return;
            }
            if (msg.event === "tts_start") {
              this.onTtsStart();
              return;
            }
            if (msg.event === "tts_done") {
              this.onTtsDone();
            }
            if (msg.id != null && this.pending.has(msg.id)) {
              const entry = this.pending.get(msg.id);
              this.pending.delete(msg.id);
              clearTimeout(entry.timer);
              entry.resolve(msg);
            }
          });
      }

      const fail = (errMsg) => {
        if (this.proc === child) {
          this.proc = null;
          this.ready = false;
        }
        for (const [, entry] of this.pending) {
          clearTimeout(entry.timer);
          entry.resolve({ ok: false, error: errMsg || "Helper stopped" });
        }
        this.pending.clear();
        if (errMsg && !this.disposed) this.onError(errMsg);
        done(false);
      };

      child.on("error", () => fail(lastErr || "Could not start Windows helper"));
      child.on("exit", (code) => {
        if (!this.disposed && code) {
          fail(lastErr || "Windows helper exited unexpectedly");
        } else {
          fail("");
        }
      });
      child.stdin?.on("error", () => {});

      const timeout = setTimeout(() => {
        if (!this.ready) done(false);
      }, 6000);
      timeout.unref?.();
    });

    return this.starting;
  }

  async send(payload, timeoutMs = 4000) {
    if (!this.available || this.disposed) {
      return { ok: false, error: "Windows helper unavailable" };
    }
    if (!this.ready || !this.proc) {
      const started = await this.start();
      if (!started || !this.proc) {
        return { ok: false, error: "Windows helper unavailable" };
      }
    }
    const id = this.nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          resolve({ ok: false, error: "Helper timed out" });
        }
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, timer });
      try {
        this.proc.stdin.write(JSON.stringify({ ...payload, id }) + "\n");
      } catch {
        this.pending.delete(id);
        clearTimeout(timer);
        resolve({ ok: false, error: "Could not reach Windows helper" });
      }
    });
  }

  volume(args = {}) {
    return this.send({ cmd: "volume", ...args }, 1500);
  }

  media(action) {
    return this.send({ cmd: "media", action }, 1500);
  }

  typeText(text) {
    return this.send({ cmd: "type", text }, 4000);
  }

  hotkey(name) {
    return this.send({ cmd: "hotkey", name }, 1500);
  }

  brightness(args = {}) {
    return this.send({ cmd: "brightness", ...args }, 2000);
  }

  speak(text, rate = 0) {
    return this.send({ cmd: "speak", text, rate }, 2000);
  }

  stopSpeak() {
    if (!this.ready || !this.proc) return Promise.resolve({ ok: true });
    return this.send({ cmd: "stop_speak" }, 1000);
  }

  diagnostics() {
    return this.send({ cmd: "diagnostics" }, 5000);
  }

  dispose() {
    this.disposed = true;
    const child = this.proc;
    this.proc = null;
    this.ready = false;
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false, error: "Helper disposed" });
    }
    this.pending.clear();
    if (child) {
      try {
        child.stdin.write(JSON.stringify({ cmd: "shutdown", id: 0 }) + "\n");
      } catch {}
      setTimeout(() => {
        try {
          child.kill();
        } catch {}
      }, 200).unref?.();
    }
  }
}

module.exports = { VoiceHelper, windowsEnv };
