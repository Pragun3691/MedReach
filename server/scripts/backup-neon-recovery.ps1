[CmdletBinding()]
param(
  [switch]$ExecuteApprovedRecoveryBackup,
  [string]$ApprovedRecoveryBranch = 'backup-pre-final-deployment',
  [ValidateSet(10, 23, 24)] [int]$ExpectedMigrationCount = 10,
  [string]$CaBundlePath,
  [string]$SelfTestPostgresBin,
  [string]$SelfTestBackupDirectory,
  [string]$SelfTestPassword
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ($PSVersionTable.PSVersion -lt [Version]'5.1') {
  throw 'Windows PowerShell 5.1 or PowerShell 7+ is required.'
}

function Write-Utf8NoBom([string]$Path, [string]$Value) {
  [IO.File]::WriteAllText($Path, $Value, (New-Object Text.UTF8Encoding($false)))
}

function Get-TextSha256([string]$Value) {
  $algorithm = [Security.Cryptography.SHA256]::Create()
  try {
    return -join ($algorithm.ComputeHash([Text.Encoding]::UTF8.GetBytes($Value)) | ForEach-Object { $_.ToString('x2') })
  } finally {
    $algorithm.Dispose()
  }
}

function Get-FileSha256([string]$Path) {
  $algorithm = [Security.Cryptography.SHA256]::Create()
  $stream = [IO.File]::OpenRead($Path)
  try {
    return -join ($algorithm.ComputeHash($stream) | ForEach-Object { $_.ToString('x2') })
  } finally {
    $stream.Dispose()
    $algorithm.Dispose()
  }
}

function Convert-SyntheticStringToSecureString([string]$Value) {
  $secureValue = New-Object Security.SecureString
  foreach ($character in $Value.ToCharArray()) { $secureValue.AppendChar($character) }
  $secureValue.MakeReadOnly()
  return $secureValue
}

function Test-ExactSequence($Expected, $Actual) {
  $expectedItems = @($Expected)
  $actualItems = @($Actual)
  if ($expectedItems.Count -ne $actualItems.Count) { return $false }
  for ($index = 0; $index -lt $expectedItems.Count; $index++) {
    if ([string]$expectedItems[$index] -cne [string]$actualItems[$index]) { return $false }
  }
  return $true
}

function Test-PinnedCaBundle([string]$Path, [string]$ExpectedDirectory) {
  $pinnedSha256 = '427c064216761a1e72a8b30f0d954d08cb6e4435a82091fb865afd20c8497285'
  if (-not $Path) { throw 'An explicit verified CA bundle path is required.' }
  $resolvedPath = (Resolve-Path -LiteralPath $Path).Path
  $directoryPrefix = (Resolve-Path -LiteralPath $ExpectedDirectory).Path.TrimEnd('\') + '\'
  if (-not $resolvedPath.StartsWith($directoryPrefix, [StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetExtension($resolvedPath) -cne '.pem') {
    throw 'The CA bundle must be the pinned PEM file in the private medreach_backups directory.'
  }
  $actualSha256 = Get-FileSha256 $resolvedPath
  if ($actualSha256 -cne $pinnedSha256) { throw 'The CA bundle SHA-256 does not match the reviewed Mozilla extract.' }
  $verificationPath = "$resolvedPath.verification.json"
  if (-not (Test-Path -LiteralPath $verificationPath -PathType Leaf)) { throw 'The CA bundle validation record is missing.' }
  $verification = Get-Content -Raw -LiteralPath $verificationPath | ConvertFrom-Json
  if ($verification.source -cne 'https://curl.se/ca/cacert.pem' -or $verification.checksumSource -cne 'https://curl.se/ca/cacert.pem.sha256' -or $verification.sha256 -cne $pinnedSha256 -or $verification.path -cne $resolvedPath -or $verification.sizeBytes -ne (Get-Item -LiteralPath $resolvedPath).Length -or $verification.certificateCount -ne 118) {
    throw 'The CA bundle validation record does not match the reviewed source, path, hash, size or certificate count.'
  }
  $pem = [IO.File]::ReadAllText($resolvedPath)
  $blocks = [regex]::Matches($pem, '-----BEGIN CERTIFICATE-----\s*(?<body>[A-Za-z0-9+/=\r\n]+?)\s*-----END CERTIFICATE-----')
  if ($blocks.Count -ne 118) { throw 'The CA bundle does not contain the reviewed certificate count.' }
  $requiredRoots = @{}
  foreach ($block in $blocks) {
    try {
      $der = [Convert]::FromBase64String(($block.Groups['body'].Value -replace '\s', ''))
      $certificate = New-Object Security.Cryptography.X509Certificates.X509Certificate2 -ArgumentList @(,$der)
      try {
        if ($certificate.Subject -match 'CN=ISRG Root X1(?:,|$)') { $requiredRoots['X1'] = @($certificate.NotBefore.ToUniversalTime(), $certificate.NotAfter.ToUniversalTime()) }
        if ($certificate.Subject -match 'CN=ISRG Root X2(?:,|$)') { $requiredRoots['X2'] = @($certificate.NotBefore.ToUniversalTime(), $certificate.NotAfter.ToUniversalTime()) }
      } finally { $certificate.Dispose() }
    } catch { throw 'The CA bundle contains an invalid X.509 certificate.' }
  }
  $now = (Get-Date).ToUniversalTime()
  foreach ($rootName in @('X1','X2')) {
    if (-not $requiredRoots.ContainsKey($rootName) -or $requiredRoots[$rootName][0] -gt $now -or $requiredRoots[$rootName][1] -le $now) {
      throw "Required ISRG Root $rootName is missing or outside its validity period."
    }
  }
  return $resolvedPath
}

function Get-SanitizedConnectionFailure([object[]]$Output, [string]$DefaultMessage) {
  $summary = (($Output | ForEach-Object { $_.ToString() }) -join ' ')
  if ($summary -match '(?i)certificate verify failed|root certificate|certificate verification|SSL error') {
    return 'TLS certificate verification failed. Confirm the pinned CA bundle, exact direct endpoint hostname and local clock; verification was not weakened.'
  }
  if ($summary -match '(?i)channel binding') {
    return 'Required TLS channel binding could not be established. Confirm the direct Neon endpoint and PostgreSQL 17 client; channel binding was not weakened.'
  }
  if ($summary -match '(?i)timeout|timed out|could not translate host name|name or service not known') {
    return 'The approved endpoint could not be reached or resolved. Connection details are withheld.'
  }
  return $DefaultMessage
}

function Invoke-NativeCaptured([scriptblock]$Command) {
  $previousPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $capturedOutput = @(& $Command 2>&1)
    $capturedExitCode = $LASTEXITCODE
    return [pscustomobject]@{ Output = $capturedOutput; ExitCode = $capturedExitCode }
  } finally {
    $ErrorActionPreference = $previousPreference
  }
}

if (-not $ExecuteApprovedRecoveryBackup) {
  throw 'Read-only recovery backup is locked. Re-run with -ExecuteApprovedRecoveryBackup only after approving the exact recovery-branch target.'
}

$expectedBranch = $ApprovedRecoveryBranch.Trim()
if ($expectedBranch -cne 'backup-pre-final-deployment' -and $expectedBranch -notmatch '^backup-pre-(?:deployment|provisioning)-\d{8}-\d{4}$') {
  throw 'Approved recovery branch must be the original recovery branch or a timestamped backup-pre-deployment/provisioning-YYYYMMDD-HHmm checkpoint.'
}
$expectedDatabase = 'neondb'
$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$migrationDirectory = Join-Path $repositoryRoot 'server\migrations'
$privateBackupDirectory = Join-Path ([Environment]::GetFolderPath('UserProfile')) 'medreach_backups'
$postgresBin = 'C:\Program Files\PostgreSQL\17\bin'
$toolExtension = '.exe'
$selfTestEnabled = $env:MEDREACH_DATABASE_SCRIPT_SELF_TEST -ceq 'synthetic-local-fixture-v1'
if ($SelfTestPostgresBin -or $SelfTestBackupDirectory -or $SelfTestPassword) {
  if (-not $selfTestEnabled -or -not $SelfTestPostgresBin -or -not $SelfTestBackupDirectory -or -not $SelfTestPassword) {
    throw 'Self-test path overrides require the explicit synthetic fixture gate and both paths.'
  }
  $postgresBin = (Resolve-Path -LiteralPath $SelfTestPostgresBin).Path
  $privateBackupDirectory = (Resolve-Path -LiteralPath $SelfTestBackupDirectory).Path
}
$psql = Join-Path $postgresBin "psql$toolExtension"
$pgDump = Join-Path $postgresBin "pg_dump$toolExtension"
$pgRestore = Join-Path $postgresBin "pg_restore$toolExtension"

foreach ($tool in @($psql, $pgDump, $pgRestore)) {
  if (-not (Test-Path -LiteralPath $tool -PathType Leaf)) {
    throw 'PostgreSQL 17 client tools were not found in the approved Windows location.'
  }
}
if (-not (Test-Path -LiteralPath $privateBackupDirectory -PathType Container)) {
  throw 'The existing private medreach_backups directory was not found; it will not be created implicitly.'
}
$resolvedCaBundlePath = Test-PinnedCaBundle $CaBundlePath $privateBackupDirectory

$branch = (Read-Host 'Type the Neon branch name shown in the recovery branch Connect dialog').Trim()
$endpointId = (Read-Host 'Type the recovery branch endpoint ID shown by Neon (ep-...)').Trim().ToLowerInvariant()
$hostName = (Read-Host 'Direct (non-pooler) recovery branch host only; do not paste a connection string').Trim().ToLowerInvariant()
$portText = (Read-Host 'Port [5432]').Trim()
$database = (Read-Host 'Database [neondb]').Trim()
$role = (Read-Host 'Recovery branch role from the Connect dialog (the script performs read-only source operations)').Trim()

if (-not $portText) { $portText = '5432' }
if (-not $database) { $database = $expectedDatabase }
$port = 0
if (-not [int]::TryParse($portText, [ref]$port) -or $port -lt 1 -or $port -gt 65535) {
  throw 'Invalid PostgreSQL port.'
}
if ($branch -ne $expectedBranch) { throw 'The approved recovery branch name does not match.' }
if ($database -ne $expectedDatabase) { throw 'The approved recovery database name does not match.' }
if ($endpointId -notmatch '^ep-[a-z0-9]+(?:-[a-z0-9]+)+$') { throw 'Invalid Neon endpoint ID.' }
if ($hostName -notmatch '^[a-z0-9.-]+\.neon\.tech$' -or $hostName -match '(^|\.)localhost$' -or $hostName -match '^\d{1,3}(?:\.\d{1,3}){3}$') {
  throw 'A direct Neon DNS host is required.'
}
$firstHostLabel = $hostName.Split('.')[0]
if ($firstHostLabel -cne $endpointId -or $firstHostLabel -match '-pooler$') {
  throw 'A direct Neon host (not a pooled host) is required.'
}
if ($role -notmatch '^[A-Za-z_][A-Za-z0-9_]*$') { throw 'Invalid PostgreSQL role name.' }

$confirmation = Read-Host "Type BACK UP $expectedBranch $endpointId READ ONLY to authorize this exact endpoint"
if ($confirmation -cne "BACK UP $expectedBranch $endpointId READ ONLY") { throw 'Owner approval phrase did not match.' }
$securePassword = if ($selfTestEnabled -and $SelfTestPassword) {
  Convert-SyntheticStringToSecureString $SelfTestPassword
} else {
  Read-Host 'Recovery branch password (hidden)' -AsSecureString
}

$repositoryPrefix = $repositoryRoot.TrimEnd('\') + '\'
$resolvedBackupDirectory = (Resolve-Path -LiteralPath $privateBackupDirectory).Path.TrimEnd('\') + '\'
if ($resolvedBackupDirectory.StartsWith($repositoryPrefix, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'Backup directory must remain outside the repository.'
}

$expectedMigrations = @(Get-ChildItem -LiteralPath $migrationDirectory -File |
  Where-Object { $_.Name -cmatch '^\d+_.+\.(js|sql)$' } |
  Sort-Object Name |
  Select-Object -First $expectedMigrationCount |
  ForEach-Object { [IO.Path]::GetFileNameWithoutExtension($_.Name) })
if ($expectedMigrations.Count -ne $ExpectedMigrationCount) { throw 'The repository lacks the requested migration inventory.' }

$timestamp = (Get-Date -Format 'yyyyMMdd_HHmmss') + '_' + [Guid]::NewGuid().ToString('N').Substring(0,8)
$backupPath = Join-Path $privateBackupDirectory "neon_recovery_pre_final_$timestamp.dump"
$partialBackupPath = "$backupPath.partial"
$attestationPath = Join-Path $privateBackupDirectory "neon_recovery_pre_final_$timestamp.verification.json"
$listPath = Join-Path $privateBackupDirectory "neon_recovery_pre_final_$timestamp.restore-list.txt"
$passwordPointer = [IntPtr]::Zero
$previousPassword = [Environment]::GetEnvironmentVariable('PGPASSWORD', 'Process')
$previousSslMode = [Environment]::GetEnvironmentVariable('PGSSLMODE', 'Process')
$previousSslRootCert = [Environment]::GetEnvironmentVariable('PGSSLROOTCERT', 'Process')
$previousChannelBinding = [Environment]::GetEnvironmentVariable('PGCHANNELBINDING', 'Process')
$previousSslCert = [Environment]::GetEnvironmentVariable('PGSSLCERT', 'Process')
$previousSslKey = [Environment]::GetEnvironmentVariable('PGSSLKEY', 'Process')
$previousSslCrl = [Environment]::GetEnvironmentVariable('PGSSLCRL', 'Process')
$previousSslCrlDir = [Environment]::GetEnvironmentVariable('PGSSLCRLDIR', 'Process')
$previousSslCertMode = [Environment]::GetEnvironmentVariable('PGSSLCERTMODE', 'Process')
$previousSslSni = [Environment]::GetEnvironmentVariable('PGSSLSNI', 'Process')
$previousSslMinProtocol = [Environment]::GetEnvironmentVariable('PGSSLMINPROTOCOLVERSION', 'Process')
$previousSslMaxProtocol = [Environment]::GetEnvironmentVariable('PGSSLMAXPROTOCOLVERSION', 'Process')
$previousOpenSslCertFile = [Environment]::GetEnvironmentVariable('SSL_CERT_FILE', 'Process')
$previousOpenSslCertDirectory = [Environment]::GetEnvironmentVariable('SSL_CERT_DIR', 'Process')
$previousService = [Environment]::GetEnvironmentVariable('PGSERVICE', 'Process')
$previousHostAddress = [Environment]::GetEnvironmentVariable('PGHOSTADDR', 'Process')
$previousServiceFile = [Environment]::GetEnvironmentVariable('PGSERVICEFILE', 'Process')
$previousOptions = [Environment]::GetEnvironmentVariable('PGOPTIONS', 'Process')
$previousConnectTimeout = [Environment]::GetEnvironmentVariable('PGCONNECT_TIMEOUT', 'Process')
$previousAppName = [Environment]::GetEnvironmentVariable('PGAPPNAME', 'Process')

try {
  $passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
  $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
  [Environment]::SetEnvironmentVariable('PGPASSWORD', $plainPassword, 'Process')
  $plainPassword = $null
  [Environment]::SetEnvironmentVariable('PGSSLMODE', 'verify-full', 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLROOTCERT', $resolvedCaBundlePath, 'Process')
  [Environment]::SetEnvironmentVariable('PGCHANNELBINDING', 'require', 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLCERT', $null, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLKEY', $null, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLCRL', $null, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLCRLDIR', $null, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLCERTMODE', $null, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLSNI', $null, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLMINPROTOCOLVERSION', $null, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLMAXPROTOCOLVERSION', $null, 'Process')
  [Environment]::SetEnvironmentVariable('SSL_CERT_FILE', $null, 'Process')
  [Environment]::SetEnvironmentVariable('SSL_CERT_DIR', $null, 'Process')
  [Environment]::SetEnvironmentVariable('PGSERVICE', $null, 'Process')
  [Environment]::SetEnvironmentVariable('PGHOSTADDR', $null, 'Process')
  [Environment]::SetEnvironmentVariable('PGSERVICEFILE', $null, 'Process')
  [Environment]::SetEnvironmentVariable('PGOPTIONS', $null, 'Process')
  [Environment]::SetEnvironmentVariable('PGCONNECT_TIMEOUT', '10', 'Process')
  [Environment]::SetEnvironmentVariable('PGAPPNAME', 'medreach_recovery_backup', 'Process')

  $clientResult = Invoke-NativeCaptured { & $psql --version }
  $clientVersion = (($clientResult.Output | ForEach-Object { $_.ToString() }) -join ' ').Trim()
  if ($clientResult.ExitCode -ne 0 -or ($clientVersion -notmatch '17\.')) { throw 'PostgreSQL 17 client tools are required.' }

  $identityResult = Invoke-NativeCaptured { & $psql --no-psqlrc --tuples-only --no-align --quiet --set ON_ERROR_STOP=1 --host $hostName --port $port --username $role --dbname $database --command "BEGIN READ ONLY; SELECT current_database() || '|' || current_user || '|' || current_setting('server_version_num'); COMMIT;" }
  $identityRawOutput = @($identityResult.Output)
  if ($identityResult.ExitCode -ne 0) { throw (Get-SanitizedConnectionFailure $identityRawOutput 'Recovery target identity inspection failed; connection details are withheld.') }
  $identityOutput = @($identityRawOutput | ForEach-Object { $_.ToString().Trim() } | Where-Object { $_ -and $_ -notin @('BEGIN', 'COMMIT') })
  if ($identityOutput.Count -ne 1) { throw 'Recovery target identity inspection returned an unexpected sanitized result.' }
  $identityParts = @($identityOutput[0].Split('|'))
  if ($identityParts.Count -ne 3 -or $identityParts[0] -cne $database -or $identityParts[1] -cne $role -or $identityParts[2] -notmatch '^17\d{4}$') {
    throw 'Connected recovery database, role or PostgreSQL major version does not match the approved target.'
  }

  $migrationResult = Invoke-NativeCaptured { & $psql --no-psqlrc --tuples-only --no-align --quiet --set ON_ERROR_STOP=1 --host $hostName --port $port --username $role --dbname $database --command "BEGIN READ ONLY; SELECT name FROM public.pgmigrations ORDER BY id; COMMIT;" }
  $migrationOutput = @($migrationResult.Output)
  if ($migrationResult.ExitCode -ne 0) { throw (Get-SanitizedConnectionFailure $migrationOutput 'Recovery migration inspection failed; connection details are withheld.') }
  $actualMigrations = @($migrationOutput | ForEach-Object { $_.ToString().Trim() } | Where-Object { $_ -and $_ -notin @('BEGIN', 'COMMIT') })
  if ($actualMigrations.Count -ne $ExpectedMigrationCount) { throw "Recovery branch does not contain exactly $ExpectedMigrationCount applied migrations." }
  if (-not (Test-ExactSequence $expectedMigrations $actualMigrations)) {
    throw 'The recovery branch migration names/order do not match the first ten repository migrations.'
  }

  $ownershipResult = Invoke-NativeCaptured { & $psql --no-psqlrc --tuples-only --no-align --quiet --set ON_ERROR_STOP=1 --host $hostName --port $port --username $role --dbname $database --command "BEGIN READ ONLY; SELECT coalesce(json_agg(json_build_object('schema',n.nspname,'name',c.relname,'kind',c.relkind,'owner',r.rolname,'extension',e.extname) ORDER BY n.nspname,c.relname),'[]'::json)::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles r ON r.oid=c.relowner LEFT JOIN pg_depend d ON d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e' LEFT JOIN pg_extension e ON e.oid=d.refobjid WHERE n.nspname='public' AND c.relkind IN ('r','p','S','v','m','f'); SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname='public'; COMMIT;" }
  $ownershipRawOutput = @($ownershipResult.Output)
  if ($ownershipResult.ExitCode -ne 0) { throw (Get-SanitizedConnectionFailure $ownershipRawOutput 'Recovery catalog ownership inspection failed; connection details are withheld.') }
  $ownershipOutput = @($ownershipRawOutput | ForEach-Object { $_.ToString().Trim() } | Where-Object { $_ -and $_ -notin @('BEGIN', 'COMMIT') })
  if ($ownershipOutput.Count -ne 2) { throw 'Recovery catalog ownership inspection returned an unexpected sanitized result.' }
  $originalCatalogOwnership = $ownershipOutput[0] | ConvertFrom-Json
  $originalPublicSchemaOwner = $ownershipOutput[1]

  $dumpResult = Invoke-NativeCaptured { & $pgDump --format=custom --compress=9 --no-owner --no-privileges --lock-wait-timeout=10s --host $hostName --port $port --username $role --dbname $database --file $partialBackupPath }
  $dumpOutput = @($dumpResult.Output)
  if ($dumpResult.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $partialBackupPath -PathType Leaf)) {
    throw (Get-SanitizedConnectionFailure $dumpOutput 'Read-only recovery backup failed; connection details are withheld.')
  }

  $restoreListResult = Invoke-NativeCaptured { & $pgRestore --list $partialBackupPath }
  $restoreListOutput = @($restoreListResult.Output)
  if ($restoreListResult.ExitCode -ne 0) { throw 'The backup archive could not be listed by pg_restore.' }
  Write-Utf8NoBom $listPath (($restoreListOutput | ForEach-Object { $_.ToString() }) -join [Environment]::NewLine)
  $archiveEntries = @(Get-Content -LiteralPath $listPath | Where-Object { $_ -and -not $_.StartsWith(';') }).Count
  if ($archiveEntries -lt 1) { throw 'The backup archive contains no restorable entries.' }
  if ($ExpectedMigrationCount -eq 24) {
    foreach ($entryType in @('TABLE', 'TABLE DATA')) {
      if (-not ($restoreListOutput -cmatch "\s$entryType public booking_processed_refunds\s")) {
        throw 'The migration-24 archive is missing the refund ledger definition or data entry.'
      }
    }
  }
  $checksum = Get-FileSha256 $partialBackupPath
  Move-Item -LiteralPath $partialBackupPath -Destination $backupPath
  $backupInfo = Get-Item -LiteralPath $backupPath
  $targetIdentityHash = Get-TextSha256 "$hostName`:$port/$database|$role|$endpointId"
  $verificationJson = [ordered]@{
    version = 1
    branch = $expectedBranch
    database = $database
    targetIdentitySha256 = $targetIdentityHash
    createdAt = (Get-Date).ToUniversalTime().ToString('o')
    path = $backupInfo.FullName
    sizeBytes = $backupInfo.Length
    sha256 = $checksum
    restoreListVerified = $true
    restoreListEntries = $archiveEntries
    migrationNames = $actualMigrations
    originalCatalogOwnership = $originalCatalogOwnership
    originalPublicSchemaOwner = $originalPublicSchemaOwner
    repositoryHead = (git -C $repositoryRoot rev-parse HEAD).Trim()
    operation = 'pg_dump custom format; read-only source operation'
  } | ConvertTo-Json -Depth 8
  Write-Utf8NoBom $attestationPath $verificationJson

  Write-Host 'Recovery backup completed without migrations or data writes.'
  Write-Host "Backup: $backupPath"
  Write-Host "Verification: $attestationPath"
  Write-Host "SHA-256: $checksum"
} finally {
  [Environment]::SetEnvironmentVariable('PGPASSWORD', $previousPassword, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLMODE', $previousSslMode, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLROOTCERT', $previousSslRootCert, 'Process')
  [Environment]::SetEnvironmentVariable('PGCHANNELBINDING', $previousChannelBinding, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLCERT', $previousSslCert, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLKEY', $previousSslKey, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLCRL', $previousSslCrl, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLCRLDIR', $previousSslCrlDir, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLCERTMODE', $previousSslCertMode, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLSNI', $previousSslSni, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLMINPROTOCOLVERSION', $previousSslMinProtocol, 'Process')
  [Environment]::SetEnvironmentVariable('PGSSLMAXPROTOCOLVERSION', $previousSslMaxProtocol, 'Process')
  [Environment]::SetEnvironmentVariable('SSL_CERT_FILE', $previousOpenSslCertFile, 'Process')
  [Environment]::SetEnvironmentVariable('SSL_CERT_DIR', $previousOpenSslCertDirectory, 'Process')
  [Environment]::SetEnvironmentVariable('PGSERVICE', $previousService, 'Process')
  [Environment]::SetEnvironmentVariable('PGHOSTADDR', $previousHostAddress, 'Process')
  [Environment]::SetEnvironmentVariable('PGSERVICEFILE', $previousServiceFile, 'Process')
  [Environment]::SetEnvironmentVariable('PGOPTIONS', $previousOptions, 'Process')
  [Environment]::SetEnvironmentVariable('PGCONNECT_TIMEOUT', $previousConnectTimeout, 'Process')
  [Environment]::SetEnvironmentVariable('PGAPPNAME', $previousAppName, 'Process')
  if ($passwordPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer) }
  if (Test-Path -LiteralPath $listPath) { Remove-Item -LiteralPath $listPath -Force }
  if (Test-Path -LiteralPath $partialBackupPath) { Remove-Item -LiteralPath $partialBackupPath -Force }
  $securePassword = $null
}
