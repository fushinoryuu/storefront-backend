/** The environment variable that turns the CloudWatch alarms on. They cost money by the month, so a build has none unless it is `true` (docs/cost.md). */
export const enableAlarmsVariable = 'ENABLE_ALARMS';

export class InvalidEnableAlarmsError extends Error {}

/** `true` turns the alarms on, and `false`, empty or not set leaves them off. Anything else is an error, so a typo does not remove the alarms of a deployed stage without a word. */
export function parseEnableAlarms(value: string | undefined): boolean {
    if (value === 'true') return true;
    if (value === undefined || value === '' || value === 'false') return false;
    throw new InvalidEnableAlarmsError(`${enableAlarmsVariable} must be true or false, or empty. Only true creates the alarms.`);
}
