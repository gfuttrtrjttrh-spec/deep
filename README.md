<div align="center">

<h1><img src="assets/icon.svg" width="46" align="middle" alt="" /> Deep</h1>

**Speak naturally in English, Hindi, or Hinglish. Instant local actions on Windows.**

[![Deep v1.0.0 release](https://img.shields.io/badge/release-v1.0.0-125bcb?style=flat-square)](https://github.com/gfuttrtrjttrh-spec/deep/releases/tag/v1.0.0)
[![Release downloads](https://img.shields.io/github/downloads/gfuttrtrjttrh-spec/deep/total?style=flat-square&color=19786c)](https://github.com/gfuttrtrjttrh-spec/deep/releases)
[![Windows x64](https://img.shields.io/badge/OS-Windows%2010%2F11%20x64-0e7490?style=flat-square)](#download)
[![MIT license](https://img.shields.io/badge/license-MIT-475569?style=flat-square)](LICENSE)

</div>

## Download

<div align="center">

[![Download Deep for Windows](https://img.shields.io/badge/Download%20for%20Windows-Deep--Windows--Setup.exe-125bcb?style=for-the-badge)](https://github.com/gfuttrtrjttrh-spec/deep/releases/latest/download/Deep-Windows-Setup.exe)

[Windows portable ZIP](https://github.com/gfuttrtrjttrh-spec/deep/releases/latest/download/Deep-Windows-Portable.zip) · [SHA-512 Checksums](https://github.com/gfuttrtrjttrh-spec/deep/releases/latest/download/SHA512SUMS.txt) · [All releases](https://github.com/gfuttrtrjttrh-spec/deep/releases)

<sub>Latest build · Windows 10/11 x64 (unsigned) · Auto-updates via GitHub Releases (`latest.yml`)</sub>

</div>

## What's New in v1.0.0

- **Zero PowerShell cold starts:** One persistent background helper (`app/helper.ps1` + `app/voice-helper.js`) stays warm for spoken TTS replies, exact volume, media keys, brightness, and Unicode typing.
- **Exact Core Audio API volume:** Replaces flaky `SendKeys` loops with Windows `IAudioEndpointVolume` — exact percentages (`"volume 40 percent"`), reliable steps (`"a little"` = ±5%, normal = ±10%, `"a lot"` = ±20%), zero dropped rapid commands.
- **Unified fast-action engine (`app/fast-actions.js`):** Websites, context-aware YouTube/Google search, Unicode typing (`SendInput` preserves Hindi/symbols and clipboard), safe edit/delete/undo, media keys, and instant stop/barge-in.
- **Warm async wake & dictation (`app/wake.ps1`):** Instant grammar mode switching (`command` / `dictate` / `paused` with active `"stop"` barge-in during TTS) and single unified Chrome `--new-tab` launcher.
- **Multilingual polish & controls:** Wake-less fast commands toggle, configurable follow-up window (10s / 20s / 30s), voice reply speed slider, STT mode selector, and one-click **Run diagnostics**.
- **Clean Deep rebrand & fixed auto-updater:** `package.json`, `app-update.yml`, and `app/updates.js` all aligned to `gfuttrtrjttrh-spec/deep` with `Deep-` asset naming and SHA-512 manifest verification. Non-Windows clutter excluded from the Windows NSIS build.
- **Safety guardrails preserved:** `app/controls/guard.js`, `policy.js`, `secrets.js`, negation checks, confirmation prompts for destructive actions, and stripped child process environments remain intact.

## Install / Upgrade (3 Steps)

1. **Install:** Run `Deep-Windows-Setup.exe` (you can install directly over an older Deep build; existing theme/sound preferences migrate automatically from `jiwa-*.txt` to `deep-*.txt`).
2. **First-launch check:** Open **Voice → Run diagnostics** to verify the speech recognizer (`en-IN` / `en-US`), Core Audio volume API, Chrome detection, and auto-updater target, then click **Test microphone**.
3. **Optional AI voice:** Built-in local commands need **no API key**. For open-ended live conversation or screen tasks, go to **Connections → Add API key** (Gemini, OpenAI, OpenRouter, DeepSeek, or custom server).

## Voice Command Cheat Sheet (English · Hindi · Hinglish)

| Category | Examples |
| --- | --- |
| **Websites** | `"open youtube"`, `"open github"`, `"open instagram"`, `"open reddit"`, `"open whatsapp web"`, `"open openai dot com"`, `"youtube kholo"` |
| **Instant Search** | `"search on youtube lo-fi beats"`, `"play jazz on youtube"`, `"youtube par AI tutorials search karo"`, `"search weather today"` |
| **Typing & Editing** | `"type Hello world"`, `"likho नमस्ते"`, `"enter"`, `"delete last word"`, `"remove this"`, `"isko hatao"`, `"मिटाओ"`, `"undo"` |
| **Volume (Exact %)** | `"increase volume a little"` (+5%), `"volume up"` (+10%), `"volume up a lot"` (+20%), `"set volume to 40 percent"`, `"full volume"`, `"mute"`, `"unmute"`, `"awaaz kam karo"` |
| **Media** | `"pause"`, `"resume"`, `"pause video"`, `"video roko"`, `"next song"`, `"agla gaana"`, `"previous song"`, `"pichla gaana"` |
| **Apps & Windows** | `"open vs code"`, `"open chrome"`, `"open notepad"`, `"open terminal"`, `"open downloads"`, `"take screenshot"`, `"new tab"`, `"close tab"`, `"next tab"`, `"minimize all"` |
| **Stop / Barge-in** | `"stop"`, `"cancel"`, `"ruko"`, `"bas"`, `"go to sleep"` |

## Build from Source

Requires [Node.js 22.13+](https://nodejs.org/) and Git (Windows for building the NSIS installer):

```bash
git clone https://github.com/gfuttrtrjttrh-spec/deep.git
cd deep
npm ci
node --test test/fast-actions.test.js test/updates.test.js test/wake.test.js test/jiwa.test.js
npx electron-builder --win --x64 --publish never
```

Pushing a tag such as `v1.0.0` triggers `.github/workflows/build-deep.yml`, which validates PowerShell 5.1 syntax, runs the core test suite, builds `Deep-1.0.0-win-x64-Setup.exe`, `Deep-Windows-Setup.exe`, `Deep-Windows-Portable.zip`, `latest.yml`, and `SHA512SUMS.txt`, and publishes the GitHub Release.

## License

Released under the [MIT License](LICENSE). Originally forked from [AryaBandhu/jiwa](https://github.com/AryaBandhu/jiwa).
