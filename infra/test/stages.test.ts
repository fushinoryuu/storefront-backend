import { RemovalPolicy } from 'aws-cdk-lib';
import { describe, expect, it } from 'vitest';
import { InvalidTicketError, UnknownStageError, getStageConfig, serviceNames, stageNames, stages } from '../lib/config/stages';

describe('stage config', () => {
    it('defines every stage under its own name', () => {
        for (const name of stageNames) {
            expect(stages[name].name).toBe(name);
        }
    });

    it('destroys every dev stack after a run and leaves every prod stack up', () => {
        for (const service of serviceNames) {
            expect(stages.dev.stacks[service]).toBe(service === 'Database' ? 'external' : 'per-run');
            expect(stages.prod.stacks[service]).toBe('persistent');
        }
    });

    it('shares one Aurora cluster, owned by the stage that deploys the Database stack', () => {
        for (const name of stageNames) {
            const owner = stages[stages[name].databaseStage];
            expect(owner.stacks.Database).toBe('persistent');
            expect(owner.aurora).not.toBeNull();
            // A stage has its own capacity settings only if it owns the cluster.
            expect(stages[name].aurora === null).toBe(stages[name].stacks.Database === 'external');
        }
    });

    it.each(stageNames)('destroys what a stack made together with the stack in %s', (name) => {
        expect(stages[name].removalPolicy).toBe(RemovalPolicy.DESTROY);
    });

    it('keeps point-in-time recovery for the tables of prod and not for the short-lived tables of dev', () => {
        expect(stages.dev.pointInTimeRecovery).toBe(false);
        expect(stages.prod.pointInTimeRecovery).toBe(true);
    });

    it('keeps the carrier timings in order', () => {
        for (const name of stageNames) {
            const { pickedAfterSeconds, shippedAfterSeconds, deliveredAfterSeconds } = stages[name].carrierTimings;
            expect(pickedAfterSeconds).toBeGreaterThan(0);
            expect(shippedAfterSeconds).toBeGreaterThan(pickedAfterSeconds);
            expect(deliveredAfterSeconds).toBeGreaterThan(shippedAfterSeconds);
        }
    });

    it('sets the API limits of every caller type, the same in every stage, and never above the default throttle of the stage', () => {
        expect(stages.dev.api).toEqual(stages.prod.api);
        for (const name of stageNames) {
            const { defaultThrottle, usagePlans } = stages[name].api;
            expect(Object.keys(usagePlans).sort()).toEqual(['admin', 'services', 'tests']);
            for (const { rateLimit, burstLimit, quotaPerDay } of Object.values(usagePlans)) {
                expect(rateLimit).toBeGreaterThan(0);
                expect(burstLimit).toBeGreaterThanOrEqual(rateLimit);
                expect(quotaPerDay).toBeGreaterThan(0);
                expect(rateLimit).toBeLessThanOrEqual(defaultThrottle.rateLimit);
                expect(burstLimit).toBeLessThanOrEqual(defaultThrottle.burstLimit);
            }
            // The admin caller only starts a simulation, so it gets the least.
            expect(usagePlans.admin.quotaPerDay).toBeLessThan(usagePlans.tests.quotaPerDay);
            expect(usagePlans.tests.quotaPerDay).toBeLessThan(usagePlans.services.quotaPerDay);
        }
    });

    it('looks up a stage by name', () => {
        expect(getStageConfig('prod')).toBe(stages.prod);
    });

    it('rejects an unknown or missing stage', () => {
        expect(() => getStageConfig('staging')).toThrow(UnknownStageError);
        expect(() => getStageConfig('staging')).toThrow(/Unknown stage "staging".*dev, prod/);
        expect(() => getStageConfig(undefined)).toThrow(/Unknown stage "undefined"/);
    });

    it('gives a ticket a copy of dev, with the same settings', () => {
        expect(getStageConfig('dev', 'bep123')).toEqual({ ...stages.dev, ticket: 'bep123' });
        expect(stages.dev.ticket).toBeUndefined();
    });

    // An empty ticket must not mean "no ticket": a run that lost its ticket would then destroy `dev` itself.
    it.each(['', 'BEP-123', 'bep-123', 'bep', 'bep123x', 123, null])('rejects the ticket %j', (ticket) => {
        expect(() => getStageConfig('dev', ticket)).toThrow(InvalidTicketError);
        expect(() => getStageConfig('dev', ticket)).toThrow(/Unknown ticket/);
    });

    it('has no copy of prod for a ticket', () => {
        expect(() => getStageConfig('prod', 'bep123')).toThrow(InvalidTicketError);
        expect(() => getStageConfig('prod', 'bep123')).toThrow(/Only dev has a copy/);
    });
});
