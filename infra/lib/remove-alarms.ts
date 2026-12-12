import { CfnResource } from 'aws-cdk-lib';
import type { App } from 'aws-cdk-lib';
import { CfnAlarm, CfnCompositeAlarm } from 'aws-cdk-lib/aws-cloudwatch';

const alarmTypes: readonly string[] = [CfnAlarm.CFN_RESOURCE_TYPE_NAME, CfnCompositeAlarm.CFN_RESOURCE_TYPE_NAME];

/**
 * Takes every CloudWatch alarm out of the app, so the constructs make their alarms whether or not the build has them. Call it after the last stack is built.
 * It goes by resource type, so an alarm that is added later is covered without a change here. What an alarm notifies, such as the alarm topic, stays.
 */
export function removeAlarms(app: App): void {
    for (const node of app.node.findAll()) {
        if (node instanceof CfnResource && alarmTypes.includes(node.cfnResourceType)) node.node.scope?.node.tryRemoveChild(node.node.id);
    }
}
