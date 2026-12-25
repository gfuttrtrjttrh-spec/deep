$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

# Compile Core Audio volume + Win32 Unicode SendInput / Media key helpers ONCE at startup.
$csharp = @'
using System;
using System.Runtime.InteropServices;
using System.Threading;

namespace DeepNative {
    [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioEndpointVolume {
        int RegisterControlChangeNotify(IntPtr pNotify);
        int UnregisterControlChangeNotify(IntPtr pNotify);
        int GetChannelCount(out int pnChannelCount);
        int SetMasterVolumeLevel(float fLevelDB, Guid pguidEventContext);
        int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext);
        int GetMasterVolumeLevel(out float pfLevelDB);
        int GetMasterVolumeLevelScalar(out float pfLevel);
        int SetChannelVolumeLevel(uint nChannel, float fLevelDB, Guid pguidEventContext);
        int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, Guid pguidEventContext);
        int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
        int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
        int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid pguidEventContext);
        int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
        int GetVolumeStepInfo(out uint pnStep, out uint pnStepCount);
        int VolumeStepUp(Guid pguidEventContext);
        int VolumeStepDown(Guid pguidEventContext);
        int QueryHardwareSupport(out uint pdwHardwareSupportMask);
        int GetVolumeRange(out float pflVolumeMindB, out float pflVolumeMaxdB, out float pflVolumeIncrementdB);
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice {
        int Activate(ref Guid iid, uint dwClsCtx, IntPtr pActivationParams, out IAudioEndpointVolume ppInterface);
    }

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator {
        int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
    }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    class MMDeviceEnumeratorCom {}

    public static class Audio {
        private static IAudioEndpointVolume GetEndpoint() {
            var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
            IMMDevice device;
            Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 1, out device));
            Guid iid = typeof(IAudioEndpointVolume).GUID;
            IAudioEndpointVolume vol;
            Marshal.ThrowExceptionForHR(device.Activate(ref iid, 23, IntPtr.Zero, out vol));
            return vol;
        }

        public static int GetVolume() {
            float scalar;
            Marshal.ThrowExceptionForHR(GetEndpoint().GetMasterVolumeLevelScalar(out scalar));
            return (int)Math.Round(scalar * 100.0);
        }

        public static bool GetMute() {
            bool muted;
            Marshal.ThrowExceptionForHR(GetEndpoint().GetMute(out muted));
            return muted;
        }

        public static int SetVolume(int percent) {
            int clamped = Math.Max(0, Math.Min(100, percent));
            var ep = GetEndpoint();
            Marshal.ThrowExceptionForHR(ep.SetMasterVolumeLevelScalar((float)(clamped / 100.0), Guid.Empty));
            if (clamped > 0) {
                bool muted;
                ep.GetMute(out muted);
                if (muted) ep.SetMute(false, Guid.Empty);
            }
            return GetVolume();
        }

        public static bool SetMute(bool muted) {
            Marshal.ThrowExceptionForHR(GetEndpoint().SetMute(muted, Guid.Empty));
            return GetMute();
        }

        public static bool ToggleMute() {
            bool next = !GetMute();
            return SetMute(next);
        }
    }

    public static class Input {
        private const int INPUT_KEYBOARD = 1;
        private const uint KEYEVENTF_KEYUP = 0x0002;
        private const uint KEYEVENTF_UNICODE = 0x0004;

        private const byte VK_BACK = 0x08;
        private const byte VK_RETURN = 0x0D;
        private const byte VK_CONTROL = 0x11;
        private const byte VK_A = 0x41;
        private const byte VK_Z = 0x5A;
        private const byte VK_MEDIA_NEXT_TRACK = 0xB0;
        private const byte VK_MEDIA_PREV_TRACK = 0xB1;
        private const byte VK_MEDIA_STOP = 0xB2;
        private const byte VK_MEDIA_PLAY_PAUSE = 0xB3;

        [StructLayout(LayoutKind.Sequential)]
        struct INPUT {
            public int type;
            public INPUTUNION u;
        }

        [StructLayout(LayoutKind.Explicit)]
        struct INPUTUNION {
            [FieldOffset(0)] public KEYBDINPUT ki;
            [FieldOffset(0)] public MOUSEINPUT mi;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct MOUSEINPUT {
            public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct KEYBDINPUT {
            public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
        }

        [DllImport("user32.dll", SetLastError = true)]
        static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        [DllImport("user32.dll")]
        static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

        public static void MediaKey(string kind) {
            byte vk = 0;
            if (kind == "toggle") vk = VK_MEDIA_PLAY_PAUSE;
            else if (kind == "next") vk = VK_MEDIA_NEXT_TRACK;
            else if (kind == "prev") vk = VK_MEDIA_PREV_TRACK;
            else if (kind == "stop") vk = VK_MEDIA_STOP;
            if (vk == 0) throw new ArgumentException("Unknown media action");
            keybd_event(vk, 0, 0, UIntPtr.Zero);
            keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        }

        private static void TapKey(byte vk) {
            keybd_event(vk, 0, 0, UIntPtr.Zero);
            keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        }

        private static void Chord(byte mod, byte vk) {
            keybd_event(mod, 0, 0, UIntPtr.Zero);
            keybd_event(vk, 0, 0, UIntPtr.Zero);
            keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            keybd_event(mod, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        }

        public static void Hotkey(string name) {
            if (name == "backspace") TapKey(VK_BACK);
            else if (name == "enter") TapKey(VK_RETURN);
            else if (name == "delete_word") Chord(VK_CONTROL, VK_BACK);
            else if (name == "undo") Chord(VK_CONTROL, VK_Z);
            else if (name == "clear_all") { Chord(VK_CONTROL, VK_A); Thread.Sleep(15); TapKey(VK_BACK); }
            else throw new ArgumentException("Unknown hotkey");
        }

        public static void TypeUnicode(string text) {
            if (string.IsNullOrEmpty(text)) return;
            var list = new System.Collections.Generic.List<INPUT>(text.Length * 2);
            foreach (char ch in text) {
                if (ch == '\r') continue;
                if (ch == '\n') {
                    list.Add(new INPUT { type = INPUT_KEYBOARD, u = new INPUTUNION { ki = new KEYBDINPUT { wVk = VK_RETURN } } });
                    list.Add(new INPUT { type = INPUT_KEYBOARD, u = new INPUTUNION { ki = new KEYBDINPUT { wVk = VK_RETURN, dwFlags = KEYEVENTF_KEYUP } } });
                } else {
                    list.Add(new INPUT { type = INPUT_KEYBOARD, u = new INPUTUNION { ki = new KEYBDINPUT { wScan = ch, dwFlags = KEYEVENTF_UNICODE } } });
                    list.Add(new INPUT { type = INPUT_KEYBOARD, u = new INPUTUNION { ki = new KEYBDINPUT { wScan = ch, dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP } } });
                }
            }
            if (list.Count == 0) return;
            int chunk = 128;
            for (int i = 0; i < list.Count; i += chunk) {
                int len = Math.Min(chunk, list.Count - i);
                var slice = new INPUT[len];
                list.CopyTo(i, slice, 0, len);
                SendInput((uint)len, slice, Marshal.SizeOf(typeof(INPUT)));
            }
        }
    }
}
'@

Add-Type -TypeDefinition $csharp -Language CSharp
Add-Type -AssemblyName System.Speech

$speaker = [System.Speech.Synthesis.SpeechSynthesizer]::new()
$speaker.SetOutputToDefaultAudioDevice()

function Emit($obj) {
    [Console]::WriteLine(($obj | ConvertTo-Json -Compress -Depth 4))
    [Console]::Out.Flush()
}

$script:lastTtsState = 'idle'
$script:currentPrompt = $null
function Check-TtsState {
    if ($null -ne $script:currentPrompt -and $script:currentPrompt.IsCompleted) {
        $script:currentPrompt = $null
        if ($script:lastTtsState -ne 'idle') {
            $script:lastTtsState = 'idle'
            Emit @{ event = 'tts_done' }
        }
    }
}

function Get-Brightness {
    $b = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction Stop | Select-Object -First 1
    return [int]$b.CurrentBrightness
}

function Set-Brightness([int]$value) {
    $clamped = [Math]::Max(5, [Math]::Min(100, $value))
    $m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop | Select-Object -First 1
    $m.WmiSetBrightness(1, $clamped) | Out-Null
    return $clamped
}

Emit @{ event = 'ready'; ts = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }

while ($true) {
    $readTask = [Console]::In.ReadLineAsync()
    while (-not $readTask.Wait(40)) {
        Check-TtsState
    }
    $line = $readTask.Result
    Check-TtsState
    if ($null -eq $line) { break }
    $line = $line.Trim()
    if (-not $line) { continue }

    $req = $null
    try {
        $req = $line | ConvertFrom-Json
    } catch {
        Emit @{ ok = $false; error = 'Invalid JSON request' }
        continue
    }

    $id = $req.id
    $cmd = [string]$req.cmd

    try {
        switch ($cmd) {
            'ping' {
                Emit @{ id = $id; ok = $true; pong = $true }
            }
            'volume' {
                $before = [DeepNative.Audio]::GetVolume()
                $mutedBefore = [DeepNative.Audio]::GetMute()
                if ($null -ne $req.mute) {
                    $m = [string]$req.mute
                    if ($m -eq 'toggle') {
                        $mutedAfter = [DeepNative.Audio]::ToggleMute()
                    } else {
                        $mutedAfter = [DeepNative.Audio]::SetMute([bool]$req.mute)
                    }
                    $after = [DeepNative.Audio]::GetVolume()
                    $label = if ($mutedAfter) { "Muted ($after%)" } else { "Unmuted ($after%)" }
                    Emit @{ id = $id; ok = $true; volume = $after; muted = $mutedAfter; message = $label }
                } elseif ($null -ne $req.set) {
                    $after = [DeepNative.Audio]::SetVolume([int]$req.set)
                    Emit @{ id = $id; ok = $true; volume = $after; muted = $false; message = "Volume $before% -> $after%" }
                } elseif ($null -ne $req.delta) {
                    $target = [Math]::Max(0, [Math]::Min(100, $before + [int]$req.delta))
                    $after = [DeepNative.Audio]::SetVolume($target)
                    Emit @{ id = $id; ok = $true; volume = $after; muted = $false; message = "Volume $before% -> $after%" }
                } else {
                    Emit @{ id = $id; ok = $true; volume = $before; muted = $mutedBefore; message = "Volume $before%" }
                }
            }
            'media' {
                $action = [string]$req.action
                [DeepNative.Input]::MediaKey($action)
                $labels = @{ toggle = 'Play / Pause'; next = 'Next track'; prev = 'Previous track'; stop = 'Media stopped' }
                $label = $labels[$action]
                if (-not $label) { $label = 'Media updated' }
                Emit @{ id = $id; ok = $true; message = $label }
            }
            'type' {
                $text = [string]$req.text
                if ($text.Length -gt 5000) { throw 'Text too long (max 5000 chars)' }
                [DeepNative.Input]::TypeUnicode($text)
                Emit @{ id = $id; ok = $true; message = 'Typed text' }
            }
            'hotkey' {
                $name = [string]$req.name
                [DeepNative.Input]::Hotkey($name)
                $labels = @{ backspace = 'Removed'; enter = 'Enter'; delete_word = 'Deleted last word'; undo = 'Undone'; clear_all = 'Cleared' }
                $label = $labels[$name]
                if (-not $label) { $label = 'Done' }
                Emit @{ id = $id; ok = $true; message = $label }
            }
            'brightness' {
                $before = Get-Brightness
                $target = if ($null -ne $req.set) { [int]$req.set } else { $before + [int]$req.delta }
                $after = Set-Brightness $target
                Emit @{ id = $id; ok = $true; brightness = $after; message = "Brightness $before% -> $after%" }
            }
            'speak' {
                $text = ([string]$req.text).Trim()
                if (-not $text) { Emit @{ id = $id; ok = $true }; break }
                if ($text.Length -gt 600) { $text = $text.Substring(0, 600) }
                if ($null -ne $req.rate) {
                    $speaker.Rate = [Math]::Max(-10, [Math]::Min(10, [int]$req.rate))
                }
                $speaker.SpeakAsyncCancelAll()
                $script:currentPrompt = $speaker.SpeakAsync($text)
                $script:lastTtsState = 'speaking'
                Emit @{ id = $id; ok = $true; event = 'tts_start' }
            }
            'stop_speak' {
                $speaker.SpeakAsyncCancelAll()
                $script:currentPrompt = $null
                $script:lastTtsState = 'idle'
                Emit @{ id = $id; ok = $true; event = 'tts_done' }
            }
            'diagnostics' {
                $installed = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())
                $rec = $installed | Where-Object { $_.Culture.Name -eq 'en-IN' } | Select-Object -First 1
                if (-not $rec) { $rec = $installed | Where-Object { $_.Culture.Name -eq 'en-US' } | Select-Object -First 1 }
                if (-not $rec) { $rec = $installed | Select-Object -First 1 }
                $vol = $null; $muted = $null; $audioOk = $false
                try {
                    $vol = [DeepNative.Audio]::GetVolume()
                    $muted = [DeepNative.Audio]::GetMute()
                    $audioOk = $true
                } catch {}
                Emit @{
                    id = $id
                    ok = $true
                    recognizer = if ($rec) { $rec.Name } else { $null }
                    culture = if ($rec) { $rec.Culture.Name } else { $null }
                    recognizerCount = $installed.Count
                    audioOk = $audioOk
                    volume = $vol
                    muted = $muted
                    os = [Environment]::OSVersion.VersionString
                }
            }
            'shutdown' {
                $speaker.SpeakAsyncCancelAll()
                $speaker.Dispose()
                Emit @{ id = $id; ok = $true; closing = $true }
                break
            }
            default {
                Emit @{ id = $id; ok = $false; error = "Unknown helper command: $cmd" }
            }
        }
    } catch {
        Emit @{ id = $id; ok = $false; error = $_.Exception.Message }
    }
    if ($cmd -eq 'shutdown') { break }
}
try { $speaker.Dispose() } catch {}
