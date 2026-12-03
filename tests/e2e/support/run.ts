import { getStageConfig, stageNames } from '../../../infra/lib/config/stages';
import type { StageName } from '../../../infra/lib/config/stages';
import config from '../../../vitest.e2e.config';

/** The tags of a test that runs only when it is asked for, as `vitest.e2e.config.ts` defines them. */
const marks: string[] = (config.test?.tags ?? []).map(({ name }) => name);

export interface RunOptions {
    readonly stage: StageName;
    /** Leaves out every marked test that was not asked for. */
    readonly tagsFilter: string[];
    /** Parts of file names. Empty means every suite. */
    readonly files: string[];
}

/** The arguments of `npm run test:e2e`. An unknown flag is an error, so a misspelled one does not quietly run less than was asked for. */
export function parseRunArgs(args: readonly string[]): RunOptions {
    let stage: string | undefined;
    const asked = new Set<string>();
    const files: string[] = [];
    for (let index = 0; index < args.length; index++) {
        const argument = args[index] as string;
        const mark = argument.replace(/^--/, '');
        if (argument === '--stage') stage = args[++index];
        else if (argument.startsWith('--') && marks.includes(mark)) asked.add(mark);
        else if (argument.startsWith('-')) throw new Error(`Unknown flag ${argument}. Use --stage, ${marks.map((name) => `--${name}`).join(' and ')}.`);
        else files.push(argument);
    }
    if (stage === undefined) throw new Error(`Pass the stage: --stage ${stageNames.join(' or --stage ')}.`);
    const tagsFilter = marks.filter((name) => !asked.has(name)).map((name) => `!${name}`);
    return { stage: getStageConfig(stage).name, tagsFilter, files };
}
