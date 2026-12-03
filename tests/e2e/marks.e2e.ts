import { expect, it } from 'vitest';

// Shows how a test is marked: it runs only with the flag of its tag. It needs no deployed stage.
// `tests/e2e/test/marks.test.ts` runs this file both ways.

it('runs on every run', () => {
    expect(process.env['E2E_STAGE']).toBeDefined();
});

it('runs only when long tests are asked for', { tags: ['long'] }, () => {
    expect(process.env['E2E_STAGE']).toBeDefined();
});
