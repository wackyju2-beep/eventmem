#Requires -Version 5.1
<#
    eventmem - single-machine installer for Windows.

    Default install:
      1. make a virtualenv under <home>\eventmem\venv and install core (+ the vector arm)
      2. write daemon.cmd and start a detached daemon on 127.0.0.1:9123 (idle timeout 600s)
      3. preserve any existing autostart registration (do not create boot autostart by default)
      4. run tools\selfcheck.py and print what works and what does not

    -Autostart registers login autostart (scheduled task, or Startup shortcut when not elevated)
      and runs the daemon persistently (--idle-timeout 0).
    -NoAutostart removes installer-owned autostart registrations (keeping data) and runs
      detached with --idle-timeout 600.
    -Uninstall stops the owned daemon and removes installer-owned registrations; data is kept.
    -RequireToken generates <home>\eventmem\daemon.token if missing and makes the daemon require it.
    -RotateToken replaces <home>\eventmem\daemon.token with a new random token and requires it.
    The DSH bundle is installed from the app: Plugins -> Add plugin -> <repo>\adapters\dsh.
#>
[CmdletBinding()]
param(
    [string]$RepoRoot = '',
    [string]$HomeDir = '',
    [int]$Port = 9123,
    [switch]$NoVector,
    [switch]$Autostart,
    [switch]$NoAutostart,
    [switch]$NoPythonInstall,
    [switch]$RequireToken,
    [switch]$RotateToken,
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$TaskName = 'eventmem-daemon'
$DefaultIdleTimeout = 600
$RunningFromFile = [bool]$MyInvocation.MyCommand.Path

if (-not $HomeDir) {
    if ($env:HERMES_HOME) { $HomeDir = $env:HERMES_HOME }
    else { $HomeDir = Join-Path $env:USERPROFILE '.hermes' }
}

$DataDir = Join-Path $HomeDir 'eventmem'
$DbPath = Join-Path $DataDir 'events.db'
$Venv = Join-Path $DataDir 'venv'
$PyExe = Join-Path $Venv 'Scripts\python.exe'
$PywExe = Join-Path $Venv 'Scripts\pythonw.exe'
$CmdPath = Join-Path $DataDir 'daemon.cmd'
$LauncherPywPath = Join-Path $DataDir 'daemon-launch.pyw'
$LogPath = Join-Path $DataDir 'daemon.log'
$TokenPath = Join-Path $DataDir 'daemon.token'
$Url = "http://127.0.0.1:$Port"

function Write-Step([string]$Message) { Write-Host "==> $Message" -ForegroundColor Cyan }
function Write-Ok([string]$Message) { Write-Host "    $Message" -ForegroundColor Green }
function Write-Warn([string]$Message) { Write-Host "    warning: $Message" -ForegroundColor Yellow }
function Write-Bad([string]$Message) { Write-Host "    $Message" -ForegroundColor Red }

function Exit-Installer([int]$Code, [string]$ErrorMessage = '') {
    if ($ErrorMessage) { Write-Bad $ErrorMessage }
    if ($RunningFromFile) { exit $Code }
    if ($Code -ne 0) {
        $msg = if ($ErrorMessage) { $ErrorMessage } else { "eventmem installer failed with exit code $Code" }
        throw $msg
    }
}

if ($Autostart -and $NoAutostart) {
    Exit-Installer 2 '-Autostart and -NoAutostart cannot be used together'
    return
}

function Normalize-FullPath([string]$Path) {
    if (-not $Path) { return '' }
    $trimmed = $Path.Trim().Trim('"')
    if (-not $trimmed) { return '' }
    try {
        return ([IO.Path]::GetFullPath($trimmed)).TrimEnd('\', '/')
    } catch {
        return $trimmed.TrimEnd('\', '/')
    }
}

function Test-SamePath([string]$A, [string]$B) {
    $na = Normalize-FullPath $A
    $nb = Normalize-FullPath $B
    if (-not $na -or -not $nb) { return $false }
    return ($na -ieq $nb)
}

function Find-BasePython {
    $tries = @(
        @{ Exe = 'py'; Args = @('-3.12') },
        @{ Exe = 'py'; Args = @('-3.11') },
        @{ Exe = 'py'; Args = @('-3') },
        @{ Exe = 'python'; Args = @() }
    )
    $code = "import sys; print('%d.%d' % sys.version_info[:2]); print(sys.executable)"
    foreach ($try in $tries) {
        if (-not (Get-Command $try.Exe -ErrorAction SilentlyContinue)) { continue }
        $argv = @($try.Args) + @('-c', $code)
        try { $out = @(& $try.Exe @argv 2>$null) } catch { continue }
        if ($LASTEXITCODE -ne 0 -or $out.Count -lt 2) { continue }
        $version = $null
        try { $version = [version]$out[0].Trim() } catch { continue }
        if ($version -lt [version]'3.11') { continue }
        $exe = $out[1].Trim()
        if ($exe -and (Test-Path $exe)) { return [pscustomobject]@{ Path = $exe; Version = $version } }
    }
    return $null
}

function Install-Python {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { return $false }
    Write-Step 'Python 3.12 not found; installing it with winget (a few minutes)'
    return ((Invoke-Native 'winget' @('install', '--id', 'Python.Python.3.12', '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements')) -eq 0)
}

function Get-Health {
    $headers = @{}
    if ($script:Token) { $headers['Authorization'] = "Bearer $($script:Token)" }
    try { return Invoke-RestMethod -Uri "$Url/api/health" -Headers $headers -TimeoutSec 2 -ErrorAction Stop } catch { return $null }
}

function Send-DaemonShutdown {
    $headers = @{}
    if ($script:Token) { $headers['Authorization'] = "Bearer $($script:Token)" }
    try {
        Invoke-RestMethod -Method Post -Uri "$Url/api/shutdown" -Headers $headers -TimeoutSec 3 -ErrorAction Stop | Out-Null
        return $true
    } catch {
        return $false
    }
}

# Native tools report failures on stderr, which $ErrorActionPreference='Stop' would turn into
# a terminating error before we can read $LASTEXITCODE. Run them quietly and decide ourselves.
function Invoke-Native([string]$Exe, [string[]]$Arguments, [switch]$Silent) {
    $old = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        if ($Silent) { & $Exe @Arguments *> $null }
        else { & $Exe @Arguments 2>&1 | Out-Host }
    } finally {
        $ErrorActionPreference = $old
    }
    return $LASTEXITCODE
}

function Get-OwnDaemonPids {
    $normDb = Normalize-FullPath $DbPath
    $normData = Normalize-FullPath $DataDir
    $procs = Get-CimInstance Win32_Process -Filter "Name='python.exe' OR Name='pythonw.exe' OR Name='eventmem-daemon.exe'" -ErrorAction SilentlyContinue
    foreach ($proc in $procs) {
        $cmd = [string]$proc.CommandLine
        if (-not $cmd) { continue }
        # Never mistake eventmem-worker or SSH tunnel processes for the daemon.
        if ($cmd -match '(?i)(eventmem-worker|eventmem_core\.worker|run\.py["\s]+worker\b)') { continue }
        $isDaemon = ($cmd -match '(?i)eventmem-daemon') -or
                    ($cmd -match '(?i)eventmem_core\.daemon') -or
                    (($cmd -match '(?i)run\.py') -and ($cmd -match '(?i)\bdaemon\b'))
        if (-not $isDaemon) { continue }
        $matchesDb = ($normDb -and ($cmd.IndexOf($normDb, [StringComparison]::OrdinalIgnoreCase) -ge 0)) -or
                     ($DbPath -and ($cmd.IndexOf($DbPath, [StringComparison]::OrdinalIgnoreCase) -ge 0))
        $matchesData = ($normData -and ($cmd.IndexOf($normData, [StringComparison]::OrdinalIgnoreCase) -ge 0)) -or
                       ($DataDir -and ($cmd.IndexOf($DataDir, [StringComparison]::OrdinalIgnoreCase) -ge 0))
        if ($matchesDb -or $matchesData) {
            $proc.ProcessId
        }
    }
}

function Wait-PidExit([int[]]$Pids, [int]$TimeoutSeconds = 10) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        $alive = $false
        foreach ($pidValue in $Pids) {
            if (Get-Process -Id $pidValue -ErrorAction SilentlyContinue) {
                $alive = $true
                break
            }
        }
        if (-not $alive) { return $true }
        Start-Sleep -Milliseconds 250
    }
    return $false
}

function Stop-OwnedDaemons([int[]]$Pids, [bool]$TryHttpShutdown = $false) {
    $unique = @($Pids | Where-Object { $_ -gt 0 } | Select-Object -Unique)
    if ($unique.Count -eq 0) { return $true }
    if ($TryHttpShutdown) {
        if (Send-DaemonShutdown) {
            if (Wait-PidExit $unique 10) { return $true }
        }
    }
    foreach ($pidValue in $unique) {
        if (Get-Process -Id $pidValue -ErrorAction SilentlyContinue) {
            Stop-Process -Id $pidValue -Force -ErrorAction SilentlyContinue
        }
    }
    if (-not (Wait-PidExit $unique 5)) {
        Write-Warn "owned daemon process ($($unique -join ', ')) did not exit cleanly"
        return $false
    }
    return $true
}

function Get-ScheduledTaskInfo([string]$Name) {
    $old = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $rawLines = @()
    $rc = 0
    try {
        $rawLines = @(& schtasks /query /tn $Name /xml 2>&1)
        $rc = $LASTEXITCODE
    } catch {
        $rc = 1
    } finally {
        $ErrorActionPreference = $old
    }

    if ($rc -ne 0 -or $rawLines.Count -eq 0) {
        $joinedErr = ($rawLines -join "`n")
        if ($joinedErr -match '(?i)access is denied') {
            return [pscustomobject]@{ Exists = $true; Owned = $false; Detail = 'access denied' }
        }
        return [pscustomobject]@{ Exists = $false; Owned = $false; Detail = '' }
    }

    $text = ($rawLines -join "`n").Trim()
    if (-not $text -or ($text -notmatch '<Task[\s>]')) {
        return [pscustomobject]@{ Exists = $false; Owned = $false; Detail = '' }
    }

    $owned = $false
    try {
        $xml = [xml]$text
        $execNodes = @($xml.Task.Actions.Exec)
        foreach ($node in $execNodes) {
            if (-not $node) { continue }
            $cmd = [string]$node.Command
            $args = [string]$node.Arguments
            if ((Test-SamePath $cmd $CmdPath) -or (Test-SamePath $cmd $LauncherPywPath)) {
                $owned = $true
                break
            }
            $normCmd = Normalize-FullPath $CmdPath
            $normPyw = Normalize-FullPath $LauncherPywPath
            if ($args -and (
                ($normCmd -and ($args.IndexOf($normCmd, [StringComparison]::OrdinalIgnoreCase) -ge 0)) -or
                ($CmdPath -and ($args.IndexOf($CmdPath, [StringComparison]::OrdinalIgnoreCase) -ge 0)) -or
                ($normPyw -and ($args.IndexOf($normPyw, [StringComparison]::OrdinalIgnoreCase) -ge 0)) -or
                ($LauncherPywPath -and ($args.IndexOf($LauncherPywPath, [StringComparison]::OrdinalIgnoreCase) -ge 0))
            )) {
                $owned = $true
                break
            }
        }
    } catch {
        $owned = $false
    }
    return [pscustomobject]@{ Exists = $true; Owned = $owned; Detail = $text }
}

function Get-StartupDir {
    if ($env:EVENTMEM_STARTUP_DIR) { return $env:EVENTMEM_STARTUP_DIR }
    return [Environment]::GetFolderPath('Startup')
}

function Get-StartupShortcutState {
    $startupDir = Get-StartupDir
    $lnk = ''
    if ($startupDir) {
        $lnk = Join-Path $startupDir 'eventmem-daemon.lnk'
    }
    $daemonLnkExists = $false
    $daemonLnkOwned = $false

    if ($lnk -and (Test-Path $lnk)) {
        $daemonLnkExists = $true
        $shell = $null
        try {
            $shell = New-Object -ComObject WScript.Shell
            $sc = $shell.CreateShortcut($lnk)
            $target = [string]$sc.TargetPath
            $args = [string]$sc.Arguments
            $normCmd = Normalize-FullPath $CmdPath
            $normPyw = Normalize-FullPath $LauncherPywPath
            if ((Test-SamePath $target $CmdPath) -or
                (Test-SamePath $target $LauncherPywPath) -or
                ($args -and $normCmd -and ($args.IndexOf($normCmd, [StringComparison]::OrdinalIgnoreCase) -ge 0)) -or
                ($args -and $CmdPath -and ($args.IndexOf($CmdPath, [StringComparison]::OrdinalIgnoreCase) -ge 0)) -or
                ($args -and $normPyw -and ($args.IndexOf($normPyw, [StringComparison]::OrdinalIgnoreCase) -ge 0)) -or
                ($args -and $LauncherPywPath -and ($args.IndexOf($LauncherPywPath, [StringComparison]::OrdinalIgnoreCase) -ge 0))) {
                $daemonLnkOwned = $true
            }
        } catch {
            $daemonLnkOwned = $false
        } finally {
            if ($shell) {
                try { [Runtime.InteropServices.Marshal]::ReleaseComObject($shell) | Out-Null } catch {}
            }
        }
    }

    return [pscustomobject]@{
        StartupDir = $startupDir
        LnkPath = $lnk
        Exists = $daemonLnkExists
        Owned = $daemonLnkOwned
    }
}

function Remove-OwnedAutostartRegistrations {
    $warned = $false
    $removedAny = $false

    $taskInfo = Get-ScheduledTaskInfo $TaskName
    if ($taskInfo.Exists) {
        if ($taskInfo.Owned) {
            $delRc = Invoke-Native 'schtasks' @('/delete', '/tn', $TaskName, '/f') -Silent
            $after = Get-ScheduledTaskInfo $TaskName
            if ($delRc -ne 0 -or $after.Exists) {
                Write-Warn "could not remove scheduled task '$TaskName'"
                $warned = $true
            } else {
                Write-Ok "removed scheduled task '$TaskName'"
                $removedAny = $true
            }
        } else {
            Write-Warn "custom scheduled task '$TaskName' exists; leaving untouched"
            $warned = $true
        }
    }

    $lnkState = Get-StartupShortcutState
    if ($lnkState.Exists) {
        if ($lnkState.Owned) {
            try {
                Remove-Item $lnkState.LnkPath -Force -ErrorAction Stop
                Write-Ok "removed startup shortcut $($lnkState.LnkPath)"
                $removedAny = $true
            } catch {
                Write-Warn "could not remove startup shortcut $($lnkState.LnkPath): $_"
                $warned = $true
            }
        } else {
            Write-Warn "custom startup shortcut $($lnkState.LnkPath) exists; leaving untouched"
            $warned = $true
        }
    }

    if (-not $removedAny -and -not $warned) {
        Write-Ok 'no installer-owned autostart registration found'
    }
    if ((-not $warned) -and (Test-Path $LauncherPywPath)) {
        Remove-Item $LauncherPywPath -Force -ErrorAction SilentlyContinue
    }
}

function Write-LauncherPyw {
    $lines = @(
        'import os, subprocess, sys',
        'cmd = os.path.join(os.path.dirname(os.path.abspath(__file__)), "daemon.cmd")',
        'subprocess.Popen(["cmd.exe", "/d", "/c", "call", cmd, *sys.argv[1:]], creationflags=0x08000000)'
    )
    [IO.File]::WriteAllText($LauncherPywPath, (($lines -join "`r`n") + "`r`n"), [Text.Encoding]::ASCII)
}

function Start-DetachedDaemon([int]$IdleTimeoutSeconds) {
    $argStr = '/d /c call "' + $CmdPath + '" --host 127.0.0.1 --port ' + $Port + ' --idle-timeout ' + $IdleTimeoutSeconds
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $env:ComSpec
    $psi.Arguments = $argStr
    $psi.WorkingDirectory = $DataDir
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
    $proc = [Diagnostics.Process]::Start($psi)
    if ($proc) { $proc.Dispose() }
}

function Test-EventmemRepo([string]$Path) {
    return (
        $Path -and
        (Test-Path (Join-Path $Path 'core\pyproject.toml')) -and
        (Test-Path (Join-Path $Path 'adapters\hermes\eventmem'))
    )
}

if ($Uninstall) {
    Write-Host ''
    Write-Host 'eventmem on one machine' -ForegroundColor Cyan
    Write-Host "  home: $HomeDir"
    Write-Host ''
    if (Test-Path $TokenPath) {
        try { $script:Token = ([IO.File]::ReadAllText($TokenPath)).Trim() } catch { $script:Token = '' }
    }
    Remove-OwnedAutostartRegistrations

    $ownPids = @(Get-OwnDaemonPids)
    $tryHttp = $false
    $health = Get-Health
    if ($health -and $health.db -and (Test-SamePath ([string]$health.db) $DbPath) -and $health.pid) {
        if ($ownPids -contains ([int]$health.pid)) {
            $tryHttp = $true
        }
    }
    if ($ownPids.Count -gt 0) {
        if (Stop-OwnedDaemons $ownPids $tryHttp) {
            Write-Ok "stopped daemon (pid $($ownPids -join ', '))"
        }
    } elseif ($health) {
        Write-Warn "service on $Url is not proven owned by $DbPath; leaving untouched"
    }

    if (Test-Path $CmdPath) {
        try {
            Remove-Item $CmdPath -Force -ErrorAction Stop
            Write-Ok "removed $CmdPath"
        } catch {
            Write-Warn "could not remove ${CmdPath}: $_"
        }
    }
    if (Test-Path $LauncherPywPath) {
        try {
            Remove-Item $LauncherPywPath -Force -ErrorAction Stop
        } catch {
            Write-Warn "could not remove ${LauncherPywPath}: $_"
        }
    }
    Write-Ok "registrations removed; data kept in $DataDir"
    Exit-Installer 0
    return
}

$explicitRepoRoot = $PSBoundParameters.ContainsKey('RepoRoot') -and [bool]$RepoRoot
if (-not $explicitRepoRoot) {
    $scriptDir = ''
    if ($MyInvocation.MyCommand.Path) {
        $scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
    }
    if (Test-EventmemRepo $scriptDir) {
        $RepoRoot = $scriptDir
    } elseif (Test-EventmemRepo (Get-Location).Path) {
        $RepoRoot = (Get-Location).Path
    } else {
        $AppDir = if ($env:EVENTMEM_APP_DIR) { $env:EVENTMEM_APP_DIR } else { Join-Path $env:USERPROFILE '.hermes\eventmem\app' }
        $RepoUrl = if ($env:EVENTMEM_REPO_URL) { $env:EVENTMEM_REPO_URL } else { 'https://github.com/wackyju2-beep/eventmem.git' }
        if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
            Exit-Installer 1 "git is required to clone or update eventmem into $AppDir"
        }
        if (Test-Path $AppDir) {
            $insideGit = (Test-Path (Join-Path $AppDir '.git')) -and (Invoke-Native 'git' @('-C', $AppDir, 'rev-parse', '--is-inside-work-tree') -Silent) -eq 0
            if ($insideGit) {
                $oldEap = $ErrorActionPreference
                $ErrorActionPreference = 'Continue'
                try { $dirty = @(& git -C $AppDir status --porcelain 2>$null) } finally { $ErrorActionPreference = $oldEap }
                if ($LASTEXITCODE -ne 0 -or $dirty.Count -gt 0) {
                    Write-Warn "dirty checkout in $AppDir; skipping git update to preserve local changes"
                } else {
                    Write-Step "updating $AppDir (fast-forward)"
                    if ((Invoke-Native 'git' @('-C', $AppDir, 'pull', '--ff-only')) -ne 0) {
                        Exit-Installer 1 "could not fast-forward $AppDir; resolve local git state and retry"
                    }
                }
            } elseif ((Test-Path $AppDir -PathType Container) -and (@(Get-ChildItem -Force $AppDir).Count -eq 0)) {
                Write-Step "cloning eventmem into $AppDir"
                if ((Invoke-Native 'git' @('clone', $RepoUrl, $AppDir)) -ne 0) {
                    Exit-Installer 1 "git clone failed for $RepoUrl"
                }
            } else {
                Exit-Installer 1 "$AppDir already exists and is not a git checkout; refusing to overwrite"
            }
        } else {
            Write-Step "cloning eventmem into $AppDir"
            $appParent = Split-Path -Parent $AppDir
            if ($appParent -and -not (Test-Path $appParent)) { New-Item -ItemType Directory -Force -Path $appParent | Out-Null }
            if ((Invoke-Native 'git' @('clone', $RepoUrl, $AppDir)) -ne 0) {
                Exit-Installer 1 "git clone failed for $RepoUrl"
            }
        }

        $targetInstaller = Join-Path $AppDir 'install.ps1'
        if (-not (Test-EventmemRepo $AppDir) -or -not (Test-Path $targetInstaller)) {
            Exit-Installer 1 "cloned checkout does not contain eventmem installer: $AppDir"
        }

        # Continue in the already-running script: irm | iex does not require running a .ps1
        # file under the host's execution policy, nor changing that policy.
        $RepoRoot = $AppDir
    }
}

if (-not (Test-Path -LiteralPath $RepoRoot)) {
    Exit-Installer 1 "repository path not found: $RepoRoot"
}
$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).Path

# A token file from an earlier run is kept: once the daemon requires a token, dropping it
# would silently reopen every management route on the next login, and rotating it without
# -RotateToken would break already-configured clients.
$UseToken = (-not $Uninstall) -and ($RequireToken -or $RotateToken -or (Test-Path $TokenPath))
$script:Token = ''
if ($UseToken) {
    if (-not (Test-Path $DataDir)) { New-Item -ItemType Directory -Force -Path $DataDir | Out-Null }
    if ($RotateToken -or -not (Test-Path $TokenPath)) {
        $bytes = New-Object byte[] 32
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
        $token = -join ($bytes | ForEach-Object { $_.ToString('x2') })
        [IO.File]::WriteAllText($TokenPath, $token, [Text.Encoding]::ASCII)
        if ($RotateToken) {
            Write-Host "    rotated API token at $TokenPath" -ForegroundColor Green
        } else {
            Write-Host "    generated API token at $TokenPath" -ForegroundColor Green
        }
    }
    $script:Token = ([IO.File]::ReadAllText($TokenPath)).Trim()
}

Write-Host ''
Write-Host 'eventmem on one machine' -ForegroundColor Cyan
Write-Host "  repo: $RepoRoot"
Write-Host "  home: $HomeDir"
Write-Host ''

if (-not (Test-Path (Join-Path $RepoRoot 'core\pyproject.toml'))) {
    Exit-Installer 1 "this does not look like the eventmem repository: $RepoRoot"
}

$base = Find-BasePython
if (-not $base) {
    if ($NoPythonInstall) {
        Exit-Installer 1 'Python 3.11+ is required: https://www.python.org/downloads/windows/'
    }
    if (-not (Install-Python)) {
        Exit-Installer 1 'could not install Python automatically; install it from https://www.python.org/downloads/windows/'
    }
    $base = Find-BasePython
}
if (-not $base) {
    Exit-Installer 1 'Python is installed but not visible yet; open a new terminal and run the installer again'
}
Write-Ok "python $($base.Version)  $($base.Path)"

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

if (-not (Test-Path $PyExe)) {
    Write-Step "creating the virtualenv (first run): $Venv"
    $code = Invoke-Native $base.Path @('-m', 'venv', $Venv)
    if ($code -ne 0 -or -not (Test-Path $PyExe)) {
        Exit-Installer 1 'could not create the virtualenv'
    }
}

Write-Step 'installing eventmem-core (the first run downloads packages)'
$spec = Join-Path $RepoRoot 'core'
if (-not $NoVector) { $spec = $spec + '[vector]' }
$code = Invoke-Native $PyExe @('-m', 'pip', 'install', '--disable-pip-version-check', '--quiet', '-e', $spec)
if ($code -ne 0) {
    Exit-Installer 1 'pip install failed; check the network/proxy and run this script again'
}
$code = Invoke-Native $PyExe @('-m', 'pip', 'install', '--disable-pip-version-check', '--quiet', 'pyyaml')
if ($code -ne 0) {
    Exit-Installer 1 'could not install PyYAML'
}
Write-Ok 'eventmem-core installed'

$runPy = Join-Path $RepoRoot 'adapters\hermes\run.py'
$launcherPy = $PyExe
if ($PywExe -and (Test-Path $PywExe)) { $launcherPy = $PywExe }
$tokenArg = ''
if ($UseToken) {
    $tokenArg = ' --token-file "' + $TokenPath + '"'
}
$cmdLines = @(
    '@echo off',
    'chcp 65001 >nul',
    'rem eventmem daemon - generated by install.ps1, re-run the installer to regenerate',
    'setlocal',
    "set `"HERMES_HOME=$HomeDir`"",
    'set "PYTHONIOENCODING=utf-8"'
)
# The recall block is rendered by the daemon; match the Windows display language.
if ([Globalization.CultureInfo]::CurrentCulture.TwoLetterISOLanguageName -eq 'zh') {
    $cmdLines += 'set "EVENTMEM_LANG=zh"'
}
$cmdLines += @(
    'set "_HAS_HOST=0"',
    'set "_HAS_PORT=0"',
    'set "_HAS_IDLE=0"',
    ':scan_args',
    'if "%~1"=="" goto scan_done',
    'set "_ARG=%~1"',
    'if /i "%_ARG%"=="--host" set "_HAS_HOST=1"',
    'if /i "%_ARG:~0,7%"=="--host=" set "_HAS_HOST=1"',
    'if /i "%_ARG%"=="--port" set "_HAS_PORT=1"',
    'if /i "%_ARG:~0,7%"=="--port=" set "_HAS_PORT=1"',
    'if /i "%_ARG%"=="--idle-timeout" set "_HAS_IDLE=1"',
    'if /i "%_ARG:~0,15%"=="--idle-timeout=" set "_HAS_IDLE=1"',
    'shift',
    'goto scan_args',
    ':scan_done',
    'set "_DEF_ARGS="',
    'if "%_HAS_HOST%"=="0" set "_DEF_ARGS=%_DEF_ARGS% --host 127.0.0.1"',
    "if `"%_HAS_PORT%`"==`"0`" set `"_DEF_ARGS=%_DEF_ARGS% --port $Port`"",
    'if "%_HAS_IDLE%"=="0" set "_DEF_ARGS=%_DEF_ARGS% --idle-timeout 0"'
)
$runLine = '"' + $launcherPy + '" "' + $runPy + '" daemon --db "' + $DbPath + '"%_DEF_ARGS%' + $tokenArg + ' %* >> "' + $LogPath + '" 2>&1'
$cmdLines += $runLine

# Write UTF-8 without BOM and switch cmd.exe to CP65001 so Unicode profile paths never corrupt.
$utf8NoBom = [Text.UTF8Encoding]::new($false)
$cmdBytes = $utf8NoBom.GetBytes((($cmdLines -join "`r`n") + "`r`n"))
$cmdStale = $true
if (Test-Path $CmdPath) {
    $current = [IO.File]::ReadAllBytes($CmdPath)
    $cmdStale = ($current.Length -ne $cmdBytes.Length)
    if (-not $cmdStale) {
        for ($i = 0; $i -lt $cmdBytes.Length; $i++) {
            if ($current[$i] -ne $cmdBytes[$i]) { $cmdStale = $true; break }
        }
    }
}

# Verify ownership of any listener on $Url before touching processes or daemon.cmd.
$ownPids = @(Get-OwnDaemonPids)
$health = Get-Health
$ownedListener = $false
if ($health) {
    if ($health.status -ne 'ok' -or ($health.service -and $health.service -ne 'eventmem-daemon')) {
        Exit-Installer 1 "another service is already listening on $Url"
    }
    $runningDb = [string]$health.db
    if (-not $runningDb) {
        Exit-Installer 1 "another eventmem daemon (or authenticated tunnel) answers on $Url; ownership cannot be verified"
    }
    if (-not (Test-SamePath $runningDb $DbPath)) {
        Write-Warn "another eventmem daemon or tunnel already answers on $Url"
        Write-Warn "  its db: $runningDb"
        Write-Warn "  ours:   $DbPath"
        Exit-Installer 1 'nothing changed; stop that daemon/tunnel or choose another -Port'
    }
    $healthPid = 0
    if ($health.pid) { $healthPid = [int]$health.pid }
    if ($healthPid -le 0 -or ($ownPids -notcontains $healthPid)) {
        Exit-Installer 1 "process answering on $Url could not be proven as a local owned eventmem daemon (e.g. SSH tunnel or external process); refusing to displace"
    }
    $ownedListener = $true
} elseif ($ownPids.Count -gt 0) {
    Write-Ok "found owned daemon for $DbPath (pid $($ownPids -join ', '))"
}

if ($NoAutostart) {
    Write-Step 'removing installer-owned autostart registrations'
    Remove-OwnedAutostartRegistrations
}

$existingTask = Get-ScheduledTaskInfo $TaskName
$existingLnk = Get-StartupShortcutState
$hasExistingRegistration = $existingTask.Exists -or $existingLnk.Exists

$effectiveIdleTimeout = $DefaultIdleTimeout
if ($Autostart) {
    $effectiveIdleTimeout = 0
} elseif (-not $NoAutostart -and $hasExistingRegistration) {
    $effectiveIdleTimeout = 0
    Write-Step 'preserving existing autostart registration'
    if ($existingTask.Exists) { Write-Ok "preserved scheduled task '$TaskName'" }
    if ($existingLnk.Exists) { Write-Ok "preserved startup shortcut $($existingLnk.LnkPath)" }
}

$needRestart = $false
if ($ownedListener -or $ownPids.Count -gt 0) {
    $needRestart = $true
}

if ($needRestart) {
    Write-Step "stopping owned daemon before restart (pid $($ownPids -join ', '))"
    if (-not (Stop-OwnedDaemons $ownPids $ownedListener)) {
        Exit-Installer 1 'could not stop owned daemon cleanly; refusing to overwrite running launcher'
    }
    $health = $null
}

if ($cmdStale -or -not (Test-Path $CmdPath)) {
    [IO.File]::WriteAllBytes($CmdPath, $cmdBytes)
    Write-Ok "generated launcher: $CmdPath"
}

if (-not $health) {
    Write-Step "starting detached daemon on $Url (--idle-timeout $effectiveIdleTimeout)"
    Start-DetachedDaemon $effectiveIdleTimeout
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 1
        $health = Get-Health
        if ($health) { break }
    }
    if (-not $health) {
        Write-Bad "the daemon did not answer within 30 s; last lines of $LogPath"
        if (Test-Path $LogPath) { Get-Content $LogPath -Tail 15 | ForEach-Object { Write-Host "    $_" } }
        Exit-Installer 1
    }
    Write-Ok "daemon up (schema $($health.schema)) on $Url"
}

if ($Autostart) {
    $taskNow = Get-ScheduledTaskInfo $TaskName
    $lnkNow = Get-StartupShortcutState
    if ($taskNow.Exists -and (-not $taskNow.Owned)) {
        Write-Warn "custom scheduled task '$TaskName' exists; not overwriting custom registration"
    } elseif ($taskNow.Exists) {
        Write-Ok "preserved existing scheduled task '$TaskName' (it runs $CmdPath, which defaults to --idle-timeout 0)"
    } elseif ($lnkNow.Exists -and $lnkNow.Owned) {
        Write-Ok "preserved existing startup shortcut $($lnkNow.LnkPath) (it runs the installer launcher, which defaults to --idle-timeout 0)"
    } else {
        $useHiddenPyw = $PywExe -and (Test-Path $PywExe)
        if ($useHiddenPyw) { Write-LauncherPyw }
        $created = 1
        $schtasksMocked = Test-Path Function:\schtasks
        if ((-not $schtasksMocked) -and (Get-Command Register-ScheduledTask -ErrorAction SilentlyContinue)) {
            try {
                if ($useHiddenPyw) {
                    $action = New-ScheduledTaskAction -Execute $PywExe -Argument ('"' + $LauncherPywPath + '" --idle-timeout 0') -WorkingDirectory $DataDir
                } else {
                    $action = New-ScheduledTaskAction -Execute $CmdPath -WorkingDirectory $DataDir
                }
                $userId = $env:USERNAME
                if ($env:USERDOMAIN) { $userId = "$($env:USERDOMAIN)\$($env:USERNAME)" }
                $trigger = New-ScheduledTaskTrigger -AtLogOn -User $userId
                $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
                Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Force -ErrorAction Stop | Out-Null
                $created = 0
            } catch {
                $created = 1
            }
        }
        if ($created -ne 0) {
            if ($useHiddenPyw) {
                $tr = '\"' + $PywExe + '\" \"' + $LauncherPywPath + '\" --idle-timeout 0'
            } else {
                $tr = '\"' + $CmdPath + '\"'
            }
            $created = Invoke-Native 'schtasks' @('/create', '/tn', $TaskName, '/tr', $tr, '/sc', 'onlogon', '/f') -Silent
        }
        if ($created -eq 0) {
            Write-Ok "autostart: scheduled task '$TaskName' (on logon)"
        } else {
            if ($lnkNow.Exists -and (-not $lnkNow.Owned)) {
                Write-Warn "scheduled task failed and custom shortcut $($lnkNow.LnkPath) exists; autostart could not be applied"
            } elseif (-not $lnkNow.LnkPath) {
                Write-Warn 'scheduled task failed and Startup folder is unavailable; autostart could not be applied'
            } else {
                $shell = $null
                $shortcut = $null
                try {
                    $shell = New-Object -ComObject WScript.Shell
                    $shortcut = $shell.CreateShortcut($lnkNow.LnkPath)
                    if ($useHiddenPyw) {
                        $shortcut.TargetPath = $PywExe
                        $shortcut.Arguments = '"' + $LauncherPywPath + '" --idle-timeout 0'
                    } else {
                        $shortcut.TargetPath = $CmdPath
                        $shortcut.Arguments = ''
                    }
                    $shortcut.WorkingDirectory = $DataDir
                    $shortcut.WindowStyle = 7
                    $shortcut.Description = 'eventmem daemon'
                    $shortcut.Save()
                    Write-Ok "autostart: $($lnkNow.LnkPath) (scheduled tasks need admin, so the Startup folder is used)"
                } catch {
                    Write-Warn "failed to register autostart shortcut $($lnkNow.LnkPath): $_"
                } finally {
                    if ($null -ne $shortcut) {
                        [void][Runtime.InteropServices.Marshal]::ReleaseComObject($shortcut)
                    }
                    if ($null -ne $shell) {
                        [void][Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
                    }
                }
            }
        }
    }
}

$env:HERMES_HOME = $HomeDir
$selfcheck = Join-Path $RepoRoot 'tools\selfcheck.py'
if (Test-Path $selfcheck) {
    Write-Step 'self-check'
    if ($UseToken) {
        & $PyExe $selfcheck --url $Url --db $DbPath --token-file $TokenPath
    } else {
        & $PyExe $selfcheck --url $Url --db $DbPath
    }
    if ($LASTEXITCODE -ne 0) { Exit-Installer 1 "self-check failed for $Url" }
}

Write-Host ''
Write-Host "Service URL: $Url" -ForegroundColor Green
Write-Host ''
Write-Host 'Next steps' -ForegroundColor Cyan
Write-Host "  1. Open $Url in your browser, or connect from DSH."
Write-Host "     In DSH: Plugins -> Add plugin, choose $(Join-Path $RepoRoot 'adapters\dsh')"
if ($UseToken) {
    Write-Host "     then open the plugin's Setup page and set tokenFile to $TokenPath" -ForegroundColor Yellow
} else {
    Write-Host "     (if you later enable -RequireToken, set tokenFile to $TokenPath)"
}
Write-Host '  2. Model setup (recommended or custom):'
Write-Host "     - Recommended bundle: `"lev`" (ggml-org/lev-GGUF, Q4_K_M ~3.03 GB) + Qwen3-Embedding-0.6B ONNX (~0.63 GB)"
Write-Host "       Open $Url -> Models, or run:"
Write-Host "         `"$PyExe`" `"$runPy`" models recommended"
Write-Host '     - Custom model / backend:'
Write-Host "       Open $Url -> Backends to configure a custom GGUF, local, or remote endpoint, or run:"
Write-Host "         `"$PyExe`" `"$runPy`" models install <name> --repo <hf-repo> --quant <quant>"
Write-Host "  3. Semantic recall needs the ONNX encoder in $DataDir\models; without it recall uses FTS5 only"
Write-Host "  launcher: $CmdPath (idle-timeout: ${effectiveIdleTimeout}s)"
Write-Host "  log: $LogPath"
Write-Host ''
Write-Host 'Done.' -ForegroundColor Green
