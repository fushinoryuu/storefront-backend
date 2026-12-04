import { randomBytes } from 'node:crypto';

/** Names the data of one run, for example `20261203t064512-9f3a1c`: the time in UTC and a few random characters. It fits in an `Idempotency-Key` and a correlation id. */
export function newRunId(now: Date = new Date()): string {
    const time = now.toISOString().slice(0, 19).replaceAll(/[-:]/g, '').toLowerCase();
    return `${time}-${randomBytes(3).toString('hex')}`;
}
