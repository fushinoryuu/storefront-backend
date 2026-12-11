# Phase 2: Customers Service (Aurora)

A relational service: customer profiles with addresses, backed by Aurora PostgreSQL Serverless v2. Relational data is the point. Unique emails, foreign keys, and transactions are reasons to use a relational database here, and the service should show them.

Built in slice B, after the orders skeleton, so that the customers API is deployed and called in `dev` before shipping starts. It takes tasks 1 to 5, 7 and 8. Task 6 (events) is in no slice. It is built after slice D, in its own ticket, because it publishes through the shared publisher that slice D builds. See Slices in [ROADMAP.md](../ROADMAP.md).

## Goals

- A well-designed schema with migrations that run automatically on deploy.
- Aurora Serverless v2 configured for low cost, with the consequences of scale to zero handled deliberately.
- A clean REST API with validation, pagination, and the shared error shape.
- Tests that run SQL against a real PostgreSQL.

## Deliverables

| Deliverable                 | Location                                                                          |
| --------------------------- | --------------------------------------------------------------------------------- |
| Database stack (persistent) | `infra/lib/stacks/database-stack.ts`                                              |
| Stack (per run)             | `infra/lib/stacks/customers-stack.ts`                                             |
| Service code                | `services/customers/src/`                                                         |
| Migrations                  | `services/customers/migrations/`                                                  |
| OpenAPI spec                | `services/customers/openapi.yaml` (draft from Phase 0.5, released as v1.0.0 here) |
| Operational spec            | `services/customers/openapi-v0.yaml` (health, readiness and version, stays `0.x`) |
| Tests                       | `services/customers/test/`                                                        |
| Service doc                 | `docs/services/customers.md`                                                      |

## Data model

| Table       | Columns (suggested)                                                                                                                                                     | Notes                                                                          |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `customers` | `id` (uuid), `email` (unique, case-insensitive), `first_name`, `last_name`, `phone`, `status` (`active`, `suspended`, `deleted`), `created_at`, `updated_at`, `version` | Soft delete through `status`. Unique index on lowercased email.                |
| `addresses` | `id` (uuid), `customer_id` (foreign key), `type` (`billing`, `shipping`), `line1`, `line2`, `city`, `region`, `postal_code`, `country`, `is_default`                    | At most one default per customer and type, enforced by a partial unique index. |

Business rules to enforce in the database where possible: unique email, foreign key integrity, one default address per type, `updated_at` maintained consistently.

## API

The draft spec from Phase 0.5 is authoritative. This table summarizes it.

| Operation                        | Method and path                                                       | Notes                                                                                                            |
| -------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `createCustomer`                 | `POST /v1/customers`                                                  | 409 on duplicate email (a deleted customer keeps its email), 400 on invalid input                                |
| `getCustomer`                    | `GET /v1/customers/{customerId}`                                      | 404 if missing or deleted                                                                                        |
| `listCustomers`                  | `GET /v1/customers`                                                   | Cursor pagination, optional `email` and `status` filters. Deleted customers are left out unless `status=deleted` |
| `updateCustomer`                 | `PATCH /v1/customers/{customerId}`                                    | Optimistic concurrency with a `version` field in the body, 409 on a mismatch                                     |
| `deleteCustomer`                 | `DELETE /v1/customers/{customerId}`                                   | Soft delete, idempotent                                                                                          |
| `addAddress`                     | `POST /v1/customers/{customerId}/addresses`                           |                                                                                                                  |
| `listAddresses`                  | `GET /v1/customers/{customerId}/addresses`                            |                                                                                                                  |
| `updateAddress`, `deleteAddress` | `PATCH` and `DELETE /v1/customers/{customerId}/addresses/{addressId}` |                                                                                                                  |
| `getReadiness`                   | `GET /v0/health/ready`                                                | API key required. Runs `SELECT 1`, 503 with a `Retry-After` header if the database is resuming. The warm-up call |

Tags: `customers` and `addresses`. `getReadiness` is in the `/v0` spec with the built-in health and version routes (`getHealth` and `getVersion`), under the shared `operations` tag. Stable `operationId` values matter because the library project turns them into method names.

## Tasks

### 1. Connectivity decision and adapter

Follow decision 0006 from Phase 0: the Data API for the app functions (outside the VPC) and Flyway in an in-VPC Lambda for migrations. The Data API bullet below applies to the app, and the VPC bullet applies only to the migration runner.

- [ ] **If using the RDS Data API:** Lambda functions call the Data API with the cluster and secret ARNs, outside a VPC. Write a small `SqlExecutor` interface (`query`, `transaction`) with a Data API implementation for AWS and a `pg` implementation for local and CI tests, so repository code is the same in both. Parameter styles differ (named versus positional), so the adapters translate.
- [ ] **If using a VPC Lambda:** place functions in isolated or private subnets, add the required endpoints (for example Secrets Manager) without a NAT gateway if possible, and use a connection pool that is created once per execution environment. An RDS Proxy would prevent auto-pause, so accept the cost or give up scale to zero.
- [x] Record the outcome in the decision record, including what it means for local testing. It is decision 0006: the Data API for the app, behind a `SqlExecutor` interface that has a `pg` implementation for tests.

### 2. Database infrastructure

- [ ] Aurora PostgreSQL cluster, Serverless v2, one writer and no readers (readers in failover tiers 0 and 1 keep the cluster from pausing, and a demo does not need them).
- [ ] Use an engine version that supports scale to zero (PostgreSQL 13.15, 14.12, 15.7, 16.3 or higher at the time of writing). The Data API is available in `us-west-2` for all of these.
- [ ] Capacity: minimum 0 ACUs with an auto-pause delay of one hour (the allowed range is 300 to 86,400 seconds), and a low maximum, so a runaway test cannot scale the cluster up (decision 0007).
- [ ] Storage encrypted, credentials generated into Secrets Manager, backup retention minimal, and deletion protection on. The one cluster is owned by `prod`, so its settings follow `prod`; `dev` uses the same cluster.
- [ ] Network: an isolated VPC with no NAT. The app functions use the Data API and stay outside it. Only the Flyway runner is inside, with one Secrets Manager interface endpoint so it can read the credentials.
- [ ] Put the VPC, cluster, credentials secret, and the cluster's security group in the persistent database stack (`Storefront-prod-Database`), with termination protection on. The Flyway runner, the Secrets Manager endpoint, and the security group rule that lets the runner reach the database belong to each customers stack. Destroying the per-run `dev` customers stack removes its endpoint cost and rule; the `prod` customers stack keeps its own for as long as it is deployed.
- [ ] Alarms on ACU utilization and database connections.

### 3. Handle pauses and resume deliberately

Scale to zero means the first request after idle waits for the database to resume, typically about 15 seconds, and 30 seconds or more after a pause longer than 24 hours.

- [ ] Set Lambda timeouts above the resume time, and note the API integration timeout limit. The default limit of 29 seconds for REST API integrations (decision 0003) is tight after a long pause, so a paused cluster is reported as a 503 instead of waited for (decision 0007).
- [ ] Return a clear `503` with a `Retry-After` header (in seconds) if the database is not ready, rather than an opaque timeout. Map connection errors in one place.
- [ ] Provide `GET /v0/health/ready` as the one warm-up and readiness endpoint. It requires an API key, runs `SELECT 1`, and returns 503 with a retry hint if the database is not ready. Test setup and demos use it as the documented warm-up call. Requiring a key keeps anonymous traffic from waking the cluster.
- [ ] Remember that anything that keeps a connection open, or constant traffic from health checks, prevents pausing. Keep `GET /v0/health` free of database access so alarms and probes do not hold the cluster awake. Only `GET /v0/health/ready` touches the database, and nothing should call it on a schedule more often than rarely.
- [x] Add a note in the cost doc on how to verify that the cluster actually pauses when idle. It is in `docs/cost.md`, and the Phase 6 cost review checks it against the real cluster.

### 4. Migrations

- [ ] Flyway with plain, ordered SQL files named `V<version>__<description>.sql` in `services/customers/migrations/`. Flyway's schema history table records applied versions.
- [ ] Run Flyway from a container Lambda (or a small Java Lambda using `flyway-core`) inside the VPC, invoked by a CDK `Trigger` after the cluster is ready. It must be safe to run repeatedly and must fail the deployment on error.
- [ ] The database persists between test runs, so the first connection of a run may hit a paused cluster. Set the connect timeout and Flyway's connect retries above the resume time (30 seconds or more after a long pause).
- [ ] **Schema per run.** The `prod` stage, deployed from the `main` branch, uses the fixed schema `main`, which is never dropped and is always ready for ad hoc testing. `dev` and `prod` share one cluster, so the database users matter: a pull request run's user can create and clean only PR schemas and has no access to `main`. Every pull request run uses its own schema named from the Jira ticket key in the branch name (`BEP-123` becomes `bep_123`, at most 63 bytes). Because each PR schema starts empty, every PR run also proves the migrations work from scratch, and a branch with different migrations cannot break another branch's history.
- [ ] The runner Lambda has two actions, `migrate` and `clean`. Flyway disables `clean` by default (`cleanDisabled`), so enable it only for PR schemas. The runner refuses to clean `main` or any name that does not match the PR pattern. `clean` runs before the per-run stacks are destroyed, because the runner is part of the customers stack. `clean` also removes a schema that Flyway created (decision 0006), and the runner checks that the schema is gone and drops it if not.
- [ ] Safety net for leaked schemas (a crashed or cancelled run): a cleanup job drops stale PR schemas through the Data API with `DROP SCHEMA ... CASCADE`, which needs no VPC runner, and the Flyway history table goes with the schema. Run it on a schedule and when a pull request closes.
- [ ] Selecting the schema in the app: run each request's statements in a transaction that begins with `SET LOCAL search_path` for the configured schema (the Data API `schema` parameter is not supported, see decision 0006). The schema name cannot be a bound parameter, so validate it against the PR pattern and never concatenate unchecked input. The `pg` adapter used in tests does the same.
- [ ] The app uses its own database user, separate from the runner's, and an `afterMigrate` callback script grants it rights on each new schema (decision 0006).
- [ ] Migrations are forward-only. Write each so the previous application version still works against the new schema (expand, then contract), because the old Lambda version runs briefly during a deploy.
- [ ] A test that runs Flyway against an empty PostgreSQL container, applies all migrations, and checks the resulting schema.

### 5. API implementation

- [ ] One handler per operation (or a small router per resource), thin handlers calling a domain layer, repositories behind interfaces.
- [ ] Input validation with schemas, mapped to the shared error shape.
- [ ] Cursor-based pagination with an opaque cursor, a maximum page size, and stable ordering.
- [ ] Email normalization, and a deliberate response on duplicates (409 with the shared error shape). A deleted customer keeps its email, so creating a customer with that email also returns 409.
- [ ] `listCustomers` leaves out deleted customers by default, and `status=deleted` shows them.
- [ ] Optimistic concurrency on update.
- [ ] Access control: API key required on every method except `GET /v0/health` and `GET /v0/version`. `GET /v0/health/ready` requires a key. Both the `tests` and `services` keys may read and write customers, and the API accepts no other kind, so the `admin` key is refused at the gateway. Any admin-only behavior is checked in the handler against the caller's key id.
- [ ] Correlation id on logs and responses.

### 6. Events

- [ ] Publish `CustomerCreated`, `CustomerUpdated`, `CustomerDeleted` to the event bus after a successful commit, using the envelope from Phase 1.
- [ ] Note the limitation: publishing after commit can lose an event if the function fails in between. Decision 0008 records it, and it stays a known tradeoff for a demo (a transactional outbox table with a poller is the robust alternative).
- [ ] No other service has to consume these in the baseline. They exist so the event bus carries data from more than one producer.

### 7. OpenAPI spec

- [ ] Start from the Phase 0.5 drafts (`openapi.yaml` under `/v1`, and `openapi-v0.yaml`). If the implementation needs a change, edit the spec first and bump the version, and tell the library project while the spec is still 0.x.
- [ ] Keep what the draft already has: stable `operationId` and `tag` values, the `Problem` schema on every 4xx response, an `apiKey` security scheme (header `x-api-key`), pagination parameters, examples.
- [ ] Request validation uses the spec's schemas, and handler tests check responses against the spec (decision 0004).
- [ ] Release the spec as v1.0.0 once the implementation matches it. Lint and bundle it in CI.

### 8. Tests

- [ ] **Unit:** domain rules, validation, cursor encoding, error mapping.
- [ ] **Repository tests against a real PostgreSQL** (a service in `docker-compose.yaml`, started with `docker compose up`), covering uniqueness, foreign keys, the default-address rule, concurrency, and pagination.
- [ ] **Migration test** with Flyway from an empty database.
- [ ] **Schema isolation tests:** two schemas side by side do not see each other's data, `clean` on a PR schema leaves `main` intact, and the runner refuses to clean `main` or a name outside the PR pattern.
- [ ] **Handler tests** with fake events, asserting status codes and response bodies, and validating every response against the spec.
- [ ] **CDK tests:** cluster has scale to zero configured, encryption on, no readers, API key required on every method except health and version.
- [ ] **Deployed smoke test** against `dev`, including the cold resume path.

## Acceptance criteria

- `POST` then `GET` of a customer works in `dev`, including after the database has paused.
- Duplicate email returns 409 with the shared error shape.
- Migrations run on deploy and on an empty test database.
- Repository tests run against real PostgreSQL in CI.
- The spec validates, and conformance checks (Phase 5) pass.

## Risks and notes

- **Aurora cost and idle behavior.** An idle cluster that never pauses costs money. Verify pausing actually happens, and check that nothing (probes, schedulers, connection pools) is holding it awake.
- **Two code paths for SQL.** If the Data API and `pg` adapters diverge, tests stop reflecting production. Keep the adapter thin and run a few deployed smoke tests as a backstop.
- **Schema changes during deploy.** Always expand before contract.
- **PII.** Use fake data only. Do not log email addresses or addresses in full.
