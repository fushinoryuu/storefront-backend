import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../lib/app';
import { InvalidAlarmRecipientError } from '../lib/config/alarm-recipients';
import { InvalidEnableAlarmsError } from '../lib/config/alarms-switch';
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

    describe.each(stageNames)('the alarm switch in %s', (stage) => {
        type Resource = { Type: string; Properties: { AlarmActions?: unknown[] } };
        /** The resources of each stack, without the CDK metadata, which names the constructs that are in the stack. */
        const resourcesOf = (env: NodeJS.ProcessEnv) =>
            Object.fromEntries(
                createApp({ context: { stage }, analyticsReporting: false }, env)
                    .synth()
                    .stacks.map((stack) => [stack.stackName, (stack.template as { Resources?: Record<string, Resource> }).Resources ?? {}])
            );
        const isAlarm = ([, resource]: [string, Resource]) => ['AWS::CloudWatch::Alarm', 'AWS::CloudWatch::CompositeAlarm'].includes(resource.Type);
        const alarmsOf = (stacks: Record<string, Record<string, Resource>>) =>
            Object.entries(stacks).flatMap(([stackName, resources]) =>
                Object.entries(resources)
                    .filter(isAlarm)
                    .map(([, resource]) => ({ stackName, resource }))
            );

        it.each([undefined, '', 'false'])(
            'creates no alarm when ENABLE_ALARMS is %j',
            (value) => {
                expect(alarmsOf(resourcesOf({ ENABLE_ALARMS: value }))).toEqual([]);
            },
            30000
        );

        it('creates the 17 alarms of Orders when ENABLE_ALARMS is true, each notifying the alarm topic', () => {
            const alarms = alarmsOf(resourcesOf({ ENABLE_ALARMS: 'true' }));

            expect(alarms.map((alarm) => alarm.stackName)).toEqual(Array(17).fill(`Storefront-${stage}-Orders`));
            for (const { resource } of alarms) {
                expect(resource.Properties.AlarmActions).toEqual([{ Ref: expect.stringMatching(/^SsmParameterValuestorefront.*alarmtopicarn/) as string }]);
            }
        }, 30000);

        it('changes nothing but the alarms, so the alarm topic stays', () => {
            const on = resourcesOf({ ENABLE_ALARMS: 'true' });
            const withoutAlarms = Object.fromEntries(Object.entries(on).map(([stackName, resources]) => [stackName, Object.fromEntries(Object.entries(resources).filter((entry) => !isAlarm(entry)))]));

            expect(resourcesOf({})).toEqual(withoutAlarms);
        }, 30000);
    });

    it('fails for a value of ENABLE_ALARMS that is neither true nor false, with no stage named too', () => {
        for (const value of ['yes', 'TRUE', '1']) {
            expect(() => createApp({ context: { stage: 'prod' } }, { ENABLE_ALARMS: value })).toThrow(InvalidEnableAlarmsError);
            expect(() => createApp(undefined, { ENABLE_ALARMS: value })).toThrow(InvalidEnableAlarmsError);
        }
    });

    it('builds a copy of dev that shares no fixed name with it when JIRA_TICKET is set, so both can be up', () => {
        /** The names that a second deployment in the account would be refused. */
        const fixedNames = () =>
            createApp({ context: { stage: 'dev' } })
                .synth()
                .stacks.filter((stack) => stack.tags['stage'] === 'dev')
                .flatMap((stack) => [
                    stack.stackName,
                    ...Object.values((stack.template as { Resources: Record<string, { Type: string; Properties: { Name?: string } }> }).Resources)
                        .filter((resource) => ['AWS::SSM::Parameter', 'AWS::Events::EventBus'].includes(resource.Type))
                        .map((resource) => resource.Properties.Name)
                ]);
        const dev = fixedNames();
        vi.stubEnv('JIRA_TICKET', 'BEP-123');
        const copy = fixedNames();
        vi.unstubAllEnvs();

        expect(copy).toContain('Storefront-dev-BEP-123-Orders');
        expect(copy).toHaveLength(dev.length);
        expect(copy.filter((name) => dev.includes(name))).toEqual([]);
    }, 60000);

    it('builds only the stacks that belong to no stage when no stage is named', () => {
        const assembly = createApp().synth();
        expect(assembly.stacks.map((stack) => stack.stackName)).toEqual(['Storefront-ApiGatewayAccount', 'Storefront-CiAccess', 'Storefront-Secrets']);
    }, 30000);

    it.each(['staging', '', null])('fails for a stage that is named but unknown (%j)', (stage) => {
        expect(() => createApp({ context: { stage } })).toThrow(/Unknown stage/);
    });
});
