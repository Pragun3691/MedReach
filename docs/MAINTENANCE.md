# Maintenance and recovery

Use [environment](ENVIRONMENT.md), [security](SECURITY.md) and [deployment](deployment-readiness.md) for current policies. Never expose secrets, medical payloads or private backup contents while diagnosing a failure.

## Local runtime mismatch

Check the listening process and port without dumping environment values. Ordinary API uses npm start on 3000 and the existing local postgres database on 55459. Acceptance helper uses loopback3002 and a unique restricted test schema; it is never the ordinary API. Stop only identified task-owned processes. A running process retains its old configuration until restart. Preserve .env rather than replacing it with an example. Verify effective Test Mode/required policy and database identity, then health. Do not kill unrelated Node/Vite processes.

## Backup evidence

Keep custom-format PostgreSQL dumps outside Git in the owner's private backup directory. Pass credentials through environment/secret store or pgpass, never command arguments or shell history. Use pg_dump against the explicitly verified target; record target, UTC timestamp, size and SHA-256, then check pg_restore --list without dumping contents to logs. Archive-list readability is not a restoration drill. Restore only into a separately approved disposable database for validation, never over development or production without exact recovery authorization. Backup metadata may be public; backup contents and credential stores are private.

Final local backup verification is in evidence/final-backup-verification.json. That backup includes all 23 current migrations. The older pre-payment backup remains preserved and must not be mistaken for the current schema. Development table preservation evidence is evidence/final-database-preservation.json; all 44 count/content fingerprints and .env matched the paused-runtime baseline.

## Safe inspection examples

Use an existing authorized PostgreSQL session; do not paste connection strings. Confirm identity before even a bounded inspection:

```sql
BEGIN READ ONLY;
SELECT current_database(), current_user, inet_server_addr(), inet_server_port();
-- Count only fictional catalog records; do not retrieve medical blobs or password hashes.
SELECT count(*) FROM medicines WHERE manufacturer='MedReach Fictional Demo Labs';
ROLLBACK;
```

For learning a modification, use only the disposable local test database and verify identity/role first. This example locks a specifically synthetic record and deliberately rolls back:

```sql
BEGIN;
DO $$ BEGIN
  IF current_database() !~ '^medreach_test(_[a-z0-9_]+)?$'
     OR current_user <> 'medreach_tester'
     OR host(inet_server_addr()) <> '127.0.0.1'
  THEN RAISE EXCEPTION 'Dedicated local test target required'; END IF;
END $$;
SELECT id,name,stock_quantity FROM medicines
WHERE manufacturer='MedReach Fictional Demo Labs' AND image_path='/images/medicines/demo-01.svg'
FOR UPDATE;
UPDATE medicines SET description='Synthetic rollback exercise only'
WHERE manufacturer='MedReach Fictional Demo Labs' AND image_path='/images/medicines/demo-01.svg';
ROLLBACK;
```

Never use this example to alter a payment, fabricate capture, reset entitlement or change a real prescription. Use validated application services for persistent workflow changes. Do not retrieve owner/Patient documents for demonstrations or ML evaluation.

## Failure triage

- Paid booking bypass suspicion: inspect effective policy/provider availability without printing keys, identify the actual API process, inspect only authorized booking/payment metadata and replay isolated regressions. Never delete the observed appointment or fabricate a payment.
- Uncertain checkout: preserve the idempotency key and original account/payload; reconcile before retry/cancel. Do not clear history to force a new order.
- Expired seed availability: explicit coordinated provisioning can add a future window only when old finite rules expired; preserve active schedules. Provisioner refusal due privileged local role needs owner review, not a bypass.
- Upload refusal: report supported format/size and request a simpler export where necessary. Never disable validator/quota/authorization to accept a fixture; use a valid inert synthetic fixture.
- Delivery invalid_grant/provider outage: preserve app state, sanitize error reporting and have the owner reauthorize/configure provider privately. No real smoke messages during disabled-provider testing.
- RSS failure: retain cached news and source attribution, verify bounded allowed-source configuration; never accept arbitrary user fetch URLs.
- Migration failure: stop the affected operation, preserve state/backup, inspect pending SQL and prepare an approved corrective plan. Production down/reset is forbidden.
