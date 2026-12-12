# Phase 6: Delivery and Operations

Make the system deployable by a pipeline instead of by hand, observable when it misbehaves, safe by default, and cheap to leave running. This is the phase that makes the project look like something a team could operate.

Slice E pulls the pull request run forward (see Slices in [ROADMAP.md](../ROADMAP.md)): task 2, the deployment role, and the pull request parts of task 3. Much of that is built already for `Platform` and `Orders`. Slice B adds the PostgreSQL container to CI, for the box in task 1 about repository tests that need containers. The rest of this phase comes after the slices.

## Goals

- Pull request runs that deploy to `dev` and test, with the stacks torn down when a pull request closes, and an automated deployment of `prod` on merge to `main`, so a production-like stage is always up.
- Dashboards and alarms that answer "is it working?" without reading logs.
- A security and cost review with findings recorded.
- Runbooks for the failures you actually expect.

## Deliverables

| Deliverable              | Location                                                         |
| ------------------------ | ---------------------------------------------------------------- |
| CI workflow              | `.github/workflows/ci.yaml`                                      |
| Deploy workflow          | `.github/workflows/deploy.yml`                                   |
| OIDC role setup          | `infra/lib/stacks/ci-access-stack.ts` or documented manual setup |
| Dashboards and alarms    | `infra/lib/constructs/` and the service stacks                   |
| Security review          | `docs/security.md`                                               |
| Cost review and teardown | `docs/cost.md`                                                   |
| Runbooks                 | `docs/runbooks/`                                                 |

## Tasks

### 1. CI

Extend the Phase 0 workflow so every pull request runs:

- [x] Install, lint, typecheck, unit tests for the whole repo.
- [ ] Repository tests that need containers (PostgreSQL, DynamoDB Local).
  - [x] Done: DynamoDB Local, a container from `docker-compose.yaml` that CI starts for the idempotency tests, and that a developer starts by hand with `docker compose up`.
  - [ ] Remaining: PostgreSQL.
- [ ] CDK template tests with cdk-nag, and `cdk synth` for both stages.
  - [x] Done: `cdk synth` for both stages with cdk-nag, which fails on a finding that is not acknowledged, and template tests for the stacks and the constructs that exist.
  - [ ] Remaining: template tests for the stacks that are not built yet (database, customers, shipping).
- [ ] `cdk diff` against `dev`, posted as a pull request comment, so infrastructure changes are reviewed like code. This needs read-only AWS access through the OIDC role.
- [ ] OpenAPI lint and bundle (in CI since Phase 0), plus the spec-based response validation and conformance tests, so any drift between an `openapi.yaml` and its implementation fails the build (decision 0004).
  - [x] Done: the OpenAPI lint and the bundle check, and the handler tests of orders, which check responses against the schemas generated from its spec.
  - [ ] Remaining: the same for customers and shipping, and the conformance tests.
- [ ] Event schema compatibility check.
- [ ] A dependency vulnerability scan.

### 2. AWS access from CI without long-lived keys

- [x] A GitHub OIDC identity provider and IAM roles that trust only this repository (and specific branches or environments).
  - [x] Done: the `CiAccess` stack has the provider and a deployment role that only a job of this repository in the GitHub environment `dev` can assume (`docs/aws-setup.md`). Pull request runs used it on 2026-12-09.
- [ ] One role for pull request `cdk diff` (read-only), one for deployment (scoped to deploying these stacks, not administrator).
  - [x] Done: a deployment role, which itself can only hand deploys to the CDK bootstrap and read what the tests of `dev` need.
  - [ ] Remaining: the read-only role for `cdk diff`, and limiting what a deploy can do. The deployment role is an administrator in effect, because the bootstrap deploys with `AdministratorAccess`.
- [ ] The schema cleanup job needs permission to run statements through the Data API on the cluster and to read its secret. Scope that to this cluster and secret only, and separate it from the deployment role if practical.
- [ ] Document the role boundaries and what each is allowed to do.
  - [x] Done: the deployment role (`docs/aws-setup.md`, CI access).
  - [ ] Remaining: the roles that are not made yet.

### 3. Deployment pipeline

- [ ] On a pull request: deploy the per-run stacks to `dev` against the shared database stack and run the tests (the teardown is below). This is the gate before a merge.
  - [x] Done: every pull request to `main`, except from a fork or a Dependabot branch, deploys `Platform` and `Orders` to `dev` and runs the end-to-end tests (`.github/workflows/e2e.yaml`), seen on 2026-12-09.
  - [x] Done: each pull request deploys stacks of its own, named after its ticket (`docs/conventions.md`). Two pull requests had theirs up at the same time on 2026-12-10, and both runs passed. A branch with no ticket key failed before the deploy on 2026-12-11.
  - [ ] Remaining: the database stack and the stacks of the later services, and requiring the run before a merge (the branch rules of `main` do not list it).
- [ ] On merge to the main branch: deploy to `prod` with the stack order platform, customers, orders, shipping (use stack dependencies so CDK orders them). `prod` is never torn down by a pipeline.
- [ ] After deployment, run the deployed smoke checks and the end-to-end tests against `prod`. A failure marks the deployment as failed and is reported.
- [ ] Optional: make the `prod` deployment wait for a manual approval (a protected GitHub environment), to show the pattern. Decide whether the delay is worth it, because it keeps `prod` behind `main` until someone approves.
- [ ] The key retrieval script runs after deployment and updates the secrets the tests read.
  - [x] Done: in the pull request run, `get-api-keys` runs after the deploy and writes the key file that the tests read.
  - [ ] Remaining: after a deploy of `prod`.
- [ ] Publish the specs and the stage manifest as artifacts after a successful `dev` deploy (Phase 5).
- [ ] Concurrency control so two deployments of the same stacks never run at once. Each pull request has stacks of its own, so there is a concurrency group for each branch: runs of one branch queue, and runs of different branches do not wait. In the shared database, each pull request keeps to its own schema. By default only one run can wait in a group, and a newer waiting run replaces an older one. Use `queue: max` (up to 100 waiting runs) without `cancel-in-progress`, so no run is replaced and a deploy is never cancelled halfway (decision 0006).
  - [x] Done: the two workflows that change the stacks of a branch share its group, with `queue: max` and without `cancel-in-progress`.
  - [ ] Remaining: a group for the deploy of `prod` when it is built.
- [ ] Two deploy modes. The fast mode deploys the `dev` per-run stacks against the shared database stack and runs the tests, and leaves the per-run stacks to the teardown below. The full mode also destroys and recreates the database stack (removing its termination protection first) and then redeploys `prod`. It runs on demand or occasionally to prove a from-scratch deploy still works, and it takes `prod` down for 10 to 15 minutes and wipes its data.
  - [x] Done: the fast mode, for `Platform` and `Orders`.
  - [ ] Remaining: the database stack in the fast mode, and the full mode.
- [ ] Pull request runs use a database schema named from the Jira ticket key in the branch name. `prod` uses the `main` schema, which is never dropped.
- [ ] A teardown runs at once when the deploy fails or is cancelled. After a deploy that worked the stacks stay up, also when a test fails. The teardown first cleans the PR's schema through the Flyway runner, because the runner is destroyed with its stack, then destroys an explicit list of the `dev` per-run stacks. It never touches the `prod` stage, the database stack or the `main` schema.
  - [x] Done: the end-to-end job destroys the `Orders` and `Platform` of the pull request when the deploy fails or is cancelled. Seen on 2026-12-11, for a deploy that was cancelled while it created `Platform`.
  - [ ] Remaining: cleaning the schema of the pull request, and the stacks of the later services.
- [ ] Closing a pull request runs the same teardown, so its stacks do not stay up and cost money. If the runner is already gone, the schema is dropped through the Data API. Nothing destroys stacks on a schedule.
  - [x] Done: closing a pull request to `main` destroys its `Orders` and `Platform` (`.github/workflows/e2e-cleanup.yaml`). Seen on 2026-12-10: with two pull requests open, closing one destroyed its stacks and left those of the other up.
  - [ ] Remaining: dropping the schema, and the stacks of the later services.
- [ ] The integration tests in this repo, which use the library's generated clients (Phase 5), run in the pull request flow like every other test. The library is installed as a dev dependency from its published package, so the workflow does not check out the library repository. The tests run in the pull request run, against its own `dev` stacks and the `dev` LaunchDarkly environment that every run shares.
  - [x] Done: the orders tests run in the pull request run, with the published package, against the stacks that the run deployed to `dev`.
  - [ ] Remaining: the tests of the later services. No test reads a feature flag yet, so the `dev` LaunchDarkly environment is not used.
- [ ] Rollback approach documented: CloudFormation rolls back failed deployments automatically, and for a bad but successful deployment you redeploy the previous commit. Note Lambda versions and aliases as a stretch for traffic shifting.
- [ ] Alternative: CDK Pipelines instead of GitHub Actions. Record which you chose and why.

### 4. Drift and consistency

- [ ] A scheduled job that runs CloudFormation drift detection (or `cdk diff` against the deployed stack) and reports differences.
- [ ] A rule in the docs: no console changes to deployed resources.

### 5. Observability

- [ ] **Dashboards** (CDK `Dashboard`): one per service plus an overview. Include API request count, 4xx and 5xx, latency (p50 and p95), Lambda errors, throttles, duration, concurrent executions, DynamoDB throttles and consumed capacity, queue depth and age of oldest message, DLQ depth, workflow failures, Aurora ACU and connections and whether the cluster is paused.
- [ ] **Alarms** to the SNS topic, with thresholds chosen and written down: API 5xx rate, p95 latency, Lambda error rate, any message in a DLQ, oldest message age, Pipes failures, workflow failures, database connection saturation.
  - [x] Done: the API alarms (5xx, 4xx, p95 latency), the function alarms (errors, throttles, duration), the dead-letter queue and oldest message alarms of `EventConsumer`, and the throttle and system error alarms of the orders table, all to the topic. They are created only when `ENABLE_ALARMS` is `true` (`docs/aws-setup.md`).
  - [ ] Remaining: Pipes, workflow and database alarms, and a review of the thresholds, which are starting points.
- [ ] **Tracing:** X-Ray enabled on APIs, functions, and the state machine, with correlation ids searchable in logs.
  - [x] Done: X-Ray on every function of `ServiceFunction`, and the correlation id on every log line of the shared logger.
  - [ ] Remaining: tracing on the APIs and the state machine.
- [ ] **Log queries:** saved CloudWatch Logs Insights queries for "follow one correlation id across services" and "errors in the last hour".
- [ ] **Synthetic check:** a scheduled canary or a scheduled workflow that calls `GET /v0/version` and one authenticated read on each service, and alarms on failure. Keep it from holding the database awake (use the version and health endpoints that do not touch it, plus a rare readiness check).
- [ ] **Custom business metrics** emitted in the embedded metric format: orders placed, orders cancelled, shipment lag.

### 6. Security review

Write `docs/security.md` with findings and fixes.

- [ ] **cdk-nag findings** reviewed. Every suppression has a reason and an owner.
- [ ] **IAM:** each function has only the permissions it needs. No wildcard resource policies without a documented reason.
- [ ] **Secrets:** API keys and database credentials live in Secrets Manager, not in code, environment variables in plain text, or logs. Verify redaction in logs.
- [ ] **API keys:** separate keys per caller type, usage plans with throttle and quota, a rotation procedure that has been rehearsed once, and the documented limitation that keys are shared secrets. Describe what production would use (for example Cognito or IAM authorization).
- [ ] **Data:** encryption at rest for Aurora and DynamoDB, TLS everywhere, no personal data beyond fake test data.
- [ ] **Input handling:** request validation at the edge (API Gateway request validators) and in handlers, body size limits, no SQL string concatenation (parameterized queries only), a test that tries injection strings against the customers API.
- [ ] **Network:** the database is not publicly accessible, and there is no NAT gateway unless a documented need appears.
- [ ] **WAF** as an optional stretch, noting its cost.
- [ ] **Dependencies:** a vulnerability scan in CI and a routine for updating dependencies.
  - [x] Done: the routine. Dependabot opens update pull requests every week and raises security alerts (`docs/conventions.md`, Dependencies).
  - [ ] Remaining: the scan in CI.

### 7. Cost review

- [ ] Compare actual spend against the budget after a week of use, by tag. Also measure the cost of one deploy-test-destroy run (database capacity while awake, the Secrets Manager endpoint, everything else) and the steady cost of the paused database.
- [ ] Verify that Aurora actually pauses when idle. Check the capacity metric over a quiet period, and find anything that holds it awake (probes, canaries, open connections, a proxy). The persistent cluster makes this checkable over days, and a run should be followed by a pause after the auto-pause delay.
- [ ] Check for forgotten resources: log groups without retention, unused snapshots, idle queues, orphaned secrets.
- [ ] Write and test the teardown procedure: the `cdk destroy` order, what survives destroy, and how to confirm the account is clean. Run the per-run teardown once for real on `dev` and redeploy. Cover both the per-run teardown, which leaves `prod` and the shared database alone, and the full teardown, which destroys the database stack that `prod` owns and so takes `prod` down until it is redeployed.
  - [x] Done: the destroy order and what survives are in `docs/cost.md`. `Platform` and `Orders` of `dev` were destroyed, redeployed from nothing and destroyed again on 2026-12-03, with a check that nothing was left (`docs/services/orders.md`).
  - [ ] Remaining: the steps that confirm the account is clean, written down, and the full teardown with the database stack.
- [x] A short summary of what costs money when idle and what only costs money when used. It is in `docs/cost.md`, in two tables.

### 8. Runbooks

One page each, written for someone woken up by an alarm:

- [ ] **DLQ has messages:** find, inspect, fix, redrive (links to the shipping runbook).
- [ ] **API 5xx spike:** where to look, how to follow a correlation id, how to roll back.
- [ ] **Customers API slow or timing out:** Aurora resume, how to confirm, how to warm up, when to raise the minimum capacity.
- [ ] **Event not delivered:** check the Pipe, the stream age, the bus archive, and replay as a last resort.
- [ ] **Rotate an API key.**
- [ ] **Deploy failed or partially failed.**
- [ ] **Tear down and rebuild a stage,** including how to remove termination protection from the database stack and what happens to the persistent database.

## Acceptance criteria

- A merge to main deploys `prod` with no manual steps (or one approval, if the optional gate is on) and runs the end-to-end suite against it.
- A pull request run deploys to `dev` and passes the same checks, and closing the pull request leaves nothing behind except the shared database stack.
- CI uses OIDC only, with no stored AWS access keys.
- Dashboards show the health of every service, and each alarm has been triggered at least once on purpose in `dev` (deployed with `ENABLE_ALARMS=true`) to prove it works.
- The teardown procedure has been run and the redeploy from scratch succeeds.
- Security and cost docs list findings and the decisions taken.

## Risks and notes

- **Pipeline credentials are the real blast radius.** Scope the deployment role tightly, and restrict which branches can assume it.
- **Alarms that never fire are untested alarms.** Trigger each once.
- **Canaries and the database.** A health check that touches Aurora every minute defeats scale to zero.
- **Overbuilding operations for a demo.** Pick the dashboards and alarms that tell the story, and document the rest as what you would add at scale.
