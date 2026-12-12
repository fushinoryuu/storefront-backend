# Phase 1: Shared Platform

Everything the three services have in common, built once: the event bus, authentication, reusable CDK constructs, and shared runtime libraries. Doing this well makes each service stack short and consistent.

## Goals

- One platform stack that owns the cross-service resources.
- Reusable constructs so a service stack reads like a description, not a wall of configuration.
- Shared runtime libraries so every service logs, errors, publishes events and reads feature flags the same way.
- One API construct that serves several API versions side by side.
- Quality gates (template tests, cdk-nag) established before the services exist.

## Deliverables

| Deliverable                  | Location                                               |
| ---------------------------- | ------------------------------------------------------ |
| Platform stack               | `infra/lib/stacks/platform-stack.ts`                   |
| Reusable constructs          | `infra/lib/constructs/`                                |
| API Gateway logging role     | `infra/lib/stacks/api-gateway-account-stack.ts`        |
| Shared runtime package       | `packages/shared/` (including the feature flag client) |
| Event schemas and envelope   | `packages/events/`                                     |
| Feature flag decision record | `docs/decisions/` (the next free number)               |
| Template tests               | `infra/test/`                                          |
| Platform doc                 | `docs/platform.md`                                     |

## Platform stack

- [x] **Custom event bus** named per stage, with an archive enabled so events can be replayed during debugging (confirm retention settings and cost).
  - [x] Done: built in `PlatformStack` (7 days of archive in `dev`, 30 in `prod`), tested, and deployed to `dev` on 2026-11-18, where the bus name is in SSM.
  - [x] Done: the bus name is `storefront-<stage>-platform-bus`. Until 2026-11-22 it had no name and CDK built one from the construct path, the same in both stages, so the first deploy to `prod` was refused. A test now checks the name and that the stages share no fixed physical name.
- [x] **API keys:** three `ApiKey` resources owned by the platform stack, one per kind of caller: `tests` (test suites and the library project), `services` (service-to-service calls), `admin` (the shipping simulation endpoint). Let CDK generate the values and publish only the key ids to SSM. Each service's usage plans attach the keys they accept.
  - [x] Done: the three keys with generated values, and their ids in SSM. No value is in the template, which a test checks. Deployed to `dev` on 2026-11-18.
  - [x] Done: the usage plans that attach the keys. `ServiceApi` makes one plan per kind of key that the service lists in `keyKinds` (a required prop with no default, so a service always says which callers it serves: Customers `tests` and `services`, Orders and Shipping all three, though Orders lists `tests` and `services` only until `listOrders` is built) and reads the key ids from those SSM parameters when its stack is deployed, so the platform stack deploys first and the service stacks are deployed again after it is.
  - [x] Done: a deployed plan accepts the `tests` key (200) and rejects a missing or wrong one (403), seen in `dev` on 2026-11-22 (`docs/platform.md`). The 403 body was API Gateway's own on the first run, and is a `Problem` since the gateway responses (seen on the second run, `docs/platform.md`).
- [x] **Key retrieval script** (`scripts/get-api-keys`): reads the values with the API Gateway `get-api-key` call that includes the value, and writes them to Secrets Manager or an untracked local file. Never put key values in code, config, or the repo. The platform stack of `dev` is destroyed often, and a deploy after that generates new keys, so the script runs after every deploy.
  - [x] Done: `npm run get-api-keys -- --stage <stage>` writes `.api-keys/<stage>.json` (ignored by git, readable only by the owner) and prints no value. It is tested against fake AWS clients, and it ran against the `dev` stack on 2026-11-18. The Secrets Manager copy is not built. It comes with the first service that calls another.
- [x] **SSM parameters** (or stack outputs) for values other stacks and external tools need: event bus name, alarm topic ARN, API key ids, and each service's base URL once deployed.
  - [x] Done: the event bus name and the three key ids, listed from the `dev` stack on 2026-11-18.
  - [x] Done: the platform stack publishes the ARN of its alarm topic at `/storefront/<stage>/platform/alarm-topic-arn`, so a service stack can pass the topic to `ServiceApi` and `ServiceFunction`. The template test checks it.
  - [x] Done: `ServiceApi` publishes the base URL of its service at `/storefront/<stage>/<service>/base-url`, with the stage and no trailing slash. The template test checks it.
  - [x] Done: the alarm topic parameter exists after the platform stack was deployed to `dev` again, and a service stack read it at deploy. The base URL parameter exists after the first service was deployed to `dev` (2026-11-22).
- [ ] **Secrets:** client secrets live in Secrets Manager or are retrieved at deploy time by an authorized process, never committed.
  - [x] Done: the LaunchDarkly SDK keys. The `Storefront-Secrets` stack creates one empty secret per stage, and the owner puts the value in (decision 0011).
  - [ ] Remaining: the key retrieval script writes the API key values to a local file only. The copy in Secrets Manager, and any other secret a service needs, is still open.
- [x] **Alarm topic:** an SNS topic that sends alarms to email.
  - [x] Done: the topic requires TLS and emails the addresses in `ALARM_RECIPIENTS` (`docs/aws-setup.md`). With none set it has no subscription. Deployed to `dev` with an address on 2026-11-18, and the subscription is confirmed. The alarms of every function and every API notify it (a service stack builds it from the SSM parameter that holds its ARN). Its policy lets the CloudWatch alarms of the account and region publish to it, as the CloudWatch documentation shows, and a template test checks the statement. An alarm fired on purpose in `dev` on 2026-11-22 reached the topic: CloudWatch ran the SNS action, and the email arrived.

## Reusable constructs

Each construct has sensible defaults and a small props interface.

### `ServiceFunction`

Wraps `NodejsFunction`.

- [x] arm64 architecture, a current Node.js runtime, esbuild bundling with source maps, a modest memory default.
- [x] Explicit log retention, X-Ray tracing on, structured logging environment variables.
- [x] Standard environment variables: stage, service name, event bus name, log level.
- [x] Reserved timeout defaults, and a convention that the timeout is set deliberately per function. There is no default: the timeout is a required prop, and the duration alarm follows it.
- [x] Least-privilege grants through CDK `grant*` methods, never wildcard policies. The function has its own role, which writes to its own log group only. The one wildcard is X-Ray's, which has no resource, and the construct acknowledges it in cdk-nag.

### `ServiceApi`

Wraps a REST API.

- [x] `apiKeyRequired` on every method except `GET /v0/health` and `GET /v0/version`, with a usage plan per caller type (`tests`, `services`, `admin`) carrying throttle and quota limits.
  - [x] Done: `apiKeyRequired` on every method that `addRoute` adds, and on no other except the two built-in routes (a test lists every method and whether it needs a key). A usage plan for each caller type that the service accepts (`keyKinds`), with the throttle and the daily quota of `api.usagePlans` in the stage config (the same in `dev` and `prod`), attached to the stage.
- [x] Access logging to a log group, throttling set low by default, and a stage per deployment stage.
  - [x] Done: the construct sets all three, with tests and cdk-nag. The log group keeps logs for the retention of the stage, a line holds the declared route and the API key id and never the real path (so no id is logged), the stage throttles every method at the `api.defaultThrottle` of the stage config, and the two that need no key at the lower `api.keylessThrottle`, and the endpoint is Regional, set explicitly (decision 0003).
  - [x] Done: after the first deploy of an API, its log group in `dev` holds one JSON line per request with the declared route, the status, both latencies and the API key id (2026-11-22). No route with a path parameter was called, so a line for one is not seen.
- [x] A helper to add a route with a Lambda integration in one call, with an `adminOnly` flag and an API version option (default `v1`) that puts the route under `/v<N>`. One API serves several versions side by side, so `/v1` and `/v2` routes can coexist. Usage plans apply per stage, not per route, so admin-only routes are enforced in the handler by comparing the caller's key id from the request context with the admin key id.
  - [x] Done: `addRoute(method, path, handler, { version })`, which puts the route under `/v<N>`, gives the integration permission to invoke that function from this API only, and refuses `v0`, a version that the specs do not list, and a path that is malformed or already has a version.
  - [x] Done: the `adminOnly` flag. It refuses an admin-only route on an API that does not accept the `admin` key, and `requireAdminKey` in `packages/shared` makes the handler refuse every other key id (403 in the shared error shape) and a request with none. Tests cover the admin key, the `tests` and `services` keys, no key id, and a route without the flag. The shared README says how a function gets the admin key id.
  - [x] Done: seen on a deployed API in `dev` on 2026-11-22: the log of an admin-only handler holds the key id of each request (a different id for the `tests`, `services` and `admin` key), the `tests` and `services` keys get a 403 `Problem` from the handler, and the `admin` key gets a 200 (`docs/platform.md`).
- [x] Customized gateway responses so missing or invalid keys (403) and throttling (429) use the shared error shape (`Problem`).
  - [x] Done: `ServiceApi` makes seven gateway responses, each a `Problem` of the shared spec with the request id of the gateway as the correlation id: 403 for a missing or unknown key, 429 for throttling and for a used-up quota, 404 for a route that does not exist, 503 with `Retry-After` for a gateway that cannot reach the function, and 500 for every other error API Gateway makes. A test checks each body template against the generated `Problem` schema. The list and the reasons are in `infra/lib/constructs/gateway-responses.ts`.
  - [x] Done: seen on a deployed API in `dev` on 2026-11-22: a missing or wrong key is a 403 `Problem`, a route that does not exist a 404, a burst on the stage throttle a 429, and the `x-correlation-id` header equals the `correlationId` of the body. A function that throws, runs past its timeout or is throttled by Lambda is answered by `INTEGRATION_FAILURE`, a 503 with `Retry-After`, and not by `DEFAULT_5XX` as the first design said. A gateway that gives up after 29 seconds is a 503 from `INTEGRATION_TIMEOUT`. Not seen: the 429 for a used-up daily quota.
- [x] Built-in `GET /v0/health` (unauthenticated, no dependencies) and `GET /v0/version` (build id, stage, and `specVersions` listing every prefix the API serves). Their response shapes come from the shared spec components.
  - [x] Done: `ServiceApi` adds both routes with no API key, and one function from `packages/shared` (`operations.ts`, an extra `ServiceFunction` per API) answers them. Its answers are tested against the schemas generated from the three `/v0` specs. The build id is the `BUILD_ID` variable, else the short git commit (with `-dirty` when the working tree has changes), else `local`. It is read when the app is built, and a deploy workflow is to set `BUILD_ID`. The function has the alarms of `ServiceFunction`, which notify the alarm topic of the API.
  - [x] Done: both routes answered in `dev` with no key on 2026-11-22.
- [x] Publishes its base URL to SSM.
- [x] 5xx, 4xx, and latency alarms attached to the alarm topic.
  - [x] Done: `ServiceApi` takes the alarm topic (a required prop, as `ServiceFunction` does) and has three alarms on its stage (`ApiAlarms`): one 5xx in five minutes, 100 4xx or more in two of three windows, and a p95 latency of 5 seconds or more in two of three windows. They notify the topic, and a window with no requests is not a breach. The numbers are a starting point, and the delivery and operations phase tunes them. The template tests check the alarms and where they notify. The app takes all alarms out of a build unless `ENABLE_ALARMS` is `true` (`docs/aws-setup.md`).
  - [x] Done: the platform stack was deployed to `dev` again, and an alarm fired on purpose in `dev` on 2026-11-22: the 5xx alarm of the API went to ALARM after two 502s, and its email arrived, as did those of two function errors alarms.

### `EventConsumer`

- [x] An EventBridge rule on the custom bus, an SQS queue as the target, a dead-letter queue with a redrive policy, and a Lambda event source with partial batch failure reporting. It takes a `ServiceFunction` and the source and detail types of the events (`infra/lib/constructs/event-consumer.ts`). A message is parked after 5 receives, which is what Lambda's documentation recommends at least, so a throttled function does not park a good message.
- [x] Queue visibility timeout set relative to the function timeout: 6 times it, the minimum that Lambda's documentation recommends (checked on 2026-11-19). The construct has no batching window, so nothing is added to it.
- [x] Alarms on DLQ depth (one message or more) and age of the oldest message (a day or more). A failed message stays 14 days in the dead-letter queue, the most SQS allows, and the age alarm is the second notice for one that nobody dealt with. Both notify the alarm topic, which the construct requires.

### Others

- [x] **API Gateway logging role:** the one IAM role that API Gateway writes access logs with, and the account setting that points to it. It exists once for the account and region, so it has its own stack, `Storefront-ApiGatewayAccount`, which belongs to no stage (decision 0002).
  - [x] Done: the stack, with tests and cdk-nag, and the setup steps in `docs/aws-setup.md`. It was deployed on 2026-11-20, and `aws apigateway get-account` shows its role.
- [x] `StandardTags` (the tagging Aspect built in Phase 0) applied to every construct here, with a template test that the tags from the conventions doc are present.
  - [x] Done: `ServiceFunction`, with its log group, `EventConsumer`, with its two queues, and `ServiceApi`, with its API, stage, usage plans and access log group. An event rule cannot carry tags in CloudFormation.
- [x] A removal policy helper that reads from stage config (`removalPolicyFor` in `infra/lib/removal-policy.ts`).
- [x] A construct for Lambda alarms (errors, throttles, duration) used by `ServiceFunction`, which requires the alarm topic so that no function has alarms that notify nobody.
- [x] cdk-nag (AwsSolutions pack) added to the app. Each acknowledged finding needs a written reason, kept in `infra/lib/nag.ts`. cdk-nag 3 registers the pack as a validation plugin and not as an Aspect, and a finding that is not acknowledged fails `cdk synth`.

## Shared runtime packages

### `packages/shared`

- [x] **Logger:** structured JSON, with correlation id, service, stage, and request id on every line. Powertools for AWS Lambda, wrapped in this package (decision 0010).
- [x] **Correlation id:** read from `x-correlation-id` on requests (generate if absent), propagate it to downstream HTTP calls and into event envelopes, return it on responses.
  - [x] Read from the request or generate, and return it on responses (`getCorrelationId`, `correlationHeaders`).
  - [x] Into event envelopes: `buildEvent` takes it as `correlationId`.
  - [x] Downstream HTTP calls: `correlationHeaders` builds the header, and the HTTP client attaches it to every request.
- [x] **Error model:** one JSON error shape for every service (for example `type`, `title`, `status`, `detail`, `correlationId`, optional `errors[]` for field validation). Map domain errors to HTTP status codes in one place. The shared error schema is `Problem`, owned by the OpenAPI shared components (Phase 0.5), and this implementation must match it.
- [x] **Validation:** a small wrapper that validates input against schemas taken from the OpenAPI spec (as decided in record 0004) and returns the shared error shape.
- [x] **Idempotency helper:** conditional-write based dedupe keyed by event id or idempotency key, with TTL.
- [x] **HTTP client** for service-to-service calls: timeout, correlation id propagation, attaching the `services` API key (read from Secrets Manager once per execution environment), no automatic retry on non-idempotent methods.
- [x] **Feature flag client:** the LaunchDarkly server SDK, created once per execution environment at module level and never inside a handler, because a client created per invocation opens many unnecessary connections. A typed registry lists the flags the code knows (key, default, description), so an unknown key fails typecheck. Flags are plain booleans with no targeting rules. If LaunchDarkly is unreachable, or the account has gone read-only, every flag evaluates to its default in code. Unit tests use the SDK's test data source and never reach LaunchDarkly.

### `packages/events`

- [x] **Event envelope:** `eventId`, `eventType`, `schemaVersion`, `occurredAt`, `correlationId`, `producer`, and a typed `data` payload.
- [x] Schemas for every event, defined in one place, with exported TypeScript types and runtime validators.
- [x] Helpers to build an envelope and to parse and validate an incoming one, so consumers fail loudly on malformed events.
- [x] Versioning rule: additive changes keep the version, breaking changes bump `schemaVersion` and run alongside the old one for a transition period.

## Feature flags

LaunchDarkly, on its free Developer plan, instead of AWS AppConfig (it is the more widely used product). The services call LaunchDarkly directly through the flag client, and the backend exposes no endpoint that returns flag state, since that would show outside callers which flags are on.

- [x] **LaunchDarkly setup (manual):** an account, one project, and two environments: `dev`, shared by every pull request run, and `prod`. The SDK key of each environment is created in LaunchDarkly and stored outside the per-run stacks. Also create a personal API token with the built-in Reader role for the library project. The Developer plan has limits (at the time of writing: one project, three environments and five service connections a month), so check them again when signing up. The account was checked on 2026-11-16 (decision 0011): the plan card shows the Developer limits, and the Plan usage page shows higher ones because the account is in an intro period until about 2026-11-25. Neither shows the project or environment limits, so those two stay unverified.
  - [x] Done: the account, the project, the `dev` and `prod` environments, and the two flags the code knows (`shipment-simulation`, `customers-unavailable-simulation`), booleans that are off in both.
  - [x] Done on 2026-11-17: `Storefront-Secrets` is deployed and holds both SDK keys, a Reader token read a flag, and the project key is in `docs/spec-handoff.md`.
- [x] **Decision record** covering why LaunchDarkly was chosen over AppConfig, the plan limits, the environment mapping, where the SDK keys are stored, the fallback to in-code defaults, and the decision that the backend exposes no flag state. LaunchDarkly counts Lambda against service connections by connection time (see decision 0011), so deploy to `dev` with the client and read LaunchDarkly's usage page. If the count is too high, fall back to polling mode or fewer services reading flags directly.
  - [x] Done: the record is written (decision 0011). It covers the plan limits, the environment mapping, where the SDK keys live and the fallback to defaults. LaunchDarkly does document how Lambda counts against service connections: by connection time.
  - [x] Done: the client was deployed to `dev` with the hello service, and the bundle size and cold start are in decision 0011 (2026-11-22).
  - [x] Done: the service connections usage page showed 0.001 after the hello service read a flag about 9 times in `dev` on 2026-11-22, recorded in decision 0011. It is far below the 5 a month, and the page is read again after a phase has run its tests against `dev` (Phase 2).
- [x] Flag convention: a flag is on or off, nothing more, so its state is the environment's `on` value, which is what the library can read through the REST API.

## Quality gates

- [x] CDK template tests with the assertions module, using a small sample stack for each construct: assert the important properties (tracing on, retention set, DLQ present, API key required on protected methods) rather than snapshotting everything.
  - [x] Done: `ServiceFunction`, the Lambda alarms, `EventConsumer`, and `ServiceApi` with its built-in routes and its alarms, including cdk-nag.
  - [x] Done: the gateway responses and the `adminOnly` flag of `ServiceApi`.
- [ ] Optionally a snapshot test per stack to make unintended infrastructure changes visible in review.
- [x] cdk-nag runs in the test suite and fails on unsuppressed findings (`infra/test/nag.test.ts`, and every `createApp` test synthesizes with the pack on).
- [x] A test that error responses (including the customized gateway responses) and the health and version responses validate against the schemas in the shared spec components.
  - [x] Done: the error kinds of `packages/shared` are checked against the `Problem` schema and the response examples of the shared spec components.
  - [x] Done: the health and version responses (`packages/shared/test/operations.test.ts`).
  - [x] Done: the customized gateway responses (`infra/test/service-api.test.ts`).
- [x] Unit tests for the shared packages, including the error mapping, the envelope validation, the idempotency helper, the HTTP client's key handling and timeout behavior, and the flag client's defaults.
- [x] A template test that `ServiceApi` can serve `/v1` and `/v2` routes side by side under one API.

## Dependency updates

- [ ] Dependabot version updates for npm and GitHub Actions, security alerts and security updates on, and the rules for its pull requests in `docs/conventions.md` (Dependencies).
  - [x] Done: `.github/dependabot.yml` (weekly, minor and patch grouped, TypeScript kept below 7), the conventions, and the lockfile updates that fix the alerts an update can fix.
  - [x] Done: npm pull requests have opened and passed CI, and none proposed TypeScript 7 (checked on 2026-12-03).
  - [x] Done: every alert open on the first day is fixed. The last three, in `js-yaml`, needed `overrides` in `package.json`, because the package that uses it asks for one exact old version.
  - [ ] Remaining: a pull request for the GitHub Actions has not been seen.

## Tasks summary

- [x] Build the platform stack and deploy it to `dev`.
- [x] Build each construct with tests.
  - [x] Done: `ServiceFunction`, the Lambda alarms, `EventConsumer`, and `ServiceApi` with its built-in health and version routes and its alarms, with template tests and cdk-nag.
  - [x] Done: the rest of `ServiceApi`, the `adminOnly` flag and the customized gateway responses.
- [x] Build `shared` and `events` packages with tests, including the feature flag client and its decision record.
- [x] Add a throwaway "hello" service using the constructs to prove they work, deploy it, call it with the `tests` API key, then delete it.
  - [x] Done: built from the constructs, deployed to `dev` and called with the `tests` key on 2026-11-22 (`docs/platform.md` has the results).
  - [x] Done: the flag value that LaunchDarkly holds for `dev` is the one the function logs (the flag was on, its default in code is off), and a function without access to the secret logs the default and the fallback instead of failing the request.
  - [x] Done: the platform stack deployed to `prod` on 2026-11-22, and its SSM parameters read (bus name, alarm topic ARN and the three key ids).
  - [x] Done: the throwaway service was destroyed on 2026-11-22, and was never on `main`.
  - [x] Done: the throwaway service was deployed again with the gateway responses and an admin-only route, and the checks ran on 2026-11-22: the `tests` key is refused on the admin-only route, a throttled request is a 429 `Problem`, and a failing function is a 503 `Problem` (`docs/platform.md`).
  - [x] Done: the second throwaway service was destroyed on 2026-11-22, and neither was ever on `main`.
- [x] Document the constructs in `docs/platform.md` with a short usage example each.
  - [x] Done: a usage example for each construct and the results of the checks in `dev`, with and without the gateway responses.

## Acceptance criteria

- The platform stack deploys to `dev` and `prod` and its outputs are readable from SSM.
- The throwaway service shows health and version (under `/v0`), a protected route (under `/v1`), and an alarm, all created from the constructs with under about thirty lines of stack code.
- `ServiceApi` serves `/v1` and `/v2` routes side by side under one API.
- The flag client returns a flag's value from LaunchDarkly, and falls back to the flag's default in code when LaunchDarkly is unreachable.
- Template tests and cdk-nag pass in CI.
- The throwaway service's health, version, and error responses validate against the shared spec components.
- Calling a protected route without an API key is rejected (with the shared error shape), and with a valid key succeeds. An admin-only route rejects the `tests` key.

## Risks and notes

- **Over-abstracting constructs.** If a construct needs more than a handful of props, it is doing too much. Prefer composition.
- **Event archive costs and retention.** Archives store events and replay can re-trigger consumers. Make replay a deliberate, documented action.
- **API key limits.** Keys are shared secrets with no identity or scopes, and gateway rejections use API Gateway's own format unless customized. Test missing, wrong, and throttled keys early.
- **Shared package coupling.** Services import `shared` and `events`, so breaking changes there ripple everywhere. Keep them small and well tested.
