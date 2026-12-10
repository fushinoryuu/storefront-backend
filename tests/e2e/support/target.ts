import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { getStageConfig } from '../../../infra/lib/config/stages';
import { ssmParameterName, stackName } from '../../../infra/lib/naming';
import type { ServiceName, StageConfig } from '../../../infra/lib/config/stages';
import { keyFile } from '../../../scripts/api-keys/cli';

/** What the suite needs to call a service of a stage. */
export interface Target {
    readonly baseUrl: string;
    /** The value of the `tests` key. Never print it, and never put it in an error. */
    readonly testsKey: string;
}

/** Reads one SSM parameter. */
export type ReadParameter = (name: string) => Promise<string>;

/**
 * The value of the `tests` key from the file that `npm run get-api-keys` wrote.
 * No error holds any part of the file: the message of a JSON parse error quotes its input, and `fetch` quotes a header value that it refuses.
 */
export async function readTestsKey(rootDir: string, config: StageConfig): Promise<string> {
    const file = keyFile(config);
    const again = `Run npm run get-api-keys -- --stage ${config.name}${config.ticket === undefined ? '' : ` --ticket ${config.ticket}`}.`;
    let text: string;
    try {
        text = await readFile(path.join(rootDir, file), 'utf8');
    } catch {
        throw new Error(`Cannot read ${file}. ${again}`);
    }
    let key: unknown;
    try {
        key = (JSON.parse(text) as { tests?: unknown } | null)?.tests;
    } catch {
        throw new Error(`${file} is not valid JSON. ${again}`);
    }
    // Visible ASCII only, which is always a value that a header can hold.
    if (typeof key !== 'string' || !/^[!-~]+$/.test(key)) throw new Error(`${file} has no usable tests key. ${again}`);
    return key;
}

/** The base URL that the stack of a service published in SSM, and the `tests` key. Nothing is kept between runs, because both change when a stage is deployed again. */
export async function loadTarget({ rootDir, stage, ticket, service, readParameter }: { rootDir: string; stage: unknown; ticket?: string | undefined; service: ServiceName; readParameter: ReadParameter }): Promise<Target> {
    const config = getStageConfig(stage, ticket);
    const name = ssmParameterName(config, service, 'base-url');
    let baseUrl: string;
    try {
        baseUrl = await readParameter(name);
    } catch (cause) {
        throw new Error(`Cannot read ${name}: ${cause instanceof Error ? cause.message : String(cause)} Is the stack ${stackName(config, service)} deployed, and are you logged in (npm run aws:login)?`, { cause });
    }
    return { baseUrl, testsKey: await readTestsKey(rootDir, config) };
}
