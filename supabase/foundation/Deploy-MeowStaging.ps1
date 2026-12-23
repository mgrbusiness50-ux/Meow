<#
.SYNOPSIS
  Meow P7 -- Single-file Windows 10 / PowerShell 5.1 Staging Deployer & Verifier.

.DESCRIPTION
  Deploys supabase/foundation/001..007 and the 5 Edge Functions EXCLUSIVELY to:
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
  Skips applying SQL files 001..007.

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
  '007_push_outbox_recovery.sql'
)

$UserJwtFunctions = @(
  'admin-moderation',
  'send-support-email',
  'delete-account'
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

function Get-ControlCharSummary([string]$Value) {
  if ([string]::IsNullOrEmpty($Value)) { return }
  $result = New-Object 'System.Collections.Generic.List[string]'

  $chars = $Value.ToCharArray()
  $len = $chars.Length
  $firstNonCtrl = -1
  $lastNonCtrl = -1
  for ($i = 0; $i -lt $len; $i++) {
    $c = [int]$chars[$i]
    if (-not (($c -ge 0 -and $c -le 31) -or $c -eq 127)) {
      if ($firstNonCtrl -eq -1) { $firstNonCtrl = $i }
      $lastNonCtrl = $i
    }
  }

  $counts = @{}
  $zones = @{}
  for ($i = 0; $i -lt $len; $i++) {
    $c = [int]$chars[$i]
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

function Invoke-NodePgRunner($FoundationDir, [string]$Mode, [bool]$AllowReapplyFlag, [string]$ResolvedCaPath, [string]$DbUrlB64) {
  $tempDir = Join-Path $env:TEMP ('meow-p7-pg-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
  try {
    # Defensively clear any pre-existing DB credential env vars before running npm.cmd / verifyScript
    $env:MEOW_STAGING_DB_URL_B64 = $null
    $env:MEOW_STAGING_DB_URL = $null
    $env:MEOW_STAGING_SSL_CA_PATH = $null

    $pkgJson = '{"name":"meow-p7-temp-pg","private":true}'
    Set-Content -Path (Join-Path $tempDir 'package.json') -Value $pkgJson -Encoding ASCII

    $nodeCmdInfo = Get-AppCommand 'node'
    if ($null -eq $nodeCmdInfo) {
      throw 'node was not found on PATH. Ensure Node.js LTS is installed and reopen PowerShell.'
    }
    $nodeExe = $nodeCmdInfo.Source

    $npmCmdInfo = Get-Command 'npm.cmd' -CommandType Application -ErrorAction SilentlyContinue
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
const SQL_FILES = [
  '001_p1_foundation_schema.sql',
  '002_p1_reference_seed.sql',
  '003_p2_domain_schema.sql',
  '004_p3_rbac_security_audit.sql',
  '005_p4_ops_storage_outbox.sql',
  '006_notifications_push_completion.sql',
  '007_push_outbox_recovery.sql',
];

const mode = process.argv[2]; // 'apply' | 'verify'
const foundationDir = process.argv[3];
const allowReapply = process.argv[4] === 'true';
const rawDbUrlB64 = process.env.MEOW_STAGING_DB_URL_B64 || '';
const sslCaPath = process.env.MEOW_STAGING_SSL_CA_PATH || '';
delete process.env.MEOW_STAGING_DB_URL_B64;
delete process.env.MEOW_STAGING_DB_URL;
delete process.env.MEOW_STAGING_SSL_CA_PATH;

const inputSource = 'MEOW_STAGING_DB_URL_B64';
if (!rawDbUrlB64) {
  console.error('Invalid DATABASE_URL transfer payload (missing required Base64 env MEOW_STAGING_DB_URL_B64).');
  process.exit(10);
}
const compactB64 = rawDbUrlB64.trim();
if (compactB64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(compactB64)) {
  console.error('Invalid DATABASE_URL transfer payload (invalid Base64 format from ' + inputSource + ').');
  process.exit(10);
}
const rawBuf = Buffer.from(compactB64, 'base64');
let rawDbUrl = '';
try {
  if (rawBuf.toString('base64') !== compactB64) {
    console.error('Invalid DATABASE_URL transfer payload (non-canonical Base64 from ' + inputSource + ').');
    process.exit(10);
  }
  rawDbUrl = rawBuf.toString('utf8');
} finally {
  rawBuf.fill(0);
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

function validateAndNormalizeDbUrl(urlStr) {
  // Strip outer whitespace and invisible clipboard BOM/zero-width/bidi marks only
  const cleaned = String(urlStr || '')
    .replace(/^[\s\uFEFF\u200B-\u200F\u202A-\u202E\u2066-\u2069\u00A0]+|[\s\uFEFF\u200B-\u200F\u202A-\u202E\u2066-\u2069\u00A0]+$/g, '');
  if (!cleaned) {
    throw new Error('DATABASE_URL cannot be empty.');
  }
  if (/[\x00-\x1F\x7F]/.test(cleaned)) {
    const details = describeControlChars(cleaned);
    throw new Error(
      'Invalid DATABASE_URL: contains unsupported control characters. ' +
      'Stage=Node.js runner (source=' + inputSource + '); detected: ' + details + '.'
    );
  }
  if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
    throw new Error('DATABASE_URL must not be wrapped in quotes. Paste the raw URI only.');
  }
  if (!/^postgres(?:ql)?:\/\//i.test(cleaned)) {
    throw new Error('Invalid DATABASE_URL: must start with postgres:// or postgresql://.');
  }
  if (!cleaned.includes('@')) {
    throw new Error('Invalid DATABASE_URL: missing "@" separator between credentials and host.');
  }

  const parseWithFallback = () => {
    // Fallback parser for Postgres URIs whose password contains unescaped #, ?, /, [, ], %, or @
    const m = cleaned.match(
      /^postgres(?:ql)?:\/\/([^:@/?#\s]+):([\s\S]*)@([A-Za-z0-9.-]+)(?::(\d{1,5}))?(?:\/([^?#\s]*))?(?:\?([^#\s]*))?(?:#.*)?$/i
    );
    if (!m) {
      throw new Error('Invalid DATABASE_URL format: could not parse user, password, host, and port.');
    }
    return {
      user: safeDecodeUriComponent(m[1] || ''),
      // Preserve raw password verbatim so unescaped special characters (including '%') are not corrupted
      password: m[2] || '',
      host: (m[3] || '').toLowerCase(),
      portStr: m[4] || '5432',
      database: m[5] ? safeDecodeUriComponent(m[5]) : 'postgres',
      queryStr: m[6] || '',
    };
  };

  let host = '';
  let portStr = '';
  let user = '';
  let password = '';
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
    password = safeDecodeUriComponent(parsed.password || '');
    const rawPath = (parsed.pathname || '').replace(/^\/+/, '');
    database = rawPath ? safeDecodeUriComponent(rawPath) : 'postgres';
    queryStr = parsed.search ? parsed.search.slice(1) : '';
    if (!isAllowedHost(host)) {
      const fb = parseWithFallback();
      if (isAllowedHost(fb.host)) {
        host = fb.host;
        portStr = fb.portStr;
        user = fb.user;
        password = fb.password;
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
    password = fb.password;
    database = fb.database;
    queryStr = fb.queryStr;
  }

  if (!/^\d+$/.test(portStr)) {
    throw new Error('Invalid DATABASE_URL: invalid port number.');
  }
  const port = parseInt(portStr, 10);
  if (port < 1 || port > 65535) {
    throw new Error('Invalid DATABASE_URL: port must be between 1 and 65535.');
  }
  if (/^\[YOUR[-_ ]?PASSWORD\]$/i.test(password.trim())) {
    throw new Error('Invalid DATABASE_URL: replace the [YOUR-PASSWORD] placeholder with your actual database password.');
  }
  if (!password) {
    throw new Error('Invalid DATABASE_URL: password cannot be empty.');
  }

  const userLower = user.toLowerCase();
  const isDirectTarget = host === ('db.' + EXPECTED_REF + '.supabase.co');
  const isPoolerHost = poolerHostRe.test(host);
  const poolerUserRe = new RegExp('^[a-z0-9_]+\\.' + EXPECTED_REF + '$');
  const isPoolerTarget = isPoolerHost && poolerUserRe.test(userLower);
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
    password,
    database: database || 'postgres',
    servername: host,
    modeLabel: isPoolerHost ? ('Session Pooler (' + host + ':' + port + ')') : ('Direct (' + host + ':' + port + ')'),
  };
}

let dbTarget;
try {
  dbTarget = validateAndNormalizeDbUrl(rawDbUrl);
} catch (err) {
  console.error(err.message);
  process.exit(10);
} finally {
  rawDbUrl = '';
}

const sslOptions = {
  rejectUnauthorized: true,
  minVersion: 'TLSv1.2',
  servername: dbTarget.servername,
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

  const tablesRes = await client.query("SELECT count(*)::int AS c FROM pg_tables WHERE schemaname = 'public'");
  const tableCount = tablesRes.rows[0].c;

  // EMPTY database: no tables at all -> pass only if storage is also clean
  if (tableCount === 0) {
    const bucketsRes = await client.query('SELECT count(*)::int AS c FROM storage.buckets');
    checkEq('EMPTY db: public tables = 0', tableCount, 0);
    checkEq('EMPTY db: storage buckets = 0', bucketsRes.rows[0].c, 0);
    return failures.length;
  }

  const rlsOff = await client.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND rowsecurity = false ORDER BY tablename"
  );
  checkEq('public tables without RLS', rlsOff.rows.length, 0);
  if (rlsOff.rows.length > 0) {
    console.error('         Missing RLS on: ' + rlsOff.rows.map(r => r.tablename).join(', '));
  }

  // Guard schema_metadata existence (EMPTY/PARTIAL safe)
  const metaExistsRes = await client.query("SELECT to_regclass('public.schema_metadata') AS t");
  const metaExists = !!metaExistsRes.rows[0].t;
  const metaMap = {};
  if (metaExists) {
    const meta = await client.query('SELECT key, value FROM public.schema_metadata ORDER BY key');
    for (const row of meta.rows) metaMap[row.key] = row.value;
  }
  checkEq('schema_metadata exists', metaExists, true);
  if (metaExists) {
    checkEq('schema_metadata.target_project_ref', metaMap.target_project_ref, EXPECTED_REF);
    checkEq('schema_metadata.foundation_phase', metaMap.foundation_phase, 'p1_foundation');
    checkEq('schema_metadata.p3_rbac_version', metaMap.p3_rbac_version, '1.0.0');
    checkEq('schema_metadata.p4_ops_version', metaMap.p4_ops_version, '1.0.0');
    checkEq('schema_metadata.notifications_version', metaMap.notifications_version, '1.0.0');
    checkEq('schema_metadata.push_recovery_version', metaMap.push_recovery_version, '1.0.0');
  }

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

  // Trigger existence checks (6 triggers in 006)
  const triggerNames = [
    'trg_contact_requests_notify_created',
    'trg_contact_requests_notify_accepted',
    'trg_messages_after_insert_notify',
    'trg_notifications_protect_update',
    'trg_notifications_enqueue_push',
    'trg_push_outbox_retry_schedule',
  ];
  const trigRes = await client.query(
    "SELECT tgname FROM pg_trigger WHERE tgrelid::regclass::text IN ('public.contact_requests','public.messages','public.notifications','public.push_notification_outbox') AND NOT tgisinternal"
  );
  const existingTriggers = new Set(trigRes.rows.map((r) => r.tgname));
  for (const tn of triggerNames) {
    checkEq('trigger ' + tn + ' exists', existingTriggers.has(tn), true);
  }

  // SETOF check: requeue_retryable_push_outbox must return SETOF push_notification_outbox
  const funcRes = await client.query(
    "SELECT proretset, pg_get_function_result(oid) AS result_type FROM pg_proc WHERE proname = 'requeue_retryable_push_outbox'"
  );
  const funcRow = funcRes.rows[0];
  const isSetof = !!funcRow && funcRow.proretset === true;
  const returnsTable = !!funcRow && String(funcRow.result_type || '').includes('push_notification_outbox');
  checkEq('requeue_retryable_push_outbox is SETOF', isSetof, true);
  checkEq('requeue_retryable_push_outbox returns push_notification_outbox', returnsTable, true);

  // REPLICA IDENTITY FULL check for 5 tables
  const replTables = ['contact_requests', 'conversations', 'conversation_participants', 'messages', 'notifications'];
  const replRes = await client.query(
    "SELECT relname, relreplident FROM pg_class WHERE relname = ANY($1) AND relnamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')",
    [replTables]
  );
  const replMap = {};
  for (const r of replRes.rows) replMap[r.relname] = r.relreplident;
  for (const t of replTables) {
    checkEq('REPLICA IDENTITY FULL: ' + t, replMap[t] === 'f', true);
  }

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

async function inspectDatabaseState(client) {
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
  try {
    const bRes = await client.query('SELECT id FROM storage.buckets ORDER BY id');
    const bIds = new Set(bRes.rows.map(r => r.id));
    const found = EXPECTED_BUCKETS.filter(id => bIds.has(id)).length;
    bucketsOk = found === EXPECTED_BUCKETS.length;
    bucketsAny = found > 0;
  } catch (_) {
    bucketsError = true;
  }
  if (!bucketsError && p4TblStatus === 'COMPLETE' && metaMap.p4_ops_version === '1.0.0' && bucketsOk) {
    phaseStatuses['005_p4_ops_storage_outbox.sql'] = 'COMPLETE';
  } else if (!bucketsError && p4TblStatus === 'MISSING' && !metaMap.p4_ops_version && !bucketsAny) {
    phaseStatuses['005_p4_ops_storage_outbox.sql'] = 'MISSING';
  } else {
    phaseStatuses['005_p4_ops_storage_outbox.sql'] = 'PARTIAL';
  }

  // Phase detection for 006 (triggers + notifications_version)
  let trigCount = 0;
  let hasNotifVersion = metaMap.notifications_version === '1.0.0';
  try {
    const trigRes = await client.query(
      "SELECT count(*)::int AS c FROM pg_trigger WHERE tgname IN ('trg_contact_requests_notify_created','trg_contact_requests_notify_accepted','trg_messages_after_insert_notify','trg_notifications_protect_update','trg_notifications_enqueue_push','trg_push_outbox_retry_schedule') AND NOT tgisinternal"
    );
    trigCount = trigRes.rows[0].c;
  } catch (_) {
    trigCount = 0;
  }
  const allTriggersPresent = trigCount === 6;
  if (phaseStatuses['005_p4_ops_storage_outbox.sql'] === 'COMPLETE' && allTriggersPresent && hasNotifVersion) {
    phaseStatuses['006_notifications_push_completion.sql'] = 'COMPLETE';
  } else if (!allTriggersPresent && !hasNotifVersion && phaseStatuses['005_p4_ops_storage_outbox.sql'] !== 'COMPLETE') {
    phaseStatuses['006_notifications_push_completion.sql'] = 'MISSING';
  } else {
    phaseStatuses['006_notifications_push_completion.sql'] = 'PARTIAL';
  }

  // Phase detection for 007 (SETOF function + push_recovery_version)
  let hasSetofFunc = false;
  let hasPushRecoveryVersion = metaMap.push_recovery_version === '1.0.0';
  try {
    const funcRes = await client.query(
      "SELECT proretset FROM pg_proc WHERE proname = 'requeue_retryable_push_outbox'"
    );
    hasSetofFunc = funcRes.rows.length > 0 && funcRes.rows[0].proretset === true;
  } catch (_) {
    hasSetofFunc = false;
  }
  if (phaseStatuses['006_notifications_push_completion.sql'] === 'COMPLETE' && hasSetofFunc && hasPushRecoveryVersion) {
    phaseStatuses['007_push_outbox_recovery.sql'] = 'COMPLETE';
  } else if (!hasSetofFunc && !hasPushRecoveryVersion && phaseStatuses['006_notifications_push_completion.sql'] !== 'COMPLETE') {
    phaseStatuses['007_push_outbox_recovery.sql'] = 'MISSING';
  } else {
    phaseStatuses['007_push_outbox_recovery.sql'] = 'PARTIAL';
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
    hasPartialPhase,
    hasOrderGap,
    state,
  };
}

(async () => {
  const client = new Client({
    host: dbTarget.host,
    port: dbTarget.port,
    user: dbTarget.user,
    password: dbTarget.password,
    database: dbTarget.database,
    ssl: sslOptions,
    connectionTimeoutMillis: 20000,
    statement_timeout: 120000,
  });

  try {
    console.log('  -> Connecting via ' + dbTarget.modeLabel + ' (strict TLSv1.2+ verified) ...');
    await client.connect();
    const who = await client.query("SELECT current_database() AS db, version() AS ver");
    console.log('  [OK]   Connected to DB: ' + who.rows[0].db);

    if (mode === 'verify') {
      await client.query('BEGIN READ ONLY');
      try {
        const assertionFailures = await runAssertions(client);
        if (assertionFailures > 0) {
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
          console.error('ABORT: All 7 phases (001..007) are already complete on meow-staging.');
          console.error('       Re-run with -VerifyOnly to inspect, or -SkipSql to deploy only Edge Functions.');
        } else {
          console.error('ABORT: Detected prior completed phase(s) with remaining MISSING phase(s) on meow-staging.');
          console.error('       Re-run with -VerifyOnly to inspect, or -AllowReapply to safely resume MISSING phases only (zero user data and zero PARTIAL phases confirmed).');
        }
        process.exitCode = 11;
        return;
      }

      if (info.state === 'complete_empty' && allowReapply) {
        console.log('  [INFO] All 7 phases already COMPLETE; skipping SQL and running assertions only.');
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
    const msg = sanitizeMessage(err && err.message ? err.message : String(err));
    if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(code + ' ' + msg)) {
      console.error('  [FAIL] TLS certificate verification failed (' + (code || 'TLS_ERROR') + '): ' + msg);
      console.error('         Download prod-ca-2021.crt from Supabase Dashboard -> Project Settings -> Database -> SSL Configuration,');
      console.error('         then re-run with: -SslCaPath .\\prod-ca-2021.crt');
      console.error('         Certificate verification is never disabled.');
      process.exitCode = 16;
    } else {
      console.error('  [FAIL] Database error: ' + msg);
      process.exitCode = 14;
    }
  } finally {
    try { await client.end(); } catch (_) {}
  }
})();

function sanitizeMessage(text) {
  let out = String(text || '');
  if (dbTarget && dbTarget.password && dbTarget.password.length >= 3) {
    out = out.split(dbTarget.password).join('[REDACTED]');
    try {
      const enc = encodeURIComponent(dbTarget.password);
      if (enc && enc !== dbTarget.password) out = out.split(enc).join('[REDACTED]');
    } catch (_) {}
  }
  return out;
}
'@
    Set-Content -Path $runnerPath -Value $runnerJs -Encoding ASCII

    $runnerExitCode = -1
    $prevErrorAction = $ErrorActionPreference
    try {
      $ErrorActionPreference = 'Continue'
      $global:LASTEXITCODE = 0
      # Expose Base64 secret strictly for node runner.js only (never during npm.cmd or verifyScript)
      $env:MEOW_STAGING_DB_URL = $null
      $env:MEOW_STAGING_DB_URL_B64 = $DbUrlB64
      $DbUrlB64 = ''
      if (-not [string]::IsNullOrWhiteSpace($ResolvedCaPath)) {
        $env:MEOW_STAGING_SSL_CA_PATH = $ResolvedCaPath
      } else {
        $env:MEOW_STAGING_SSL_CA_PATH = $null
      }
      & $nodeExe $runnerPath $Mode $FoundationDir ($AllowReapplyFlag.ToString().ToLowerInvariant())
      $runnerExitCode = $LASTEXITCODE
    } finally {
      $ErrorActionPreference = $prevErrorAction
      $env:MEOW_STAGING_DB_URL_B64 = $null
      $env:MEOW_STAGING_DB_URL = $null
      $env:MEOW_STAGING_SSL_CA_PATH = $null
      $DbUrlB64 = ''
    }
    if ($runnerExitCode -ne 0) {
      throw ("Database runner exited with code " + $runnerExitCode)
    }
  } finally {
    $env:MEOW_STAGING_DB_URL_B64 = $null
    $env:MEOW_STAGING_DB_URL = $null
    $env:MEOW_STAGING_SSL_CA_PATH = $null
    $DbUrlB64 = ''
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
  Write-Host ("  SQL 001..007   : " + ($(if ($SkipSql) { 'SKIP' } else { 'APPLY' }))) -ForegroundColor Yellow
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
  Write-Section ("3. Database " + $mode.ToUpperInvariant() + " (001..007 + Strict Assertions)")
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

  $secUrl = $null
  $plainUrl = ''
  $cleanedUrl = ''
  $plainBytes = $null
  $dbUrlB64 = ''
  try {
    # Clear any pre-existing DB credential env vars defensively (Base64-only transfer)
    $env:MEOW_STAGING_DB_URL = $null
    $env:MEOW_STAGING_DB_URL_B64 = $null
    $env:MEOW_STAGING_SSL_CA_PATH = $null

    $secUrl = Read-Host 'Paste meow-staging DATABASE_URL (hidden, never saved)' -AsSecureString
    if ($null -eq $secUrl -or $secUrl.Length -eq 0) {
      throw 'DATABASE_URL cannot be empty.'
    }
    $plainUrl = ConvertFrom-SecureStringToPlain $secUrl
    if ([string]::IsNullOrWhiteSpace($plainUrl)) {
      throw 'DATABASE_URL cannot be empty.'
    }

    $cleanedUrl = Remove-OuterInvisibleChars $plainUrl
    if ($cleanedUrl -cne $plainUrl) {
      Write-Host '  [INFO] Trimmed outer whitespace/line-break or invisible paste marks (interior credentials untouched).' -ForegroundColor Gray
    }
    if ([string]::IsNullOrWhiteSpace($cleanedUrl)) {
      throw 'DATABASE_URL cannot be empty.'
    }

    $ctrlReport = @(Get-ControlCharSummary $cleanedUrl)
    if ($ctrlReport.Count -gt 0) {
      $summaryText = ($ctrlReport -join '; ')
      Write-Fail 'Invalid DATABASE_URL: contains unsupported control characters.'
      Write-Host ('         Stage    : Read-Host -AsSecureString (before Node.js transfer)') -ForegroundColor Yellow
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

    # Transfer via strict UTF-8 Base64 only (eliminates Windows env codepage / NUL / escaping corruption)
    $utf8Strict = New-Object System.Text.UTF8Encoding($false, $true)
    $plainBytes = $utf8Strict.GetBytes($cleanedUrl)
    $dbUrlB64 = [Convert]::ToBase64String($plainBytes)
    [Array]::Clear($plainBytes, 0, $plainBytes.Length)
    $plainBytes = $null
    $plainUrl = ''
    $cleanedUrl = ''
    $secUrl.Dispose()
    $secUrl = $null

    Invoke-NodePgRunner $paths.FoundationDir $mode ([bool]$AllowReapply) $resolvedCa $dbUrlB64
  } finally {
    if ($null -ne $plainBytes) {
      [Array]::Clear($plainBytes, 0, $plainBytes.Length)
      $plainBytes = $null
    }
    $plainUrl = ''
    $cleanedUrl = ''
    $dbUrlB64 = ''
    if ($null -ne $secUrl) {
      $secUrl.Dispose()
      $secUrl = $null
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
Write-Host '     EMAIL_PROVIDER=brevo | EMAIL_FROM | BREVO_API_KEY | ACCOUNT_DELETION_OTP_SECRET' -ForegroundColor Gray
Write-Host '     FIREBASE_SERVICE_ACCOUNT_JSON (or FIREBASE_PROJECT_ID / CLIENT_EMAIL / PRIVATE_KEY)' -ForegroundColor Gray
Write-Host '     PUSH_WEBHOOK_SECRET | BACKGROUND_JOBS_SECRET' -ForegroundColor Gray
Write-Host '  2. Authentication -> Providers -> Google + Redirect URL: com.meow.app://auth-callback' -ForegroundColor White
Write-Host '  3. Database -> Webhooks: public.push_notification_outbox (INSERT) -> send-push-notification (x-webhook-secret)' -ForegroundColor White
Write-Host '  4. Cron (every 5 min): POST process-background-jobs (x-worker-secret)' -ForegroundColor White
Write-Host '  5. Seed your first super_admin in public.user_role_assignments.' -ForegroundColor White

Write-Section 'Finished'
if ($smokeWarnings -gt 0) {
  Write-Warn ("Completed with " + $smokeWarnings + " HTTP smoke warning(s). Review output above.")
} else {
  Write-Ok 'All automated checks passed on meow-staging!'
}
