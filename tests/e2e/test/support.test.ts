import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { untilKeyAccepted } from '../support/accepted';
import { ordersClient } from '../support/client';
import { setClientVariables } from '../support/environment';
import { pollUntil } from '../support/poll';
import { newRunId } from '../support/run-id';
import { stages } from '../../../infra/lib/config/stages';
import { loadTarget, readTestsKey } from '../support/target';

let root: string;
beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'e2e-'));
    await mkdir(path.join(root, '.api-keys'));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const writeKeys = (text: string, stage = 'dev') => writeFile(path.join(root, '.api-keys', `${stage}.json`), text);

describe('loadTarget', () => {
    it('reads the base URL of the service from SSM and the tests key from the key file', async () => {
        await writeKeys('{"tests":"tests-value-1234","admin":"admin-value-9012"}');
        const names: string[] = [];
        const readParameter = async (name: string) => (names.push(name), 'https://api.example/dev');

        expect(await loadTarget({ rootDir: root, stage: 'dev', service: 'Orders', readParameter })).toEqual({ baseUrl: 'https://api.example/dev', testsKey: 'tests-value-1234' });
        expect(names).toEqual(['/storefront/dev/orders/base-url']);
    });

    it('says what to check when the parameter cannot be read', async () => {
        const readParameter = () => Promise.reject(new Error('ParameterNotFound'));
        await expect(loadTarget({ rootDir: root, stage: 'dev', service: 'Orders', readParameter })).rejects.toThrow(/orders\/base-url: ParameterNotFound Is the stack Storefront-dev-Orders deployed/);
    });

    it('says to get the keys when there is no key file', async () => {
        await expect(readTestsKey(root, stages.dev)).rejects.toThrow(/Cannot read .*dev\.json.*get-api-keys -- --stage dev/);
    });

    it.each([
        ['not JSON', '{"tests":"secret-value" oops'],
        ['no tests key', '{"admin":"secret-value"}'],
        ['a key that a header cannot hold', '{"tests":"secret-value\\nsecond"}'],
        ['null', 'null']
    ])('fails on a file with %s without quoting it', async (_name, text) => {
        await writeKeys(text);
        const error = await readTestsKey(root, stages.dev).then(
            () => undefined,
            (failure: Error) => failure
        );
        expect(error?.message).toMatch(/dev\.json .*get-api-keys/);
        expect(`${error?.message} ${String(error?.cause)}`).not.toContain('secret');
    });
});

describe('setClientVariables', () => {
    const names: string[] = [];
    const readParameter = async (name: string) => (names.push(name), 'https://api.example/dev');
    beforeEach(() => void names.splice(0));

    it.each([
        ['not set', {}],
        ['empty', { TEST_ENV: '' }]
    ])('takes dev when TEST_ENV is %s, and replaces what the variables held', async (_name, stageVariable) => {
        await writeKeys('{"tests":"tests-value-1234"}');
        const env: NodeJS.ProcessEnv = { ...stageVariable, TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL: 'https://elsewhere.example', TESTCLIENT_DEV_TESTS_API_KEY: 'old' };

        await setClientVariables({ env, rootDir: root, readParameter });

        expect(env).toEqual({ ...stageVariable, TESTCLIENT_DEV_ORDERS_SERVICE_BASE_URL: 'https://api.example/dev', TESTCLIENT_DEV_TESTS_API_KEY: 'tests-value-1234' });
        expect(names).toEqual(['/storefront/dev/orders/base-url']);
    });

    it('takes the stage that TEST_ENV names', async () => {
        await writeKeys('{"tests":"prod-value-5678"}', 'prod');
        const env: NodeJS.ProcessEnv = { TEST_ENV: 'prod' };

        await setClientVariables({ env, rootDir: root, readParameter });

        expect(env).toMatchObject({ TESTCLIENT_PROD_ORDERS_SERVICE_BASE_URL: 'https://api.example/dev', TESTCLIENT_PROD_TESTS_API_KEY: 'prod-value-5678' });
        expect(names).toEqual(['/storefront/prod/orders/base-url']);
    });

    // `local` is a stage of the library, for its mocks. It is not a stage of this repository.
    it.each(['staging', 'local'])('refuses the stage %s before it reads anything', async (stage) => {
        const env: NodeJS.ProcessEnv = { TEST_ENV: stage };
        await expect(setClientVariables({ env, rootDir: root, readParameter })).rejects.toThrow(`Unknown stage "${stage}" in TEST_ENV. The suite calls a deployed stage: dev or prod.`);
        expect(names).toEqual([]);
        expect(env).toEqual({ TEST_ENV: stage });
    });

    it('calls the copy of the ticket that TEST_TICKET names, with the key of that copy', async () => {
        await writeKeys('{"tests":"dev-value-1234"}');
        await writeKeys('{"tests":"copy-value-5678"}', 'dev-bep123');
        const env: NodeJS.ProcessEnv = { TEST_TICKET: 'bep123' };

        await setClientVariables({ env, rootDir: root, readParameter });

        expect(env).toMatchObject({ TESTCLIENT_DEV_TESTS_API_KEY: 'copy-value-5678' });
        expect(names).toEqual(['/storefront/dev/bep123/orders/base-url']);
    });

    it('says how to get the keys of the copy when its file is missing', async () => {
        await expect(setClientVariables({ env: { TEST_TICKET: 'bep123' }, rootDir: root, readParameter })).rejects.toThrow(/dev-bep123\.json.*get-api-keys -- --stage dev --ticket bep123/);
    });

    it('sets nothing when there is no key file', async () => {
        const env: NodeJS.ProcessEnv = {};
        await expect(setClientVariables({ env, rootDir: root, readParameter })).rejects.toThrow(/get-api-keys/);
        expect(env).toEqual({});
    });
});

// The real library, to see that it reads what `setClientVariables` sets.
describe('ordersClient', () => {
    const sent: Request[] = [];
    const send = (async (request: Request) => (sent.push(request), Response.json({ items: [], nextCursor: null }))) as typeof fetch;
    const options = { correlationId: 'e2e-run', fetch: send };

    /** Sets up the process for a stage, as `setup.ts` does. The variables are stubbed first, so that they are put back after the test. */
    const configure = async (stage: 'dev' | 'prod') => {
        vi.stubEnv('TEST_ENV', stage);
        vi.stubEnv(`TESTCLIENT_${stage.toUpperCase()}_ORDERS_SERVICE_BASE_URL`, undefined);
        vi.stubEnv(`TESTCLIENT_${stage.toUpperCase()}_TESTS_API_KEY`, undefined);
        await writeKeys('{"tests":"tests-value-1234"}', stage);
        await setClientVariables({ env: process.env, rootDir: root, readParameter: async () => `https://api.example/${stage}` });
    };

    beforeEach(() => {
        sent.splice(0);
        vi.spyOn(console, 'info').mockImplementation(() => {});
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
    });

    it('calls the base URL with the key and the correlation id', async () => {
        await configure('dev');
        expect(await ordersClient(options).products.listProducts()).toMatchObject({ ok: true, status: 200 });
        expect(sent[0]?.url).toBe('https://api.example/dev/v1/products');
        expect(sent[0]?.headers.get('x-api-key')).toBe('tests-value-1234');
        expect(sent[0]?.headers.get('x-correlation-id')).toBe('e2e-run');
    });

    it('sends no key when asked to', async () => {
        await configure('dev');
        await ordersClient({ ...options, anonymous: true }).products.listProducts();
        expect(sent[0]?.headers.has('x-api-key')).toBe(false);
        expect(sent[0]?.headers.get('x-correlation-id')).toBe('e2e-run');
    });

    it('refuses a write to prod without sending it, whatever the shell has set', async () => {
        // The library needs this variable and an option of the client to write to prod. The client here never passes the option.
        vi.stubEnv('TESTCLIENT_ALLOW_PROTECTED_WRITES', '1');
        await configure('prod');
        const write = ordersClient(options).orders.createOrder({ 'Idempotency-Key': 'k', createOrder: { customerId: 'c', items: [] } });
        await expect(write).rejects.toThrow('Blocked POST /prod/v1/orders: the prod environment is protected');
        expect(sent).toEqual([]);
    });
});

describe('untilKeyAccepted', () => {
    const answers = (...statuses: number[]) => {
        const call = vi.fn(async () => ({ status: statuses[Math.min(call.mock.calls.length, statuses.length) - 1]! }));
        return call;
    };

    it('repeats a refused call, and returns the first answer that is not a 403, whatever it is', async () => {
        const call = answers(403, 403, 409);
        expect(await untilKeyAccepted(call, { intervalMs: 1 })).toEqual({ status: 409 });
        expect(call).toHaveBeenCalledTimes(3);
    });

    it('returns the 403 after the timeout, for the test to fail on', async () => {
        expect(await untilKeyAccepted(answers(403), { timeoutMs: 20, intervalMs: 5 })).toEqual({ status: 403 });
    });
});

describe('pollUntil', () => {
    it('tries again until there is a result, also after an attempt that throws', async () => {
        let attempts = 0;
        const attempt = async () => {
            attempts += 1;
            if (attempts === 1) throw new Error('not up');
            return attempts === 3 ? 'done' : undefined;
        };
        expect(await pollUntil(attempt, { what: 'done', intervalMs: 1 })).toBe('done');
        expect(attempts).toBe(3);
    });

    it('fails after the timeout and says what it waited for, with the last error as the cause', async () => {
        const failure = new Error('still down');
        await expect(pollUntil(() => Promise.reject(failure), { what: 'the API', timeoutMs: 20, intervalMs: 5 })).rejects.toMatchObject({ message: 'Gave up after 20 ms waiting for the API.', cause: failure });
    });
});

describe('newRunId', () => {
    it('fits in an Idempotency-Key and differs between runs', () => {
        const now = new Date('2026-12-03T06:45:12.345Z');
        expect(newRunId(now)).toMatch(/^20261203t064512-[0-9a-f]{6}$/);
        expect(newRunId(now)).not.toBe(newRunId(now));
    });
});
