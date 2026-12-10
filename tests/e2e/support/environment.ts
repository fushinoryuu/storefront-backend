import { apiKeyVariable, baseUrlVariable } from 'spec-driven-test-client';
import { stageNames } from '../../../infra/lib/config/stages';
import { loadTarget } from './target';
import type { ReadParameter } from './target';

/**
 * Sets the variables that the library reads, for the stage that its `TEST_ENV` variable names (`dev` when it names none).
 * `TEST_TICKET` names the copy of `dev` to call instead of `dev` itself, as a pull request run does. The library knows nothing of it: to the library the stage is `dev`.
 * What was in them is replaced. The library refuses a write to `prod` by the name of the stage and never looks at the URL, so a URL left in the shell must not be used.
 */
export async function setClientVariables({ env, rootDir, readParameter }: { env: NodeJS.ProcessEnv; rootDir: string; readParameter: ReadParameter }): Promise<void> {
    const named = env['TEST_ENV'] || 'dev';
    const stage = stageNames.find((name) => name === named);
    if (!stage) throw new Error(`Unknown stage "${named}" in TEST_ENV. The suite calls a deployed stage: ${stageNames.join(' or ')}.`);
    const target = await loadTarget({ rootDir, stage, ticket: env['TEST_TICKET'] || undefined, service: 'Orders', readParameter });
    env[baseUrlVariable(stage, 'ordersService')] = target.baseUrl;
    env[apiKeyVariable(stage, 'tests')] = target.testsKey;
}
