import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useDefaultProfile } from '../aws-profile';
import { ciServices, devIsIdle, lastChangeFrom, parseHours } from '../ci/dev-stacks';

describe('useDefaultProfile', () => {
    it.each([
        ['nothing set', {}, { AWS_PROFILE: 'storefront' }],
        ['another profile named', { AWS_PROFILE: 'other' }, { AWS_PROFILE: 'other' }],
        ['keys in the environment, as in CI', { AWS_ACCESS_KEY_ID: 'id' }, { AWS_ACCESS_KEY_ID: 'id' }]
    ])('with %s', (_name, env: NodeJS.ProcessEnv, expected) => {
        useDefaultProfile(env);
        expect(env).toEqual(expected);
    });
});

describe('devIsIdle', () => {
    const now = new Date('2026-12-08T12:00:00Z');
    const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
    const stacks = (changes: Record<string, number>) => async (name: string) => {
        const hours = changes[name];
        return hours === undefined ? undefined : hoursAgo(hours);
    };

    it.each([
        ['both stacks are old', { 'Storefront-dev-Platform': 5, 'Storefront-dev-Orders': 3 }, true],
        ['one old stack is left behind', { 'Storefront-dev-Platform': 5 }, true],
        ['one stack changed an hour ago', { 'Storefront-dev-Platform': 5, 'Storefront-dev-Orders': 1 }, false],
        ['there is no stack', {}, false],
        ['only prod has old stacks', { 'Storefront-prod-Platform': 500, 'Storefront-prod-Orders': 500 }, false]
    ])('is %s', async (_name, changes, idle) => {
        expect(await devIsIdle(stacks(changes), 3, now)).toBe(idle);
    });

    it('takes a stack of any age with 0 hours', async () => {
        expect(await devIsIdle(stacks({ 'Storefront-dev-Orders': 0 }), 0, now)).toBe(true);
    });
});

describe('lastChangeFrom', () => {
    const answer = (result: () => unknown) => lastChangeFrom({ send: async () => result() } as never);
    const failure = (name: string, message: string) => () => {
        throw Object.assign(new Error(message), { name });
    };

    it('takes the last update, and the creation of a stack that was never updated', async () => {
        const created = new Date('2026-12-01T00:00:00Z');
        const updated = new Date('2026-12-02T00:00:00Z');
        expect(await answer(() => ({ Stacks: [{ CreationTime: created, LastUpdatedTime: updated }] }))('x')).toEqual(updated);
        expect(await answer(() => ({ Stacks: [{ CreationTime: created }] }))('x')).toEqual(created);
    });

    it('answers nothing for a stack that does not exist', async () => {
        expect(await answer(failure('ValidationError', 'Stack with id x does not exist'))('x')).toBeUndefined();
    });

    it('passes any other failure on, so a refused call is not read as an empty dev', async () => {
        await expect(answer(failure('AccessDenied', 'not authorized'))('x')).rejects.toThrow('not authorized');
    });
});

describe('parseHours', () => {
    it('takes 3 when no number is given, and 0 when it is', () => {
        expect([parseHours(undefined), parseHours(''), parseHours('0'), parseHours('12')]).toEqual([3, 3, 0, 12]);
    });

    it.each(['-1', '1.5', 'three'])('refuses %s', (value) => {
        expect(() => parseHours(value)).toThrow('HOURS must be a whole number of hours');
    });
});

describe('the scripts that CI runs', () => {
    const { scripts } = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../package.json'), 'utf8')) as { scripts: Record<string, string> };

    it.each(['deploy:ci', 'destroy:ci'])('%s names dev, and every service that the cleanup looks for', (name) => {
        const words = scripts[name]!.split(' ');
        expect(words).toContain('stage=dev');
        expect(scripts[name]).not.toContain('prod');
        expect(words).toEqual(expect.arrayContaining([...ciServices]));
        expect(scripts[`pre${name}`]).toBe('npm run generate:schemas');
    });
});
