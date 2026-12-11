import { afterEach, describe, expect, it, vi } from 'vitest';
import { stages } from '../lib/config/stages';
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

describe('with JIRA_TICKET set', () => {
    afterEach(() => void vi.unstubAllEnvs());

    it('puts the ticket after the stage in every fixed name of dev', () => {
        vi.stubEnv('JIRA_TICKET', 'BEP-123');
        expect(stackName(stages.dev, 'Orders')).toBe('Storefront-dev-BEP-123-Orders');
        expect(eventBusName(stages.dev)).toBe('storefront-dev-BEP-123-platform-bus');
        // Still under /storefront/dev/, where the CI role may read.
        expect(ssmParameterName(stages.dev, 'Orders', 'base-url')).toBe('/storefront/dev/BEP-123/orders/base-url');
        expect(databaseStackName(stages.dev)).toBe('Storefront-prod-Database');
    });

    it('changes nothing in prod', () => {
        vi.stubEnv('JIRA_TICKET', 'BEP-123');
        expect(stackName(stages.prod, 'Orders')).toBe('Storefront-prod-Orders');
        expect(ssmParameterName(stages.prod, 'Orders', 'base-url')).toBe('/storefront/prod/orders/base-url');
    });
});
