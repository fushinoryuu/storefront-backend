# Phase 3: Orders Service (DynamoDB)

The orders service is where DynamoDB design, idempotency, concurrency control, and event publishing come together. It also shows both communication styles: a synchronous call to the customers API, and asynchronous events to and from shipping.

Built in four slices (see Slices in [ROADMAP.md](../ROADMAP.md)). Slice A takes tasks 1 and 2 and the placement of task 3 without the customer check, with their tests. Slice B adds the customer check. Slice C adds the outbox of task 5 and the Pipes alarm of task 2. Slice D adds tasks 4 and 6, and releases the spec (task 7) as v1.0.0. Task 8 grows with each slice.

## Goals

- A DynamoDB table design driven by access patterns, not by entities.
- Safe order placement: validated input, server-side pricing, idempotency, optimistic locking.
- Reliable event publishing using the DynamoDB Streams outbox pattern.
- An idempotent consumer that updates order status from shipment events, even when events arrive late or twice.

## Deliverables

| Deliverable          | Location                                                                       |
| -------------------- | ------------------------------------------------------------------------------ |
| Stack                | `infra/lib/stacks/orders-stack.ts`                                             |
| Service code         | `services/orders/src/`                                                         |
| Product catalog seed | `services/orders/data/products.json`                                           |
| OpenAPI spec         | `services/orders/openapi.yaml` (draft from Phase 0.5, released as v1.0.0 here) |
| Operational spec     | `services/orders/openapi-v0.yaml` (health and version, stays `0.x`)            |
| Tests                | `services/orders/test/`                                                        |
| Table design doc     | `docs/services/orders-table-design.md`                                         |
| Service doc          | `docs/services/orders.md`                                                      |

## Access patterns (design the table from these)

| #   | Pattern                                                             | Served by                             |
| --- | ------------------------------------------------------------------- | ------------------------------------- |
| 1   | Get an order by id                                                  | Primary key                           |
| 2   | List a customer's orders, newest first                              | GSI1 (customer id, created time)      |
| 3   | List orders by status, newest first (for operations views)          | GSI2 (status, created time), optional |
| 4   | Look up a prior request by idempotency key                          | Idempotency item with TTL             |
| 5   | Update status from a shipment event, guarding against stale updates | Conditional update on the order item  |

Suggested design: one table, `PK` and `SK` strings, with the order stored as a single item (`PK = ORDER#<id>`, `SK = META`). Line items are a nested list on the order, which is fine while an order stays far below the 400 KB item limit. Cap items per order in validation. Idempotency records use `PK = IDEM#<key>` with a TTL attribute. On-demand capacity, point-in-time recovery enabled in `prod`, streams enabled with new and old images.

The order and line-item model comes from the draft spec (Phase 0.5), so the table follows the contract. If the table needs a different shape, change the spec first. Write the table design doc first, with the patterns above, key schemas, and what you deliberately did not support. Keep the doc short enough that a reviewer can check each pattern against the schema.

## Order lifecycle

```
PENDING --> CONFIRMED --> SHIPPED --> DELIVERED
   |            |
   +--> CANCELLED <--+
```

- `PENDING`: created, `OrderPlaced` event emitted.
- `CONFIRMED`: shipping has created a shipment (driven by `ShipmentCreated`).
- `SHIPPED` and `DELIVERED`: driven by `ShipmentDispatched` and `ShipmentDelivered`.
- `CANCELLED`: allowed from `PENDING` and `CONFIRMED` only.
- Transitions are enforced by a small state machine in the domain layer and by conditional writes. Unit test every allowed and disallowed transition in a table-driven test.

## API

The draft spec from Phase 0.5 is authoritative. This table summarizes it.

| Operation      | Method and path                    | Notes                                                                      |
| -------------- | ---------------------------------- | -------------------------------------------------------------------------- |
| `listProducts` | `GET /v1/products`                 | Read-only catalog loaded from seed data                                    |
| `createOrder`  | `POST /v1/orders`                  | Requires `Idempotency-Key` header, validates customer, prices from catalog |
| `getOrder`     | `GET /v1/orders/{orderId}`         |                                                                            |
| `listOrders`   | `GET /v1/orders`                   | Filters: `customerId` (required unless admin), `status`, cursor pagination |
| `cancelOrder`  | `POST /v1/orders/{orderId}/cancel` | 409 if the state does not allow it                                         |

Tags: `orders` and `products`. The API accepts all three kinds of key, because `listOrders` has admin behavior that the handler checks. Until `listOrders` is built (slice D), the stack accepts the `tests` and `services` keys only. The health and version routes (`getHealth` and `getVersion`) are in the `/v0` spec under the shared `operations` tag. Keep `operationId` values stable.

## Tasks

### 1. Catalog and pricing

- [x] A small static catalog (a dozen fake products with id, name, price in minor units, currency). It is `services/orders/data/products.json`, and the service checks it against the `Product` schema of the spec when a function starts.
- [x] Prices are always taken from the catalog on the server. A client-supplied price is ignored or rejected. This is a deliberate test target. A line has no price to read, and a body with a field that the spec does not list (a `unitPrice`) is a 400, as the spec says. The generated schema drops such a field, so the handler uses a strict copy of it. Handler and unit tests show it, and so did the check on `dev` (`docs/services/orders.md`).
- [x] Totals computed in integer minor units to avoid floating-point issues.
- [x] Unknown product ids and invalid quantities return 400 with the shared error shape. `errors[]` names the line (`items[1].productId`), a product on two lines and a mix of currencies are refused too, and the handler tests check the answer against the `Problem` schema. The check on `dev` saw an unknown product and a quantity of 0.

### 2. Table and infrastructure

- [x] DynamoDB table and the indexes from the access patterns, TTL attribute for idempotency records, streams enabled. The table design doc (`docs/services/orders-table-design.md`) and the shape in `services/orders/src/table.ts` come first, and the stack builds the table from that shape. The `dev` table has both indexes, TTL on `expiresAt` and the stream (`docs/services/orders.md`).
- [x] Lambda functions from the `ServiceFunction` construct, with only the table permissions each needs. `createOrder` has `GetItem` and `PutItem`, `getOrder` has `GetItem`, `listProducts` has none, all on the table and not its indexes. Template tests check them.
- [x] `ServiceApi` (REST API) routes with `apiKeyRequired` and the shared usage plans. The API accepts the `tests` and `services` keys, and `admin` is added with `listOrders` (slice D). The check on `dev` used the `tests` key.
- [x] Point-in-time recovery setting, with the table destroyed with its stack in every stage (decision 0002). The stage setting `pointInTimeRecovery` is on in `prod` and off in `dev`, template tests for both stages check that nothing is retained, and `npm run destroy:orders` removed the `dev` stack with its table. The recovery of a deployed `prod` table is tracked in the Phase 0 box.
- [ ] Alarms: Lambda errors, API 5xx, DynamoDB throttles and system errors, Pipes failures.
  - [x] Done: every function and the API have their alarms from the constructs, and the table has two (throttled requests and system errors). All 17 alarms of the `dev` stack existed and were in `OK` after the check. They are now created only when `ENABLE_ALARMS` is `true` (`docs/aws-setup.md`).
  - [ ] Remaining: the Pipes alarm (slice C).

### 3. Order placement

`POST /v1/orders` should do, in order:

- [x] Validate the body and the `Idempotency-Key` header (required, length and charset limits). It is done in the handler, from the schemas of the spec, with handler tests for each limit. The check on `dev` saw a missing key refused.
- [x] Return the stored response for a repeated key with the same body, and a 409 for a repeated key with a different body. The record of the key holds a hash of the request and the order, expires after 24 hours, and is written in the same transaction as the order. Handler, repository and unit tests show a repeat, a different body, a key that expired and simultaneous requests, and the check on `dev` saw a repeat and a different body.
- [ ] Validate that the customer exists by calling the customers API with the `services` API key and the correlation id. Use a short timeout, no retry on this path beyond a single attempt, and map failures clearly: unknown customer is a 422, customers unavailable is a 503 (not a 500).
- [x] Price the items from the catalog. `priceItems`, with unit tests, and the total of the order placed on `dev` was the catalog's.
- [x] Write the order item and the idempotency record in one `TransactWriteItems` call. The repository does it, and the tests run it against DynamoDB Local. The order placed on `dev` was read back, and the repeat of its key answered with it.
- [x] Return 201 with the order and a `Location` header. The handler does it, and a test checks the body against the `Order` schema of the spec. The `dev` answer had both.
- [x] Do not publish the event here. The outbox (below) does it from the table change.
  - [x] Done: `createOrder` publishes nothing. Its only grants are `GetItem` and `PutItem` on the table, which a template test checks. The outbox itself is task 5 (slice C).

Decision 0009 records the synchronous call to customers, and what you would do at larger scale (keep a local customer projection updated by `CustomerCreated` and `CustomerUpdated` events, accepting eventual consistency).

### 4. Concurrency

- [ ] Every order has a `version` attribute. Updates use conditional expressions on the version (and on the allowed previous status). A failed condition returns 409 or retries, depending on the case.
  - [x] Done: an order is created with `version` 1.
  - [ ] Remaining: the conditional updates (slice D).
- [ ] A test that runs two cancellations, and a cancellation racing a shipment update, and asserts exactly one wins and the final state is valid.

### 5. Outbox: DynamoDB Streams to EventBridge Pipes

The change in the table is the source of truth, and events are derived from it, so an event cannot be lost between a write and a publish.

- [ ] Pipe from the table stream to the custom event bus, with a filter that passes only the changes that should produce events: new order items (`OrderPlaced`) and transitions to `CANCELLED` (`OrderCancelled`).
- [ ] A transformation (input template, or a small enrichment function if the template is not enough) that builds the shared event envelope with `eventId`, `occurredAt`, `correlationId` (stored on the order item), and a typed payload.
- [ ] A dead-letter queue on the pipe, an alarm on it, and a short runbook for redrive.
- [ ] Remember the delivery guarantees: records stay in the stream for up to 24 hours, and delivery should be treated as at least once. Consumers must tolerate duplicates, and this service's own consumer must too.
- [ ] Fallback if Pipes proves awkward: publish with `PutEvents` from the handler after the write, and add the small failure window to decision 0008.

### 6. Consumer for shipment events

- [ ] An `EventConsumer` construct subscribing to `ShipmentCreated`, `ShipmentDispatched`, and `ShipmentDelivered` from the shipping service.
- [ ] Idempotent handling: record the `eventId` with a conditional put (with TTL), and skip repeats.
- [ ] Out-of-order protection: a `DELIVERED` event arriving before `SHIPPED` should still produce a valid result, or be parked and retried. Decide and document. A simple rule is that status only moves forward in the lifecycle, so late older events are ignored.
- [ ] Unknown order ids and malformed events go to the DLQ with enough context to debug.
- [ ] Partial batch failure reporting, so one bad record does not block the rest.

### 7. OpenAPI spec

- [ ] Start from the Phase 0.5 drafts (`openapi.yaml` under `/v1`, and `openapi-v0.yaml`). If the implementation needs a change, edit the spec first and bump the version, and tell the library project while the spec is still 0.x.
- [ ] Keep what the draft already has: the `Problem` schema on all error responses, an `apiKey` security scheme (header `x-api-key`), the `Idempotency-Key` header parameter, enums for status, examples.
- [ ] Request validation uses the spec's schemas, and handler tests check responses against the spec (decision 0004).
  - [x] Done: for `listProducts`, `createOrder` and `getOrder`. Building them changed the spec once: 0.3.0 says that a repeated key sent while the first request is still being processed answers 409 as well.
  - [ ] Remaining: `listOrders` and `cancelOrder` (slice D).
- [ ] Release the spec as v1.0.0 once the implementation matches it. Lint and bundle it in CI.

### 8. Tests

- [ ] **Unit:** pricing, state machine (table-driven), validation, idempotency decisions, event envelope building.
  - [x] Done: pricing, the catalog, the body of the request, and the idempotency decisions.
  - [ ] Remaining: the state machine (slice D) and the event envelope (slice C).
- [ ] **Repository tests** against DynamoDB Local (a container from `docker-compose.yaml`, started with `docker compose up`): access patterns, conditional writes, the transaction, TTL attribute shape.
  - [x] Done: the transaction, the keys of both indexes, the TTL attribute, and simultaneous requests.
  - [ ] Remaining: the list queries as repository methods and the conditional updates (slice D). The tests only query the two indexes to check their keys.
- [ ] **Handler tests** with fake events, with the customers API client replaced by a fake that can return success, 404, timeout, and 5xx. Every response is validated against the spec.
  - [x] Done: `listProducts`, `createOrder` and `getOrder`, with every response checked against the generated schemas, and the three Lambda entries.
  - [ ] Remaining: the customers fake (slice B) and the other routes (slice D).
- [ ] **Consumer tests:** duplicate delivery, out-of-order events, unknown order, malformed payload.
- [ ] **CDK tests:** stream enabled, pipe filter pattern present, DLQ present, API key required on protected methods, least-privilege table grants.
  - [x] Done: the stream, the indexes, the API key on every protected method, the table grants of each function, the alarms and nothing retained, in both stages.
  - [ ] Remaining: the pipe filter pattern and the DLQ (slice C).
- [ ] **Deployed checks:** place an order in `dev` and see the `OrderPlaced` event arrive (for example by a temporary rule that logs it, or the shipping service in Phase 4).
  - [x] Done: an order was placed in `dev` and read back, a repeated key answered with the same order, and the refused requests were seen, by hand and then by the end-to-end suite (`tests/e2e/orders.e2e.ts`, `docs/services/orders.md`).
  - [ ] Remaining: the `OrderPlaced` event (slice C).

## Acceptance criteria

- `POST /v1/orders` is idempotent: the same key and body twice produces one order.
- A client-supplied price cannot change the total.
- Customer lookup failures produce clear 4xx or 503 responses, never a generic 500.
- A placed order results in exactly one `OrderPlaced` event, and a replayed shipment event does not change an order twice.
- Concurrency tests show a valid final state under races.

## Risks and notes

- **Hot or oversized items.** Nested line items are simple, but cap them. If orders could be large, split items into separate records.
- **Pipes transformation limits.** Keep the input template simple. If you need logic, add an enrichment Lambda and note the added moving part.
- **Eventual consistency in the story.** An order can be `PENDING` for a moment after placement. Tests and clients must poll, not assume immediate `CONFIRMED`.
- **Replaying events.** Archive replay can re-deliver old events. The idempotent consumer is what makes replay safe.
