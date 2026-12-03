# DAD installer / updater for Windows (x64). Per-user, no admin rights needed
# (except the one-time WebView2 runtime install on machines that lack it).
#
#   irm https://github.com/bigbatmanorg/DAD-docker-agent-desktop/releases/latest/download/install.ps1 | iex
#
# Environment:
#   $env:DAD_VERSION = '0.1.0'   install that release instead of the latest
#   $env:DAD_RELAUNCH = '1'      start DAD after installing (used by the in-app updater)
#   $env:DAD_RELAUNCH_PATH       folder to reopen when relaunching
#   $env:DAD_UNINSTALL = '1'     uninstall
#
# Written for Windows PowerShell 5.1. No `exit` (it would close the caller's
# shell when run through `iex`); errors are thrown instead.

& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $Repo = 'bigbatmanorg/DAD-docker-agent-desktop'
  $AppDir = Join-Path $env:LOCALAPPDATA 'Programs\DAD'
  $BinDir = Join-Path $AppDir 'bin'
  $Shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'DAD.lnk'
  function Say($m) { Write-Host "dad-install: $m" }

  function Set-UserPath([bool]$add) {
    # PATH holds <app>\bin (dad.cmd), never <app> itself: cmd.exe would start dad.exe by its bare
    # name and Neutralino would then look for its files in the current folder.
    $p = [Environment]::GetEnvironmentVariable('Path', 'User')
    $parts = @(); if ($p) { $parts = @($p.Split(';') | Where-Object { $_ -and ($_.TrimEnd('\') -ne $AppDir) -and ($_.TrimEnd('\') -ne $BinDir) }) }
    if ($add) { $parts += $BinDir }
    [Environment]::SetEnvironmentVariable('Path', ($parts -join ';'), 'User')
  }

  function Stop-Dad {
    $exe = Join-Path $AppDir 'dad.exe'
    for ($i = 0; $i -lt 20; $i++) {
      $running = @(Get-Process -Name dad -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe })
      if ($running.Count -eq 0) { return }
      Start-Sleep -Milliseconds 500
    }
    Get-Process -Name dad -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe } | Stop-Process -Force
    Start-Sleep -Milliseconds 500
  }

  if ($env:DAD_UNINSTALL -eq '1') {
    Stop-Dad
    Remove-Item -Recurse -Force $AppDir -ErrorAction SilentlyContinue
    Remove-Item -Force $Shortcut -ErrorAction SilentlyContinue
    Set-UserPath $false
    Say 'uninstalled'
    return
  }

  if (-not [Environment]::Is64BitOperatingSystem) { throw 'DAD requires 64-bit Windows' }

  if ($env:DAD_VERSION) { $Base = "https://github.com/$Repo/releases/download/v$($env:DAD_VERSION.TrimStart('v'))" }
  else { $Base = "https://github.com/$Repo/releases/latest/download" }

  $Tmp = Join-Path ([IO.Path]::GetTempPath()) ("dad-install-" + [Guid]::NewGuid())
  New-Item -ItemType Directory -Path $Tmp | Out-Null
  try {
    Say "downloading from $Base"
    foreach ($f in 'SHA256SUMS', 'update.json', 'dad-win_x64.exe', 'resources.neu') {
      Invoke-WebRequest -UseBasicParsing -Uri "$Base/$f" -OutFile (Join-Path $Tmp $f)
    }
    $sums = @{}
    foreach ($line in Get-Content (Join-Path $Tmp 'SHA256SUMS')) {
      $p = $line -split '\s+', 2; if ($p.Count -eq 2) { $sums[$p[1].Trim()] = $p[0].ToLower() }
    }
    foreach ($f in 'update.json', 'dad-win_x64.exe', 'resources.neu') {
      $h = (Get-FileHash -Algorithm SHA256 (Join-Path $Tmp $f)).Hash.ToLower()
      if ($h -ne $sums[$f]) { throw "checksum verification failed for $f" }
    }
    $Version = (Get-Content -Raw (Join-Path $Tmp 'update.json') | ConvertFrom-Json).version

    # WebView2 runtime (Neutralino's renderer on Windows). Preinstalled on Windows 11,
    # missing on some Windows 10 / Server installs.
    $wv2 = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    $wv2Keys = @(
      "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$wv2",
      "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$wv2",
      "HKCU:\Software\Microsoft\EdgeUpdate\Clients\$wv2")
    $hasWv2 = $false
    foreach ($k in $wv2Keys) {
      $pv = (Get-ItemProperty -Path $k -Name pv -ErrorAction SilentlyContinue).pv
      if ($pv -and $pv -ne '0.0.0.0') { $hasWv2 = $true }
    }
    if (-not $hasWv2) {
      Say 'installing Microsoft Edge WebView2 runtime'
      $wvSetup = Join-Path $Tmp 'MicrosoftEdgeWebview2Setup.exe'
      Invoke-WebRequest -UseBasicParsing -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $wvSetup
      $proc = Start-Process -FilePath $wvSetup -ArgumentList '/silent', '/install' -Wait -PassThru
      if ($proc.ExitCode -ne 0) { Say "warning: WebView2 setup exited with $($proc.ExitCode)" }
    }

    Stop-Dad
    New-Item -ItemType Directory -Force -Path $AppDir | Out-Null
    Copy-Item -Force (Join-Path $Tmp 'dad-win_x64.exe') (Join-Path $AppDir 'dad.exe')
    Copy-Item -Force (Join-Path $Tmp 'resources.neu') (Join-Path $AppDir 'resources.neu')
    Remove-Item -Force (Join-Path $AppDir 'update-state.json') -ErrorAction SilentlyContinue

    # `dad <folder>` from any new terminal: bin\dad.cmd starts dad.exe by its full path.
    New-Item -ItemType Directory -Force -Path $BinDir | Out-Null
    Set-Content -Encoding ASCII -Path (Join-Path $BinDir 'dad.cmd') -Value "@echo off`r`nrem DAD launcher: starts dad.exe by its full path.`r`nstart `"`" `"%~dp0..\dad.exe`" %*"
    Set-UserPath $true

    $ws = New-Object -ComObject WScript.Shell
    $lnk = $ws.CreateShortcut($Shortcut)
    $lnk.TargetPath = Join-Path $AppDir 'dad.exe'
    $lnk.WorkingDirectory = $AppDir
    $lnk.Description = 'Docker Agent Desktop'
    $lnk.Save()

    Say "installed DAD $Version to $AppDir (open a new terminal to use 'dad')"

    if ($env:DAD_RELAUNCH -eq '1') {
      $exe = Join-Path $AppDir 'dad.exe'
      if ($env:DAD_RELAUNCH_PATH) { Start-Process -FilePath $exe -ArgumentList ('"' + $env:DAD_RELAUNCH_PATH + '"') -WorkingDirectory $AppDir }
      else { Start-Process -FilePath $exe -WorkingDirectory $AppDir }
    }
  }
  finally {
    Remove-Item -Recurse -Force $Tmp -ErrorAction SilentlyContinue
  }
}
