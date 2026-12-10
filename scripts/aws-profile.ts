/**
 * A person works with the `storefront` profile (docs/aws-setup.md), unless the shell names another.
 * With keys in the environment, as in CI, no profile is set, because the AWS SDK would use the profile and ignore the keys.
 */
export function useDefaultProfile(env: NodeJS.ProcessEnv): void {
    if (!env['AWS_ACCESS_KEY_ID']) env['AWS_PROFILE'] ??= 'storefront';
}
