<#
.SYNOPSIS
  Meow P7 -- Single-file Windows 10 / PowerShell 5.1 Staging Deployer & Verifier.

.DESCRIPTION
  Deploys supabase/foundation/001..005 and the 5 Edge Functions EXCLUSIVELY to:
    Project Name : meow-staging
    Project Ref  : xpqddjbccaqqygrmhkme
    Project URL  : https://xpqddjbccaqqygrmhkme.supabase.co

  Designed specifically for Windows 10 + PowerShell 5.1:
  - Pure ASCII script (safe across all Windows codepages without BOM issues).
  - Does NOT require Bash, Docker, psql, or globally installed Supabase CLI.
  - Uses Node.js + temporary `pg` client in $env:TEMP (never edits package.json).
  - Uses global `supabase` CLI if present, otherwise `npx --yes supabase@latest --use-api`.
  - Enforces strict project ref guard, pre-flight re-run safety check, and exact assertions.
  - Reads credentials via SecureString only; never prints or writes secrets to files.

.PARAMETER DryRun
  Local & read-only HTTP checks only. Zero database connections, zero cloud writes.

.PARAMETER VerifyOnly
  Connects read-only to meow-staging to verify schema, RLS, seeds, storage & realtime.

.PARAMETER SkipSql
  Skips applying SQL files 001..005.

.PARAMETER SkipFunctions
  Skips deploying the 5 Edge Functions.

.PARAMETER AllowReapply
  Permits re-running SQL files on an already-initialized meow-staging database
  ONLY if zero user profiles exist. Still blocked if real user profiles exist.

.PARAMETER SslCaPath
  Optional path to Supabase Root CA certificate PEM file (e.g. prod-ca-2021.crt)
  downloaded from Dashboard -> Project Settings -> Database -> SSL Configuration.
  TLS certificate verification is ALWAYS enforced (rejectUnauthorized: true).
#>

[CmdletBinding()]
param(
  [switch]$DryRun,
  [switch]$VerifyOnly,
  [switch]$SkipSql,
  [switch]$SkipFunctions,
  [switch]$AllowReapply,
  [string]$SslCaPath = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Force TLS 1.2 for Windows PowerShell 5.1 compatibility
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
} catch {
  # Ignore if already configured by OS policy
}

$ExpectedRef = 'xpqddjbccaqqygrmhkme'
$ExpectedUrl = "https://$ExpectedRef.supabase.co"
$ExpectedPrivacyUrl = 'https://meow-website.mgrbusiness50.workers.dev/privacy'
$ExpectedTermsUrl = 'https://meow-website.mgrbusiness50.workers.dev/terms'

$SqlFiles = @(
  '001_p1_foundation_schema.sql',
  '002_p1_reference_seed.sql',
  '003_p2_domain_schema.sql',
  '004_p3_rbac_security_audit.sql',
  '005_p4_ops_storage_outbox.sql',
  '006_notifications_push_completion.sql',
  '007_push_outbox_recovery.sql',
  '008_attachment_ownership_hardening.sql'
)

$UserJwtFunctions = @(
  'admin-moderation',
  'send-support-email',
  'delete-account',
  'admin-reply-support'
)

$SecretFunctions = @(
  'send-push-notification',
  'process-background-jobs'
)

function Write-Section([string]$Title) {
  Write-Host ''
  Write-Host ("=== " + $Title + " ===") -ForegroundColor Cyan
}

function Write-Ok([string]$Message) {
  Write-Host ("  [OK]   " + $Message) -ForegroundColor Green
}

function Write-Warn([string]$Message) {
  Write-Host ("  [WARN] " + $Message) -ForegroundColor Yellow
}

function Write-Fail([string]$Message) {
  Write-Host ("  [FAIL] " + $Message) -ForegroundColor Red
}

function ConvertFrom-SecureStringToPlain([Security.SecureString]$Secure) {
  if ($null -eq $Secure -or $Secure.Length -eq 0) { return '' }
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
  if ($bstr -eq [IntPtr]::Zero) { return '' }
  try {
    $byteLen = [Runtime.InteropServices.Marshal]::ReadInt32($bstr, -4)
    if ($byteLen -le 0 -or ($byteLen % 2) -ne 0) { return '' }
    return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
}

function Get-ControlCharName([int]$Code) {
  switch ($Code) {
    0  { return 'NUL' }
    3  { return 'ETX/Ctrl+C' }
    7  { return 'BEL' }
    8  { return 'BS/Backspace' }
    9  { return 'TAB' }
    10 { return 'LF' }
    11 { return 'VT' }
    12 { return 'FF' }
    13 { return 'CR' }
    22 { return 'SYN/Ctrl+V' }
    26 { return 'SUB/Ctrl+Z' }
    27 { return 'ESC' }
    127 { return 'DEL' }
    default { return 'CTRL' }
  }
}

function Get-ControlCharSummaryFromChars([char[]]$Chars) {
  if ($null -eq $Chars -or $Chars.Length -eq 0) { return }
  $result = New-Object 'System.Collections.Generic.List[string]'

  $len = $Chars.Length
  $firstNonCtrl = -1
  $lastNonCtrl = -1
  for ($i = 0; $i -lt $len; $i++) {
    $c = [int]$Chars[$i]
    if (-not (($c -ge 0 -and $c -le 31) -or $c -eq 127)) {
      if ($firstNonCtrl -eq -1) { $firstNonCtrl = $i }
      $lastNonCtrl = $i
    }
  }

  $counts = @{}
  $zones = @{}
  for ($i = 0; $i -lt $len; $i++) {
    $c = [int]$Chars[$i]
    if (($c -ge 0 -and $c -le 31) -or $c -eq 127) {
      if (-not $counts.ContainsKey($c)) {
        $counts[$c] = 0
        $zones[$c] = New-Object 'System.Collections.Generic.HashSet[string]'
      }
      $counts[$c] = [int]$counts[$c] + 1
      if ($firstNonCtrl -eq -1 -or $i -lt $firstNonCtrl) {
        [void]$zones[$c].Add('leading')
      } elseif ($i -gt $lastNonCtrl) {
        [void]$zones[$c].Add('trailing')
      } else {
        [void]$zones[$c].Add('interior')
      }
    }
  }

  $sortedKeys = @($counts.Keys | Sort-Object)
  foreach ($k in $sortedKeys) {
    $hex = '0x{0:X2}' -f [int]$k
    $name = Get-ControlCharName ([int]$k)
    $zoneList = (@($zones[$k] | Sort-Object) -join ',')
    $result.Add(($hex + ' (' + $name + ') [zones=' + $zoneList + ', count=' + $counts[$k] + ']'))
  }
  return $result.ToArray()
}

function Get-ControlCharSummary([string]$Value) {
  if ([string]::IsNullOrEmpty($Value)) { return }
  return Get-ControlCharSummaryFromChars ($Value.ToCharArray())
}

function ConvertTo-Base64Bytes([byte[]]$Bytes) {
  if ($null -eq $Bytes -or $Bytes.Length -eq 0) { return [byte[]]@() }
  $b64Len = [int]([Math]::Ceiling($Bytes.Length / 3.0) * 4)
  $b64Chars = New-Object char[] $b64Len
  try {
    $written = [Convert]::ToBase64CharArray($Bytes, 0, $Bytes.Length, $b64Chars, 0)
    $outBytes = New-Object byte[] $written
    [void][Text.Encoding]::ASCII.GetBytes($b64Chars, 0, $written, $outBytes, 0)
    return ,$outBytes
  } finally {
    [Array]::Clear($b64Chars, 0, $b64Chars.Length)
  }
}

function ConvertFrom-SecureStringToB64Bytes([Security.SecureString]$Secure) {
  if ($null -eq $Secure -or $Secure.Length -eq 0) {
    return @{ B64Bytes = [byte[]]@(); ControlReport = @() }
  }
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
  if ($bstr -eq [IntPtr]::Zero) {
    return @{ B64Bytes = [byte[]]@(); ControlReport = @() }
  }
  $chars = $null
  $utf8Bytes = $null
  try {
    $byteLen = [Runtime.InteropServices.Marshal]::ReadInt32($bstr, -4)
    if ($byteLen -le 0 -or ($byteLen % 2) -ne 0) {
      return @{ B64Bytes = [byte[]]@(); ControlReport = @() }
    }
    $charCount = [int]($byteLen / 2)
    $chars = New-Object char[] $charCount
    [Runtime.InteropServices.Marshal]::Copy($bstr, $chars, 0, $charCount)

    # Check control chars without trimming spaces or altering ANY password character
    $ctrl = @(Get-ControlCharSummaryFromChars $chars)
    if ($ctrl.Count -gt 0) {
      return @{ B64Bytes = [byte[]]@(); ControlReport = $ctrl }
    }

    $utf8Strict = New-Object System.Text.UTF8Encoding($false, $true)
    $utf8Bytes = $utf8Strict.GetBytes($chars)
    $b64Bytes = ConvertTo-Base64Bytes $utf8Bytes
    return @{ B64Bytes = $b64Bytes; ControlReport = @() }
  } finally {
    if ($null -ne $utf8Bytes) {
      [Array]::Clear($utf8Bytes, 0, $utf8Bytes.Length)
    }
    if ($null -ne $chars) {
      [Array]::Clear($chars, 0, $chars.Length)
    }
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
}

function ConvertTo-NativeArg([string]$Arg) {
  if ($null -eq $Arg -or $Arg.Length -eq 0) { return '""' }
  if ($Arg -notmatch '[\s"]') { return $Arg }
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('"')
  $backslashes = 0
  foreach ($ch in $Arg.ToCharArray()) {
    if ($ch -eq '\') {
      $backslashes++
    } elseif ($ch -eq '"') {
      [void]$sb.Append('\', ($backslashes * 2 + 1))
      [void]$sb.Append('"')
      $backslashes = 0
    } else {
      if ($backslashes -gt 0) {
        [void]$sb.Append('\', $backslashes)
        $backslashes = 0
      }
      [void]$sb.Append($ch)
    }
  }
  if ($backslashes -gt 0) {
    [void]$sb.Append('\', ($backslashes * 2))
  }
  [void]$sb.Append('"')
  return $sb.ToString()
}

function Remove-OuterInvisibleChars([string]$Value) {
  if ([string]::IsNullOrEmpty($Value)) { return '' }
  $pattern = '^[\s\uFEFF\u200B-\u200F\u202A-\u202E\u2066-\u2069\u00A0]+|[\s\uFEFF\u200B-\u200F\u202A-\u202E\u2066-\u2069\u00A0]+$'
  return [regex]::Replace($Value, $pattern, '')
}

function Get-AppCommand([string]$Name) {
  return (Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1)
}

function Test-CommandExists([string]$Name) {
  return ($null -ne (Get-AppCommand $Name))
}

function Get-HttpStatus([string]$Method, [string]$Url) {
  try {
    $resp = Invoke-WebRequest -Uri $Url -Method $Method -UseBasicParsing -TimeoutSec 12 -ErrorAction Stop
    return [int]$resp.StatusCode
  } catch {
    if ($_.Exception -is [System.Net.WebException] -and $_.Exception.Response -is [System.Net.HttpWebResponse]) {
      return [int]$_.Exception.Response.StatusCode
    }
    return -1
  }
}

function Resolve-RepoPaths {
  $scriptDir = Split-Path -Parent $PSCommandPath
  # Expected location: <repo>/supabase/foundation/Deploy-MeowStaging.ps1
  $candidateRoot = Split-Path -Parent (Split-Path -Parent $scriptDir)
  $candidateConfig = Join-Path $candidateRoot 'supabase\config.toml'
  if (-not (Test-Path $candidateConfig)) {
    # Fallback if user placed script directly in <repo root>
    $altDir = Join-Path $scriptDir 'supabase\foundation'
    $altConfig = Join-Path $scriptDir 'supabase\config.toml'
    if ((Test-Path $altDir) -and (Test-Path $altConfig)) {
      return @{
        RepoRoot = $scriptDir
        FoundationDir = $altDir
        ConfigToml = $altConfig
        FunctionsDir = (Join-Path $scriptDir 'supabase\functions')
      }
    }
    throw "Could not locate supabase\config.toml. Place this file inside supabase\foundation\ or the project root."
  }
  return @{
    RepoRoot = $candidateRoot
    FoundationDir = $scriptDir
    ConfigToml = $candidateConfig
    FunctionsDir = (Join-Path $candidateRoot 'supabase\functions')
  }
}

function Assert-LocalBundle($Paths) {
  Write-Section '1. Local Bundle & Project Identity Checks'

  $configText = Get-Content -Path $Paths.ConfigToml -Raw -Encoding UTF8
  if ($configText -notmatch ('project_id\s*=\s*"' + [regex]::Escape($ExpectedRef) + '"')) {
    throw "ABORT: supabase\config.toml project_id does not match '$ExpectedRef'."
  }
  Write-Ok "supabase\config.toml locked to project_id = $ExpectedRef"

  foreach ($fn in $UserJwtFunctions) {
    $pat = '(?ms)^\[functions\.' + [regex]::Escape($fn) + '\][^\r\n]*(?:\r?\n(?!\[)[^\r\n]*)*?\r?\nverify_jwt\s*=\s*true\b'
    if ($configText -notmatch $pat) {
      throw "ABORT: supabase\config.toml must set verify_jwt = true inside [functions.$fn]."
    }
  }
  foreach ($fn in $SecretFunctions) {
    $pat = '(?ms)^\[functions\.' + [regex]::Escape($fn) + '\][^\r\n]*(?:\r?\n(?!\[)[^\r\n]*)*?\r?\nverify_jwt\s*=\s*false\b'
    if ($configText -notmatch $pat) {
      throw "ABORT: supabase\config.toml must set verify_jwt = false inside [functions.$fn]."
    }
  }
  Write-Ok 'supabase\config.toml verify_jwt policy verified for all 5 Edge Functions'

  foreach ($envName in @('TARGET_PROJECT_REF', 'SUPABASE_PROJECT_REF', 'SUPABASE_PROJECT_ID')) {
    $envVal = [Environment]::GetEnvironmentVariable($envName, 'Process')
    if (-not [string]::IsNullOrEmpty($envVal) -and $envVal -cne $ExpectedRef) {
      throw "ABORT: $envName env var ('$envVal') does not strictly match '$ExpectedRef'."
    }
  }

  foreach ($fname in $SqlFiles) {
    $fpath = Join-Path $Paths.FoundationDir $fname
    if (-not (Test-Path $fpath)) {
      throw "Missing SQL file: $fpath"
    }
    $content = Get-Content -Path $fpath -Raw -Encoding UTF8
    if ($content -notmatch '(?m)^BEGIN;' -or $content -notmatch '(?m)^COMMIT;') {
      throw "SQL file missing BEGIN;/COMMIT; transaction wrapper: $fname"
    }
    if ($content -match '(?m)^\\(echo|set|i|copy|connect)\b') {
      throw "SQL file contains unsupported psql meta-command: $fname"
    }
    Write-Ok "Verified local SQL file: $fname"
  }

  foreach ($fn in ($UserJwtFunctions + $SecretFunctions)) {
    $entry = Join-Path $Paths.FunctionsDir (Join-Path $fn 'index.ts')
    if (-not (Test-Path $entry)) {
      throw "Missing Edge Function entry file: $entry"
    }
    Write-Ok "Found Edge Function: $fn"
  }

  $sharedDir = Join-Path $Paths.FunctionsDir '_shared'
  if (-not (Test-Path $sharedDir)) {
    throw "Missing Edge Functions _shared directory: $sharedDir"
  }
  Write-Ok 'Found Edge Functions _shared directory'
}

function Get-NodeVersionText {
  $nodeCmd = Get-AppCommand 'node'
  if ($null -eq $nodeCmd) { return '' }
  $prevErrorAction = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $global:LASTEXITCODE = 0
    $ver = (& $nodeCmd.Source -v 2>$null)
    if ($LASTEXITCODE -eq 0 -and $null -ne $ver) {
      return ($ver | Select-Object -First 1).ToString().Trim()
    }
    return ''
  } finally {
    $ErrorActionPreference = $prevErrorAction
  }
}

function Ensure-NodeTool {
  if ((Test-CommandExists 'node') -and (Test-CommandExists 'npm.cmd') -and (Test-CommandExists 'npx.cmd')) {
    $nodeVer = Get-NodeVersionText
    Write-Ok ("Node.js detected: " + $nodeVer + " (npm.cmd & npx.cmd ready)")
    return $true
  }
  Write-Warn 'node / npm.cmd / npx.cmd not found on PATH.'
  if (Test-CommandExists 'winget') {
    $ans = Read-Host 'Install Node.js LTS via winget now? (YES to install, anything else to skip)'
    if ($ans -eq 'YES') {
      & winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
      # Refresh PATH for current session
      $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
      $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
      $env:Path = $machinePath + ';' + $userPath
      if ((Test-CommandExists 'node') -and (Test-CommandExists 'npm.cmd') -and (Test-CommandExists 'npx.cmd')) {
        Write-Ok ("Node.js installed: " + (Get-NodeVersionText) + " (npm.cmd & npx.cmd ready)")
        return $true
      }
      Write-Warn 'Node.js was installed, but PATH requires opening a new PowerShell window.'
      return $false
    }
  } else {
    Write-Warn 'winget is not available. Install Node.js LTS from https://nodejs.org/'
  }
  return $false
}

function Check-LocalTools {
  Write-Section '2. Tool Detection (No Docker / Bash Required)'
  $hasPsql = Test-CommandExists 'psql'
  $hasSupabase = Test-CommandExists 'supabase'
  $hasNode = (Test-CommandExists 'node') -and (Test-CommandExists 'npm.cmd') -and (Test-CommandExists 'npx.cmd')

  if ($hasNode) { Write-Ok ("node: " + (Get-NodeVersionText) + " | npm.cmd: ok | npx.cmd: ok") } else { Write-Warn 'node / npm.cmd / npx.cmd: missing (will offer winget install if needed)' }
  if ($hasPsql) { Write-Ok 'psql: available (optional)' } else { Write-Ok 'psql: not installed (temp Node pg runner will be used instead)' }
  if ($hasSupabase) { Write-Ok 'supabase CLI: available globally' } else { Write-Ok 'supabase CLI: not global (will use npx.cmd --yes supabase@latest --use-api)' }
  return @{
    HasNode = $hasNode
    HasPsql = $hasPsql
    HasSupabase = $hasSupabase
  }
}

function Invoke-HttpSmokeChecks([switch]$ExpectFunctionsDeployed) {
  Write-Section 'HTTP Smoke Checks (Read-Only / Negative Auth)'
  $checks = @(
    @{ Label = 'REST API reachable (expect 401 without key)'; Method = 'HEAD'; Url = ($ExpectedUrl + '/rest/v1/'); Expected = 401 },
    @{ Label = 'Privacy Policy URL live'; Method = 'HEAD'; Url = $ExpectedPrivacyUrl; Expected = 200 },
    @{ Label = 'Terms of Service URL live'; Method = 'HEAD'; Url = $ExpectedTermsUrl; Expected = 200 }
  )

  if ($ExpectFunctionsDeployed) {
    foreach ($fn in ($UserJwtFunctions + $SecretFunctions)) {
      $checks += @{
        Label = ("Edge fn '" + $fn + "' rejects anonymous caller")
        Method = 'POST'
        Url = ($ExpectedUrl + '/functions/v1/' + $fn)
        Expected = 401
      }
    }
  } else {
    foreach ($fn in ($UserJwtFunctions + $SecretFunctions)) {
      $code = Get-HttpStatus 'OPTIONS' ($ExpectedUrl + '/functions/v1/' + $fn)
      Write-Host ("  [INFO] Edge fn '" + $fn + "' current OPTIONS status: HTTP " + $code) -ForegroundColor Gray
    }
  }

  $failed = 0
  foreach ($c in $checks) {
    $status = Get-HttpStatus $c.Method $c.Url
    if ($status -eq $c.Expected) {
      Write-Ok ("HTTP " + $status + " -- " + $c.Label)
    } else {
      Write-Warn ("HTTP " + $status + " (expected " + $c.Expected + ") -- " + $c.Label)
      $failed++
    }
  }
  return $failed
}

function Invoke-NodePgRunner($FoundationDir, [string]$Mode, [bool]$AllowReapplyFlag, [string]$ResolvedCaPath, [byte[]]$UriB64Bytes, [byte[]]$PasswordB64Bytes) {
  $tempDir = Join-Path $env:TEMP ('meow-p7-pg-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
  $prevNodeTlsEnv = [Environment]::GetEnvironmentVariable('NODE_TLS_REJECT_UNAUTHORIZED', 'Process')
  $prevNodeOptsEnv = [Environment]::GetEnvironmentVariable('NODE_OPTIONS', 'Process')
  try {
    # Never expose DB URI or password in environment variables
    $env:MEOW_STAGING_DB_URL_B64 = $null
    $env:MEOW_STAGING_DB_URL = $null
    $env:MEOW_STAGING_SSL_CA_PATH = $null
    # Strip external Node TLS/options overrides for child npm/node processes
    $env:NODE_TLS_REJECT_UNAUTHORIZED = $null
    $env:NODE_OPTIONS = $null

    $pkgJson = '{"name":"meow-p7-temp-pg","private":true}'
    Set-Content -Path (Join-Path $tempDir 'package.json') -Value $pkgJson -Encoding ASCII

    $nodeCmdInfo = Get-AppCommand 'node'
    if ($null -eq $nodeCmdInfo) {
      throw 'node was not found on PATH. Ensure Node.js LTS is installed and reopen PowerShell.'
    }
    $nodeExe = $nodeCmdInfo.Source

    $npmCmdInfo = Get-Command 'npm.cmd' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -eq $npmCmdInfo) {
      throw 'npm.cmd was not found on PATH. Ensure Node.js LTS is installed and reopen PowerShell.'
    }
    $npmCmd = $npmCmdInfo.Source

    $npmArgs = @(
      'install',
      '--prefix', $tempDir,
      '--no-audit',
      '--no-fund',
      '--ignore-scripts',
      'pg@8.13.3'
    )

    Write-Host ("  Installing temporary pg@8.13.3 in " + $tempDir + " via npm.cmd (project files untouched)...") -ForegroundColor Gray
    $npmOutput = $null
    $npmExitCode = -1
    $prevErrorAction = $ErrorActionPreference
    try {
      $ErrorActionPreference = 'Continue'
      $global:LASTEXITCODE = 0
      $npmOutput = & $npmCmd @npmArgs 2>&1
      $npmExitCode = $LASTEXITCODE
    } finally {
      $ErrorActionPreference = $prevErrorAction
    }
    if ($npmExitCode -ne 0) {
      Write-Fail ("npm.cmd install failed with exit code " + $npmExitCode + " (prefix: " + $tempDir + ")")
      if ($null -ne $npmOutput) {
        foreach ($line in $npmOutput) {
          if ($null -ne $line) {
            Write-Host ("    " + $line.ToString()) -ForegroundColor Red
          }
        }
      }
      throw ("Failed to install temporary pg@8.13.3 via npm.cmd (exit code " + $npmExitCode + ").")
    }

    $expectedPgDir = Join-Path $tempDir 'node_modules\pg'
    $expectedPgPkg = Join-Path $expectedPgDir 'package.json'
    if (-not (Test-Path $expectedPgPkg)) {
      throw ("pg@8.13.3 install reported exit code 0, but package.json was not found at: " + $expectedPgPkg)
    }

    $verifyScript = "const fs=require('fs'),path=require('path');const dir=fs.realpathSync(process.argv[1]);const pgDir=fs.realpathSync(path.join(dir,'node_modules','pg'));const resolved=fs.realpathSync(require.resolve('pg',{paths:[dir]}));const pkg=JSON.parse(fs.readFileSync(path.join(pgDir,'package.json'),'utf8'));const rel=path.relative(pgDir,resolved);if(rel.startsWith('..')||path.isAbsolute(rel)){throw new Error('Resolved pg outside temp prefix: '+resolved);}if(pkg.version!=='8.13.3'){throw new Error('Unexpected pg version: '+pkg.version);}console.log(resolved+'|'+pkg.version);"
    $verifyOutput = $null
    $verifyExitCode = -1
    $prevErrorAction = $ErrorActionPreference
    try {
      $ErrorActionPreference = 'Continue'
      $global:LASTEXITCODE = 0
      $verifyOutput = & $nodeExe -e $verifyScript $tempDir 2>&1
      $verifyExitCode = $LASTEXITCODE
    } finally {
      $ErrorActionPreference = $prevErrorAction
    }
    if ($verifyExitCode -ne 0) {
      Write-Fail ("pg@8.13.3 path verification failed with exit code " + $verifyExitCode)
      if ($null -ne $verifyOutput) {
        foreach ($line in $verifyOutput) {
          if ($null -ne $line) {
            Write-Host ("    " + $line.ToString()) -ForegroundColor Red
          }
        }
      }
      throw ("Failed to verify installed pg@8.13.3 module at: " + $expectedPgDir)
    }
    $verifyLine = ''
    if ($null -ne $verifyOutput) {
      $verifyLine = (($verifyOutput | ForEach-Object { if ($null -ne $_) { $_.ToString() } }) -join ' ').Trim()
    }
    $verifyParts = $verifyLine.Split('|')
    $resolvedPgPath = $verifyParts[0]
    $resolvedPgVersion = if ($verifyParts.Length -gt 1) { $verifyParts[1] } else { '' }
    Write-Ok ("Verified pg@" + $resolvedPgVersion + " loaded from: " + $resolvedPgPath)

    $runnerPath = Join-Path $tempDir 'runner.js'
    $runnerJs = @'
'use strict';
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const EXPECTED_REF = 'xpqddjbccaqqygrmhkme';
const POOLER_USER_RE = new RegExp('^[a-z0-9_]+\\.' + EXPECTED_REF + '$');
const SQL_FILES = [
  '001_p1_foundation_schema.sql',
  '002_p1_reference_seed.sql',
  '003_p2_domain_schema.sql',
  '004_p3_rbac_security_audit.sql',
  '005_p4_ops_storage_outbox.sql',
  '006_notifications_push_completion.sql',
  '007_push_outbox_recovery.sql',
  '008_attachment_ownership_hardening.sql',
];

const EXPECTED_RT_TABLES = [
  'contact_requests',
  'conversation_participants',
  'conversations',
  'messages',
  'notifications',
];

const EXPECTED_006_TRIGGERS = [
  ['contact_requests', 'trg_contact_requests_notify_created'],
  ['contact_requests', 'trg_contact_requests_notify_accepted'],
  ['messages', 'trg_messages_after_insert_notify'],
  ['notifications', 'trg_notifications_protect_update'],
  ['notifications', 'trg_notifications_enqueue_push'],
  ['push_notification_outbox', 'trg_push_outbox_retry_schedule'],
];

const mode = process.argv[2]; // 'apply' | 'verify'
const foundationDir = process.argv[3];
const allowReapply = process.argv[4] === 'true';
const sslCaPath = process.env.MEOW_STAGING_SSL_CA_PATH || '';
// Credentials are never accepted from env vars, files, or CLI args; stdin pipe only.
delete process.env.MEOW_STAGING_DB_URL_B64;
delete process.env.MEOW_STAGING_DB_URL;
delete process.env.MEOW_STAGING_SSL_CA_PATH;
// Defense-in-depth: never allow external env vars to weaken TLS or inject Node flags.
delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
delete process.env.NODE_OPTIONS;

function readStdinPayload() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    process.stdin.on('data', (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    process.stdin.on('error', (err) => {
      for (const c of chunks) c.fill(0);
      reject(err);
    });
    process.stdin.on('end', () => {
      const all = Buffer.concat(chunks);
      for (const c of chunks) c.fill(0);
      resolve(all);
    });
  });
}

function decodeCanonicalBase64Utf8(buf, label) {
  const compactB64 = buf.toString('ascii').trim();
  if (!compactB64) {
    throw new Error('Invalid ' + label + ' transfer payload (empty Base64 payload on stdin).');
  }
  if (compactB64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(compactB64)) {
    throw new Error('Invalid ' + label + ' transfer payload (invalid Base64 format on stdin).');
  }
  const decodedBuf = Buffer.from(compactB64, 'base64');
  try {
    if (decodedBuf.toString('base64') !== compactB64) {
      throw new Error('Invalid ' + label + ' transfer payload (non-canonical Base64 on stdin).');
    }
    return decodedBuf.toString('utf8');
  } finally {
    decodedBuf.fill(0);
  }
}

function getControlCharName(code) {
  const names = {
    0: 'NUL', 3: 'ETX/Ctrl+C', 7: 'BEL', 8: 'BS/Backspace',
    9: 'TAB', 10: 'LF', 11: 'VT', 12: 'FF', 13: 'CR',
    22: 'SYN/Ctrl+V', 26: 'SUB/Ctrl+Z', 27: 'ESC', 127: 'DEL',
  };
  return names[code] || 'CTRL';
}

function describeControlChars(value) {
  const s = String(value || '');
  let firstNonCtrl = -1;
  let lastNonCtrl = -1;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (!((c >= 0 && c <= 31) || c === 127)) {
      if (firstNonCtrl === -1) firstNonCtrl = i;
      lastNonCtrl = i;
    }
  }
  const counts = new Map();
  const zones = new Map();
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if ((c >= 0 && c <= 31) || c === 127) {
      counts.set(c, (counts.get(c) || 0) + 1);
      if (!zones.has(c)) zones.set(c, new Set());
      if (firstNonCtrl === -1 || i < firstNonCtrl) zones.get(c).add('leading');
      else if (i > lastNonCtrl) zones.get(c).add('trailing');
      else zones.get(c).add('interior');
    }
  }
  return Array.from(counts.keys())
    .sort((a, b) => a - b)
    .map((c) => {
      const hex = '0x' + c.toString(16).toUpperCase().padStart(2, '0');
      const z = Array.from(zones.get(c)).sort().join(',');
      return hex + ' (' + getControlCharName(c) + ') [zones=' + z + ', count=' + counts.get(c) + ']';
    })
    .join('; ');
}

function safeDecodeUriComponent(val) {
  const s = String(val || '');
  try {
    return decodeURIComponent(s);
  } catch (_) {
    return s;
  }
}

function isPasswordPlaceholder(val) {
  return /^\[YOUR[-_ ]?PASSWORD\]$/i.test(String(val || '').trim());
}

function validateConnectionUri(urlStr) {
  // Strip outer whitespace and invisible clipboard BOM/zero-width/bidi marks on the URI only
  const cleaned = String(urlStr || '')
    .replace(/^[\s\uFEFF\u200B-\u200F\u202A-\u202E\u2066-\u2069\u00A0]+|[\s\uFEFF\u200B-\u200F\u202A-\u202E\u2066-\u2069\u00A0]+$/g, '');
  if (!cleaned) {
    throw new Error('DATABASE_URL cannot be empty.');
  }
  if (/[\x00-\x1F\x7F]/.test(cleaned)) {
    const details = describeControlChars(cleaned);
    throw new Error(
      'Invalid DATABASE_URL: contains unsupported control characters. ' +
      'Stage=Node.js runner (stdin URI); detected: ' + details + '.'
    );
  }
  if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
    throw new Error('DATABASE_URL must not be wrapped in quotes. Paste the raw URI only.');
  }
  if (!/^postgres(?:ql)?:\/\//i.test(cleaned)) {
    throw new Error('Invalid DATABASE_URL: must start with postgres:// or postgresql://.');
  }
  if (!cleaned.includes('@')) {
    throw new Error('Invalid DATABASE_URL: missing "@" separator between username and host.');
  }

  const parseWithFallback = () => {
    // Fallback parser detects passwordless URIs or rejects URIs containing unescaped embedded passwords
    const m = cleaned.match(
      /^postgres(?:ql)?:\/\/([^:@/?#\s]+)(?::([\s\S]*))?@([A-Za-z0-9.-]+)(?::(\d{1,5}))?(?:\/([^?#\s]*))?(?:\?([^#\s]*))?(?:#.*)?$/i
    );
    if (!m) {
      throw new Error('Invalid DATABASE_URL format: could not parse user, host, and port.');
    }
    return {
      user: safeDecodeUriComponent(m[1] || ''),
      embeddedPassword: m[2] || '',
      host: (m[3] || '').toLowerCase(),
      portStr: m[4] || '5432',
      database: m[5] ? safeDecodeUriComponent(m[5]) : 'postgres',
      queryStr: m[6] || '',
    };
  };

  let host = '';
  let portStr = '';
  let user = '';
  let embeddedPassword = '';
  let database = 'postgres';
  let queryStr = '';

  const poolerHostRe = /^[a-z0-9-]+\.pooler\.supabase\.com$/;
  const isAllowedHost = (h) => h === ('db.' + EXPECTED_REF + '.supabase.co') || poolerHostRe.test(h);

  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
      throw new Error('Invalid DATABASE_URL: must start with postgres:// or postgresql://.');
    }
    host = (parsed.hostname || '').toLowerCase();
    portStr = parsed.port || '5432';
    user = safeDecodeUriComponent(parsed.username || '');
    embeddedPassword = safeDecodeUriComponent(parsed.password || '');
    const rawPath = (parsed.pathname || '').replace(/^\/+/, '');
    database = rawPath ? safeDecodeUriComponent(rawPath) : 'postgres';
    queryStr = parsed.search ? parsed.search.slice(1) : '';
    if (!isAllowedHost(host)) {
      const fb = parseWithFallback();
      if (isAllowedHost(fb.host)) {
        host = fb.host;
        portStr = fb.portStr;
        user = fb.user;
        embeddedPassword = fb.embeddedPassword;
        database = fb.database;
        queryStr = fb.queryStr;
      }
    }
  } catch (urlErr) {
    if (urlErr && /must start with/.test(String(urlErr.message || ''))) {
      throw urlErr;
    }
    const fb = parseWithFallback();
    host = fb.host;
    portStr = fb.portStr;
    user = fb.user;
    embeddedPassword = fb.embeddedPassword;
    database = fb.database;
    queryStr = fb.queryStr;
  }

  // Enforce separate password prompt: never accept an actual password embedded inside DATABASE_URL
  if (embeddedPassword && !isPasswordPlaceholder(embeddedPassword)) {
    throw new Error(
      'ABORT: Do not include the password inside DATABASE_URL. ' +
      'Remove the password (or keep [YOUR-PASSWORD]) and enter it at the separate password prompt.'
    );
  }

  if (!/^\d+$/.test(portStr)) {
    throw new Error('Invalid DATABASE_URL: invalid port number.');
  }
  const port = parseInt(portStr, 10);
  if (port < 1 || port > 65535) {
    throw new Error('Invalid DATABASE_URL: port must be between 1 and 65535.');
  }

  const userLower = user.toLowerCase();
  const isDirectTarget = host === ('db.' + EXPECTED_REF + '.supabase.co');
  const isPoolerHost = poolerHostRe.test(host);
  const isPoolerTarget = isPoolerHost && POOLER_USER_RE.test(userLower);
  if (!isDirectTarget && !isPoolerTarget) {
    throw new Error(
      'ABORT: DATABASE_URL host/user does not strictly match meow-staging (' + EXPECTED_REF + ').'
    );
  }
  if (isPoolerHost && port === 6543) {
    throw new Error(
      'ABORT: Transaction Pooler URI (port 6543) is not safe for DDL/migrations. Use Session Pooler URI (port 5432).'
    );
  }

  // Reject insecure sslmode values across all occurrences; discrete sslOptions always enforces strict TLSv1.2+
  const params = new URLSearchParams(queryStr);
  const sslModes = params.getAll('sslmode');
  for (const rawMode of sslModes) {
    const sslMode = String(rawMode || '').toLowerCase();
    if (!['require', 'verify-ca', 'verify-full'].includes(sslMode)) {
      const safeMode = (/^[a-z0-9-]+$/.test(sslMode) && sslMode.length <= 24) ? sslMode : '[invalid]';
      throw new Error('ABORT: Insecure sslmode="' + safeMode + '" is not permitted.');
    }
  }

  return {
    host,
    port,
    user,
    database: database || 'postgres',
    servername: host,
    isPoolerHost,
    modeLabel: isPoolerHost ? ('Session Pooler (' + host + ':' + port + ')') : ('Direct (' + host + ':' + port + ')'),
  };
}

function validateVerbatimPassword(pw) {
  // NEVER trim, URL-decode, or alter ANY character of the password
  if (typeof pw !== 'string' || pw.length === 0) {
    throw new Error('PostgreSQL password cannot be empty.');
  }
  if (/[\x00-\x1F\x7F]/.test(pw)) {
    const details = describeControlChars(pw);
    throw new Error(
      'Invalid PostgreSQL password: contains unsupported control characters. ' +
      'Stage=Node.js runner (stdin password); detected: ' + details + '.'
    );
  }
  return pw;
}

function describeInvisibleChars(value) {
  const s = String(value || '');
  const codes = new Set();
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (
      c === 0x00A0 ||
      (c >= 0x200B && c <= 0x200F) ||
      c === 0x2028 || c === 0x2029 ||
      (c >= 0x202A && c <= 0x202E) ||
      (c >= 0x2066 && c <= 0x2069) ||
      c === 0xFEFF
    ) {
      codes.add('U+' + c.toString(16).toUpperCase().padStart(4, '0'));
    }
  }
  return Array.from(codes).sort();
}

function describePasswordShape(pw) {
  const s = String(pw || '');
  const invisibleCodes = describeInvisibleChars(s);
  return {
    hasLeadingOrTrailingSpace: s.startsWith(' ') || s.endsWith(' '),
    hasOuterBrackets: s.startsWith('[') && s.endsWith(']'),
    hasInvisibleFormatChar: invisibleCodes.length > 0,
    invisibleCodepoints: invisibleCodes,
    hasNonAscii: /[^\x00-\x7F]/.test(s),
    hasPercent: s.includes('%'),
  };
}

const sslOptions = {
  rejectUnauthorized: true,
  minVersion: 'TLSv1.2',
  servername: '',
};

if (sslCaPath) {
  if (!fs.existsSync(sslCaPath)) {
    console.error('ABORT: SslCaPath file not found: ' + sslCaPath);
    process.exit(13);
  }
  sslOptions.ca = fs.readFileSync(sslCaPath, 'utf8');
}

async function runAssertions(client) {
  const failures = [];
  const checkEq = (label, actual, expected) => {
    if (String(actual) === String(expected)) {
      console.log('  [OK]   ' + label + ' = ' + actual);
    } else {
      console.error('  [FAIL] ' + label + ' = ' + actual + ' (expected ' + expected + ')');
      failures.push(label);
    }
  };

  const rlsOff = await client.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND rowsecurity = false ORDER BY tablename"
  );
  checkEq('public tables without RLS', rlsOff.rows.length, 0);
  if (rlsOff.rows.length > 0) {
    console.error('         Missing RLS on: ' + rlsOff.rows.map(r => r.tablename).join(', '));
  }

  const meta = await client.query('SELECT key, value FROM public.schema_metadata ORDER BY key');
  const metaMap = {};
  for (const row of meta.rows) metaMap[row.key] = row.value;
  checkEq('schema_metadata.target_project_ref', metaMap.target_project_ref, EXPECTED_REF);
  checkEq('schema_metadata.foundation_phase', metaMap.foundation_phase, 'p1_foundation');
  checkEq('schema_metadata.p3_rbac_version', metaMap.p3_rbac_version, '1.0.0');
  checkEq('schema_metadata.p4_ops_version', metaMap.p4_ops_version, '1.0.0');
  checkEq('schema_metadata.notifications_version', metaMap.notifications_version, '1.0.0');
  checkEq('schema_metadata.push_recovery_version', metaMap.push_recovery_version, '1.0.0');
  checkEq('schema_metadata.attachment_ownership_version', metaMap.attachment_ownership_version, '1.0.0');

  const countChecks = [
    ['pet_species', 2],
    ['pet_breeds', 53],
    ['pet_colors', 6],
    ['pet_personality_traits', 18],
    ['health_statuses', 3],
    ['vaccination_statuses', 3],
    ['geo_locations', 518],
    ['report_reasons', 5],
    ['support_categories', 5],
    ['admin_roles', 5],
    ['role_permissions', 12],
  ];
  for (const [tbl, expected] of countChecks) {
    const r = await client.query('SELECT count(*)::int AS c FROM public.' + tbl);
    checkEq('row count public.' + tbl, r.rows[0].c, expected);
  }

  const flags = await client.query('SELECT key, enabled FROM public.feature_flags ORDER BY key');
  const enabledFlags = flags.rows.filter(f => f.enabled === true).map(f => f.key);
  checkEq('enabled feature_flags (must stay 0)', enabledFlags.length, 0);
  if (enabledFlags.length > 0) {
    console.error('         Unexpected enabled flags: ' + enabledFlags.join(', '));
  }

  const deferred = await client.query(
    "SELECT code, status, is_visible_in_nav FROM public.app_sections WHERE code IN ('clinics','store','rescue') ORDER BY code"
  );
  const badDeferred = deferred.rows.filter(s => s.status !== 'coming_soon' || s.is_visible_in_nav !== false);
  checkEq('deferred sections kept hidden/coming_soon', badDeferred.length, 0);

  const pubCfg = await client.query('SELECT public.get_public_app_config()::text AS txt');
  const cfgTxt = pubCfg.rows[0].txt || '';
  checkEq('support email hidden from public RPC', !cfgTxt.includes('mgrbusiness50@gmail.com'), true);
  checkEq('privacy URL in public RPC', cfgTxt.includes('meow-website.mgrbusiness50.workers.dev/privacy'), true);
  checkEq('terms URL in public RPC', cfgTxt.includes('meow-website.mgrbusiness50.workers.dev/terms'), true);

  const buckets = await client.query('SELECT id FROM storage.buckets ORDER BY id');
  const bucketList = buckets.rows.map(b => b.id).join(',');
  checkEq(
    'storage.buckets exact set',
    bucketList,
    'avatars,chat-media,custom-stickers,pet-photos,report-attachments,support-attachments'
  );

  const rt = await client.query(
    "SELECT tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' ORDER BY tablename"
  );
  const rtList = rt.rows.map(r => r.tablename).join(',');
  checkEq(
    'supabase_realtime exact tables',
    rtList,
    'contact_requests,conversation_participants,conversations,messages,notifications'
  );

  const replRes = await client.query(
    "SELECT c.relname AS tablename, c.relreplident::text AS replident FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = ANY($1::text[]) ORDER BY c.relname",
    [EXPECTED_RT_TABLES]
  );
  const replBad = EXPECTED_RT_TABLES.filter(t => {
    const row = replRes.rows.find(r => r.tablename === t);
    return !row || row.replident !== 'f';
  });
  checkEq('REPLICA IDENTITY FULL missing tables', replBad.length, 0);
  if (replBad.length > 0) {
    console.error('         Missing REPLICA IDENTITY FULL on: ' + replBad.join(', '));
  }

  const trigRes = await client.query(
    "SELECT c.relname AS tablename, t.tgname AS triggername FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND NOT t.tgisinternal"
  );
  const trigSet = new Set(trigRes.rows.map(r => r.tablename + ':' + r.triggername));
  const missingTrigs = EXPECTED_006_TRIGGERS
    .filter(([tbl, trg]) => !trigSet.has(tbl + ':' + trg))
    .map(([tbl, trg]) => tbl + '.' + trg);
  checkEq('006 notification triggers missing', missingTrigs.length, 0);
  if (missingTrigs.length > 0) {
    console.error('         Missing 006 triggers: ' + missingTrigs.join(', '));
  }

  const requeueRes = await client.query(
    "SELECT p.proretset, pg_get_function_result(p.oid) AS ret_type FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'requeue_retryable_push_outbox' AND pg_get_function_identity_arguments(p.oid) = 'p_batch_limit integer, p_stale_processing_seconds integer'"
  );
  const requeueOk = requeueRes.rows.length === 1 &&
    requeueRes.rows[0].proretset === true &&
    String(requeueRes.rows[0].ret_type || '').includes('push_notification_outbox');
  checkEq('requeue_retryable_push_outbox returns SETOF push_notification_outbox', requeueOk, true);

  // 008 attachment ownership hardening checks
  const helper008Res = await client.query(
    "SELECT p.provolatile::text AS provolatile FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'is_valid_owned_attachment_path' AND pg_get_function_identity_arguments(p.oid) = 'p_owner_id uuid, p_path text'"
  );
  const helper008Ok = helper008Res.rows.length === 1 && helper008Res.rows[0].provolatile === 'i';
  checkEq('008 helper is_valid_owned_attachment_path(uuid, text) immutable', helper008Ok, true);

  const chk008Res = await client.query(
    "SELECT c.conname, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = 'public' AND c.conname IN ('reports_attachment_chk', 'support_attachment_chk')"
  );
  const chk008Map = {};
  for (const r of chk008Res.rows) chk008Map[r.conname] = String(r.def || '');
  const reportsChkOk = chk008Map.reports_attachment_chk &&
    chk008Map.reports_attachment_chk.includes('split_part') &&
    /\(?reporter_id\)?::text/.test(chk008Map.reports_attachment_chk);
  const supportChkOk = chk008Map.support_attachment_chk &&
    chk008Map.support_attachment_chk.includes('split_part') &&
    /\(?user_id\)?::text/.test(chk008Map.support_attachment_chk);
  checkEq('008 reports_attachment_chk enforces reporter_id prefix', Boolean(reportsChkOk), true);
  checkEq('008 support_attachment_chk enforces user_id prefix', Boolean(supportChkOk), true);

  const trig008Missing = [
    ['reports', 'trg_reports_attachment_ownership_guard'],
    ['support_messages', 'trg_support_attachment_ownership_guard'],
  ]
    .filter(([tbl, trg]) => !trigSet.has(tbl + ':' + trg))
    .map(([tbl, trg]) => tbl + '.' + trg);
  checkEq('008 attachment update guard triggers missing', trig008Missing.length, 0);

  const guardFn008Res = await client.query(
    "SELECT p.proname, pg_get_functiondef(p.oid) AS def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN ('guard_report_insert', 'guard_support_message_insert')"
  );
  const guardFn008Map = {};
  for (const r of guardFn008Res.rows) guardFn008Map[r.proname] = String(r.def || '');
  checkEq(
    '008 guard_report_insert validates attachment ownership',
    Boolean(guardFn008Map.guard_report_insert && guardFn008Map.guard_report_insert.includes('is_valid_owned_attachment_path')),
    true
  );
  checkEq(
    '008 guard_support_message_insert validates attachment ownership',
    Boolean(guardFn008Map.guard_support_message_insert && guardFn008Map.guard_support_message_insert.includes('is_valid_owned_attachment_path')),
    true
  );

  const storagePol008Res = await client.query(
    "SELECT policyname, COALESCE(qual, '') AS qual, COALESCE(with_check, '') AS with_check FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname IN ('meow_owner_upload', 'meow_support_att_read', 'meow_report_att_read')"
  );
  const storagePol008Map = {};
  for (const r of storagePol008Res.rows) {
    storagePol008Map[r.policyname] = String(r.qual || '') + ' ' + String(r.with_check || '');
  }
  const hasDotDotGuard = (expr) => expr.includes('\\\\.\\\\.') || expr.includes('\\.\\.') || expr.includes('..');
  checkEq(
    '008 storage policy meow_owner_upload hardened',
    Boolean(storagePol008Map.meow_owner_upload && hasDotDotGuard(storagePol008Map.meow_owner_upload) && storagePol008Map.meow_owner_upload.includes('foldername')),
    true
  );
  checkEq(
    '008 storage policy meow_support_att_read hardened',
    Boolean(storagePol008Map.meow_support_att_read && hasDotDotGuard(storagePol008Map.meow_support_att_read) && storagePol008Map.meow_support_att_read.includes('foldername')),
    true
  );
  checkEq(
    '008 storage policy meow_report_att_read hardened',
    Boolean(storagePol008Map.meow_report_att_read && hasDotDotGuard(storagePol008Map.meow_report_att_read) && storagePol008Map.meow_report_att_read.includes('foldername')),
    true
  );

  const tablesTotal = await client.query("SELECT count(*)::int AS c FROM pg_tables WHERE schemaname = 'public'");
  checkEq('public tables total', tablesTotal.rows[0].c, 42);

  if (failures.length > 0) {
    console.error('ASSERTIONS FAILED: ' + failures.join(', '));
  }
  return failures.length;
}

const PHASE_TABLES = {
  '001_p1_foundation_schema.sql': [
    'app_config_entries', 'app_config_versions', 'app_sections', 'feature_flags',
    'geo_locations', 'health_statuses', 'pet_breeds', 'pet_colors',
    'pet_personality_traits', 'pet_species', 'report_reasons', 'schema_metadata',
    'support_categories', 'vaccination_statuses',
  ],
  '002_p1_reference_seed.sql': [],
  '003_p2_domain_schema.sql': [
    'blocked_users', 'contact_requests', 'conversation_participants', 'conversations',
    'group_adoption_member_traits', 'group_adoption_members', 'message_attachments',
    'messages', 'notifications', 'pet_health_records', 'pet_photos', 'pet_traits',
    'pets', 'profiles', 'reports', 'saved_pets', 'support_messages', 'user_private_details',
  ],
  '004_p3_rbac_security_audit.sql': [
    'admin_audit_logs', 'admin_role_permissions', 'admin_roles',
    'role_permissions', 'user_role_assignments',
  ],
  '005_p4_ops_storage_outbox.sql': [
    'account_deletion_otps', 'email_delivery_outbox', 'push_notification_outbox',
    'storage_cleanup_queue', 'user_push_tokens',
  ],
  '006_notifications_push_completion.sql': [],
  '007_push_outbox_recovery.sql': [],
  '008_attachment_ownership_hardening.sql': [],
};

const ALL_EXPECTED_TABLES = new Set(Object.values(PHASE_TABLES).flat());
const USER_DATA_TABLES = [
  'profiles', 'user_private_details', 'blocked_users', 'pets', 'pet_photos',
  'pet_health_records', 'pet_traits', 'saved_pets', 'contact_requests',
  'conversations', 'conversation_participants', 'messages', 'message_attachments',
  'group_adoption_members', 'group_adoption_member_traits', 'reports',
  'support_messages', 'notifications', 'user_role_assignments', 'admin_audit_logs',
  'user_push_tokens', 'push_notification_outbox', 'email_delivery_outbox',
  'account_deletion_otps', 'storage_cleanup_queue',
];
const EXPECTED_BUCKETS = [
  'avatars', 'chat-media', 'custom-stickers',
  'pet-photos', 'report-attachments', 'support-attachments',
];
const EXPECTED_SEED_COUNTS = [
  ['pet_species', 2],
  ['pet_breeds', 53],
  ['pet_colors', 6],
  ['pet_personality_traits', 18],
  ['health_statuses', 3],
  ['vaccination_statuses', 3],
  ['geo_locations', 518],
  ['report_reasons', 5],
  ['support_categories', 5],
];

async function inspectDatabaseState(client, inReadOnlyTx = false) {
  const tblRes = await client.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename"
  );
  const existing = tblRes.rows.map(r => r.tablename);
  const existingSet = new Set(existing);
  const foreignTables = existing.filter(t => !ALL_EXPECTED_TABLES.has(t));

  let metaMap = {};
  if (existingSet.has('schema_metadata')) {
    const meta = await client.query('SELECT key, value FROM public.schema_metadata ORDER BY key');
    for (const row of meta.rows) metaMap[row.key] = row.value;
  }

  const nonEmptyDataTables = [];
  for (const tbl of USER_DATA_TABLES) {
    if (existingSet.has(tbl)) {
      const r = await client.query('SELECT count(*)::int AS c FROM public.' + tbl);
      if (r.rows[0].c > 0) {
        nonEmptyDataTables.push(tbl + '(' + r.rows[0].c + ')');
      }
    }
  }

  const countIfExists = async (tbl) => {
    if (!existingSet.has(tbl)) return -1;
    const r = await client.query('SELECT count(*)::int AS c FROM public.' + tbl);
    return r.rows[0].c;
  };

  const phaseStatuses = {};
  const missingTablesByPhase = {};
  for (const fname of SQL_FILES) {
    missingTablesByPhase[fname] = PHASE_TABLES[fname].filter(t => !existingSet.has(t));
  }
  const checkTablePhase = (fname) => {
    const required = PHASE_TABLES[fname];
    const present = required.filter(t => existingSet.has(t)).length;
    if (present === 0) return 'MISSING';
    if (present < required.length) return 'PARTIAL';
    return 'COMPLETE';
  };

  phaseStatuses['001_p1_foundation_schema.sql'] = checkTablePhase('001_p1_foundation_schema.sql');

  // 002 seed status (verify all 9 reference tables + metadata)
  if (phaseStatuses['001_p1_foundation_schema.sql'] !== 'COMPLETE') {
    phaseStatuses['002_p1_reference_seed.sql'] =
      (phaseStatuses['001_p1_foundation_schema.sql'] === 'MISSING' && !metaMap.foundation_phase)
        ? 'MISSING'
        : 'PARTIAL';
  } else {
    let allSeedExact = metaMap.target_project_ref === EXPECTED_REF && metaMap.foundation_phase === 'p1_foundation';
    let allSeedZero = !metaMap.foundation_phase;
    for (const [tbl, expected] of EXPECTED_SEED_COUNTS) {
      const cnt = await countIfExists(tbl);
      if (cnt !== expected) allSeedExact = false;
      if (cnt > 0) allSeedZero = false;
    }
    phaseStatuses['002_p1_reference_seed.sql'] = allSeedExact
      ? 'COMPLETE'
      : (allSeedZero ? 'MISSING' : 'PARTIAL');
  }

  phaseStatuses['003_p2_domain_schema.sql'] = checkTablePhase('003_p2_domain_schema.sql');

  const p3TblStatus = checkTablePhase('004_p3_rbac_security_audit.sql');
  if (p3TblStatus === 'COMPLETE' && metaMap.p3_rbac_version === '1.0.0') {
    const rolesC = await countIfExists('admin_roles');
    const permsC = await countIfExists('role_permissions');
    phaseStatuses['004_p3_rbac_security_audit.sql'] = (rolesC === 5 && permsC === 12) ? 'COMPLETE' : 'PARTIAL';
  } else if (p3TblStatus === 'MISSING' && !metaMap.p3_rbac_version) {
    phaseStatuses['004_p3_rbac_security_audit.sql'] = 'MISSING';
  } else {
    phaseStatuses['004_p3_rbac_security_audit.sql'] = 'PARTIAL';
  }

  const p4TblStatus = checkTablePhase('005_p4_ops_storage_outbox.sql');
  let bucketsOk = false;
  let bucketsAny = false;
  let bucketsError = false;
  let missingBuckets = [];
  try {
    if (inReadOnlyTx) {
      await client.query('SAVEPOINT sp_storage_buckets');
    }
    const bRes = await client.query('SELECT id FROM storage.buckets ORDER BY id');
    if (inReadOnlyTx) {
      await client.query('RELEASE SAVEPOINT sp_storage_buckets');
    }
    const bIds = new Set(bRes.rows.map(r => r.id));
    const found = EXPECTED_BUCKETS.filter(id => bIds.has(id)).length;
    bucketsOk = found === EXPECTED_BUCKETS.length;
    bucketsAny = found > 0;
    missingBuckets = EXPECTED_BUCKETS.filter(id => !bIds.has(id));
  } catch (_) {
    if (inReadOnlyTx) {
      try { await client.query('ROLLBACK TO SAVEPOINT sp_storage_buckets'); } catch (_) {}
      try { await client.query('RELEASE SAVEPOINT sp_storage_buckets'); } catch (_) {}
    }
    bucketsError = true;
    missingBuckets = EXPECTED_BUCKETS.slice();
  }
  if (!bucketsError && p4TblStatus === 'COMPLETE' && metaMap.p4_ops_version === '1.0.0' && bucketsOk) {
    phaseStatuses['005_p4_ops_storage_outbox.sql'] = 'COMPLETE';
  } else if (!bucketsError && p4TblStatus === 'MISSING' && !metaMap.p4_ops_version && !bucketsAny) {
    phaseStatuses['005_p4_ops_storage_outbox.sql'] = 'MISSING';
  } else {
    phaseStatuses['005_p4_ops_storage_outbox.sql'] = 'PARTIAL';
  }

  // 006 notifications completion status (metadata + 6 triggers + 5 REPLICA IDENTITY FULL)
  let missingTriggers006 = [];
  let missingReplIdent = [];
  let trigFound006 = 0;
  let replFullFound = 0;
  const trigRes006 = await client.query(
    "SELECT c.relname AS tablename, t.tgname AS triggername FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND NOT t.tgisinternal"
  );
  const trigSet006 = new Set(trigRes006.rows.map(r => r.tablename + ':' + r.triggername));
  for (const [tbl, trg] of EXPECTED_006_TRIGGERS) {
    if (trigSet006.has(tbl + ':' + trg)) trigFound006 += 1;
    else missingTriggers006.push(tbl + '.' + trg);
  }
  const replRes006 = await client.query(
    "SELECT c.relname AS tablename, c.relreplident::text AS replident FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = ANY($1::text[]) ORDER BY c.relname",
    [EXPECTED_RT_TABLES]
  );
  const replMap006 = {};
  for (const row of replRes006.rows) replMap006[row.tablename] = row.replident;
  for (const tbl of EXPECTED_RT_TABLES) {
    if (replMap006[tbl] === 'f') replFullFound += 1;
    else missingReplIdent.push(tbl);
  }
  if (metaMap.notifications_version === '1.0.0' && missingTriggers006.length === 0 && missingReplIdent.length === 0) {
    phaseStatuses['006_notifications_push_completion.sql'] = 'COMPLETE';
  } else if (!metaMap.notifications_version && trigFound006 === 0 && replFullFound === 0) {
    phaseStatuses['006_notifications_push_completion.sql'] = 'MISSING';
  } else {
    phaseStatuses['006_notifications_push_completion.sql'] = 'PARTIAL';
  }

  // 007 push outbox recovery status (metadata + SETOF push_notification_outbox)
  const requeueRes007 = await client.query(
    "SELECT p.proretset, pg_get_function_result(p.oid) AS ret_type FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'requeue_retryable_push_outbox' AND pg_get_function_identity_arguments(p.oid) = 'p_batch_limit integer, p_stale_processing_seconds integer'"
  );
  const requeueIsSetOf = requeueRes007.rows.length === 1 &&
    requeueRes007.rows[0].proretset === true &&
    String(requeueRes007.rows[0].ret_type || '').includes('push_notification_outbox');
  if (metaMap.push_recovery_version === '1.0.0' && requeueIsSetOf) {
    phaseStatuses['007_push_outbox_recovery.sql'] = 'COMPLETE';
  } else if (!metaMap.push_recovery_version && !requeueIsSetOf) {
    phaseStatuses['007_push_outbox_recovery.sql'] = 'MISSING';
  } else {
    phaseStatuses['007_push_outbox_recovery.sql'] = 'PARTIAL';
  }

  // 008 attachment ownership hardening status (metadata + helper + CHECK constraints + insert/update guards)
  const helper008Res = await client.query(
    "SELECT p.provolatile::text AS provolatile FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'is_valid_owned_attachment_path' AND pg_get_function_identity_arguments(p.oid) = 'p_owner_id uuid, p_path text'"
  );
  const helper008Ok = helper008Res.rows.length === 1 && helper008Res.rows[0].provolatile === 'i';
  const helper008Any = helper008Res.rows.length > 0;
  const chk008Res = await client.query(
    "SELECT c.conname, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = 'public' AND c.conname IN ('reports_attachment_chk', 'support_attachment_chk')"
  );
  const chk008Map = {};
  for (const r of chk008Res.rows) chk008Map[r.conname] = String(r.def || '');
  const reportsChk008Ok = Boolean(
    chk008Map.reports_attachment_chk &&
    chk008Map.reports_attachment_chk.includes('split_part') &&
    /\(?reporter_id\)?::text/.test(chk008Map.reports_attachment_chk)
  );
  const supportChk008Ok = Boolean(
    chk008Map.support_attachment_chk &&
    chk008Map.support_attachment_chk.includes('split_part') &&
    /\(?user_id\)?::text/.test(chk008Map.support_attachment_chk)
  );
  const missingTriggers008 = [
    ['reports', 'trg_reports_attachment_ownership_guard'],
    ['support_messages', 'trg_support_attachment_ownership_guard'],
  ]
    .filter(([tbl, trg]) => !trigSet006.has(tbl + ':' + trg))
    .map(([tbl, trg]) => tbl + '.' + trg);
  const guard008Res = await client.query(
    "SELECT p.proname, pg_get_functiondef(p.oid) AS def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN ('guard_report_insert', 'guard_support_message_insert')"
  );
  const guard008Map = {};
  for (const r of guard008Res.rows) guard008Map[r.proname] = String(r.def || '');
  const guardReport008Ok = Boolean(
    guard008Map.guard_report_insert && guard008Map.guard_report_insert.includes('is_valid_owned_attachment_path')
  );
  const guardSupport008Ok = Boolean(
    guard008Map.guard_support_message_insert && guard008Map.guard_support_message_insert.includes('is_valid_owned_attachment_path')
  );
  const attachment008ChecksOk =
    metaMap.attachment_ownership_version === '1.0.0' &&
    helper008Ok &&
    reportsChk008Ok &&
    supportChk008Ok &&
    missingTriggers008.length === 0 &&
    guardReport008Ok &&
    guardSupport008Ok;
  const attachment008AnyPresent =
    Boolean(metaMap.attachment_ownership_version) ||
    helper008Any ||
    reportsChk008Ok ||
    supportChk008Ok ||
    missingTriggers008.length < 2 ||
    guardReport008Ok ||
    guardSupport008Ok;
  if (attachment008ChecksOk) {
    phaseStatuses['008_attachment_ownership_hardening.sql'] = 'COMPLETE';
  } else if (!attachment008AnyPresent) {
    phaseStatuses['008_attachment_ownership_hardening.sql'] = 'MISSING';
  } else {
    phaseStatuses['008_attachment_ownership_hardening.sql'] = 'PARTIAL';
  }

  const allMissing = SQL_FILES.every(f => phaseStatuses[f] === 'MISSING') && existing.length === 0;
  const allComplete = SQL_FILES.every(f => phaseStatuses[f] === 'COMPLETE') && existing.length === ALL_EXPECTED_TABLES.size;
  const hasPartialPhase = SQL_FILES.some(f => phaseStatuses[f] === 'PARTIAL');
  let sawMissing = false;
  let hasOrderGap = false;
  for (const f of SQL_FILES) {
    if (phaseStatuses[f] === 'MISSING') sawMissing = true;
    else if (sawMissing && phaseStatuses[f] === 'COMPLETE') hasOrderGap = true;
  }
  const state = allMissing ? 'clean' : (allComplete ? 'complete_empty' : 'partial');

  return {
    tableCount: existing.length,
    foreignTables,
    metaTargetRef: metaMap.target_project_ref || '',
    nonEmptyDataTables,
    phaseStatuses,
    missingTablesByPhase,
    missingTriggers006,
    missingTriggers008,
    attachment008Ok: attachment008ChecksOk,
    missingReplIdent,
    requeueIsSetOf,
    missingBuckets,
    bucketsError,
    hasPartialPhase,
    hasOrderGap,
    state,
  };
}

let activePasswordForRedaction = '';

(async () => {
  let dbTarget;
  let exactPassword = '';
  let stdinBuf = null;
  let uriLineBuf = null;
  let pwLineBuf = null;
  let rawConnUri = '';
  try {
    stdinBuf = await readStdinPayload();
    const nlIdx = stdinBuf.indexOf(0x0a);
    if (nlIdx === -1) {
      throw new Error('Invalid stdin transfer payload (expected 2 Base64 lines: URI and password).');
    }
    uriLineBuf = Buffer.from(stdinBuf.subarray(0, nlIdx));
    pwLineBuf = Buffer.from(stdinBuf.subarray(nlIdx + 1));
    rawConnUri = decodeCanonicalBase64Utf8(uriLineBuf, 'DATABASE_URL');
    exactPassword = validateVerbatimPassword(decodeCanonicalBase64Utf8(pwLineBuf, 'PostgreSQL password'));
    dbTarget = validateConnectionUri(rawConnUri);
    activePasswordForRedaction = exactPassword;
    sslOptions.servername = dbTarget.servername;
  } catch (err) {
    console.error(sanitizeMessage(err && err.message ? err.message : String(err)));
    process.exitCode = 10;
    return;
  } finally {
    rawConnUri = '';
    if (uriLineBuf) uriLineBuf.fill(0);
    if (pwLineBuf) pwLineBuf.fill(0);
    if (stdinBuf) stdinBuf.fill(0);
  }

  const client = new Client({
    host: dbTarget.host,
    port: dbTarget.port,
    user: dbTarget.user,
    password: exactPassword,
    database: dbTarget.database,
    ssl: sslOptions,
    connectionTimeoutMillis: 20000,
    statement_timeout: 120000,
  });

  try {
    console.log('  -> Connecting via ' + dbTarget.modeLabel + ' (strict TLSv1.2+ mode) ...');
    await client.connect();
    const who = await client.query("SELECT current_database() AS db, version() AS ver");
    console.log('  [OK]   Connected to DB: ' + who.rows[0].db);

    if (mode === 'verify') {
      await client.query('BEGIN READ ONLY');
      try {
        const info = await inspectDatabaseState(client, true);
        console.log('  [INFO] Database state: ' + info.state + ' (' + info.tableCount + ' of ' + ALL_EXPECTED_TABLES.size + ' expected tables in public)');
        if (info.metaTargetRef && info.metaTargetRef !== EXPECTED_REF) {
          console.error('  [FAIL] schema_metadata.target_project_ref = "' + info.metaTargetRef + '" (expected "' + EXPECTED_REF + '")');
        }
        if (info.foreignTables.length > 0) {
          console.warn('  [WARN] Unexpected non-Meow tables in schema public: ' + info.foreignTables.join(', '));
        }
        if (info.nonEmptyDataTables.length > 0) {
          console.log('  [INFO] Non-empty user/operational tables: ' + info.nonEmptyDataTables.join(', '));
        }
        for (const fname of SQL_FILES) {
          console.log('         ' + info.phaseStatuses[fname].padEnd(8) + ' ' + fname);
          const missingTbls = info.missingTablesByPhase[fname] || [];
          if (missingTbls.length > 0) {
            console.log('           Missing tables (' + missingTbls.length + '): ' + missingTbls.join(', '));
          }
        }
        if (info.bucketsError) {
          console.warn('  [WARN] Could not inspect storage.buckets (missing relation or insufficient privilege).');
        } else if (info.missingBuckets.length > 0) {
          console.log('           Missing storage buckets (' + info.missingBuckets.length + '): ' + info.missingBuckets.join(', '));
        }

        if (info.missingTriggers006 && info.missingTriggers006.length > 0 && info.state !== 'clean') {
          console.log('           Missing 006 triggers (' + info.missingTriggers006.length + '): ' + info.missingTriggers006.join(', '));
        }
        if (info.missingReplIdent && info.missingReplIdent.length > 0 && info.state !== 'clean') {
          console.log('           Missing REPLICA IDENTITY FULL (' + info.missingReplIdent.length + '): ' + info.missingReplIdent.join(', '));
        }
        if (!info.requeueIsSetOf && info.state !== 'clean') {
          console.log('           requeue_retryable_push_outbox does not yet return SETOF push_notification_outbox');
        }
        if (info.missingTriggers008 && info.missingTriggers008.length > 0 && info.state !== 'clean') {
          console.log('           Missing 008 attachment triggers (' + info.missingTriggers008.length + '): ' + info.missingTriggers008.join(', '));
        }

        if (info.state === 'clean') {
          console.log('  [INFO] Database is EMPTY (0 expected Meow tables present). No assertions executed; safe to apply 001..008.');
          process.exitCode = 0;
          return;
        }
        if (info.state === 'partial' || info.hasPartialPhase || info.hasOrderGap) {
          if (info.hasOrderGap) {
            console.error('  [FAIL] Out-of-order SQL phase gap detected.');
          }
          if (info.hasPartialPhase) {
            console.error('  [FAIL] One or more SQL phases are PARTIAL. Reconcile manually before applying SQL.');
          } else {
            console.log('  [INFO] Schema is incomplete with zero PARTIAL phases. Review missing tables above before resuming.');
          }
          process.exitCode = 20;
          return;
        }

        const assertionFailures = await runAssertions(client);
        if (assertionFailures > 0 || (info.metaTargetRef && info.metaTargetRef !== EXPECTED_REF)) {
          process.exitCode = 20;
        }
      } finally {
        try { await client.query('ROLLBACK'); } catch (_) {}
      }
      return;
    }

    if (mode === 'apply') {
      const info = await inspectDatabaseState(client);

      if (info.metaTargetRef && info.metaTargetRef !== EXPECTED_REF) {
        console.error('ABORT: schema_metadata.target_project_ref is "' + info.metaTargetRef + '" (expected "' + EXPECTED_REF + '").');
        process.exitCode = 17;
        return;
      }

      if (info.foreignTables.length > 0) {
        console.error('ABORT: Found unexpected non-Meow tables in schema public: ' + info.foreignTables.join(', '));
        process.exitCode = 17;
        return;
      }

      if (info.nonEmptyDataTables.length > 0) {
        console.error('ABORT: Target database already contains user/operational data: ' + info.nonEmptyDataTables.join(', '));
        console.error('       Refusing to re-apply clean-start SQL even with -AllowReapply.');
        process.exitCode = 12;
        return;
      }

      console.log('  [INFO] Pre-flight state: ' + info.state + ' (' + info.tableCount + ' tables in public)');
      if (info.state !== 'clean') {
        for (const fname of SQL_FILES) {
          console.log('         ' + info.phaseStatuses[fname].padEnd(8) + ' ' + fname);
        }
      }

      if (info.hasPartialPhase || info.hasOrderGap) {
        console.error('ABORT: Detected PARTIAL or out-of-order SQL phase state on meow-staging.');
        console.error('       Automatic re-execution of PARTIAL phases is BLOCKED even with -AllowReapply.');
        console.error('       Inspect manually with -VerifyOnly and reconcile before resuming.');
        process.exitCode = 11;
        return;
      }

      if (info.state !== 'clean' && !allowReapply) {
        if (info.state === 'complete_empty') {
          console.error('ABORT: All 8 phases (001..008) are already complete on meow-staging.');
          console.error('       Re-run with -VerifyOnly to inspect, or -SkipSql to deploy only Edge Functions.');
        } else {
          console.error('ABORT: Detected prior completed phase(s) with remaining MISSING phase(s) on meow-staging.');
          console.error('       Re-run with -VerifyOnly to inspect, or -AllowReapply to safely resume MISSING phases only (zero user data and zero PARTIAL phases confirmed).');
        }
        process.exitCode = 11;
        return;
      }

      if (info.state === 'complete_empty' && allowReapply) {
        console.log('  [INFO] All 8 phases already COMPLETE; skipping SQL and running assertions only.');
      }

      for (const fname of SQL_FILES) {
        if (info.state !== 'clean' && info.phaseStatuses[fname] === 'COMPLETE') {
          console.log('  [SKIP] ' + fname + ' (already COMPLETE)');
          continue;
        }
        if (info.phaseStatuses[fname] === 'PARTIAL') {
          console.error('ABORT: Refusing to re-apply PARTIAL phase: ' + fname);
          process.exitCode = 11;
          return;
        }
        const fpath = path.join(foundationDir, fname);
        const sql = fs.readFileSync(fpath, 'utf8');
        console.log('  -> Applying ' + fname + ' ...');
        try {
          await client.query(sql);
          console.log('  [OK]   Applied ' + fname);
        } catch (err) {
          // Ensure aborted transaction is rolled back before exiting
          try { await client.query('ROLLBACK'); } catch (_) {}
          const safeErr = sanitizeMessage(err && err.message ? err.message : String(err));
          console.error('  [FAIL] Error in ' + fname + ': ' + safeErr);
          process.exitCode = 15;
          return;
        }
      }
    }

    const assertionFailures = await runAssertions(client);
    if (assertionFailures > 0) {
      process.exitCode = 20;
    }
  } catch (err) {
    const code = err && err.code ? String(err.code) : '';
    const rawMsg = err && err.message ? String(err.message) : String(err);
    const msg = sanitizeMessage(rawMsg);
    if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(code + ' ' + rawMsg)) {
      console.error('  [FAIL] TLS certificate verification failed (' + (code || 'TLS_ERROR') + '): ' + msg);
      console.error('         Download prod-ca-2021.crt from Supabase Dashboard -> Project Settings -> Database -> SSL Configuration,');
      console.error('         then re-run with: -SslCaPath .\\prod-ca-2021.crt');
      console.error('         Certificate verification is never disabled.');
      process.exitCode = 16;
    } else if (code === '28P01' || /password authentication failed/i.test(rawMsg)) {
      const shape = describePasswordShape(activePasswordForRedaction);
      const userMatchesPooler = dbTarget.isPoolerHost
        ? String(POOLER_USER_RE.test(dbTarget.user.toLowerCase()))
        : 'n/a (direct host)';
      console.error('  [FAIL] PostgreSQL authentication failed (' + (code || 'AUTH_ERROR') + '): ' + msg);
      console.error('         Safe diagnostic (no password, length, or URI printed):');
      console.error('           endpoint                 : ' + dbTarget.modeLabel + ' db=' + dbTarget.database);
      console.error('           user_matches_staging_ref : ' + userMatchesPooler);
      console.error('           pw_outer_space           : ' + String(shape.hasLeadingOrTrailingSpace));
      console.error('           pw_outer_brackets        : ' + String(shape.hasOuterBrackets));
      console.error('           pw_invisible_chars       : ' + (shape.hasInvisibleFormatChar ? shape.invisibleCodepoints.join(',') : 'false'));
      console.error('           pw_non_ascii             : ' + String(shape.hasNonAscii));
      console.error('           pw_contains_percent      : ' + String(shape.hasPercent));
      console.error('         Note: On Supabase Session Pooler, errors always report role "postgres" even when <role>.<ref> is sent.');
      process.exitCode = 18;
    } else {
      console.error('  [FAIL] Database error: ' + msg);
      process.exitCode = 14;
    }
  } finally {
    exactPassword = '';
    activePasswordForRedaction = '';
    try { await client.end(); } catch (_) {}
  }
})();

function sanitizeMessage(text) {
  let out = String(text || '');
  if (activePasswordForRedaction && activePasswordForRedaction.length > 0) {
    out = out.split(activePasswordForRedaction).join('[REDACTED]');
    try {
      const enc = encodeURIComponent(activePasswordForRedaction);
      if (enc && enc !== activePasswordForRedaction) out = out.split(enc).join('[REDACTED]');
    } catch (_) {}
  }
  return out;
}
'@
    Set-Content -Path $runnerPath -Value $runnerJs -Encoding ASCII

    $runnerExitCode = -1
    $proc = $null
    $prevErrorAction = $ErrorActionPreference
    try {
      $ErrorActionPreference = 'Continue'
      $env:MEOW_STAGING_DB_URL_B64 = $null
      $env:MEOW_STAGING_DB_URL = $null
      if (-not [string]::IsNullOrWhiteSpace($ResolvedCaPath)) {
        $env:MEOW_STAGING_SSL_CA_PATH = $ResolvedCaPath
      } else {
        $env:MEOW_STAGING_SSL_CA_PATH = $null
      }

      $runnerArgs = @($runnerPath, $Mode, $FoundationDir, ($AllowReapplyFlag.ToString().ToLowerInvariant()))
      $psi = New-Object System.Diagnostics.ProcessStartInfo
      $psi.FileName = $nodeExe
      $psi.Arguments = (($runnerArgs | ForEach-Object { ConvertTo-NativeArg $_ }) -join ' ')
      $psi.UseShellExecute = $false
      $psi.RedirectStandardInput = $true
      $psi.RedirectStandardOutput = $false
      $psi.RedirectStandardError = $false
      $psi.CreateNoWindow = $false
      foreach ($blockedEnvVar in @('NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_OPTIONS')) {
        if ($psi.EnvironmentVariables.ContainsKey($blockedEnvVar)) {
          [void]$psi.EnvironmentVariables.Remove($blockedEnvVar)
        }
      }

      $proc = [System.Diagnostics.Process]::Start($psi)
      if ($null -eq $proc) {
        throw 'Failed to start node runner process.'
      }

      $stdinStream = $proc.StandardInput.BaseStream
      try {
        $stdinStream.Write($UriB64Bytes, 0, $UriB64Bytes.Length)
        $stdinStream.WriteByte(0x0A)
        $stdinStream.Write($PasswordB64Bytes, 0, $PasswordB64Bytes.Length)
        $stdinStream.WriteByte(0x0A)
        $stdinStream.Flush()
      } finally {
        $proc.StandardInput.Close()
        if ($null -ne $UriB64Bytes) { [Array]::Clear($UriB64Bytes, 0, $UriB64Bytes.Length) }
        if ($null -ne $PasswordB64Bytes) { [Array]::Clear($PasswordB64Bytes, 0, $PasswordB64Bytes.Length) }
      }

      $proc.WaitForExit()
      $runnerExitCode = $proc.ExitCode
    } finally {
      $ErrorActionPreference = $prevErrorAction
      if ($null -ne $proc) {
        $proc.Dispose()
        $proc = $null
      }
      $env:MEOW_STAGING_DB_URL_B64 = $null
      $env:MEOW_STAGING_DB_URL = $null
      $env:MEOW_STAGING_SSL_CA_PATH = $null
      if ($null -ne $UriB64Bytes) { [Array]::Clear($UriB64Bytes, 0, $UriB64Bytes.Length) }
      if ($null -ne $PasswordB64Bytes) { [Array]::Clear($PasswordB64Bytes, 0, $PasswordB64Bytes.Length) }
    }
    if ($runnerExitCode -ne 0) {
      throw ("Database runner exited with code " + $runnerExitCode)
    }
  } finally {
    [Environment]::SetEnvironmentVariable('NODE_TLS_REJECT_UNAUTHORIZED', $prevNodeTlsEnv, 'Process')
    [Environment]::SetEnvironmentVariable('NODE_OPTIONS', $prevNodeOptsEnv, 'Process')
    $env:MEOW_STAGING_DB_URL_B64 = $null
    $env:MEOW_STAGING_DB_URL = $null
    $env:MEOW_STAGING_SSL_CA_PATH = $null
    if ($null -ne $UriB64Bytes) { [Array]::Clear($UriB64Bytes, 0, $UriB64Bytes.Length) }
    if ($null -ne $PasswordB64Bytes) { [Array]::Clear($PasswordB64Bytes, 0, $PasswordB64Bytes.Length) }
    if (Test-Path $tempDir) {
      Remove-Item -Path $tempDir -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}

function Invoke-SupabaseCli([string[]]$CliArgs, [bool]$HasGlobal) {
  $cliExitCode = -1
  $prevErrorAction = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $global:LASTEXITCODE = 0
    if ($HasGlobal) {
      $supaCmd = Get-AppCommand 'supabase'
      if ($null -eq $supaCmd) {
        throw 'supabase CLI executable was not found on PATH.'
      }
      & $supaCmd.Source @CliArgs
    } else {
      $npxCmd = Get-AppCommand 'npx.cmd'
      if ($null -eq $npxCmd) {
        throw 'npx.cmd was not found on PATH. Ensure Node.js LTS is installed and reopen PowerShell.'
      }
      $npxArgs = @('--yes', 'supabase@latest') + $CliArgs
      & $npxCmd.Source @npxArgs
    }
    $cliExitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevErrorAction
  }
  if ($cliExitCode -ne 0) {
    throw ("Supabase CLI failed with exit code " + $cliExitCode + " for args: " + ($CliArgs -join ' '))
  }
}

# ===========================================================================
# MAIN EXECUTION
# ===========================================================================
Write-Host ''
Write-Host '================================================================' -ForegroundColor Magenta
Write-Host '  Meow P7 Staging Deployer (Windows 10 / PowerShell 5.1)' -ForegroundColor Magenta
Write-Host ('  EXCLUSIVELY LOCKED TO: ' + $ExpectedRef + ' (meow-staging)') -ForegroundColor Magenta
Write-Host '================================================================' -ForegroundColor Magenta

$paths = Resolve-RepoPaths
Assert-LocalBundle $paths
$tools = Check-LocalTools

if ($DryRun) {
  [void](Invoke-HttpSmokeChecks)
  Write-Section 'Dry-Run Summary'
  Write-Ok 'Dry-run finished cleanly. Zero database writes, zero cloud changes.'
  Write-Host '  Next: Run without -DryRun when ready to deploy to meow-staging.' -ForegroundColor White
  exit 0
}

if (-not $VerifyOnly) {
  Write-Section 'Confirmation Required'
  Write-Host ("  Target project : meow-staging (" + $ExpectedRef + ")") -ForegroundColor Yellow
  Write-Host ("  SQL 001..005   : " + ($(if ($SkipSql) { 'SKIP' } else { 'APPLY' }))) -ForegroundColor Yellow
  Write-Host ("  Edge Functions : " + ($(if ($SkipFunctions) { 'SKIP' } else { 'DEPLOY (5 functions via API, no Docker)' }))) -ForegroundColor Yellow
  $confirm = Read-Host 'Type exactly xpqddjbccaqqygrmhkme to confirm'
  if ($confirm -cne $ExpectedRef) {
    Write-Fail 'Confirmation did not match. Aborted with zero changes.'
    exit 1
  }
}

# Ensure Node.js is ready before DB runner or npx supabase
$nodeReady = Ensure-NodeTool
if (-not $nodeReady) {
  throw 'Node.js is required to run the database script without Docker/psql. Please install Node.js LTS and re-run.'
}

# SQL Apply / Verify phase
if ((-not $SkipSql) -or $VerifyOnly) {
  $mode = if ($VerifyOnly) { 'verify' } else { 'apply' }
  Write-Section ("3. Database " + $mode.ToUpperInvariant() + " (001..005 + Strict Assertions)")
  Write-Host '  Find URI in Supabase Dashboard -> meow-staging -> Connect -> Session pooler (port 5432, IPv4 compatible).' -ForegroundColor Gray
  Write-Host '  Do NOT use Transaction pooler (port 6543).' -ForegroundColor Gray
  $resolvedCa = ''
  if (-not [string]::IsNullOrWhiteSpace($SslCaPath)) {
    if (-not (Test-Path $SslCaPath)) {
      throw ("SslCaPath file not found: " + $SslCaPath)
    }
    $resolvedCa = (Resolve-Path $SslCaPath).Path
    Write-Ok ("TLS verification enabled with custom CA: " + $resolvedCa)
  } else {
    Write-Ok 'TLS verification enabled (strict system trust store, TLSv1.2+)'
  }

  Write-Host '  Paste the Session Pooler URI WITHOUT your password (or keep [YOUR-PASSWORD]).' -ForegroundColor Gray
  Write-Host '  You will enter the PostgreSQL password separately at the next hidden prompt.' -ForegroundColor Gray

  $secUrl = $null
  $secPw = $null
  $plainUrl = ''
  $cleanedUrl = ''
  $uriUtf8Bytes = $null
  $uriB64Bytes = $null
  $pwB64Bytes = $null
  try {
    # Clear any pre-existing DB credential env vars defensively (stdin pipe only)
    $env:MEOW_STAGING_DB_URL = $null
    $env:MEOW_STAGING_DB_URL_B64 = $null
    $env:MEOW_STAGING_SSL_CA_PATH = $null

    $secUrl = Read-Host 'Paste meow-staging Session Pooler URI (no password, or [YOUR-PASSWORD])' -AsSecureString
    if ($null -eq $secUrl -or $secUrl.Length -eq 0) {
      throw 'DATABASE_URL cannot be empty.'
    }
    $plainUrl = ConvertFrom-SecureStringToPlain $secUrl
    if ([string]::IsNullOrWhiteSpace($plainUrl)) {
      throw 'DATABASE_URL cannot be empty.'
    }

    $cleanedUrl = Remove-OuterInvisibleChars $plainUrl
    if ($cleanedUrl -cne $plainUrl) {
      Write-Host '  [INFO] Trimmed outer whitespace/line-break or invisible paste marks from URI.' -ForegroundColor Gray
    }
    if ([string]::IsNullOrWhiteSpace($cleanedUrl)) {
      throw 'DATABASE_URL cannot be empty.'
    }

    $ctrlReport = @(Get-ControlCharSummary $cleanedUrl)
    if ($ctrlReport.Count -gt 0) {
      $summaryText = ($ctrlReport -join '; ')
      Write-Fail 'Invalid DATABASE_URL: contains unsupported control characters.'
      Write-Host ('         Stage    : URI Read-Host -AsSecureString (before Node.js transfer)') -ForegroundColor Yellow
      Write-Host ('         Detected : ' + $summaryText) -ForegroundColor Yellow
      if ($summaryText -like '*0x16*') {
        Write-Host '         Tip      : In Windows 10 PowerShell 5.1, Ctrl+V can insert 0x16 (SYN). Paste using right-click or Shift+Insert instead.' -ForegroundColor Yellow
      }
      if ($summaryText -like '*0x0D*' -or $summaryText -like '*0x0A*' -or $summaryText -like '*0x09*') {
        Write-Host '         Tip      : Remove wrapped line breaks or tabs inside the pasted URI (ensure it is a single line).' -ForegroundColor Yellow
      }
      if ($summaryText -like '*0x1B*' -or $summaryText -like '*0x08*') {
        Write-Host '         Tip      : Avoid arrow/editing keys inside hidden input; paste cleanly on a fresh prompt.' -ForegroundColor Yellow
      }
      throw 'DATABASE_URL rejected due to control characters detected during hidden input.'
    }

    $utf8Strict = New-Object System.Text.UTF8Encoding($false, $true)
    $uriUtf8Bytes = $utf8Strict.GetBytes($cleanedUrl)
    $uriB64Bytes = ConvertTo-Base64Bytes $uriUtf8Bytes
    [Array]::Clear($uriUtf8Bytes, 0, $uriUtf8Bytes.Length)
    $uriUtf8Bytes = $null
    $plainUrl = ''
    $cleanedUrl = ''
    $secUrl.Dispose()
    $secUrl = $null

    $secPw = Read-Host 'Enter PostgreSQL password (hidden, never saved, sent verbatim)' -AsSecureString
    if ($null -eq $secPw -or $secPw.Length -eq 0) {
      throw 'PostgreSQL password cannot be empty.'
    }

    $pwRes = ConvertFrom-SecureStringToB64Bytes $secPw
    $secPw.Dispose()
    $secPw = $null

    $pwCtrl = @($pwRes.ControlReport)
    if ($pwCtrl.Count -gt 0) {
      $pwSummaryText = ($pwCtrl -join '; ')
      Write-Fail 'Invalid PostgreSQL password: contains unsupported control characters.'
      Write-Host ('         Stage    : Password Read-Host -AsSecureString (before Node.js transfer)') -ForegroundColor Yellow
      Write-Host ('         Detected : ' + $pwSummaryText) -ForegroundColor Yellow
      if ($pwSummaryText -like '*0x16*') {
        Write-Host '         Tip      : In Windows 10 PowerShell 5.1, Ctrl+V can insert 0x16 (SYN). Paste using right-click or Shift+Insert instead.' -ForegroundColor Yellow
      }
      if ($pwSummaryText -like '*0x1B*' -or $pwSummaryText -like '*0x08*') {
        Write-Host '         Tip      : Avoid arrow/editing keys inside hidden input; paste cleanly on a fresh prompt.' -ForegroundColor Yellow
      }
      throw 'PostgreSQL password rejected due to control characters detected during hidden input.'
    }

    $pwB64Bytes = [byte[]]$pwRes.B64Bytes
    if ($null -eq $pwB64Bytes -or $pwB64Bytes.Length -eq 0) {
      throw 'PostgreSQL password cannot be empty.'
    }

    Invoke-NodePgRunner $paths.FoundationDir $mode ([bool]$AllowReapply) $resolvedCa $uriB64Bytes $pwB64Bytes
  } finally {
    if ($null -ne $uriUtf8Bytes) {
      [Array]::Clear($uriUtf8Bytes, 0, $uriUtf8Bytes.Length)
      $uriUtf8Bytes = $null
    }
    if ($null -ne $uriB64Bytes) {
      [Array]::Clear($uriB64Bytes, 0, $uriB64Bytes.Length)
      $uriB64Bytes = $null
    }
    if ($null -ne $pwB64Bytes) {
      [Array]::Clear($pwB64Bytes, 0, $pwB64Bytes.Length)
      $pwB64Bytes = $null
    }
    $plainUrl = ''
    $cleanedUrl = ''
    if ($null -ne $secUrl) {
      $secUrl.Dispose()
      $secUrl = $null
    }
    if ($null -ne $secPw) {
      $secPw.Dispose()
      $secPw = $null
    }
    $env:MEOW_STAGING_DB_URL_B64 = $null
    $env:MEOW_STAGING_DB_URL = $null
    $env:MEOW_STAGING_SSL_CA_PATH = $null
  }
}

# Edge Functions deployment phase (uses API bundling, NO Docker required)
if ((-not $VerifyOnly) -and (-not $SkipFunctions)) {
  Write-Section '4. Edge Functions Deployment (No Docker Required)'
  Push-Location $paths.RepoRoot
  try {
    Write-Host '  Checking Supabase CLI authentication (opens browser login if needed)...' -ForegroundColor Gray
    try {
      Invoke-SupabaseCli @('projects', 'list') $tools.HasSupabase
    } catch {
      Invoke-SupabaseCli @('login') $tools.HasSupabase
    }

    Invoke-SupabaseCli @('link', '--project-ref', $ExpectedRef) $tools.HasSupabase

    foreach ($fn in $UserJwtFunctions) {
      Write-Host ("  -> Deploying " + $fn + " (verify_jwt=true) ...") -ForegroundColor Gray
      Invoke-SupabaseCli @('functions', 'deploy', $fn, '--project-ref', $ExpectedRef, '--use-api') $tools.HasSupabase
      Write-Ok ("Deployed " + $fn)
    }

    foreach ($fn in $SecretFunctions) {
      Write-Host ("  -> Deploying " + $fn + " (verify_jwt=false, secret-guarded in code) ...") -ForegroundColor Gray
      Invoke-SupabaseCli @('functions', 'deploy', $fn, '--no-verify-jwt', '--project-ref', $ExpectedRef, '--use-api') $tools.HasSupabase
      Write-Ok ("Deployed " + $fn)
    }
  } finally {
    Pop-Location
  }
}

# Final HTTP smoke checks
$expectDeployed = ((-not $SkipFunctions) -and (-not $VerifyOnly))
$smokeWarnings = Invoke-HttpSmokeChecks -ExpectFunctionsDeployed:$expectDeployed

Write-Section 'Manual Dashboard Steps (Zero Secrets Stored on Disk)'
Write-Host '  1. Edge Functions -> Secrets (enter directly in Supabase Dashboard):' -ForegroundColor White
Write-Host '     ENVIRONMENT=staging | ALLOWED_ORIGINS=https://localhost,capacitor://localhost' -ForegroundColor Gray
Write-Host '     EMAIL_PROVIDER=brevo | EMAIL_FROM | BREVO_API_KEY | ACCOUNT_DELETION_OTP_SECRET' -ForegroundColor Gray
Write-Host '     FIREBASE_SERVICE_ACCOUNT_JSON (or FIREBASE_PROJECT_ID / CLIENT_EMAIL / PRIVATE_KEY)' -ForegroundColor Gray
Write-Host '     PUSH_WEBHOOK_SECRET | BACKGROUND_JOBS_SECRET' -ForegroundColor Gray
Write-Host '  2. Authentication -> Providers -> Google + Redirect URL: com.meow.app://auth-callback' -ForegroundColor White
Write-Host '  3. Database -> Webhooks: public.push_notification_outbox (INSERT + UPDATE) -> send-push-notification (x-webhook-secret)' -ForegroundColor White
Write-Host '  4. Cron (every 2 min, timeout 60000ms): POST process-background-jobs (x-worker-secret from Vault) - see supabase/admin/PUSH_OUTBOX_OPERATIONS.md' -ForegroundColor White
Write-Host '  5. Seed your first super_admin in public.user_role_assignments.' -ForegroundColor White

Write-Section 'Finished'
if ($smokeWarnings -gt 0) {
  Write-Warn ("Completed with " + $smokeWarnings + " HTTP smoke warning(s). Review output above.")
} else {
  Write-Ok 'All automated checks passed on meow-staging!'
}
