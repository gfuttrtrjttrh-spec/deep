param([switch]$TestAudio)
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

# Single-listener warm engine for Deep:
# - Unified launch and Core Audio control (no keystroke loops or duplicate browser launchers).
# - All matched commands are emitted cleanly to Node's unified fast-actions + helper.ps1 pipeline.
# - Supports instant stdin control: PAUSE, RESUME, DICTATE, COMMAND, QUIT.
#   During PAUSE (while Deep TTS is speaking), the tiny barge-in stop grammar stays active!

$WakeThreshold    = 0.62
$DirectThreshold  = 0.68
$UnsureThreshold  = 0.52
$DictateThreshold = 0.40

Add-Type -AssemblyName System.Speech

# Auto-pick en-IN first (best for Indian English / Hinglish), then en-US, then any English recognizer.
$installed = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())
$recInfo = $installed | Where-Object { $_.Culture.Name -eq 'en-IN' } | Select-Object -First 1
if (-not $recInfo) { $recInfo = $installed | Where-Object { $_.Culture.Name -eq 'en-US' } | Select-Object -First 1 }
if (-not $recInfo) { $recInfo = $installed | Where-Object { $_.Culture.TwoLetterISOLanguageName -eq 'en' } | Select-Object -First 1 }
if (-not $recInfo) { $recInfo = $installed | Select-Object -First 1 }
if (-not $recInfo) {
    [Console]::Error.WriteLine('No Windows Speech Recognition engine is installed. Install English (India) or English (US) Speech in Windows Settings.')
    exit 2
}

$engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($recInfo)
$culture = $engine.RecognizerInfo.Culture

# Snappy end-of-speech timings for low-latency responsiveness.
$engine.BabbleTimeout = [TimeSpan]::FromMilliseconds(2400)
$engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(320)
$engine.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(460)

$spec = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot 'wake.json') | ConvertFrom-Json

$phraseSet = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
$wakeList = [System.Collections.Generic.List[string]]::new()
foreach ($prefix in $spec.wake) {
    $clean = $prefix.Trim().ToLowerInvariant()
    if ($clean) {
        $wakeList.Add($clean)
        [void]$phraseSet.Add($clean)
    }
}
$wakePrefixes = @($wakeList | Sort-Object Length -Descending)

$stopPhrases = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
$canonicalMap = @{}
foreach ($prop in $spec.commands.PSObject.Properties) {
    $canonList = @($prop.Value)
    if ($canonList.Count -eq 0) { continue }
    $canonKey = $prop.Name.Trim().ToLowerInvariant()
    foreach ($phrase in $canonList) {
        $clean = $phrase.Trim().ToLowerInvariant()
        if (-not $clean) { continue }
        $canonicalMap[$clean] = $canonKey
        if ($canonKey -eq 'stop') { [void]$stopPhrases.Add($clean) }
        [void]$phraseSet.Add($clean)
        foreach ($prefix in $wakePrefixes) {
            [void]$phraseSet.Add("$prefix $clean")
        }
    }
}

# Build exact volume percentage phrases (0..100 in steps of 5 + common exact numbers) so they run fast locally.
$volNumbers = @(0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100)
foreach ($n in $volNumbers) {
    foreach ($tmpl in @("set volume to $n percent", "volume $n percent", "volume $n")) {
        [void]$phraseSet.Add($tmpl)
        foreach ($prefix in $wakePrefixes) {
            [void]$phraseSet.Add("$prefix $tmpl")
        }
    }
}

# Command grammar
$phrases = [string[]]::new($phraseSet.Count)
$phraseSet.CopyTo($phrases)
$cmdBuilder = [System.Speech.Recognition.GrammarBuilder]::new()
$cmdBuilder.Culture = $culture
$cmdBuilder.Append([System.Speech.Recognition.Choices]::new($phrases))
$cmdGrammar = [System.Speech.Recognition.Grammar]::new($cmdBuilder)
$cmdGrammar.Name = 'commands'
$cmdGrammar.Enabled = $true
$engine.LoadGrammar($cmdGrammar)

# Tiny high-priority stop/barge-in grammar (kept active even while TTS is speaking!)
$stopArr = [string[]]::new($stopPhrases.Count)
$stopPhrases.CopyTo($stopArr)
$stopBuilder = [System.Speech.Recognition.GrammarBuilder]::new()
$stopBuilder.Culture = $culture
$stopBuilder.Append([System.Speech.Recognition.Choices]::new($stopArr))
$stopGrammar = [System.Speech.Recognition.Grammar]::new($stopBuilder)
$stopGrammar.Name = 'barge_in'
$stopGrammar.Priority = 10
$stopGrammar.Enabled = $false
$engine.LoadGrammar($stopGrammar)

# Pre-warmed freeform dictation grammar (instant toggle, zero cold-start PowerShell spawn!)
$dictGrammar = [System.Speech.Recognition.DictationGrammar]::new()
$dictGrammar.Name = 'dictation'
$dictGrammar.Enabled = $false
$engine.LoadGrammar($dictGrammar)

$script:mode = 'command'

function Strip-WakePrefix([string]$text) {
    $lower = $text.Trim().ToLowerInvariant()
    foreach ($prefix in $wakePrefixes) {
        if ($lower -eq $prefix) { return @{ HasPrefix = $true; Prefix = $prefix; Body = '' } }
        if ($lower.StartsWith("$prefix ")) {
            return @{ HasPrefix = $true; Prefix = $prefix; Body = $lower.Substring($prefix.Length).Trim() }
        }
    }
    return @{ HasPrefix = $false; Prefix = ''; Body = $lower }
}

function Set-ListenerMode([string]$nextMode) {
    $script:mode = $nextMode
    if ($nextMode -eq 'paused') {
        $cmdGrammar.Enabled = $false
        $dictGrammar.Enabled = $false
        $stopGrammar.Enabled = $true
        $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(220)
        [Console]::WriteLine('MODE paused')
    } elseif ($nextMode -eq 'dictate') {
        $cmdGrammar.Enabled = $false
        $stopGrammar.Enabled = $true
        $dictGrammar.Enabled = $true
        $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(450)
        $engine.BabbleTimeout = [TimeSpan]::FromMilliseconds(3500)
        [Console]::WriteLine('MODE dictate')
    } else {
        $dictGrammar.Enabled = $false
        $stopGrammar.Enabled = $false
        $cmdGrammar.Enabled = $true
        $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(320)
        $engine.BabbleTimeout = [TimeSpan]::FromMilliseconds(2400)
        [Console]::WriteLine('MODE command')
    }
    [Console]::Out.Flush()
}

try {
    if ($TestAudio) {
        Write-Output "Recognizer: $($recInfo.Name) [$($culture.Name)]"
        $voice = [System.Speech.Synthesis.SpeechSynthesizer]::new()
        foreach ($text in 'hey deep', 'open youtube', 'increase volume a little', 'volume 40 percent', 'mute', 'stop') {
            $stream = [IO.MemoryStream]::new()
            $voice.SetOutputToWaveStream($stream)
            $voice.Speak($text)
            $voice.SetOutputToNull()
            $stream.Position = 0
            $engine.SetInputToWaveStream($stream)
            $r = $engine.Recognize()
            if ($r) {
                Write-Output "$text => $($r.Text) ($($r.Confidence.ToString('0.00')))"
            } else {
                Write-Output "$text => (no match)"
            }
            $engine.SetInputToNull()
            $stream.Dispose()
        }
        $voice.Dispose()
        exit
    }

    try {
        $engine.SetInputToDefaultAudioDevice()
    } catch {
        [Console]::Error.WriteLine('Microphone unavailable: ' + $_.Exception.Message)
        exit 3
    }

    # Synchronized async stdin reader thread-free via ReadLineAsync polling alongside RecognizeAsync!
    $pendingResults = [System.Collections.Concurrent.ConcurrentQueue[object]]::new()
    Register-ObjectEvent -InputObject $engine -EventName SpeechRecognized -MessageData $pendingResults -Action {
        $Event.MessageData.Enqueue($EventArgs.Result)
    } | Out-Null

    $engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
    [Console]::WriteLine('READY')
    [Console]::WriteLine("CULTURE $($culture.Name)")
    [Console]::Out.Flush()

    $readTask = [Console]::In.ReadLineAsync()

    while ($true) {
        if ($readTask.IsCompleted) {
            $ctl = $readTask.Result
            if ($null -eq $ctl) { break }
            $ctl = $ctl.Trim().ToUpperInvariant()
            if ($ctl -eq 'QUIT') { break }
            elseif ($ctl -eq 'PAUSE') { Set-ListenerMode 'paused' }
            elseif ($ctl -eq 'RESUME' -or $ctl -eq 'COMMAND') { Set-ListenerMode 'command' }
            elseif ($ctl -eq 'DICTATE') { Set-ListenerMode 'dictate' }
            $readTask = [Console]::In.ReadLineAsync()
        }

        $r = $null
        if ($pendingResults.TryDequeue([ref]$r) -and $null -ne $r) {
            if ($script:mode -eq 'paused') {
                if ($r.Grammar.Name -eq 'barge_in' -and $r.Confidence -ge 0.60) {
                    [Console]::WriteLine('HEARD stop')
                    [Console]::Out.Flush()
                }
                continue
            }

            if ($script:mode -eq 'dictate') {
                $txt = $r.Text.Trim()
                if (-not $txt) { continue }
                if ($r.Grammar.Name -eq 'barge_in' -and $r.Confidence -ge 0.65) {
                    Set-ListenerMode 'command'
                    [Console]::WriteLine('HEARD stop')
                    [Console]::Out.Flush()
                    continue
                }
                if ($r.Confidence -ge $DictateThreshold) {
                    [Console]::WriteLine("TEXT $txt")
                    [Console]::Out.Flush()
                }
                continue
            }

            $parsed = Strip-WakePrefix $r.Text
            $isStop = $parsed.Body -and $stopPhrases.Contains($parsed.Body)
            $needed = if ($parsed.HasPrefix -or $isStop) { $WakeThreshold } else { $DirectThreshold }

            if ($r.Confidence -ge $needed) {
                if ($parsed.Body -and $canonicalMap.ContainsKey($parsed.Body)) {
                    $canon = $canonicalMap[$parsed.Body]
                    if ($parsed.HasPrefix) {
                        [Console]::WriteLine("HEARD $($parsed.Prefix) $canon")
                    } else {
                        [Console]::WriteLine("HEARD $canon")
                    }
                } else {
                    [Console]::WriteLine("HEARD $($r.Text)")
                }
                [Console]::Out.Flush()
            } elseif ($r.Confidence -ge $UnsureThreshold) {
                [Console]::WriteLine("UNSURE $($r.Text)")
                [Console]::Out.Flush()
            }
        } else {
            Start-Sleep -Milliseconds 25
        }
    }
} finally {
    try { $engine.RecognizeAsyncCancel() } catch {}
    $engine.Dispose()
}
