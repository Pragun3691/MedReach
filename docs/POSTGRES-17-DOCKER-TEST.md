# Disposable PostgreSQL 17 Docker test lab

Run only after approval for image/dependency downloads, container creation, migrations and destructive tests. Run from the MedReach root in PowerShell 7.4+ with local Docker Linux containers. Use synthetic fixtures. Keep the host development instance and its credentials outside this lab.

PostgreSQL listens on **127.0.0.1:55459 inside the database container**. The runner shares that container's network namespace. There is no published port or external network interface. Ordinary host-port publishing would not establish the required connected server address. [Docker none network](https://docs.docker.com/engine/network/drivers/none/), [Docker shared container networking](https://docs.docker.com/engine/network/#container-networks)

## Prepare the isolated lab

Resolve reviewed PostgreSQL 17.12+ and Node 24 images to digests. Record the digests privately if this run must be reproduced. Only this preparation step uses the image and dependency registries.

~~~powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$labId = [Guid]::NewGuid().ToString('N')
$labContainerId = $null
$labStage = Join-Path ([IO.Path]::GetTempPath()) "medreach-pg17-$labId"
$labImage = "medreach-pg17-runner:$labId"
docker pull postgres:17-bookworm
docker pull node:24-bookworm
$pgImage = docker image inspect --format '{{index .RepoDigests 0}}' postgres:17-bookworm
$nodeImage = docker image inspect --format '{{index .RepoDigests 0}}' node:24-bookworm

New-Item -ItemType Directory -Path (Join-Path $labStage 'server') | Out-Null
foreach ($path in @('package.json','package-lock.json','vitest.config.js','src','migrations','test','scripts')) {
  Copy-Item -LiteralPath (Join-Path 'server' $path) -Destination (Join-Path $labStage 'server') -Recurse
}
$labMedicineAssets = Join-Path $labStage 'client\public\images\medicines'
New-Item -ItemType Directory -Path $labMedicineAssets -Force | Out-Null
Copy-Item -Path 'client\public\images\medicines\*' -Destination $labMedicineAssets -Recurse
@"
FROM $nodeImage
WORKDIR /lab/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY server/vitest.config.js ./
COPY server/src/ src/
COPY server/migrations/ migrations/
COPY server/scripts/ scripts/
COPY server/test/ test/
COPY client/public/images/medicines/ /lab/client/public/images/medicines/
RUN chown -R node:node /lab
USER node
"@ | docker build --tag $labImage --file - $labStage

$init = @'
umask 077
pwfile=$(mktemp)
od -An -N32 -tx1 /dev/urandom | tr -d ' \n' > "$pwfile"
initdb -D "$PGDATA" -U postgres --auth-local=peer --auth-host=scram-sha-256 --pwfile="$pwfile"
rm -- "$pwfile"
exec postgres -D "$PGDATA" -p 55459 -c listen_addresses=127.0.0.1 -c log_statement=none -c log_min_error_statement=panic
'@
$pgArgs = @('run','--detach','--rm','--name',"medreach-pg17-$labId",'--network','none',
  '--user','postgres','--tmpfs','/var/lib/postgresql/data:rw,mode=1777',
  '--env','PGDATA=/var/lib/postgresql/data/lab','--entrypoint','/bin/bash',$pgImage,'-ceu',$init.Replace([string][char]13,''))
$labContainerId = docker @pgArgs

$ready = $false
for ($n = 0; $n -lt 30; $n++) {
  $PSNativeCommandUseErrorActionPreference = $false
  docker exec $labContainerId pg_isready -q -h 127.0.0.1 -p 55459 -U postgres -d postgres
  $ready = ($LASTEXITCODE -eq 0)
  $PSNativeCommandUseErrorActionPreference = $true
  if ($ready) { break }
  Start-Sleep -Seconds 1
}
if (!$ready) { throw 'Isolated PostgreSQL did not become ready.' }
$bootstrapSql = "SELECT current_database()='postgres' AND current_user='postgres' AND session_user='postgres' AND inet_server_addr() IS NULL AND current_setting('server_version_num')::int BETWEEN 170012 AND 179999;"
$socketPsql = @('exec','-i',$labContainerId,'psql','-XqAt','-v','ON_ERROR_STOP=1',
  '-h','/var/run/postgresql','-p','55459','-U','postgres','-d','postgres')
$identity = docker @socketPsql -c $bootstrapSql
if ($identity -cne 't') { throw 'Unexpected lab bootstrap identity or server version.' }

$labPassword = [Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N')
@"
CREATE ROLE medreach_tester LOGIN PASSWORD '$labPassword' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE DATABASE medreach_test OWNER medreach_tester TEMPLATE template0;
REVOKE ALL ON DATABASE medreach_test FROM PUBLIC;
"@ | docker @socketPsql
$labUrl = "postgresql://medreach_tester:${labPassword}@127.0.0.1:55459/medreach_test"
Remove-Variable labPassword

function Invoke-MedReachTestLab {
  param([string[]]$Command, [string[]]$InputLines = @())
  $launch = @'
IFS= read -r TEST_DATABASE_URL
TEST_DATABASE_URL=${TEST_DATABASE_URL%$'\r'}
export NODE_ENV=test TEST_DATABASE_URL DATABASE_SSL=false
exec "$@"
'@
  (@($labUrl) + $InputLines) | docker run --rm -i --network "container:$labContainerId" $labImage /bin/bash -ceu $launch.Replace([string][char]13,'') lab @Command
}
~~~

The tester owns only the disposable database. Its ownership supplies schema creation and cleanup for the harness. It has no cluster-level role privileges or memberships. The generated URL enters the child through stdin and stays out of Docker configuration, command arguments and output.

## Install and verify the schema

The migration runner receives a client that already passed the shared test guard. The read-only preflight verifies the actual identity, ledger and full ordered migration history before destructive tests.

~~~powershell
$guardedClient = @'
import pg from 'pg'
import { assertConnectedTestDatabase, assertSafeTestDatabaseUrl } from './src/config/test-database.js'
const { connectionString } = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL)
const client = new pg.Client({ connectionString, ssl: false, connectionTimeoutMillis: 5000 })
await client.connect()
'@
$freshInstall = @($guardedClient, @'
import { runner } from 'node-pg-migrate'
try {
  await assertConnectedTestDatabase(client)
  const { rows: [state] } = await client.query("SELECT NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='public') AS empty")
  if (!state.empty) throw new Error('Fresh migration requires an empty public schema')
  const logger = { debug() {}, info() {}, warn() {}, error() {} }
  const applied = await runner({ dbClient: client, dir: 'migrations', schema: 'public', migrationsTable: 'pgmigrations',
    direction: 'up', useGlob: false, checkOrder: true, singleTransaction: true, noLock: false, logger })
  if (applied.length !== 24) throw new Error('Expected exactly 24 fresh migrations')
  console.log('Fresh migration applied 24 files.')
} finally {
  await client.end()
}
'@)
Invoke-MedReachTestLab -Command @('node','--input-type=module','-') -InputLines $freshInstall

$preflight = @($guardedClient, @'
import { isExactMigrationHistory, readReleaseMigrationNames } from './src/db/migration-history.js'
try {
  await client.query('BEGIN READ ONLY')
  await assertConnectedTestDatabase(client)
  const { rows } = await client.query('SELECT name FROM public.pgmigrations ORDER BY id')
  if (!isExactMigrationHistory(rows.map(row => row.name), await readReleaseMigrationNames())) {
    throw new Error('Ordered migration history mismatch')
  }
  const { rows: [ledger] } = await client.query('SELECT count(*)::int AS rows FROM public.booking_processed_refunds')
  if (ledger.rows !== 0) throw new Error('The fresh refund ledger must be empty')
  await client.query('ROLLBACK')
  console.log('Restricted identity, all 24 migration records and empty fresh ledger verified.')
} finally {
  await client.end()
}
'@)
Invoke-MedReachTestLab -Command @('node','--input-type=module','-') -InputLines $preflight

Invoke-MedReachTestLab -Command @('npm','test','--','test/migration-runner.integration.test.js')
Invoke-MedReachTestLab -Command @('npm','test','--','--testTimeout=15000',
  'test/booking-payments.integration.test.js','test/medicine-payments.integration.test.js',
  'test/demo-provisioning.integration.test.js')
~~~

Stop on any failure. The migration suite exercises fresh install, a synthetic 23→24 upgrade and a repeat no-op in separate schemas. Rehearse production-role grants and archive restoration separately through the [production migration runbook](PRODUCTION-DATABASE-MIGRATION-PREPARATION.md).

## Cleanup

Run in the same shell after success or failure. Remove only this run's container, runner image and staging directory. The database contents live on the container's tmpfs.

~~~powershell
Remove-Variable labUrl,labPassword -ErrorAction SilentlyContinue
if ($labContainerId -match '^[0-9a-f]{64}$' -and (docker ps -aq --filter "id=$labContainerId" --filter "name=^/medreach-pg17-$labId$")) {
  docker rm --force $labContainerId
}
if ($labImage -eq "medreach-pg17-runner:$labId" -and (docker image ls -q $labImage)) {
  docker image rm $labImage
}
$expectedStage = Join-Path ([IO.Path]::GetTempPath()) "medreach-pg17-$labId"
if ((Test-Path -LiteralPath $expectedStage) -and $labStage -eq $expectedStage) {
  $resolvedStage = Get-Item -LiteralPath $expectedStage
  if ($resolvedStage.FullName -eq $expectedStage -and -not ($resolvedStage.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    Remove-Item -LiteralPath $resolvedStage.FullName -Recurse
  }
}
~~~
