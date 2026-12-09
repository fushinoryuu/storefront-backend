import { CfnOutput, DefaultStackSynthesizer, Stack } from 'aws-cdk-lib';
import { OidcProviderNative, PolicyStatement, Role, WebIdentityPrincipal } from 'aws-cdk-lib/aws-iam';
import type { Construct } from 'constructs';
import { applyStandardTags } from '../aspects/standard-tags';
import { githubDevSubject } from '../config/github';
import { projectOwner, projectStackPrefix, stages } from '../config/stages';
import { sharedStackName } from '../naming';

export const githubIssuer = 'token.actions.githubusercontent.com';
export const ciRoleName = `${projectStackPrefix.toLowerCase()}-ci-deploy`;

/**
 * How GitHub Actions gets into the account, with no stored key: the identity provider of GitHub, and the one role that a job of the environment `dev` can assume.
 * The account can hold one provider for GitHub, and every stage uses the role, so the stack belongs to no stage (decision 0002). The owner deploys it by hand (docs/aws-setup.md).
 *
 * The role hands deploys to two roles of the CDK bootstrap, and reads what the end-to-end tests of `dev` need.
 * It is still an administrator in effect: CloudFormation deploys with the execution role of the bootstrap, which has `AdministratorAccess`.
 */
export class CiAccessStack extends Stack {
    readonly role: Role;

    constructor(scope: Construct) {
        super(scope, 'CiAccess', { stackName: sharedStackName('CiAccess') });
        applyStandardTags(this, { name: 'shared', owner: projectOwner }, 'CiAccess');

        const provider = new OidcProviderNative(this, 'GitHub', { url: `https://${githubIssuer}`, clientIds: ['sts.amazonaws.com'] });
        this.role = new Role(this, 'Role', {
            roleName: ciRoleName,
            description: 'Assumed by the GitHub Actions jobs that deploy, test and destroy the stacks of dev.',
            assumedBy: new WebIdentityPrincipal(provider.oidcProviderArn, { StringEquals: { [`${githubIssuer}:aud`]: 'sts.amazonaws.com', [`${githubIssuer}:sub`]: githubDevSubject } })
        });

        const { dev } = stages;
        const bootstrapRole = (kind: 'deploy' | 'file-publishing') => this.formatArn({ service: 'iam', region: '', resource: 'role', resourceName: `cdk-${DefaultStackSynthesizer.DEFAULT_QUALIFIER}-${kind}-role-${this.account}-${this.region}` });
        // `cdk deploy` and `cdk destroy`. The app has no lookup and no container image, so those two roles of the bootstrap are left out.
        this.role.addToPolicy(new PolicyStatement({ actions: ['sts:AssumeRole'], resources: [bootstrapRole('deploy'), bootstrapRole('file-publishing')] }));
        // `get-api-keys` and the tests: the base URLs and key ids of dev, and the values of the keys that are tagged as dev.
        this.role.addToPolicy(new PolicyStatement({ actions: ['ssm:GetParameter'], resources: [this.formatArn({ service: 'ssm', resource: 'parameter', resourceName: `${dev.stackPrefix.toLowerCase()}/${dev.name}/*` })] }));
        this.role.addToPolicy(
            new PolicyStatement({
                actions: ['apigateway:GET'],
                resources: [this.formatArn({ service: 'apigateway', account: '', resource: '', resourceName: 'apikeys/*' })],
                conditions: { StringEquals: { 'aws:ResourceTag/stage': dev.name } }
            })
        );
        // The nightly cleanup reads when the stacks of dev last changed.
        this.role.addToPolicy(new PolicyStatement({ actions: ['cloudformation:DescribeStacks'], resources: [this.formatArn({ service: 'cloudformation', resource: 'stack', resourceName: `${dev.stackPrefix}-${dev.name}-*/*` })] }));

        new CfnOutput(this, 'RoleArn', { value: this.role.roleArn, description: 'Save this as the GitHub Actions secret AWS_CI_ROLE_ARN.' });
    }
}
