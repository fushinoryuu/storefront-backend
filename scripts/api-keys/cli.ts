import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getStageConfig, stageNames, UnknownStageError } from '../../infra/lib/config/stages';
import type { StageConfig } from '../../infra/lib/config/stages';
import { apiKeyIdParameterName, apiKeyKinds } from '../../infra/lib/naming';
import type { ApiKeyKind } from '../../infra/lib/naming';
import { consoleLog } from '../specs/cli';
import type { Log } from '../specs/cli';

/** Where the ids and the values come from. The AWS implementation is in `aws.ts`, and a test passes its own. */
export interface KeySource {
    /** The value of an SSM parameter. */
    parameter(name: string): Promise<string>;
    /** The value of an API key, from the API Gateway `get-api-key` call that includes it. */
    keyValue(id: string): Promise<string>;
}

/** The folder for the key files, relative to the repo root. It is in `.gitignore`. */
export const keysDirectory = '.api-keys';

/** The key file of a stage, relative to the repo root: `<stage>.json`, or `<stage>-<ticket>.json` for the copy of a ticket, so neither overwrites the other. */
export function keyFile({ name, ticket }: StageConfig): string {
    return path.join(keysDirectory, `${ticket === undefined ? name : `${name}-${ticket}`}.json`);
}

function describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/** The value of each API key of a stage, read through the ids that the platform stack put in SSM. */
export async function fetchApiKeys(config: StageConfig, source: KeySource): Promise<Record<ApiKeyKind, string>> {
    const keys: Partial<Record<ApiKeyKind, string>> = {};
    for (const kind of apiKeyKinds) {
        keys[kind] = await source.keyValue(await source.parameter(apiKeyIdParameterName(config, kind)));
    }
    return keys as Record<ApiKeyKind, string>;
}

/** `npm run get-api-keys -- --stage dev`: writes the three key values to `.api-keys/<stage>.json`, which only the owner can read. `--ticket bep123` reads the copy of that ticket. Returns the exit code. */
export async function runGetApiKeys(rootDir: string, args: readonly string[], source: KeySource, log: Log = consoleLog): Promise<number> {
    const flag = args.indexOf('--stage');
    const stage = flag === -1 ? undefined : args[flag + 1];
    if (stage === undefined) {
        log.err(`Pass the stage: --stage ${stageNames.join(' or --stage ')}.`);
        return 1;
    }
    const ticketFlag = args.indexOf('--ticket');
    // A flag with nothing after it is an empty ticket, which is refused, so the keys of the stage itself are not fetched by mistake.
    const ticket = ticketFlag === -1 ? undefined : (args[ticketFlag + 1] ?? '');
    const named = ticket === undefined ? stage : `${stage} for ${ticket}`;
    try {
        const config = getStageConfig(stage, ticket);
        const keys = await fetchApiKeys(config, source);
        await mkdir(path.join(rootDir, keysDirectory), { recursive: true, mode: 0o700 });
        const file = keyFile(config);
        await writeFile(path.join(rootDir, file), `${JSON.stringify(keys, null, 2)}\n`, { mode: 0o600 });
        // Only the kinds and the path are printed, never a value.
        log.out(`Wrote the ${apiKeyKinds.join(', ')} API keys of ${named} to ${file}.`);
        return 0;
    } catch (error) {
        log.err(error instanceof UnknownStageError ? error.message : `${describe(error)} Is the Platform stack of ${named} deployed, and are you logged in (aws sso login --profile storefront)?`);
        return 1;
    }
}
