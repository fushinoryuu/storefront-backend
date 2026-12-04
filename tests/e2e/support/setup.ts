import path from 'node:path';
import { awsKeySource } from '../../../scripts/api-keys/aws';
import { setClientVariables } from './environment';

// Runs before each end-to-end file (`vitest.e2e.config.ts`), in the process of its tests.
// The same profile as the other commands (docs/aws-setup.md), unless the shell names another.
process.env['AWS_PROFILE'] ??= 'storefront';

await setClientVariables({ env: process.env, rootDir: path.resolve(import.meta.dirname, '../../..'), readParameter: (name) => awsKeySource().parameter(name) });
