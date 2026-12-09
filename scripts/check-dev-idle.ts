import { appendFileSync } from 'node:fs';
import { useDefaultProfile } from './aws-profile';
import { devIsIdle, lastChangeFrom, parseHours } from './ci/dev-stacks';

// For the nightly cleanup: says whether the stacks of dev have been left alone, as the output `idle` of the workflow step. It removes nothing.
useDefaultProfile(process.env);

const hours = parseHours(process.env['HOURS']);
const idle = await devIsIdle(lastChangeFrom(), hours);
console.log(idle ? `The stacks of dev have not changed for ${hours} hours.` : `Nothing to remove: dev has no stack, or one changed in the last ${hours} hours.`);
const output = process.env['GITHUB_OUTPUT'];
if (output) appendFileSync(output, `idle=${idle}\n`);
