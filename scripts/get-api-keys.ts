import path from 'node:path';
import { awsKeySource } from './api-keys/aws';
import { useDefaultProfile } from './aws-profile';
import { runGetApiKeys } from './api-keys/cli';

useDefaultProfile(process.env);

process.exitCode = await runGetApiKeys(path.resolve(import.meta.dirname, '..'), process.argv.slice(2), awsKeySource());
