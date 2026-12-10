# Spec hand-off

For the people and projects that build on the Storefront API specs, mainly the `spec-driven-test-client` library, which generates typed clients from them. It says where the specs are, how they change, what you can call today and what you cannot get yet. How the specs are written is in [spec-conventions.md](spec-conventions.md).

## Where the specs are

The specs you consume are the bundled files in [specs/](../specs/) on `main`. Each is one standalone OpenAPI 3.0.3 file with every `$ref` resolved, so a generator needs nothing else.

| File                                | What it holds                                             |
| ----------------------------------- | --------------------------------------------------------- |
| `customers-service-v1.yaml`         | The customers business API, under `/v1`                   |
| `customers-service-v0.yaml`         | The customers operational routes, under `/v0`             |
| `orders-service-v1.yaml`            | The orders business API, under `/v1`                      |
| `orders-service-v0.yaml`            | The orders operational routes, under `/v0`                |
| `shipping-service-v1.yaml`          | The shipping business API, under `/v1`                    |
| `shipping-service-v0.yaml`          | The shipping operational routes, under `/v0`              |
| `<service>-service-v2.yaml` (later) | A breaking change to a business API, served next to `/v1` |

- The name is `<service>-service-v<N>.yaml`. The suffix `v<N>` equals the path prefix of every route in the file and the key that `GET /v0/version` uses in `specVersions`.
- `v1` and later hold the business routes. `v0` is the operational spec: `GET /v0/health`, `GET /v0/version` and, for customers only, `GET /v0/health/ready`. Their `operationId`s are `getHealth`, `getVersion` and `getReadiness`, under the tag `operations`. A `v1` or `v2` spec has none of them. `v0` means operational, not pre-release.
- A new major is served next to the old one (`/v2` beside `/v1`), and each major is its own file, so a consumer sees every version as one more segment of the same service.
- The files in `services/<service>/` are the sources. Do not consume or edit them: they reference `specs/shared/`. Never edit a bundle either, because the next bundle run overwrites it. Spec changes are made in the source, and CI fails when a bundle is stale.
- Every spec has the shared `Problem` error schema on its 4xx, 500 and 503 responses, the `apiKey` security scheme (the `x-api-key` header), an example on every body, `nullable: true` for nullable fields, no `servers` entry and no API Gateway extensions. The rules are in [spec-conventions.md](spec-conventions.md).

Pull the files from a git ref of this repository, and record the commit and each `info.version` next to your copy. Published build artifacts come later, with the stage manifest (below).

## Drafts and how they change

- Every spec is a draft until its service is built and matches it. A draft has an `info.version` of `0.x.y` and may change freely. A spec becomes `1.0.0` when its service is implemented and matches it.
- `info.version` is bumped on every change to a spec. While a spec is a draft, a small change (wording, an example, a license block) raises the patch number, and a change that adds, removes or reshapes an operation or a schema raises the minor number. A change to `specs/shared/` bumps every spec whose bundle it changes.
- The repository owner tells the library project about every change, with the file name and the new `info.version`. The library project does not need to watch this repository for it.
- To see whether your copy is current, compare its `info.version` with the file on `main`. Once a service is deployed, `GET /v0/version` reports the `info.version` of every spec it serves in `specVersions`, so a client can compare that with the specs it was generated from.
- Planned changes to released specs (a non-breaking v1.1.0 and a breaking `/v2`) are written up in [spec-change-notes.md](spec-change-notes.md), so they can be rehearsed. They are not in the drafts.

## Running a mock server

For a service or an operation that is not built yet, a mock server can answer from the spec. [Prism](https://github.com/stoplightio/prism) works with these specs (checked with version 5.16.0):

```
npx @stoplight/prism-cli@5.16.0 mock specs/orders-service-v1.yaml -p 4010
```

Then call `http://127.0.0.1:4010/v1/products`. One mock serves one spec, so run each spec on its own port.

- The mock answers with the examples in the spec, which is why every body has one.
- It enforces the `apiKey` scheme. Send an `x-api-key` header with any value on every route except `GET /v0/health` and `GET /v0/version`, or the mock answers 401.
- To get a documented error, send `Prefer: code=409` (any status the route documents). The mock answers with that response's example.
- The mock validates requests. A request that breaks the spec gets the route's 422 response when it documents one, else its 400 response, else a 422 that Prism makes up. On `createOrder` the route documents a 422 for an unknown customer, so the mock answers an invalid request there with the unknown customer example. The real service answers a request that breaks the spec with 400.

## Calling a deployed service

Orders is the only service that is built. It serves `listProducts`, `createOrder` and `getOrder` under `/v1`, and `getHealth` and `getVersion` under `/v0`. `listOrders` and `cancelOrder` are not built yet.

- **Stages.** `prod` is kept deployed. `dev` is up only while someone has deployed it by hand. A pull request run deploys a copy of `dev` under names of its own, and closing the pull request destroys it.
- **Base URLs.** The specs have no `servers` entry. The orders stack of a stage publishes its base URL in SSM, so reading it takes access to the AWS account:

  ```
  aws ssm get-parameter --name /storefront/prod/orders/base-url --query Parameter.Value --output text --region us-west-2 --profile storefront
  ```

- **API keys.** The platform stack of a stage creates three keys, one per kind of caller: `tests` (test suites and the library project), `services` (calls between services, never for tests) and `admin` (the shipping simulation route). `npm run get-api-keys -- --stage prod` writes their values to a local file that git ignores ([API keys](aws-setup.md#api-keys)). A stage that is destroyed and deployed again has new keys and a new base URL. Key values never appear in this repository.
- **The routes with no key.** `getHealth` and `getVersion` each take 1 request a second, with a burst of 5, from all callers together, and answer 429 above that. A test that calls one of them repeatedly has to wait and try again. The `/v0` specs do not list the 429.

## What is not available yet

- **Customers and shipping.** Neither service is built. Use the mock server for them.
- **The stage manifest.** It will publish, per stage, the service names, base URLs, the names of the secrets that hold the keys, the spec versions deployed and the feature flag keys, together with the bundled specs as a build artifact.
- **Planned spec changes.** The v1.1.0 and `/v2` specs are not written. See [spec-change-notes.md](spec-change-notes.md).

## Reporting a spec problem

Raise a bug ticket in the Jira project BEP of this project. Say which file and `info.version` you used, which `operationId` or schema is affected, what the generator or the mock did, and what you expected. Spec problems are fixed in the source spec here, never in a copy, and the fix comes with a new `info.version`.

## Feature flags

The backend uses LaunchDarkly for feature flags and exposes no flag state through the API, because that would show outside callers which flags are on. Where a flag changes what a route answers, the spec documents it. For example `advanceShipment` answers 404, the same as a route that does not exist, when its simulation flag is off.

- Storefront flags are plain booleans with no targeting rules, so a flag's state is the `on` value of the flag in a LaunchDarkly environment. Read it with the LaunchDarkly REST API.
- A personal API token with the built-in Reader role is enough for read-only access. It was confirmed on 2026-11-17: `GET https://app.launchdarkly.com/api/v2/flags/<project key>/<flag key>` answered with the flag.
- The environments are `dev` (shared by every pull request run) and `prod`. In the REST API response, the flag's state per environment is under `environments.dev` and `environments.prod`.
- The flag keys are `shipment-simulation` (switches `advanceShipment` on) and `customers-unavailable-simulation` (makes orders treat its call to customers as failing). Both are off by default. The LaunchDarkly project key is `default`.
