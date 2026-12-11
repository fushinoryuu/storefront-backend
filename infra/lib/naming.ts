import { projectStackPrefix, stages } from './config/stages';
import type { ServiceName, SharedStackName, StageConfig, StageName } from './config/stages';

/**
 * The part of a name that says which deployment it belongs to: the stage, and in `dev` the ticket in `JIRA_TICKET` when it is set.
 * A pull request run sets it, so each pull request has its own copy of `dev`. `prod` ignores it.
 */
function deployment({ name }: StageConfig): string[] {
    const ticket = process.env['JIRA_TICKET'];
    return name === 'dev' && ticket ? [name, ticket] : [name];
}

/** Builds `Storefront-<stage>-<Service>`, for example `Storefront-dev-Customers`, or `Storefront-dev-BEP-123-Customers` for the copy of a ticket. */
export function stackName(config: StageConfig, service: ServiceName): string {
    return [config.stackPrefix, ...deployment(config), service].join('-');
}

/** Builds `Storefront-<Stack>` for a stack that belongs to no stage, for example `Storefront-Secrets`. */
export function sharedStackName(stack: SharedStackName): string {
    return `${projectStackPrefix}-${stack}`;
}

/** Name of the secret that holds the LaunchDarkly SDK key of a stage (decision 0011). Services look it up by this name. */
export function launchDarklySdkKeySecretName(stage: StageName): string {
    return `${projectStackPrefix.toLowerCase()}-${stage}-secrets-launchdarkly-sdk-key`;
}

/**
 * Name of the stage's event bus, `storefront-<stage>-platform-bus`, with the ticket after the stage in the copy of one. A bus has a name that is fixed, because CDK builds one from the construct path when it is given none,
 * and that path has no stage in it: every deployment shares the account and region, so the second one would be refused the name.
 */
export function eventBusName(config: StageConfig): string {
    return [projectStackPrefix.toLowerCase(), ...deployment(config), 'platform-bus'].join('-');
}

/** Name of the `Database` stack this stage uses, which another stage may own. */
export function databaseStackName(config: StageConfig): string {
    return stackName(stages[config.databaseStage], 'Database');
}

/** Builds the name of an SSM parameter, `/storefront/<stage>/<service>/<name>`, for example `/storefront/dev/platform/event-bus-name`. The copy of a ticket has it after the stage: `/storefront/dev/BEP-123/platform/event-bus-name`. */
export function ssmParameterName(config: StageConfig, service: ServiceName, name: string): string {
    return `/${[projectStackPrefix.toLowerCase(), ...deployment(config), service.toLowerCase(), name].join('/')}`;
}

/** The kinds of caller that get an API key (decision 0005). The platform stack owns one key of each kind. */
export const apiKeyKinds = ['tests', 'services', 'admin'] as const;
export type ApiKeyKind = (typeof apiKeyKinds)[number];

/** SSM parameter that holds the id of the API key of a kind. The value of the key is never in SSM (decision 0005). */
export function apiKeyIdParameterName(config: StageConfig, kind: ApiKeyKind): string {
    return ssmParameterName(config, 'Platform', `${kind}-api-key-id`);
}

/** SSM parameter that holds the name of the stage's event bus. */
export function eventBusNameParameterName(config: StageConfig): string {
    return ssmParameterName(config, 'Platform', 'event-bus-name');
}

/** SSM parameter that holds the ARN of the stage's alarm topic, which every service stack passes to its functions and APIs. */
export function alarmTopicArnParameterName(config: StageConfig): string {
    return ssmParameterName(config, 'Platform', 'alarm-topic-arn');
}
