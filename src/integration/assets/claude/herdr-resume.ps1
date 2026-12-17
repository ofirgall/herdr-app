# Installed by herdr-app (herdr-app integration install claude); reinstalling overwrites this file.
# Tells the Herdr core how to resume this Claude session, so its pane comes back in it
# after a reboot, logout or crash. Silent and exit 0 in every case: it never fails Claude.
$ErrorActionPreference = 'SilentlyContinue'
if (-not $env:OSC7577_TOKEN) { exit 0 }
try {
  $raw = [Console]::In.ReadToEnd()
  $hc = (Get-Command hc -CommandType Application | Select-Object -First 1).Source
  if (-not $hc -and $env:HC_BIN -and (Test-Path $env:HC_BIN)) { $hc = $env:HC_BIN }
  if (-not $hc) {
    $local = Join-Path $env:USERPROFILE '.local\bin\hc.exe'
    if (Test-Path $local) { $hc = $local }
  }
  if (-not $hc) { exit 0 }
  $data = $raw | ConvertFrom-Json
  $session = [string]$data.session_id
  if (-not $session -or $session.StartsWith('-')) { exit 0 }
  $cwd = [string]$data.cwd
  $hcArgs = @('resume', 'report', '--session', "claude:$session", '--owner', 'claude', '--owner', 'node')
  if ($cwd -and [System.IO.Path]::IsPathRooted($cwd)) { $hcArgs += @('--cwd', $cwd) }
  $hcArgs += @('--', 'claude', '--resume', $session)
  & $hc @hcArgs *> $null
  if ($LASTEXITCODE -ne 0) {
    # A core that predates --session rejects the flag: report again without it.
    $plain = @($hcArgs[0..1]) + $hcArgs[4..($hcArgs.Count - 1)]
    & $hc @plain *> $null
  }
} catch {}
exit 0
