import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../../..');

/** Runs the real command on `marks.e2e.ts`, in a process of its own and with nothing of this test run in its environment. */
function runMarks(...flags: string[]) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('VITEST') && name !== 'E2E_STAGE'));
    const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/test-e2e.ts', '--stage', 'dev', ...flags, 'marks.e2e'], { cwd: root, env, encoding: 'utf8' });
    return { status, output: stripVTControlCharacters(`${stdout}${stderr}`) };
}

describe('marked tests', () => {
    it('skips a marked test by default', () => {
        const run = runMarks();
        expect(run.status, run.output).toBe(0);
        expect(run.output).toMatch(/Tests\s+1 passed \| 1 skipped/);
    }, 60_000);

    it('runs it with the flag of its tag, and not with another', () => {
        expect(runMarks('--long').output).toMatch(/Tests\s+2 passed/);
        expect(runMarks('--destructive').output).toMatch(/Tests\s+1 passed \| 1 skipped/);
    }, 120_000);
});
