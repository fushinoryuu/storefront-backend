import { readFileSync } from 'node:fs';
import { App, CfnOutput, Stack } from 'aws-cdk-lib';
import type { AppProps } from 'aws-cdk-lib';
import { Alarm, AlarmRule, AlarmState, CompositeAlarm, Metric } from 'aws-cdk-lib/aws-cloudwatch';
import { CfnTopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { describe, expect, it } from 'vitest';
import { removeAlarms } from '../lib/remove-alarms';

const alarmIn = (scope: Construct) => new Alarm(scope, 'Alarm', { metric: new Metric({ namespace: 'test', metricName: 'test' }), threshold: 1, evaluationPeriods: 1 });

describe('removeAlarms', () => {
    it('removes every alarm, composite ones and those of every stack, and nothing else', () => {
        const app = new App({ analyticsReporting: false });
        const first = new Stack(app, 'First');
        const second = new Stack(app, 'Second');
        const alarm = alarmIn(first);
        new CompositeAlarm(first, 'Composite', { alarmRule: AlarmRule.fromAlarm(alarm, AlarmState.ALARM) });
        new CfnTopic(first, 'Topic');
        alarmIn(new Construct(second, 'Nested'));

        removeAlarms(app);

        const typesOf = (stack: Stack) => Object.values((app.synth().getStackByName(stack.stackName).template as { Resources?: Record<string, { Type: string }> }).Resources ?? {}).map((resource) => resource.Type);
        expect(typesOf(first)).toEqual(['AWS::SNS::Topic']);
        expect(typesOf(second)).toEqual([]);
    });

    it('leaves a reference to a removed alarm that fails the synth, with the settings of cdk.json', () => {
        const { context } = JSON.parse(readFileSync(new URL('../../cdk.json', import.meta.url), 'utf8')) as { context: AppProps['context'] };
        const appWithReference = () => {
            const app = new App({ analyticsReporting: false, context });
            const stack = new Stack(app, 'Referring');
            // Something that stays, because a stack with no resource is refused too.
            new CfnTopic(stack, 'Topic');
            new CfnOutput(stack, 'AlarmArn', { value: alarmIn(stack).alarmArn });
            return app;
        };

        expect(() => appWithReference().synth()).not.toThrow();

        const app = appWithReference();
        removeAlarms(app);
        expect(() => app.synth()).toThrow(/references a resource that does not exist/);
    });
});
