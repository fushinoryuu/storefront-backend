# Orders service

What exists after the first slice ([slice A in the roadmap](../ROADMAP.md)), and what the checks on `dev` showed. The table is in [orders-table-design.md](orders-table-design.md), and the tasks that are left are in the [Phase 3 doc](../roadmap-phases/phase-3-orders-service.md).

## What exists

Three routes of the `v1` spec (`services/orders/openapi.yaml`), behind the `Storefront-<stage>-Orders` stack (`infra/lib/stacks/orders-stack.ts`):

| Route                      | Function       | Table access         |
| -------------------------- | -------------- | -------------------- |
| `GET /v1/products`         | `ListProducts` | none                 |
| `POST /v1/orders`          | `CreateOrder`  | `GetItem`, `PutItem` |
| `GET /v1/orders/{orderId}` | `GetOrder`     | `GetItem`            |

- **Prices** come from the catalog (`services/orders/data/products.json`, 12 products). A body has no price: a `unitPrice` or any other field the spec does not list is a 400. Totals are integers in minor units.
- **Idempotency.** `Idempotency-Key` is required. The same key and body again return the first order, another body is a 409, and the key is remembered for 24 hours (`services/orders/src/place-order.ts`).
- **The API** accepts the `tests` and `services` keys. `GET /v0/health` and `GET /v0/version` need no key, and `/v0/version` reports the spec versions (0.2.0 and 0.3.0 now).
- **The table** has the keys, both indexes, TTL on `expiresAt` and a stream with new and old images. Nothing reads the stream yet. It has point-in-time recovery in `prod` and not in `dev`.
- **Alarms:** the three of every function, the three of the API, and two on the table (throttled requests and system errors). All notify the alarm topic of the `Platform` stack. They are created only when the stack is deployed with `ENABLE_ALARMS=true` ([aws-setup.md](../aws-setup.md)).

Not built yet: the customer check (slice B), the events and the pipe (slice C), `listOrders`, `cancelOrder` and optimistic locking (slice D). Until slice B, an order is accepted for any customer id.

## Deploy and destroy

`Platform` comes first, because `Orders` reads its alarm topic and API keys from SSM.

```sh
npm run deploy:platform -- -c stage=dev
npm run deploy:orders -- -c stage=dev
npm run destroy:orders -- -c stage=dev
```

`ENABLE_ALARMS=true` in front of `deploy:orders` creates the alarms, and a later deploy without it removes them.

`deploy:orders` deploys that stack alone, so it never changes `Platform`. A destroy of `Orders` deletes its table and every order in it (seen on `dev`, below).

## The end-to-end tests

`tests/e2e/orders.e2e.ts` calls the deployed API with the typed client of the library (`spec-driven-test-client`, a dev dependency) and the `tests` key, one request at a time. The client types each response from its own copy of the specs and does not validate it, so after a spec change it is behind until the library publishes again. The client also refuses every write to `prod`. The handler tests check responses against the specs of this repository (decision 0004). With `Platform` and `Orders` deployed:

```sh
npm run get-api-keys -- --stage dev
npm run test:e2e:dev
```

`test:e2e:dev` always calls `dev`, whatever `TEST_ENV` holds in the shell. `test:e2e:ci` takes the stage from `TEST_ENV`, the library's variable, and calls `dev` when it is not set. The `End to end` workflow runs it on every pull request, against the copy of `dev` that it deployed for the pull request (`docs/aws-setup.md`). To call such a copy by hand, put its ticket in `JIRA_TICKET` for both commands, for example `JIRA_TICKET=BEP-123 npm run test:e2e:dev`. Every test sends a `POST`, which the library refuses for `prod` before it is sent, so there the tests fail.

Before each test file the base URL is read from SSM and the key from `.api-keys/<stage>.json`, and both are put in the variables that the library reads (`TESTCLIENT_<STAGE>_ORDERS_SERVICE_BASE_URL` and `TESTCLIENT_<STAGE>_TESTS_API_KEY`), in place of whatever the shell had in them (`tests/e2e/support/environment.ts`). A deploy of `Platform` after a destroy makes new keys, so run `get-api-keys` again. Do that too when `JIRA_TICKET` changes, because each copy has its own keys. A run places one order. Its correlation id and its `Idempotency-Key` start with `e2e-<run id>`, and the name of each test shows the run id. Orders have no delete, so the order stays until the stack is destroyed.

For a while after a deploy from nothing, API Gateway accepts a key on some requests and refuses it on others. The suite first waits for one accepted request, and then repeats any call that sends the key while it gets a 403, for up to a minute (`tests/e2e/support/accepted.ts`).

## The check on `dev`

By hand on 2026-11-25, one request at a time, with the `tests` key (`npm run get-api-keys -- --stage dev`), against a stack that was deployed from the branch before it was merged.

Seen:

- `GET /v0/health` is 200 and `GET /v0/version` reports `v0` 0.2.0 and `v1` 0.3.0, both without a key. A call to `/v1/products` or `/v1/orders` without a key is the shared 403.
- `listProducts` returns the 12 products of the catalog.
- `createOrder` returns a 201 with a `Location` header (`/v1/orders/<orderId>`) and a total from the catalog (2 × 2499 + 1 × 1299 = 6297). `getOrder` returns the same order and total.
- The same key and body again return the same order, with the same `createdAt`. The same key with another body is a 409.
- A `unitPrice` on a line is a 400 that names `items[0]`, so a client-supplied price cannot change a total. An unknown product (`items[0].productId`), a quantity of 0, a missing `Idempotency-Key` and an unknown order are the 400s and the 404 that the spec says, in the shared error shape with a `correlationId`.
- The log line of a refused request has the level, the `service`, the `stage`, the `correlationId`, the `requestId` and the X-Ray trace id, and the status and type of the error. It has no body and no customer id. The access log has one JSON line per request with the declared route (`/v1/orders`), not the real path.
- The stack has 17 alarms (12 of the four functions, 3 of the API, 2 of the table), all `OK` after the check. The table is on demand with the stream and both indexes, TTL is on `expiresAt`, and point-in-time recovery is off, as `dev` says. The log groups keep logs for 7 days.
- `cdk diff` against the deployed stack showed no difference after the check.
- `npm run destroy:orders` removed the stack (`DELETE_COMPLETE`). No table, no log group and no `base-url` parameter of `Orders` was left.
- `Storefront-dev-Platform` was not made for this check: it had been deployed since 2026-11-19 (updated on 2026-11-23), and the check used its alarm topic and its `tests` key. `deploy:orders` leaves it alone. After the check the maintainer destroyed it too with `npm run destroy:platform -- -c stage=dev`, and it ended `DELETE_COMPLETE` on 2026-11-26. No event bus, archive, alarm topic, `dev` parameter or API key of it was left, so no stack of the `dev` stage is left. That was the first run of `destroy:platform` against AWS. `Storefront-prod-Platform`, `Storefront-Secrets` and `Storefront-ApiGatewayAccount` were not touched. The next deploy of `Platform` in `dev` makes new API keys, so run `npm run get-api-keys -- --stage dev` again.

Not seen:

- The `services` key (only `tests` was used), the quotas and the throttles of the usage plans, and what happens above the account's limit of 10 concurrent executions.
- A cold start: the time of the first request after the functions were created was not measured. Seen later, in the end-to-end run below.
- Any alarm firing, and the email of an alarm (the `dev` alarm topic has no subscriber unless `ALARM_RECIPIENTS` was set).
- The `prod` stack, and point-in-time recovery on a deployed table. Seen later, [below](#the-prod-table).
- Two requests with the same key at the same moment. The repository tests run that case against DynamoDB Local, and `place-order.test.ts` covers the answers after it.

One finding, not changed here: the 400 for a missing `Idempotency-Key` says "Invalid input: expected string, received undefined", which is the validator's text and does not tell a caller that the header is required.

## The end-to-end run on `dev`

On 2026-12-03, with the suite of [The end-to-end tests](#the-end-to-end-tests), run `20261203t155159-448ff8`. `Platform` and `Orders` of `dev` were created from nothing just before it, with `deploy:platform`, `deploy:orders` and `get-api-keys`, from the branch before it was merged.

Seen:

- The six order tests passed through the typed client of `spec-driven-test-client` 0.1.14: place and read back (total 6297), the repeated key, the 409 for another body, the 400 for a client price (`items[0]`) and for an unknown product (`items[0].productId`), and the shared 403 without a key.
- The table held two items after the run: the order and the record of its `Idempotency-Key`, both named with the run id. The refused requests stored nothing.
- The first request came about 12 seconds after `Orders` was created. API Gateway refused the key for about 16 seconds of waiting, accepted it, and then refused one `getOrder`, which passed when the suite repeated it.
- A run earlier that day, 13 seconds after another deploy from nothing and before the suite repeated refused calls, failed: after one accepted request, two `POST /v1/orders` that sent the key were refused. One of them was the call meant to place the order, so no order was placed, and the two tests that need it failed too.
- A cold start: the functions took 402 to 525 ms to initialize.
- 15 of the 17 alarms were `OK` a few minutes after the deploy. The other two (the 4xx alarm of the API and the throttle alarm of `ListProducts`) had no first evaluation yet.
- After `npm run destroy:orders` and `npm run destroy:platform`, no stack, function, REST API, table, backup, log group, parameter, alarm, event bus, archive or topic of `dev` was left. The API keys were not listed.

Not seen:

- How long a new deploy can refuse a key. The two waits measured were about 16 and 22 seconds, and the suite gives up after 60.
- The suite in CI.
- The `services` key, the quotas and the throttles, an alarm firing, and two requests with the same key at the same moment, as above.

One thing seen and not explained: after both deploys from nothing, the access log has a request that was answered 200 while the key was still being refused, with no key id recorded for it. Calls without a key were refused every time they were tried, 20 in a row among them.

A second run, on 2026-12-07 with `npm run test:e2e:dev` (run `20261208t032944-96bb5a`), after the suite moved to the variables and the types of the library and before that was merged: the six order tests passed with `spec-driven-test-client` 0.1.14. The `dev` stacks had been up since 2026-12-04, so it was not a run against a deploy from nothing. `test:e2e:ci` was not run against a deployed stage.

## The `prod` table

`Storefront-prod-Orders` was deployed on 2026-11-28 and destroyed by the maintainer on 2026-12-03, because the alarms of a stack that stays up cost money while it is idle (`docs/cost.md`). The suite never ran against it. The maintainer deployed it again on 2026-12-04 and decided to keep `prod` deployed from then on.

- Point-in-time recovery read as enabled on its table before the destroy.
- The destroy left the system backup that DynamoDB keeps, `<table>$DeletedTableBackup`, of 0 bytes (the table was empty), with an expiry date of 2027-01-07.
