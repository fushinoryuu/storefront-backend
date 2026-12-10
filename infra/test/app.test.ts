import { describe, expect, it } from 'vitest';
import { createApp } from '../lib/app';
import { InvalidAlarmRecipientError } from '../lib/config/alarm-recipients';
import { stageNames, stages } from '../lib/config/stages';

describe('createApp', () => {
    it.each(stageNames)(
        'synthesizes for %s',
        (stage) => {
            const assembly = createApp({ context: { stage } }).synth();
            expect(assembly.stacks.map((stack) => stack.stackName)).toEqual(['Storefront-ApiGatewayAccount', 'Storefront-CiAccess', `Storefront-${stage}-Platform`, 'Storefront-Secrets', `Storefront-${stage}-Orders`]);
        },
        30000
    );

    it.each(stageNames)('tags every stack with the standard tags in %s', (stage) => {
        const assembly = createApp({ context: { stage } }).synth();
        expect(assembly.stacks.map((stack) => stack.tags)).toEqual([
            { project: 'storefront', stage: 'shared', service: 'ApiGatewayAccount', owner: stages[stage].owner },
            { project: 'storefront', stage: 'shared', service: 'CiAccess', owner: stages[stage].owner },
            { project: 'storefront', stage, service: 'Platform', owner: stages[stage].owner },
            { project: 'storefront', stage: 'shared', service: 'Secrets', owner: stages[stage].owner },
            { project: 'storefront', stage, service: 'Orders', owner: stages[stage].owner }
        ]);
    });

    it.each(stageNames)(
        'has no stack with the URL of an API in an output in %s, because a deploy prints the outputs',
        (stage) => {
            const outputs = createApp({ context: { stage } })
                .synth()
                .stacks.map((stack) => JSON.stringify((stack.template as { Outputs?: unknown }).Outputs ?? {}));
            expect(outputs.filter((output) => output.includes('execute-api'))).toEqual([]);
        },
        30000
    );

    it.each(stageNames)(
        'makes Orders depend on Platform in %s, which CloudFormation cannot see because they share only SSM parameters',
        (stage) => {
            const assembly = createApp({ context: { stage } }).synth();
            expect(assembly.getStackByName(`Storefront-${stage}-Orders`).dependencies.map((dependency) => dependency.id)).toContain('Platform');
            expect(assembly.getStackByName(`Storefront-${stage}-Platform`).dependencies.map((dependency) => dependency.id)).not.toContain('Orders');
        },
        30000
    );

    describe('alarm recipients', () => {
        const emailsOf = (env: NodeJS.ProcessEnv) => {
            const template = createApp({ context: { stage: 'prod' } }, env)
                .synth()
                .getStackByName('Storefront-prod-Platform').template as { Resources: Record<string, { Type: string; Properties: { Endpoint?: string } }> };
            return Object.values(template.Resources)
                .filter((resource) => resource.Type === 'AWS::SNS::Subscription')
                .map((resource) => resource.Properties.Endpoint);
        };

        it('are the addresses in ALARM_RECIPIENTS, subscribed to the topic of the stage', () => {
            expect(emailsOf({ ALARM_RECIPIENTS: 'one@example.com, two@example.com' })).toEqual(['one@example.com', 'two@example.com']);
        }, 30000);

        it('are none when the variable is not set', () => {
            expect(emailsOf({})).toEqual([]);
        }, 30000);

        it('fail the build when an entry is not an address', () => {
            expect(() => createApp({ context: { stage: 'prod' } }, { ALARM_RECIPIENTS: 'nope' })).toThrow(InvalidAlarmRecipientError);
        });

        it('are not read when no stage is named', () => {
            expect(() => createApp(undefined, { ALARM_RECIPIENTS: 'nope' })).not.toThrow();
        });
    });

    describe('with a ticket', () => {
        type Resource = { Type: string; Properties: { Name?: unknown; Tags?: unknown } };
        const stacksOf = (context: Record<string, string>) =>
            createApp({ context })
                .synth()
                .stacks.filter((stack) => stack.tags['stage'] !== 'shared');
        const resourcesOf = (context: Record<string, string>) => stacksOf(context).flatMap((stack) => Object.values((stack.template as { Resources: Record<string, Resource> }).Resources));
        /** The names that a second deployment in the account would be refused. */
        const fixedNames = (context: Record<string, string>) => [
            ...stacksOf(context).map((stack) => stack.stackName),
            ...resourcesOf(context)
                .filter((resource) => ['AWS::SSM::Parameter', 'AWS::Events::EventBus'].includes(resource.Type))
                .map((resource) => resource.Properties.Name as string)
        ];

        it('names the stacks of the stage after it, and tags them as dev, which the CI role needs to read their keys', () => {
            const stacks = stacksOf({ stage: 'dev', ticket: 'bep123' });
            expect(stacks.map((stack) => stack.stackName)).toEqual(['Storefront-dev-bep123-Platform', 'Storefront-dev-bep123-Orders']);
            expect(stacks.map((stack) => stack.tags['stage'])).toEqual(['dev', 'dev']);
        }, 30000);

        it('shares no fixed name with dev or with the copy of another ticket, so all of them can be up at once', () => {
            const deployments: Record<string, string>[] = [{ stage: 'dev' }, { stage: 'dev', ticket: 'bep123' }, { stage: 'dev', ticket: 'bep12' }];
            const names = deployments.flatMap(fixedNames);
            expect(names.length).toBeGreaterThan(15);
            expect(new Set(names).size).toBe(names.length);
        }, 60000);

        it('keeps every parameter under /storefront/dev/, where the CI role may read', () => {
            const parameters = resourcesOf({ stage: 'dev', ticket: 'bep123' }).filter((resource) => resource.Type === 'AWS::SSM::Parameter');
            expect(parameters.length).toBeGreaterThan(0);
            for (const parameter of parameters) expect(parameter.Properties.Name).toMatch(/^\/storefront\/dev\/bep123\//);
        }, 30000);

        it('fails when the ticket is empty, so a run that lost it cannot touch dev itself', () => {
            expect(() => createApp({ context: { stage: 'dev', ticket: '' } })).toThrow(/Unknown ticket/);
        });
    });

    it('builds only the stacks that belong to no stage when no stage is named', () => {
        const assembly = createApp().synth();
        expect(assembly.stacks.map((stack) => stack.stackName)).toEqual(['Storefront-ApiGatewayAccount', 'Storefront-CiAccess', 'Storefront-Secrets']);
    }, 30000);

    it.each(['staging', '', null])('fails for a stage that is named but unknown (%j)', (stage) => {
        expect(() => createApp({ context: { stage } })).toThrow(/Unknown stage/);
    });
});
