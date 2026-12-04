import { getStageConfig, stageNames } from '../../../infra/lib/config/stages';
import type { StageName } from '../../../infra/lib/config/stages';

export interface RunOptions {
    readonly stage: StageName;
    /** Parts of file names. Empty means every suite. */
    readonly files: string[];
}

/** The arguments of `npm run test:e2e`. An unknown flag is an error, so a misspelled one is not quietly ignored. */
export function parseRunArgs(args: readonly string[]): RunOptions {
    let stage: string | undefined;
    const files: string[] = [];
    for (let index = 0; index < args.length; index++) {
        const argument = args[index] as string;
        if (argument === '--stage') stage = args[++index];
        else if (argument.startsWith('-')) throw new Error(`Unknown flag ${argument}. The only flag is --stage.`);
        else files.push(argument);
    }
    if (stage === undefined) throw new Error(`Pass the stage: --stage ${stageNames.join(' or --stage ')}.`);
    return { stage: getStageConfig(stage).name, files };
}
