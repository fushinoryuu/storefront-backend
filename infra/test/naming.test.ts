import { describe, expect, it } from 'vitest';
import { getStageConfig, stages } from '../lib/config/stages';
import { alarmTopicArnParameterName, apiKeyIdParameterName, databaseStackName, eventBusName, eventBusNameParameterName, launchDarklySdkKeySecretName, sharedStackName, ssmParameterName, stackName } from '../lib/naming';

describe('stackName', () => {
    it('builds Storefront-<stage>-<Service>', () => {
        expect(stackName(stages.dev, 'Customers')).toBe('Storefront-dev-Customers');
        expect(stackName(stages.prod, 'Database')).toBe('Storefront-prod-Database');
        expect(stackName(stages.prod, 'Orders')).toBe('Storefront-prod-Orders');
    });
});

describe('sharedStackName', () => {
    it('builds Storefront-<Stack>, with no stage in it', () => {
        expect(sharedStackName('Secrets')).toBe('Storefront-Secrets');
        expect(sharedStackName('ApiGatewayAccount')).toBe('Storefront-ApiGatewayAccount');
    });
});

describe('launchDarklySdkKeySecretName', () => {
    it('builds storefront-<stage>-secrets-launchdarkly-sdk-key', () => {
        expect(launchDarklySdkKeySecretName('dev')).toBe('storefront-dev-secrets-launchdarkly-sdk-key');
        expect(launchDarklySdkKeySecretName('prod')).toBe('storefront-prod-secrets-launchdarkly-sdk-key');
    });
});

describe('eventBusName', () => {
    it('builds storefront-<stage>-platform-bus, a different name in every stage', () => {
        expect(eventBusName(stages.dev)).toBe('storefront-dev-platform-bus');
        expect(eventBusName(stages.prod)).toBe('storefront-prod-platform-bus');
    });
});

describe('databaseStackName', () => {
    it('points every stage at the Database stack of prod', () => {
        expect(databaseStackName(stages.prod)).toBe('Storefront-prod-Database');
        expect(databaseStackName(stages.dev)).toBe('Storefront-prod-Database');
    });
});

describe('ssmParameterName', () => {
    it('builds /storefront/<stage>/<service>/<name> with the service in lowercase', () => {
        expect(ssmParameterName(stages.dev, 'Platform', 'event-bus-name')).toBe('/storefront/dev/platform/event-bus-name');
        expect(ssmParameterName(stages.prod, 'Customers', 'base-url')).toBe('/storefront/prod/customers/base-url');
    });

    it('names the event bus and API key id parameters of the platform stack', () => {
        expect(eventBusNameParameterName(stages.dev)).toBe('/storefront/dev/platform/event-bus-name');
        expect(alarmTopicArnParameterName(stages.prod)).toBe('/storefront/prod/platform/alarm-topic-arn');
        expect(apiKeyIdParameterName(stages.prod, 'admin')).toBe('/storefront/prod/platform/admin-api-key-id');
    });
});

describe('the copy of a ticket', () => {
    const copy = getStageConfig('dev', 'bep123');

    it('has the ticket after the stage in every fixed name', () => {
        expect(stackName(copy, 'Orders')).toBe('Storefront-dev-bep123-Orders');
        expect(eventBusName(copy)).toBe('storefront-dev-bep123-platform-bus');
        expect(ssmParameterName(copy, 'Orders', 'base-url')).toBe('/storefront/dev/bep123/orders/base-url');
        expect(apiKeyIdParameterName(copy, 'tests')).toBe('/storefront/dev/bep123/platform/tests-api-key-id');
    });

    it('uses the Database stack of prod, as dev does', () => {
        expect(databaseStackName(copy)).toBe('Storefront-prod-Database');
    });
});
