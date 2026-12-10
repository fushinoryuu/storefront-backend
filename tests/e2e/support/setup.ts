import path from 'node:path';
import { awsKeySource } from '../../../scripts/api-keys/aws';
import { useDefaultProfile } from '../../../scripts/aws-profile';
import { setClientVariables } from './environment';

// Runs before each end-to-end file (`vitest.e2e.config.ts`), in the process of its tests.
useDefaultProfile(process.env);

await setClientVariables({ env: process.env, rootDir: path.resolve(import.meta.dirname, '../../..'), readParameter: (name) => awsKeySource().parameter(name) });
