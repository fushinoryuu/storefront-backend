import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, it } from 'vitest';
import { githubDevSubject } from '../lib/config/github';
import { CiAccessStack } from '../lib/stacks/ci-access-stack';

describe('CiAccessStack', () => {
    let template: Template;

    beforeAll(() => {
        template = Template.fromStack(new CiAccessStack(new App()));
    });

    const statements = () => Object.values(template.findResources('AWS::IAM::Policy')).flatMap((policy) => (policy['Properties'] as { PolicyDocument: { Statement: Record<string, unknown>[] } }).PolicyDocument.Statement);
    const statement = (action: string) => statements().find((each) => each['Action'] === action);

    it('has one provider for GitHub, for tokens that are meant for AWS', () => {
        template.resourceCountIs('AWS::IAM::OIDCProvider', 1);
        template.hasResourceProperties('AWS::IAM::OIDCProvider', { Url: 'https://token.actions.githubusercontent.com', ClientIdList: ['sts.amazonaws.com'] });
    });

    it('lets only a job of the environment dev of this repository assume the role, with no wildcard', () => {
        expect(githubDevSubject).toMatch(/^repo:fushinoryuu@\d+\/storefront-backend@\d+:environment:dev$/);
        template.hasResourceProperties('AWS::IAM::Role', {
            RoleName: 'storefront-ci-deploy',
            AssumeRolePolicyDocument: {
                Statement: [
                    Match.objectLike({
                        Action: 'sts:AssumeRoleWithWebIdentity',
                        Condition: { StringEquals: { 'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com', 'token.actions.githubusercontent.com:sub': githubDevSubject } }
                    })
                ]
            }
        });
    });

    it('allows exactly these four things, and has no managed policy', () => {
        expect(statements().map((each) => each['Action'])).toEqual(['sts:AssumeRole', 'ssm:GetParameter', 'apigateway:GET', 'cloudformation:DescribeStacks']);
        template.hasResourceProperties('AWS::IAM::Role', { ManagedPolicyArns: Match.absent() });
    });

    it('assumes only the deploy and file publishing roles of the CDK bootstrap', () => {
        const resources = JSON.stringify(statement('sts:AssumeRole')?.['Resource']);
        expect(resources).toContain('role/cdk-hnb659fds-deploy-role-');
        expect(resources).toContain('role/cdk-hnb659fds-file-publishing-role-');
        expect(resources).not.toContain('*');
    });

    it('reads parameters, keys and stacks of dev only', () => {
        expect(JSON.stringify(statement('ssm:GetParameter')?.['Resource'])).toContain(':parameter/storefront/dev/*');
        expect(statement('apigateway:GET')?.['Condition']).toEqual({ StringEquals: { 'aws:ResourceTag/stage': 'dev' } });
        expect(JSON.stringify(statement('cloudformation:DescribeStacks')?.['Resource'])).toContain(':stack/Storefront-dev-*/*');
    });
});
