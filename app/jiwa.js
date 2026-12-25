const { BrowserWindow, ipcMain, app, shell } = require("electron");
const path = require("node:path"),
  fs = require("node:fs"),
  { promisify } = require("node:util"),
  { spawn, execFile } = require("node:child_process");

const {
  translateCommand,
  search,
  splitCommand,
  followUp,
  dictationFor,
} = require("./jiwa-commands");
const { parseFastAction, ActionDeduper } = require("./fast-actions");
const { VoiceHelper, windowsEnv } = require("./voice-helper");
function chrome() {
  for (const key of ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]) {
    const root = process.env[key];
    if (!root) continue;
    const exe = path.join(
      root,
      "Google",
      "Chrome",
      "Application",
      "chrome.exe",
    );
    if (fs.existsSync(exe)) return exe;
  }
  throw Error("Chrome installation not found.");
}
// Open a page in Chrome and say where it opened. chrome() only knows the
// Windows install folders. macOS finds Chrome by name, and without Chrome the
// page opens in the default browser, as it does on Linux.
async function openPage(url, platform = process.platform) {
  if (platform === "win32") {
    try {
      const exe = chrome();
      await new Promise((resolve, reject) => {
        const child = spawn(exe, ["--new-tab", url], {
          stdio: "ignore",
          detached: true,
        });
        child.once("error", reject);
        child.once("spawn", () => {
          child.unref();
          resolve();
        });
      });
      return "Chrome";
    } catch {
      await shell.openExternal(url);
      return "your default browser";
    }
  }
  if (platform === "darwin")
    try {
      await promisify(execFile)("/usr/bin/open", ["-a", "Google Chrome", url]);
      return "Chrome";
    } catch {
      // Chrome isn't installed. The default browser will do.
    }
  await shell.openExternal(url);
  return "your browser";
}
// PowerShell can't read scripts inside the app archive. They ship unpacked.
const script = (name) =>
  path
    .join(__dirname, name)
    .replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep);
const windows = process.platform === "win32";
// The offline Freefall test needs the developer's Python environment.
const labPython = path.resolve(__dirname, "../../.jiwa-env/Scripts/python.exe");
function start(adapter) {
  const { nativeTheme } = require("electron");
  const userData = app.getPath("userData");
  const readMigrated = (nextName, legacyName) => {
    const nextPath = path.join(userData, nextName);
    const legacyPath = path.join(userData, legacyName);
    try {
      return fs.readFileSync(nextPath, "utf8");
    } catch {
      try {
        const val = fs.readFileSync(legacyPath, "utf8");
        try {
          fs.writeFileSync(nextPath, val);
        } catch {}
        return val;
      } catch {
        return null;
      }
    }
  };
  const themePath = path.join(userData, "deep-theme.txt");
  const themes = ["system", "dark", "light"];
  const savedTheme = readMigrated("deep-theme.txt", "jiwa-theme.txt");
  if (savedTheme && themes.includes(savedTheme.trim()))
    nativeTheme.themeSource = savedTheme.trim();
  // A soft chime tells the person Deep heard them, like a smart speaker.
  const soundPath = path.join(userData, "deep-sound.txt");
  const savedSound = readMigrated("deep-sound.txt", "jiwa-sound.txt");
  let sound = savedSound !== "off";
  const prefsPath = path.join(userData, "deep-prefs.json");
  let prefs = {
    wakeLessFast: true,
    followUpSeconds: 20,
    speechRate: 0,
    sttMode: "local",
    speak: false,
  };
  try {
    const rawPrefs = JSON.parse(fs.readFileSync(prefsPath, "utf8"));
    if (typeof rawPrefs.wakeLessFast === "boolean")
      prefs.wakeLessFast = rawPrefs.wakeLessFast;
    if ([10, 20, 30].includes(rawPrefs.followUpSeconds))
      prefs.followUpSeconds = rawPrefs.followUpSeconds;
    if (
      typeof rawPrefs.speechRate === "number" &&
      Number.isFinite(rawPrefs.speechRate)
    )
      prefs.speechRate = Math.max(-4, Math.min(4, Math.round(rawPrefs.speechRate)));
    if (["local", "cloud"].includes(rawPrefs.sttMode))
      prefs.sttMode = rawPrefs.sttMode;
    if (typeof rawPrefs.speak === "boolean") prefs.speak = rawPrefs.speak;
  } catch {}
  const savePrefs = () => {
    try {
      fs.writeFileSync(prefsPath, JSON.stringify(prefs, null, 2));
    } catch {}
  };
  const deduper = new ActionDeduper(180);
  let listener,
    wakeSession,
    wakeState = "off",
    // "live" or "local" while the person wants Hey Deep. An AI voice session
    // pauses the listener; it comes back when that session ends.
    wakeMode = null,
    idle,
    pending = false,
    warmDictationTarget = null,
    helperSpeaking = false;
  const helper = new VoiceHelper({
    onTtsStart: () => {
      helperSpeaking = true;
      sendWakeControl("PAUSE");
    },
    onTtsDone: () => {
      helperSpeaking = false;
      if (listener && !warmDictationTarget && !adapter.state().voice)
        sendWakeControl("RESUME");
    },
    onError: (msg) => {
      if (msg) notify("error", msg);
    },
  });
  if (windows) helper.start().catch(() => {});
  function sendWakeControl(cmd) {
    try {
      if (listener?.stdin && !listener.stdin.destroyed && listener.stdin.writable)
        listener.stdin.write(cmd + "\n");
    } catch {}
  }
  const state = () => ({
    ...adapter.state(),
    theme: nativeTheme.themeSource,
    wake: wakeState,
    sound,
    speak,
    wakeLessFast: prefs.wakeLessFast,
    followUpSeconds: prefs.followUpSeconds,
    speechRate: prefs.speechRate,
    sttMode: prefs.sttMode,
    // Hey Deep, dictation and spoken replies use Windows speech.
    windows,
    lab: windows && fs.existsSync(labPython),
  });
  let chimed = 0;
  function chime(kind = "on") {
    if (!sound || pulse.isDestroyed()) return;
    const now = Date.now();
    // Collapse duplicate back-to-back chimes without locking rapid commands.
    if (kind === "on" && now - chimed < 350) return;
    chimed = now;
    pulse.webContents.send("jiwa:chime", kind);
  }
  function disableWake() {
    clearTimeout(idle);
    warmDictationTarget = null;
    wakeState = "off";
    if (listener) {
      const old = listener;
      listener = null;
      wakeSession = null;
      try {
        old.stdin?.write("QUIT\n");
      } catch {}
      setTimeout(() => {
        try {
          old.kill();
        } catch {}
      }, 100).unref?.();
    }
  }
  function enableWake(cloud) {
    wakeMode = cloud ? "live" : "local";
    const { Listener } = require("./wake");
    const session = (wakeSession = new Listener({
      followUpMs: prefs.followUpSeconds * 1000,
      wakeLessFast: prefs.wakeLessFast,
    }));
    const systemRoot = process.env.SystemRoot || "C:\\Windows";
    const child = (listener = spawn(
      path.join(systemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"),
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        script("wake.ps1"),
      ],
      {
        env: windowsEnv(),
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      },
    ));
    let lastWakeErr = "";
    if (child.stderr) {
      require("node:readline")
        .createInterface({ input: child.stderr })
        .on("line", (errLine) => {
          const cleanErr = errLine.trim();
          if (cleanErr && !lastWakeErr) lastWakeErr = cleanErr.slice(0, 180);
        });
    }
    child.stdin?.on("error", () => {});
    wakeState = "starting";
    notify("wake", "Starting Deep hands-free listener");
    const failed = () => {
      if (listener === child) {
        wakeMode = null;
        disableWake();
        notify(
          "error",
          lastWakeErr ||
            "Could not start microphone listener. Check Windows Microphone privacy and Speech settings.",
        );
      }
    };
    child.on("error", failed);
    child.on("exit", failed);
    require("node:readline")
      .createInterface({ input: child.stdout })
      .on("line", async (line) => {
        if (listener !== child) return;
        const standby = () => {
          wakeState = cloud ? "armed" : "standby";
          notify(
            "wake",
            cloud ? "Say Hey Deep to start AI voice" : "Say Hey Deep to wake",
          );
        };
        if (line === "READY") {
          standby();
          return;
        }
        if (line.startsWith("CULTURE ") || line.startsWith("MODE ")) return;
        if (line.startsWith("TEXT ")) {
          const spokenText = line.slice(5).trim();
          const target = warmDictationTarget;
          warmDictationTarget = null;
          sendWakeControl("COMMAND");
          if (!spokenText) {
            notify("error", "Didn’t catch that. Try again.");
            return;
          }
          if (target === "youtube" || target === "google") {
            const url =
              target === "youtube"
                ? "https://www.youtube.com/results?search_query=" +
                  encodeURIComponent(spokenText.slice(0, 300).toWellFormed())
                : "https://www.google.com/search?q=" +
                  encodeURIComponent(spokenText.slice(0, 300).toWellFormed());
            await launchFastUrl(url, target);
            session.armFollowUp();
            clearTimeout(idle);
            idle = setTimeout(standby, prefs.followUpSeconds * 1000);
          } else if (target === "type") {
            const res = await helper.typeText(spokenText);
            if (res.ok) notify("done", "Typed: " + spokenText.slice(0, 60));
            else notify("error", res.error || "Could not type text");
          } else {
            w.webContents.send("jiwa:transcript", spokenText.slice(0, 5000));
            notify("dictated", "Voice draft ready");
          }
          return;
        }
        if (line.startsWith("INFO ")) {
          chime("on");
          notify("done", line.slice(5));
          return;
        }
        // Heard without enough confidence: never run it. Stop still stops.
        if (line.startsWith("UNSURE ")) {
          const doubt = session.doubt(line.slice(7));
          if (doubt === "stop") {
            chime("off");
            halt();
          } else if (doubt)
            notify("wake", "Did you say “" + doubt + "”? Say it again.");
          return;
        }
        if (!line.startsWith("HEARD ")) return;
        const rawHeard = line.slice(6);
        const cmd = session.hear(rawHeard, Date.now(), cloud);
        if (!cmd) return;
        if (cmd === "stop") {
          chime("off");
          if (helperSpeaking) {
            // Barge-in: halt TTS immediately and return to ready listening state!
            helper.stopSpeak();
            helperSpeaking = false;
            sendWakeControl("RESUME");
            notify("done", "Stopped speaking");
          } else {
            halt();
          }
          return;
        }
        const startLive = cloud && cmd === "wake";
        clearTimeout(idle);
        if (cmd === "sleep") {
          chime("off");
          generation++;
          standby();
          return;
        }
        // Try unified fast-action engine first (<5ms parse, zero AI round-trip, zero PowerShell split!)
        const fast = parseFastAction(cmd, { lastSite });
        if (
          fast &&
          ["volume", "media", "hotkey", "brightness", "url", "dictate", "type"].includes(
            fast.kind,
          ) &&
          !fast.confirm
        ) {
          if (!deduper.shouldRun(fast.kind + ":" + cmd)) return;
          chime("on");
          wakeState = cloud ? "armed" : "awake";
          idle = setTimeout(standby, prefs.followUpSeconds * 1000);
          if (fast.kind === "dictate") {
            warmDictationTarget = fast.target || "youtube";
            notify(
              "dictating",
              warmDictationTarget === "type"
                ? "Listening to type…"
                : "What should I search on " +
                    (warmDictationTarget === "youtube" ? "YouTube" : "Google") +
                    "?",
            );
            sendWakeControl("DICTATE");
            return;
          }
          await executeFastAction(fast);
          return;
        }
        chime("on");
        wakeState = cloud ? "armed" : "awake";
        idle = setTimeout(standby, prefs.followUpSeconds * 1000);
        if (cmd === "help") {
          notify(
            "wake",
            "Try open YouTube, volume up a little, mute, next song, undo, or search on YouTube.",
          );
          return;
        }
        if (cmd === "wake" && !cloud) {
          notify(
            "wake",
            "Listening for commands (" + prefs.followUpSeconds + "s)",
          );
          return;
        }
        if (pending || openingPage || adapter.state().active) {
          notify("wake", "Busy. Repeat when ready.");
          return;
        }
        const token = ++generation;
        pending = true;
        if (startLive) {
          disableWake();
          notify(
            "wake",
            "Starting AI voice. Wait for Listening before speaking.",
          );
        } else notify("wake", "Heard · " + cmd);
        try {
          if (w.isFocused()) w.minimize();
          if (
            token !== generation ||
            w.isDestroyed() ||
            adapter.state().active ||
            (!startLive && listener !== child) ||
            (startLive && !adapter.state().direct)
          )
            return;
          await adapter.dispatch(
            startLive ? "voice" : "send",
            startLive ? "" : cmd,
          );
        } catch {
          notify("error", "Command interrupted");
        } finally {
          pending = false;
        }
      });
  }
  // Fit the dashboard on small or scaled screens, centered in the work area.
  const area = require("electron").screen.getPrimaryDisplay().workArea;
  const width = Math.min(1060, area.width - 48),
    height = Math.min(738, area.height - 48);
  const w = new BrowserWindow({
    width,
    height,
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    minWidth: Math.min(920, width),
    minHeight: Math.min(600, height),
    show: false,
    skipTaskbar: !!adapter.trayOnly,
    backgroundColor: "#090c16",
    autoHideMenuBar: true,
    title: "Deep",
    icon: path.join(__dirname, "../assets/icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "jiwa-preload.js"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  w.removeMenu();
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("will-navigate", (e) => e.preventDefault());
  let generation = 0,
    lab,
    openingPage = false,
    dictation,
    fade,
    speak = prefs.speak;
  async function launchFastUrl(dest, siteLabel) {
    const id = generation;
    openingPage = true;
    try {
      const reused = await adapter.reusePage?.(dest);
      if (id !== generation) return false;
      const where = reused ? "the open tab" : await openPage(dest);
      if (id === generation) {
        adapter.opened?.(dest, where);
        if (/youtube\.com/i.test(dest)) lastSite = "youtube";
        else if (/google\.com/i.test(dest)) lastSite = "google";
        expires = Date.now() + 120000;
        notify("done", "Opened " + (siteLabel || lastSite || "page") + " in " + where);
        return true;
      }
    } catch {
      if (id === generation)
        notify("error", "Could not open page. Check your browser.");
    } finally {
      openingPage = false;
    }
    return false;
  }
  async function executeFastAction(fast) {
    if (!fast) return false;
    if (fast.kind === "volume") {
      if (!windows) return false;
      const res = await helper.volume({
        delta: fast.delta,
        set: fast.set,
        mute: fast.mute,
      });
      if (res.ok) notify("done", res.message || "Volume updated");
      else notify("error", res.error || "Volume control unavailable");
      return true;
    }
    if (fast.kind === "media") {
      if (!windows) return false;
      const res = await helper.media(fast.action);
      if (res.ok) notify("done", res.message || "Media updated");
      else notify("error", res.error || "Media control unavailable");
      return true;
    }
    if (fast.kind === "type") {
      if (!windows) return false;
      const res = await helper.typeText(fast.text);
      if (res.ok) notify("done", "Typed text");
      else notify("error", res.error || "Typing failed");
      return true;
    }
    if (fast.kind === "hotkey") {
      if (!windows) return false;
      if (fast.confirm) {
        notify("notice", "Please confirm before clearing everything.");
        return true;
      }
      const res = await helper.hotkey(fast.name);
      if (res.ok) notify("done", res.message || "Done");
      else notify("error", res.error || "Edit failed");
      return true;
    }
    if (fast.kind === "brightness") {
      if (!windows) return false;
      const res = await helper.brightness({ delta: fast.delta, set: fast.set });
      if (res.ok) notify("done", res.message || "Brightness updated");
      else notify("error", res.error || "Brightness control unavailable on this display");
      return true;
    }
    if (fast.kind === "url") {
      return await launchFastUrl(fast.url, fast.site);
    }
    return false;
  }
  function speakReply(text) {
    if (!speak || !windows || dictation || adapter.state().voice || !text)
      return;
    // Never silently abort when wake listener is active!
    // helper.js pauses wake recognition (keeping barge-in stop active) and resumes on tts_done.
    helper.speak(String(text).slice(0, 600), prefs.speechRate).catch(() => {
      notify("error", "Speech unavailable");
    });
  }
  const pulse = new BrowserWindow({
    width: 340,
    height: 84,
    show: false,
    frame: false,
    transparent: true,
    focusable: false,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, "pulse-preload.js"),
      // The chime plays without a click, even while the card is hidden.
      autoplayPolicy: "no-user-gesture-required",
      backgroundThrottling: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  pulse.setIgnoreMouseEvents(true);
  pulse.setContentProtection(true);
  pulse.loadFile(path.join(__dirname, "pulse.html"));
  w.on("restore", () => pulse.isDestroyed() || pulse.hide());
  const notify = (kind, text = "") => {
    if (kind === "voice" || kind === "stop") disableWake();
    if (kind === "voice") chime("on");
    if (kind === "mute" || kind === "unmute") chime(kind);
    if (kind === "ended") {
      chime("off");
      // Hands-free: listen for Hey Deep again once the AI voice session ends.
      if (wakeMode && !listener && !w.isDestroyed())
        setTimeout(() => {
          if (
            wakeMode &&
            !listener &&
            !w.isDestroyed() &&
            !adapter.state().voice
          )
            enableWake(wakeMode === "live");
        }, 300);
    }
    if (!w.isDestroyed())
      w.webContents.send("jiwa:event", { kind, text, ...state() });
    if (pulse.isDestroyed() || w.isDestroyed()) return;
    if (kind === "stop") {
      pulse.hide();
      return;
    }
    // On a Mac with a notch the island already shows this.
    if (
      !w.isFocused() &&
      !adapter.island?.() &&
      [
        "voice",
        "heard",
        "missed",
        "wake",
        "step",
        "busy",
        "done",
        "review",
        "notice",
        "note",
        "reply",
        "paused",
      ].includes(kind)
    ) {
      const a = require("electron").screen.getPrimaryDisplay().workArea;
      const [width, height] = pulse.getSize();
      pulse.setPosition(a.x + a.width - width - 8, a.y + a.height - height - 8);
      pulse.webContents.send("jiwa:pulse", { kind, text });
      pulse.showInactive();
      clearTimeout(fade);
      // A question or a pause stays until the next event; news fades.
      const keep = ["review", "paused", "notice"].includes(kind);
      fade = setTimeout(
        () => {
          if (pulse.isDestroyed()) return;
          pulse.webContents.send("jiwa:pulse", null);
          fade = setTimeout(() => pulse.isDestroyed() || pulse.hide(), 260);
        },
        keep ? 9000 : kind === "voice" || kind === "wake" ? 4200 : 3200,
      );
    }
  };
  function halt() {
    wakeMode = null;
    expires = 0;
    disableWake();
    generation++;
    helperSpeaking = false;
    helper.stopSpeak();
    if (dictation) {
      dictation.kill();
      dictation = null;
    }
    if (lab) {
      lab.kill();
      lab = null;
    }
    adapter.stop();
    notify("stop", "Session stopped");
  }
  function dictate(prefix = "") {
    // Windows speech runs through PowerShell, which a Mac doesn't have.
    if (!windows) {
      notify(
        "error",
        "Windows dictation isn’t available here. Use the mic in the bar, or type your request.",
      );
      return;
    }
    const { SystemRoot, APPDATA, LOCALAPPDATA, USERPROFILE, TEMP, PATH } =
      process.env;
    const p = (dictation = spawn(
      path.join(SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"),
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script("dictate.ps1")],
      {
        env: { SystemRoot, APPDATA, LOCALAPPDATA, USERPROFILE, TEMP, PATH },
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      },
    ));
    adapter.dictating?.();
    notify("dictating", "Starting Deep local speech");
    const resumeToken = generation;
    async function end(text) {
      if (dictation !== p) return;
      dictation = null;
      p.kill();
      if (prefix) {
        if (text?.trim()) await web(prefix + text.trim().slice(0, 300));
        else notify("error", "I missed the search. Say YouTube search again.");
        if (
          !w.isDestroyed() &&
          !listener &&
          !adapter.state().active &&
          resumeToken === generation
        )
          enableWake(wakeMode === "live");
        return;
      }
      if (text) w.webContents.send("jiwa:transcript", text.slice(0, 5000));
      notify(
        text ? "dictated" : "error",
        text
          ? "Voice draft ready • review and send"
          : "No speech detected. Check your Windows microphone.",
      );
    }
    require("node:readline")
      .createInterface({ input: p.stdout })
      .on("line", (s) => {
        if (dictation !== p) return;
        if (s === "READY" && prefix)
          notify("dictating", "What should I search for on YouTube?");
        else if (s === "READY")
          notify("dictating", "Listening locally • one English command");
        if (s.startsWith("TEXT ")) end(s.slice(5));
      });
    p.on("exit", () => end());
    p.on("error", () => end());
    setTimeout(() => end(), 20000).unref();
  }
  function show() {
    if (!w.isDestroyed()) {
      w.restore();
      w.show();
      w.focus();
    }
  }
  function demo() {
    const env = {
      SystemRoot: process.env.SystemRoot,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
      APPDATA: process.env.APPDATA,
      USERPROFILE: process.env.USERPROFILE,
      PATH: process.env.PATH,
      TEMP: process.env.TEMP,
    };
    const child = (lab = spawn(
      labPython,
      ["-B", path.join(__dirname, "lab.py")],
      { env, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
    ));
    notify("lab", "Freefall • starting offline test");
    require("node:readline")
      .createInterface({ input: child.stdout })
      .on("line", (s) => {
        if (lab === child && s.length < 120) notify("lab", s);
      });
    child.on("error", () => {
      if (lab === child) {
        lab = null;
        notify("error", "Freefall environment unavailable");
      }
    });
    child.on("exit", (code) => {
      if (lab === child) {
        lab = null;
        notify(
          code ? "error" : "done",
          code ? "Freefall test failed" : "Offline test completed",
        );
      }
    });
  }
  let lastSite,
    expires = 0;
  async function web(text, chained = false) {
    if (
      require("./commands").declinedAction(text) ||
      adapter.personal?.(text) ||
      require("./task-plan").planRequest(text) ||
      require("./desktop-voice").desktopRequest(text)
    )
      return false;
    const dest = search(text, Date.now() < expires ? lastSite : undefined);
    if (!dest) return false;
    if (openingPage || adapter.state().active) {
      notify("error", "Finish the current task first.");
      return "blocked";
    }
    if (!chained) adapter.dropChain?.();
    if (dest === "query") {
      show();
      w.webContents.send(
        "jiwa:transcript",
        /google/i.test(text) ? "Google par " : "YouTube par ",
      );
      notify(
        "error",
        "Enter your search after the site name, then press Send.",
      );
      return "blocked";
    }
    const id = generation;
    openingPage = true;
    adapter.webCommand?.();
    try {
      // The site is open already: use that tab instead of a new one.
      const reused = await adapter.reusePage?.(dest);
      if (id !== generation) return "blocked";
      const where = reused ? "the tab that was open" : await openPage(dest);
      if (id === generation) {
        adapter.opened?.(dest, where);
        lastSite = dest.startsWith("https://www.youtube.com/")
          ? "youtube"
          : "google";
        expires = Date.now() + 120000;
        notify("done", "Opened " + lastSite + " in " + where);
        return "opened";
      }
    } catch {
      if (id === generation)
        notify("error", "Browser action interrupted. Check the active window.");
    } finally {
      openingPage = false;
    }
    return "blocked";
  }
  ipcMain.handle("jiwa:action", async (e, op, data) => {
    if (
      w.isDestroyed() ||
      e.sender !== w.webContents ||
      e.senderFrame !== w.webContents.mainFrame
    )
      return;
    if (op === "state") return state();
    if (windows && w.isFocused() && ["micPrivacy", "micSound"].includes(op)) {
      await shell.openExternal(
        op === "micPrivacy"
          ? "ms-settings:privacy-microphone"
          : "ms-settings:sound",
      );
      return;
    }
    if (op === "studio") {
      if (!w.isFocused()) return "Bring Deep to the front to manage tasks.";
      try {
        await adapter.studio(data);
        return state();
      } catch (error) {
        return error.code
          ? "Could not save. Check your Documents folder."
          : error.message;
      }
    }
    if (
      [
        "chooseFile",
        "showFile",
        "forgetFile",
        "routine",
        "spaceShortcuts",
        "smartMouse",
        "rememberChats",
        "forgetMemory",
        "shareDesktop",
        "chatAudio",
        "deepseekAudio",
        "deepseekMode",
        "shareControls",
        "micDevice",
      ].includes(op)
    ) {
      if (!w.isFocused() || adapter.state().active || occupied())
        return "Stop the current task first.";
      await adapter.taskSetting(op, data, w);
      return state();
    }
    if (op === "analytics" && typeof data === "boolean" && w.isFocused()) {
      await adapter.setAnalytics(data);
      return state();
    }
    if (op === "scan" || op === "install" || op === "daily") {
      if (op === "daily" && typeof data === "boolean") adapter.daily(data);
      if (op === "scan") await adapter.scan();
      if (op === "install" && typeof data === "string")
        await adapter.install(data);
      return state();
    }
    if (op === "theme" && themes.includes(data)) {
      nativeTheme.themeSource = data;
      fs.writeFileSync(themePath, data);
      return state();
    }
    if (op === "sound") {
      sound = data === true;
      fs.writeFileSync(soundPath, sound ? "on" : "off");
      if (sound) {
        chimed = 0;
        chime("on");
      }
      return state();
    }
    if (op === "liveReplies" && typeof data === "boolean" && w.isFocused()) {
      adapter.liveReplies(data);
      return state();
    }
    if (op === "diagnostics") {
      const checks = [];
      if (windows) {
        const d = await helper.diagnostics();
        checks.push({
          name: "Speech recognizer",
          ok: !!(d.ok && d.culture),
          detail: d.ok
            ? d.culture
              ? d.recognizer + " (" + d.culture + ")"
              : "No recognizer installed"
            : d.error || "Helper unavailable",
        });
        checks.push({
          name: "Core Audio volume API",
          ok: !!d.audioOk,
          detail: d.audioOk
            ? d.volume + "%" + (d.muted ? " (muted)" : "")
            : "Could not access default audio endpoint",
        });
        let chromeFound = false;
        try {
          chrome();
          chromeFound = true;
        } catch {}
        checks.push({
          name: "Chrome detection",
          ok: chromeFound,
          detail: chromeFound
            ? "Chrome found (--new-tab ready)"
            : "Not found (will use default browser)",
        });
      }
      const pkg = require("../package.json");
      checks.push({
        name: "Auto-updater target",
        ok:
          typeof pkg.repository?.url === "string" &&
          pkg.repository.url.includes("github.com/") &&
          pkg.build?.publish?.owner &&
          pkg.build?.publish?.repo,
        detail:
          (pkg.build?.publish?.owner || "?") +
          "/" +
          (pkg.build?.publish?.repo || "?") +
          " (v" +
          pkg.version +
          ")",
      });
      return { ok: checks.every((c) => c.ok), checks };
    }
    if (op === "wakeLessFast" && typeof data === "boolean") {
      prefs.wakeLessFast = data;
      savePrefs();
      if (wakeSession) wakeSession.wakeLessFast = data;
      return state();
    }
    if (op === "followUpSeconds" && [10, 20, 30].includes(Number(data))) {
      prefs.followUpSeconds = Number(data);
      savePrefs();
      if (wakeSession) wakeSession.followUpMs = prefs.followUpSeconds * 1000;
      return state();
    }
    if (op === "speechRate" && Number.isFinite(Number(data))) {
      prefs.speechRate = Math.max(-4, Math.min(4, Math.round(Number(data))));
      savePrefs();
      return state();
    }
    if (op === "sttMode" && ["local", "cloud"].includes(data)) {
      prefs.sttMode = data;
      savePrefs();
      return state();
    }
    if (op === "speak") {
      speak = prefs.speak = data === true;
      savePrefs();
      if (!speak) {
        helperSpeaking = false;
        helper.stopSpeak();
      }
      notify(
        "note",
        speak ? "Spoken replies enabled" : "Replies muted",
      );
      return state();
    }
    if (
      op === "stop" ||
      (op === "send" &&
        typeof data === "string" &&
        /^(stop|ruko|रुको)$/i.test(data.trim()))
    )
      return halt();
    if (op === "quit") return app.quit();
    if (
      op === "send" &&
      typeof data === "string" &&
      data.length <= 5000 &&
      adapter.queueFollowUp(data)
    )
      return;
    if (openingPage || lab || dictation || pending || adapter.state().active)
      return "Stop the current task first.";
    if (op === "bar") {
      adapter.toggleBar();
      return state();
    }
    if (op === "wake") {
      if (listener) {
        halt();
        return;
      }
      let cloud = data === "live";
      if (cloud && !adapter.state().direct) {
        cloud = false;
        notify(
          "note",
          "No AI voice key connected yet. Hey Deep started in local hands-free mode.",
        );
      }
      helper.stopSpeak();
      enableWake(cloud);
      return;
    }
    if (listener) {
      disableWake();
      notify("sync", "Wake listening paused");
    }
    if (op === "voice-settings") {
      await adapter.panel("voice");
      return;
    }
    if (op === "dictate" || op === "voice") {
      helper.stopSpeak();
      // On a Mac, dictate() only says that Windows dictation isn't there.
      if (dictationFor(op, adapter.state().direct)) {
        dictate();
        return;
      }
    }
    if (op === "demo") {
      demo();
      return;
    }
    if (!["voice", "ai", "main", "ask", "send", "key", "server"].includes(op))
      return;
    const id = ++generation;
    const text = op === "send" && typeof data === "string" ? data.trim() : "";
    if (op === "send" && (!text || text.length > 5000))
      return "Use a command up to 5,000 characters.";
    if (op === "send") {
      const fast = parseFastAction(text, { lastSite });
      if (
        fast &&
        ["volume", "media", "type", "hotkey", "brightness", "url"].includes(
          fast.kind,
        ) &&
        !fast.confirm
      ) {
        if (await executeFastAction(fast)) return;
      }
      if (await web(text)) return;
    }
    if (["main", "ai", "ask", "key", "server"].includes(op)) {
      await adapter.panel(op);
      return;
    }
    notify("route", op === "voice" ? "Voice requested" : "Command submitted");
    // Keep foreground permission until Windows has activated the chosen app.
    // Minimizing first can hand the keyboard to an unrelated window.
    if (op === "send" && adapter.directOpen(text)) {
      await adapter.dispatch(op, text);
      return;
    }
    w.minimize();
    await new Promise((r) => setTimeout(r, 120));
    if (id === generation && !w.isDestroyed()) await adapter.dispatch(op, text);
  });
  w.once("closed", () => {
    disableWake();
    helper.dispose();
    if (dictation) dictation.kill();
    if (lab) lab.kill();
    clearTimeout(fade);
    app.quit();
  });
  w.once("ready-to-show", () => {
    if (!adapter.hidden) show();
    // At login keep the real dashboard available without taking focus.
    else if (windows && !adapter.trayOnly) w.minimize();
    notify("ready", "Deep ready");
  });
  w.loadFile(path.join(__dirname, "jiwa.html"));
  const occupied = () =>
    !!(openingPage || lab || dictation || pending || helperSpeaking);
  return {
    notify,
    show,
    speakReply,
    web,
    window: w,
    occupied,
    acknowledge: () => chime("complete"),
  };
}
module.exports = {
  start,
  translateCommand,
  search,
  splitCommand,
  followUp,
  chrome,
  openPage,
};
