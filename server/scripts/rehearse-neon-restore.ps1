[CmdletBinding()]
param(
  [Parameter(Mandatory)] [string]$BackupPath,
  [Parameter(Mandatory)] [string]$VerificationPath,
  [switch]$ExecuteDisposableRehearsal,
  [string]$ApprovedRecoveryBranch = 'backup-pre-final-deployment',
  [ValidateSet(10, 23, 24)] [int]$ExpectedSourceMigrationCount = 10,
  [string]$RehearsalPostgresBin,
  [int]$RehearsalPort,
  [string]$AdminCredentialPath,
  [string]$RestrictedCredentialPath,
  [string]$SelfTestPostgresBin,
  [string]$SelfTestBackupDirectory,
  [string]$SelfTestNodeCommand,
  [string]$SelfTestAdminPassword,
  [string]$SelfTestRestrictedPassword
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion -lt [Version]'5.1') {
  throw 'Windows PowerShell 5.1 or PowerShell 7+ is required.'
}

function Write-Utf8NoBom([string]$Path, [string]$Value) {
  [IO.File]::WriteAllText($Path, $Value, (New-Object Text.UTF8Encoding($false)))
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

function Test-ExactSequence($Expected, $Actual) {
  $expectedItems = @($Expected)
  $actualItems = @($Actual)
  if ($expectedItems.Count -ne $actualItems.Count) { return $false }
  for ($index = 0; $index -lt $expectedItems.Count; $index++) {
    if ([string]$expectedItems[$index] -cne [string]$actualItems[$index]) { return $false }
  }
  return $true
}

function Convert-SyntheticStringToSecureString([string]$Value) {
  $secureValue = New-Object Security.SecureString
  foreach ($character in $Value.ToCharArray()) { $secureValue.AppendChar($character) }
  $secureValue.MakeReadOnly()
  return $secureValue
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

function Get-PostgresToolVersion([string]$Executable, [string]$ToolName) {
  $result = Invoke-NativeCaptured { & $Executable --version }
  $summary = (($result.Output | ForEach-Object { $_.ToString() }) -join ' ').Trim()
  if ($result.ExitCode -ne 0 -or $summary -notmatch '(?<major>\d+)\.(?<minor>\d+)') { throw "$ToolName version could not be verified." }
  return [pscustomobject]@{ Text = $summary; Major = [int]$Matches.major; Minor = [int]$Matches.minor }
}

if (-not $ExecuteDisposableRehearsal) {
  throw 'Disposable restore rehearsal is locked. Re-run with -ExecuteDisposableRehearsal after reviewing the backup verification file.'
}
$expectedRecoveryBranch = $ApprovedRecoveryBranch.Trim()
if ($expectedRecoveryBranch -cne 'backup-pre-final-deployment' -and $expectedRecoveryBranch -notmatch '^backup-pre-(?:deployment|provisioning)-\d{8}-\d{4}$') {
  throw 'Approved recovery branch must be the original or a timestamped deployment/provisioning recovery checkpoint.'
}

$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$backupRoot = (Resolve-Path (Join-Path ([Environment]::GetFolderPath('UserProfile')) 'medreach_backups')).Path.TrimEnd('\') + '\'
$postgresBin = $RehearsalPostgresBin
$toolExtension = '.exe'
$nodeCommand = $null
$selfTestEnabled = $env:MEDREACH_DATABASE_SCRIPT_SELF_TEST -ceq 'synthetic-local-fixture-v1'
if ($SelfTestPostgresBin -or $SelfTestBackupDirectory -or $SelfTestNodeCommand -or $SelfTestAdminPassword -or $SelfTestRestrictedPassword) {
  if (-not $selfTestEnabled -or -not $SelfTestPostgresBin -or -not $SelfTestBackupDirectory -or -not $SelfTestNodeCommand -or -not $SelfTestAdminPassword -or -not $SelfTestRestrictedPassword) {
    throw 'Self-test path overrides require the explicit synthetic fixture gate and all override paths.'
  }
  $postgresBin = (Resolve-Path -LiteralPath $SelfTestPostgresBin).Path
  $backupRoot = (Resolve-Path -LiteralPath $SelfTestBackupDirectory).Path.TrimEnd('\') + '\'
  $nodeCommand = (Resolve-Path -LiteralPath $SelfTestNodeCommand).Path
  $RehearsalPort = 55459
} else {
  if (-not $RehearsalPostgresBin -or $RehearsalPort -lt 1 -or $RehearsalPort -gt 65535) {
    throw 'An explicit isolated PostgreSQL 17.12+ bin directory and port are required.'
  }
  if ($RehearsalPort -in @(5432, 55459)) {
    throw 'Known existing local PostgreSQL ports are prohibited; use a separately isolated 17.12+ rehearsal instance.'
  }
  $postgresBin = (Resolve-Path -LiteralPath $RehearsalPostgresBin).Path
}
$resolvedBackup = (Resolve-Path -LiteralPath $BackupPath).Path
$resolvedVerification = (Resolve-Path -LiteralPath $VerificationPath).Path
if (-not $resolvedBackup.StartsWith($backupRoot, [StringComparison]::OrdinalIgnoreCase) -or -not $resolvedVerification.StartsWith($backupRoot, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'Backup and verification files must be in the private medreach_backups directory.'
}
$verification = Get-Content -Raw -LiteralPath $resolvedVerification | ConvertFrom-Json
$verificationProperties = @($verification.PSObject.Properties.Name)
$expectedAll = @(Get-ChildItem -LiteralPath (Join-Path $repositoryRoot 'server\migrations') -File |
  Where-Object { $_.Name -cmatch '^\d+_.+\.(js|sql)$' } | Sort-Object Name |
  ForEach-Object { [IO.Path]::GetFileNameWithoutExtension($_.Name) })
if ($expectedAll.Count -ne 24 -or $expectedAll[-1] -cne '1792700000000_harden-booking-payments') {
  throw 'The rehearsal requires the reviewed migration-24 release.'
}
$expectedSource = @($expectedAll | Select-Object -First $ExpectedSourceMigrationCount)
if ($verification.branch -ne $expectedRecoveryBranch -or $verification.database -ne 'neondb' -or $verification.restoreListVerified -ne $true -or -not (Test-ExactSequence $expectedSource @($verification.migrationNames)) -or -not ($verificationProperties -contains 'originalCatalogOwnership') -or -not ($verificationProperties -contains 'originalPublicSchemaOwner')) {
  throw 'Backup verification metadata does not describe the approved recovery branch and ordered source migrations.'
}
if (-not [string]::Equals((Resolve-Path -LiteralPath $verification.path).Path, $resolvedBackup, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'Backup path does not match its verification metadata.'
}
$actualChecksum = Get-FileSha256 $resolvedBackup
if ($actualChecksum -cne $verification.sha256 -or (Get-Item -LiteralPath $resolvedBackup).Length -ne $verification.sizeBytes) {
  throw 'Backup checksum or size does not match its verification metadata.'
}

$psql = Join-Path $postgresBin "psql$toolExtension"
$pgRestore = Join-Path $postgresBin "pg_restore$toolExtension"
foreach ($tool in @($psql, $pgRestore)) {
  if (-not (Test-Path -LiteralPath $tool -PathType Leaf)) { throw 'PostgreSQL 17 client tools are unavailable.' }
}
if (-not $nodeCommand) {
  $nodeCommandInfo = Get-Command node.exe -ErrorAction Stop
  $nodeCommand = $nodeCommandInfo.Source
}
if (-not (Test-Path -LiteralPath $nodeCommand -PathType Leaf)) { throw 'The Node.js executable is unavailable.' }
$psqlVersion = Get-PostgresToolVersion $psql 'psql'
$pgRestoreVersion = Get-PostgresToolVersion $pgRestore 'pg_restore'
if ($psqlVersion.Major -ne 17 -or $psqlVersion.Minor -lt 12 -or $pgRestoreVersion.Major -ne 17 -or $pgRestoreVersion.Minor -lt 12) {
  throw 'PostgreSQL 17.12 or newer same-major psql and pg_restore are required before any rehearsal database is created.'
}

$localHost = '127.0.0.1'
$localPort = $RehearsalPort
$maintenanceDatabase = 'template1'
$credentialFilesSupplied = $AdminCredentialPath -or $RestrictedCredentialPath
if ($credentialFilesSupplied -and (-not $AdminCredentialPath -or -not $RestrictedCredentialPath)) {
  throw 'Both encrypted credential files are required when either credential-file option is supplied.'
}
$adminCredential = $null
$restrictedCredential = $null
if ($credentialFilesSupplied) {
  $adminCredential = Import-Clixml -LiteralPath (Resolve-Path -LiteralPath $AdminCredentialPath).Path
  $restrictedCredential = Import-Clixml -LiteralPath (Resolve-Path -LiteralPath $RestrictedCredentialPath).Path
  if ($adminCredential -isnot [Management.Automation.PSCredential] -or $restrictedCredential -isnot [Management.Automation.PSCredential]) {
    throw 'Credential files must contain Windows DPAPI-protected PSCredential objects.'
  }
  $adminRole = $adminCredential.UserName.Trim()
  $restrictedRole = $restrictedCredential.UserName.Trim()
} else {
  $adminRole = (Read-Host 'Local database administrator role [medreach_dev]').Trim()
  if (-not $adminRole) { $adminRole = 'medreach_dev' }
  $restrictedRole = (Read-Host 'Restricted rehearsal role [medreach_tester]').Trim()
  if (-not $restrictedRole) { $restrictedRole = 'medreach_tester' }
}
foreach ($roleName in @($adminRole, $restrictedRole)) {
  if ($roleName -notmatch '^[A-Za-z_][A-Za-z0-9_]*$') { throw 'Invalid local role name.' }
}
$adminPassword = if ($adminCredential) {
  $adminCredential.Password
} elseif ($selfTestEnabled -and $SelfTestAdminPassword) {
  Convert-SyntheticStringToSecureString $SelfTestAdminPassword
} else {
  Read-Host 'Local administrator password (hidden; database creation/drop only)' -AsSecureString
}
$restrictedPassword = if ($restrictedCredential) {
  $restrictedCredential.Password
} elseif ($selfTestEnabled -and $SelfTestRestrictedPassword) {
  Convert-SyntheticStringToSecureString $SelfTestRestrictedPassword
} else {
  Read-Host 'Restricted rehearsal role password (hidden)' -AsSecureString
}
$databaseName = "medreach_restore_$((Get-Date).ToString('yyyyMMddHHmmss'))_$([Guid]::NewGuid().ToString('N').Substring(0,8))"
$reportPath = Join-Path $backupRoot "$databaseName.rehearsal.json"
$created = $false
$dropped = $false
$adminPointer = [IntPtr]::Zero
$restrictedPointer = [IntPtr]::Zero
$previousPassword = [Environment]::GetEnvironmentVariable('PGPASSWORD', 'Process')
$previousDatabaseUrl = [Environment]::GetEnvironmentVariable('DATABASE_URL', 'Process')
$previousDatabaseSsl = [Environment]::GetEnvironmentVariable('DATABASE_SSL', 'Process')
$previousDatabaseSslCa = [Environment]::GetEnvironmentVariable('DATABASE_SSL_CA', 'Process')
$previousNodeEnvironment = [Environment]::GetEnvironmentVariable('NODE_ENV', 'Process')
$previousNodeOptions = [Environment]::GetEnvironmentVariable('NODE_OPTIONS', 'Process')
$previousTestDatabaseUrl = [Environment]::GetEnvironmentVariable('TEST_DATABASE_URL', 'Process')
$postgresOverrideNames = @('PGHOST','PGHOSTADDR','PGDATABASE','PGUSER','PGPORT','PGSERVICE','PGSERVICEFILE','PGOPTIONS','PGSSLMODE','PGSSLROOTCERT','PGSSLCERT','PGSSLKEY','PGSSLCRL','PGREPLICATION','PGCHANNELBINDING','NODE_PG_FORCE_NATIVE')
$previousPostgresOverrides = @{}
foreach ($overrideName in $postgresOverrideNames) {
  $previousPostgresOverrides[$overrideName] = [Environment]::GetEnvironmentVariable($overrideName, 'Process')
  [Environment]::SetEnvironmentVariable($overrideName, $null, 'Process')
}
$migrationStopwatch = $null

function Invoke-PsqlChecked([string]$Password, [string]$Role, [string]$Database, [string]$Sql) {
  [Environment]::SetEnvironmentVariable('PGPASSWORD', $Password, 'Process')
  $result = & $psql --no-psqlrc --tuples-only --no-align --quiet --set ON_ERROR_STOP=1 --host $localHost --port $localPort --username $Role --dbname $Database --command $Sql 2>&1
  if ($LASTEXITCODE -ne 0) { throw 'A local rehearsal database operation failed; details are withheld.' }
  return @($result | ForEach-Object { $_.ToString().Trim() } | Where-Object { $_ })
}

try {
  $adminPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($adminPassword)
  $restrictedPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($restrictedPassword)
  $adminPlain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($adminPointer)
  $restrictedPlain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($restrictedPointer)

  $adminIdentity = @(Invoke-PsqlChecked $adminPlain $adminRole $maintenanceDatabase "SELECT current_database() || '|' || current_user || '|' || host(inet_server_addr()) || '|' || inet_server_port()::text || '|' || rolsuper::text || '|' || rolcreatedb::text || '|' || current_setting('server_version_num') FROM pg_roles WHERE rolname=current_user;")
  if ($adminIdentity.Count -ne 1) { throw 'Local administrative maintenance identity could not be verified.' }
  $adminIdentityParts = @($adminIdentity[0].Split('|'))
  $serverVersionNumber = if ($adminIdentityParts.Count -eq 7 -and $adminIdentityParts[6] -match '^17\d{4}$') { [int]$adminIdentityParts[6] } else { 0 }
  if ($adminIdentityParts.Count -ne 7 -or $adminIdentityParts[0] -cne $maintenanceDatabase -or $adminIdentityParts[1] -cne $adminRole -or $adminIdentityParts[2] -cne $localHost -or $adminIdentityParts[3] -cne "$localPort" -or ($adminIdentityParts[4] -cne 'true' -and $adminIdentityParts[5] -cne 'true') -or $serverVersionNumber -lt 170012) {
    throw 'The isolated maintenance target must be exact loopback template1 on PostgreSQL 17.12+, with database-creation authority. No database was created.'
  }
  $roleFlags = @(Invoke-PsqlChecked $adminPlain $adminRole $maintenanceDatabase "SELECT (rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid))::text FROM pg_roles r WHERE rolname='$restrictedRole';")
  if ($roleFlags.Count -ne 1 -or $roleFlags[0] -cne 'true') { throw 'The rehearsal role is missing or is not restricted.' }
  Invoke-PsqlChecked $adminPlain $adminRole $maintenanceDatabase "CREATE DATABASE $databaseName OWNER $restrictedRole;" | Out-Null
  $created = $true

  $connectedIdentity = @(Invoke-PsqlChecked $restrictedPlain $restrictedRole $databaseName "SELECT current_database() || '|' || current_user || '|' || session_user || '|' || host(inet_server_addr()) || '|' || inet_server_port()::text || '|' || (NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls) AND NOT EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid))::text FROM pg_roles r WHERE rolname=session_user;")
  $expectedIdentity = "$databaseName|$restrictedRole|$restrictedRole|$localHost|$localPort|true"
  if ($connectedIdentity.Count -ne 1 -or $connectedIdentity[0] -cne $expectedIdentity) {
    throw 'The generated rehearsal database did not resolve to the exact restricted loopback target.'
  }

  [Environment]::SetEnvironmentVariable('PGPASSWORD', $restrictedPlain, 'Process')
  $restoreResult = Invoke-NativeCaptured { & $pgRestore --exit-on-error --no-owner --no-privileges --host $localHost --port $localPort --username $restrictedRole --dbname $databaseName $resolvedBackup }
  if ($restoreResult.ExitCode -ne 0) {
    $restoreSummary = (($restoreResult.Output | ForEach-Object { $_.ToString() }) -join ' ')
    if ($restoreSummary -match '(?i)pg_attver|unrecognized parameter') { throw 'Restore refused a PostgreSQL attribute-version parameter; verify both isolated client tools and server are 17.12+ in major 17. The disposable target will be cleaned up.' }
    throw 'Restoring the independent archive into the disposable database failed; raw details are withheld and the disposable target will be cleaned up.'
  }

  $beforeMigrations = @(Invoke-PsqlChecked $restrictedPlain $restrictedRole $databaseName 'SELECT name FROM public.pgmigrations ORDER BY id;')
  if (-not (Test-ExactSequence $expectedSource $beforeMigrations)) {
    throw 'Restored migration history does not match the approved repository prefix.'
  }
  $ledgerRowsBefore = if ($ExpectedSourceMigrationCount -eq 24) {
    @(Invoke-PsqlChecked $restrictedPlain $restrictedRole $databaseName 'SELECT count(*) FROM public.booking_processed_refunds;')
  } else { @('0') }
  $beforeCounts = @(Invoke-PsqlChecked $restrictedPlain $restrictedRole $databaseName "SELECT json_build_object('users',(SELECT count(*) FROM users),'patients',(SELECT count(*) FROM patient_profiles),'doctors',(SELECT count(*) FROM doctor_profiles),'appointments',(SELECT count(*) FROM appointments),'slots',(SELECT count(*) FROM slots))::text;")
  $catalogInventory = @(Invoke-PsqlChecked $restrictedPlain $restrictedRole $databaseName "SELECT coalesce(json_agg(json_build_object('schema',n.nspname,'name',c.relname,'kind',c.relkind,'owner',r.rolname,'extension',e.extname) ORDER BY n.nspname,c.relname),'[]'::json)::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_roles r ON r.oid=c.relowner LEFT JOIN pg_depend d ON d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e' LEFT JOIN pg_extension e ON e.oid=d.refobjid WHERE n.nspname='public' AND c.relkind IN ('r','p','S','v','m','f');")
  $restoredObjects = @($catalogInventory[0] | ConvertFrom-Json)
  $unexpectedRestoredOwners = @($restoredObjects | Where-Object { -not $_.extension -and $_.owner -cne $restrictedRole })
  if ($unexpectedRestoredOwners.Count -ne 0) { throw 'No-owner restore assigned an unexpected owner to application objects.' }

  $encodedRole = [Uri]::EscapeDataString($restrictedRole)
  $encodedPassword = [Uri]::EscapeDataString($restrictedPlain)
  [Environment]::SetEnvironmentVariable('DATABASE_URL', "postgresql://${encodedRole}:${encodedPassword}@${localHost}:$localPort/$databaseName", 'Process')
  [Environment]::SetEnvironmentVariable('DATABASE_SSL', 'false', 'Process')
  [Environment]::SetEnvironmentVariable('DATABASE_SSL_CA', $null, 'Process')
  [Environment]::SetEnvironmentVariable('NODE_ENV', 'production', 'Process')
  [Environment]::SetEnvironmentVariable('NODE_OPTIONS', $null, 'Process')
  [Environment]::SetEnvironmentVariable('TEST_DATABASE_URL', $null, 'Process')
  $migrationStopwatch = [Diagnostics.Stopwatch]::StartNew()
  & $nodeCommand (Join-Path $repositoryRoot 'server\scripts\migrate.js') production 2>&1 | Out-Null
  $migrationStopwatch.Stop()
  if ($LASTEXITCODE -ne 0) { throw 'The migration-24 repository rehearsal failed; details are withheld.' }

  $afterMigrations = @(Invoke-PsqlChecked $restrictedPlain $restrictedRole $databaseName 'SELECT name FROM public.pgmigrations ORDER BY id;')
  if (-not (Test-ExactSequence $expectedAll $afterMigrations)) { throw 'Final rehearsal migration history differs from the repository.' }
  $ledgerRowsAfter = @(Invoke-PsqlChecked $restrictedPlain $restrictedRole $databaseName 'SELECT count(*) FROM public.booking_processed_refunds;')
  if (@($ledgerRowsBefore).Count -ne 1 -or $ledgerRowsAfter.Count -ne 1 -or $ledgerRowsAfter[0] -cne @($ledgerRowsBefore)[0]) {
    throw 'The migrated refund ledger count does not match the expected source state.'
  }
  $afterCounts = @(Invoke-PsqlChecked $restrictedPlain $restrictedRole $databaseName "SELECT json_build_object('users',(SELECT count(*) FROM users),'patients',(SELECT count(*) FROM patient_profiles),'doctors',(SELECT count(*) FROM doctor_profiles),'appointments',(SELECT count(*) FROM appointments),'slots',(SELECT count(*) FROM slots))::text;")
  if ($beforeCounts[0] -cne $afterCounts[0]) { throw 'Core record counts changed during the migration rehearsal.' }

  $reportJson = [ordered]@{
    version = 1
    backupSha256 = $actualChecksum
    repositoryHead = (git -C $repositoryRoot rev-parse HEAD).Trim()
    startedWithMigrations = $beforeMigrations
    finishedWithMigrations = $afterMigrations
    refundLedgerRows = [long]$ledgerRowsAfter[0]
    coreCountsBefore = ($beforeCounts[0] | ConvertFrom-Json)
    coreCountsAfter = ($afterCounts[0] | ConvertFrom-Json)
    originalCatalogOwnership = $verification.originalCatalogOwnership
    originalPublicSchemaOwner = $verification.originalPublicSchemaOwner
    restoredCatalogOwnership = $restoredObjects
    restoreOwnershipPolicy = 'Original owners recorded separately; --no-owner assigned restored application objects to the restricted rehearsal role.'
    restrictedRoleVerified = $true
    migrationCommand = 'node server/scripts/migrate.js production (the command declared by migrate:production; no env-file option)'
    psqlVersion = $psqlVersion.Text
    pgRestoreVersion = $pgRestoreVersion.Text
    rehearsalServerVersionNumber = $serverVersionNumber
    migrationElapsedMilliseconds = $migrationStopwatch.ElapsedMilliseconds
    sourceDatabaseContacted = $false
    disposableDatabaseName = $databaseName
    completedAt = (Get-Date).ToUniversalTime().ToString('o')
  } | ConvertTo-Json -Depth 8
  Write-Utf8NoBom $reportPath $reportJson
} finally {
  [Environment]::SetEnvironmentVariable('DATABASE_URL', $previousDatabaseUrl, 'Process')
  [Environment]::SetEnvironmentVariable('DATABASE_SSL', $previousDatabaseSsl, 'Process')
  [Environment]::SetEnvironmentVariable('DATABASE_SSL_CA', $previousDatabaseSslCa, 'Process')
  [Environment]::SetEnvironmentVariable('NODE_ENV', $previousNodeEnvironment, 'Process')
  [Environment]::SetEnvironmentVariable('NODE_OPTIONS', $previousNodeOptions, 'Process')
  [Environment]::SetEnvironmentVariable('TEST_DATABASE_URL', $previousTestDatabaseUrl, 'Process')
  if ($created) {
    try {
      if ($adminPointer -ne [IntPtr]::Zero) {
        $adminForCleanup = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($adminPointer)
        Invoke-PsqlChecked $adminForCleanup $adminRole $maintenanceDatabase "DROP DATABASE $databaseName WITH (FORCE);" | Out-Null
        $dropped = $true
      }
    } catch { Write-Warning "Disposable database cleanup requires owner action: $databaseName" }
  }
  [Environment]::SetEnvironmentVariable('PGPASSWORD', $previousPassword, 'Process')
  foreach ($overrideName in $postgresOverrideNames) {
    [Environment]::SetEnvironmentVariable($overrideName, $previousPostgresOverrides[$overrideName], 'Process')
  }
  if ($adminPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($adminPointer) }
  if ($restrictedPointer -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($restrictedPointer) }
  $adminPlain = $null
  $restrictedPlain = $null
  $adminPassword = $null
  $restrictedPassword = $null
}

if (-not $dropped) { throw "Rehearsal finished but disposable database cleanup is unverified: $databaseName" }
$completedReport = Get-Content -Raw -LiteralPath $reportPath | ConvertFrom-Json
$completedReport | Add-Member -NotePropertyName disposableDatabaseDropped -NotePropertyValue $true
Write-Utf8NoBom $reportPath ($completedReport | ConvertTo-Json -Depth 8)
Write-Host "Restore and $ExpectedSourceMigrationCount-to-24 migration rehearsal passed; the disposable database was dropped."
Write-Host "Private report: $reportPath"
