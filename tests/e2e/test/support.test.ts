import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { untilKeyAccepted } from '../support/accepted';
import { ordersClient } from '../support/client';
import { pollUntil } from '../support/poll';
import { parseRunArgs } from '../support/run';
import { newRunId } from '../support/run-id';
import { loadTarget, readTestsKey } from '../support/target';

let root: string;
beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'e2e-'));
    await mkdir(path.join(root, '.api-keys'));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const writeKeys = (text: string) => writeFile(path.join(root, '.api-keys', 'dev.json'), text);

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
        await expect(loadTarget({ rootDir: root, stage: 'dev', service: 'Orders', readParameter })).rejects.toThrow(/orders\/base-url: ParameterNotFound Is the Orders stack of dev deployed/);
    });

    it('says to get the keys when there is no key file', async () => {
        await expect(readTestsKey(root, 'dev')).rejects.toThrow(/Cannot read .*dev\.json.*get-api-keys -- --stage dev/);
    });

    it.each([
        ['not JSON', '{"tests":"secret-value" oops'],
        ['no tests key', '{"admin":"secret-value"}'],
        ['a key that a header cannot hold', '{"tests":"secret-value\\nsecond"}'],
        ['null', 'null']
    ])('fails on a file with %s without quoting it', async (_name, text) => {
        await writeKeys(text);
        const error = await readTestsKey(root, 'dev').then(
            () => undefined,
            (failure: Error) => failure
        );
        expect(error?.message).toMatch(/dev\.json .*get-api-keys/);
        expect(`${error?.message} ${String(error?.cause)}`).not.toContain('secret');
    });
});

describe('ordersClient', () => {
    const sent: Request[] = [];
    const send = (async (request: Request) => (sent.push(request), Response.json({ items: [], nextCursor: null }))) as typeof fetch;
    const options = { stage: 'dev', target: { baseUrl: 'https://api.example/dev', testsKey: 'tests-value-1234' }, correlationId: 'e2e-run', fetch: send } as const;
    beforeEach(() => {
        sent.splice(0);
        vi.spyOn(console, 'info').mockImplementation(() => {});
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
    });

    it('keeps the stage of the base URL and sends the key and the correlation id', async () => {
        expect(await ordersClient(options).products.listProducts()).toMatchObject({ ok: true, status: 200 });
        expect(sent[0]?.url).toBe('https://api.example/dev/v1/products');
        expect(sent[0]?.headers.get('x-api-key')).toBe('tests-value-1234');
        expect(sent[0]?.headers.get('x-correlation-id')).toBe('e2e-run');
    });

    it('sends no key when asked to', async () => {
        await ordersClient({ ...options, anonymous: true }).products.listProducts();
        expect(sent[0]?.headers.has('x-api-key')).toBe(false);
        expect(sent[0]?.headers.get('x-correlation-id')).toBe('e2e-run');
    });

    it('refuses a write to prod without sending it, whatever the shell has set', async () => {
        // The library needs this variable and an option of the client to write to prod. The client here never passes the option.
        vi.stubEnv('TESTCLIENT_ALLOW_PROTECTED_WRITES', '1');
        const write = ordersClient({ ...options, stage: 'prod' }).orders.createOrder({ 'Idempotency-Key': 'k', createOrder: { customerId: 'c', items: [] } });
        await expect(write).rejects.toThrow('Blocked POST /dev/v1/orders: the prod environment is protected');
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

describe('the run', () => {
    it('has an id that fits in an Idempotency-Key and differs between runs', () => {
        const now = new Date('2026-12-03T06:45:12.345Z');
        expect(newRunId(now)).toMatch(/^20261203t064512-[0-9a-f]{6}$/);
        expect(newRunId(now)).not.toBe(newRunId(now));
    });

    it('reads the stage and the file names', () => {
        expect(parseRunArgs(['--stage', 'dev'])).toEqual({ stage: 'dev', files: [] });
        expect(parseRunArgs(['--stage', 'dev', 'orders'])).toEqual({ stage: 'dev', files: ['orders'] });
    });

    it('rejects a missing or unknown stage and an unknown flag', () => {
        expect(() => parseRunArgs([])).toThrow(/Pass the stage/);
        expect(() => parseRunArgs(['--stage', 'staging'])).toThrow(/Unknown stage "staging"/);
        expect(() => parseRunArgs(['--stage', 'dev', '--lnog'])).toThrow('Unknown flag --lnog. The only flag is --stage.');
        expect(() => parseRunArgs(['-stage', 'dev'])).toThrow(/Unknown flag -stage/);
    });
});
