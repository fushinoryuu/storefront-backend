import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { expectProblem, expectStatus } from 'spec-driven-test-client';
import type { ApiResponse } from 'spec-driven-test-client';
import { beforeAll, describe, expect, it } from 'vitest';
import { zOrder, zProblem, zProductPage } from '../../generated/orders-service-v1/zod.gen';
import { getStageConfig } from '../../infra/lib/config/stages';
import { problemTypeBase } from '../../packages/shared/src/errors';
import { awsKeySource } from '../../scripts/api-keys/aws';
import { untilKeyAccepted } from './support/accepted';
import { ordersClient } from './support/client';
import { pollUntil } from './support/poll';
import { newRunId } from './support/run-id';
import { loadTarget } from './support/target';

// The orders API of a deployed stage, called with the typed client of the library. The client does not validate responses, so they are parsed with the schemas generated from the specs here.
// The tests run in the order they are written, and the repeats use the order that the first one places.
// Orders have no delete, so each one is named by the run: the correlation id, which is stored with it, and its Idempotency-Key. Destroying the stack removes them.

const runId = newRunId();
const correlationId = `e2e-${runId}`;
const customerId = randomUUID();
const firstKey = `${correlationId}-first`;

let api: ReturnType<typeof ordersClient>;
/** The same API with no key. */
let anonymous: ReturnType<typeof ordersClient>;
/** Two products of the catalog, with their prices. */
let products: { productId: string; unitPrice: number }[];
let firstOrder: ReturnType<typeof zOrder.parse> | undefined;

const create = (client: typeof api, key: string, items: { productId: string; quantity: number }[]) => client.orders.createOrder({ 'Idempotency-Key': key, createOrder: { customerId, items } });

/** Places an order with the key. */
const place = (key: string, items: { productId: string; quantity: number }[]) => untilKeyAccepted(() => create(api, key, items));

const firstLines = () => [
    { productId: products[0]!.productId, quantity: 2 },
    { productId: products[1]!.productId, quantity: 1 }
];

/** The response is the shared error shape, with this status and kind of problem, and it names these fields. */
async function expectRefusal(response: PromiseLike<ApiResponse>, status: number, slug: string, fields?: string[]) {
    zProblem.parse(await expectProblem(response, { status, type: `${problemTypeBase}/${slug}`, ...(fields && { fields }) }));
}

beforeAll(async () => {
    const rootDir = path.resolve(import.meta.dirname, '../..');
    const stage = getStageConfig(process.env['E2E_STAGE']).name;
    const target = await loadTarget({ rootDir, stage, service: 'Orders', readParameter: (name) => awsKeySource().parameter(name) });
    api = ordersClient({ stage, target, correlationId });
    anonymous = ordersClient({ stage, target, correlationId, anonymous: true });

    // A new deploy takes a while to accept its keys. This waits for the first request that is accepted, and `untilKeyAccepted` covers the calls after it.
    let lastStatus: number | undefined;
    const page = await pollUntil(
        async () => {
            const response = await api.products.listProducts();
            lastStatus = response.status;
            return response.status === 200 ? zProductPage.parse(response.data) : undefined;
        },
        { what: 'GET /v1/products to answer 200 (a 403 can mean the key file is from an earlier deploy: run get-api-keys again)' }
    ).catch((error: Error) => {
        throw new Error(`${error.message} Last status: ${lastStatus ?? 'none'}.`, { cause: error.cause });
    });
    products = page.items.slice(0, 2);
    expect(products).toHaveLength(2);
});

describe(`orders, run ${runId}`, () => {
    it('places an order and reads it back with the same total', async () => {
        const placed = await place(firstKey, firstLines());
        const order = zOrder.parse(expectStatus(201, placed));
        expect(order).toMatchObject({ customerId, status: 'PENDING', version: 1, total: 2 * products[0]!.unitPrice + products[1]!.unitPrice });
        expect(placed.headers.get('location')).toBe(`/v1/orders/${order.orderId}`);

        expect(
            zOrder.parse(
                await expectStatus(
                    200,
                    untilKeyAccepted(() => api.orders.getOrder({ orderId: order.orderId }))
                )
            )
        ).toEqual(order);
        firstOrder = order;
    });

    it('answers a repeated key and body with the same order', async () => {
        expect(firstOrder, 'the first test places the order').toBeDefined();
        expect(zOrder.parse(await expectStatus(201, place(firstKey, firstLines())))).toEqual(firstOrder);
    });

    it('answers a repeated key with another body with a 409', async () => {
        expect(firstOrder, 'the first test places the order').toBeDefined();
        await expectRefusal(place(firstKey, [{ productId: products[0]!.productId, quantity: 5 }]), 409, 'conflict');
    });

    it('rejects a price sent by the client', async () => {
        const response = place(`${correlationId}-price`, [
            // @ts-expect-error The types of the client have no price. It is sent anyway, to see that the service refuses it too.
            { productId: products[0]!.productId, quantity: 1, unitPrice: 1 }
        ]);
        await expectRefusal(response, 400, 'invalid-request', ['items[0]']);
    });

    it('answers an unknown product with a 400 that names the line', async () => {
        await expectRefusal(place(`${correlationId}-unknown`, [{ productId: 'prd_missing', quantity: 1 }]), 400, 'invalid-request', ['items[0].productId']);
    });

    it('answers a call without a key with the shared 403', async () => {
        await expectRefusal(create(anonymous, `${correlationId}-anonymous`, firstLines()), 403, 'forbidden');
    });
});
