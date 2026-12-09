import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { stages } from '../../infra/lib/config/stages';
import { stackName } from '../../infra/lib/naming';

/** The services whose stacks CI deploys to `dev` (the `End to end` workflow) and removes (`destroy:ci`). */
export const ciServices = ['Platform', 'Orders'] as const;

/** When a stack last changed, or `undefined` when there is no such stack. */
export type LastChange = (name: string) => Promise<Date | undefined>;

export function lastChangeFrom(cloudFormation: Pick<CloudFormationClient, 'send'> = new CloudFormationClient({})): LastChange {
    return async (name) => {
        try {
            const { Stacks } = await cloudFormation.send(new DescribeStacksCommand({ StackName: name }));
            return Stacks?.[0]?.LastUpdatedTime ?? Stacks?.[0]?.CreationTime;
        } catch (error) {
            // CloudFormation has no error of its own for a stack that does not exist.
            if (error instanceof Error && error.name === 'ValidationError' && error.message.includes('does not exist')) return undefined;
            throw error;
        }
    };
}

/** True when `dev` has a stack of CI, and none of them changed in the last `hours`. A stack that someone just deployed keeps them all. */
export async function devIsIdle(lastChange: LastChange, hours: number, now: Date = new Date()): Promise<boolean> {
    const changes = (await Promise.all(ciServices.map((service) => lastChange(stackName(stages.dev, service))))).filter((change) => change !== undefined);
    return changes.length > 0 && changes.every((change) => now.getTime() - change.getTime() >= hours * 3_600_000);
}

/** The value of `HOURS`: 3 when it is not given. */
export function parseHours(value: string | undefined): number {
    if (!value) return 3;
    if (!/^\d+$/.test(value)) throw new Error(`HOURS must be a whole number of hours, not "${value}".`);
    return Number(value);
}
