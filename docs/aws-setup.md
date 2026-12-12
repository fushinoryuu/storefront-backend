# AWS setup

How the AWS account is set up for this project, and how to repeat it. Account ids, the access portal URL, email addresses and budget amounts are not written here. Keep them out of the repo.

## Account and region

- The project runs in its own AWS account, a member account of an AWS Organization. The management account holds only Organizations, IAM Identity Center and billing. No stack is deployed there.
- Both stages (`dev` and `prod`) live in the member account, in one region: `us-west-2` (Oregon). See [decision 0002](decisions/0002-stack-boundaries-and-stages.md).
- The root user of each account is for setup and billing only, with MFA on. Do not create access keys for it, and do not use it for deployments.

## Local credentials

Local work uses short-lived credentials from IAM Identity Center (SSO). There are no long-lived access keys.

1. In IAM Identity Center, create a user for yourself and assign it to the member account with a permission set. `AdministratorAccess` is needed for the bootstrap, because it creates IAM roles. Keep the session duration short.
2. Install the AWS CLI v2, then create the profile. It asks for the access portal URL (shown on the Identity Center dashboard) and the SSO region:

```
aws configure sso --profile storefront
```

3. Choose the member account when the CLI lists the accounts, set the default region to `us-west-2`, and name the profile `storefront`.
4. Log in whenever the session expires, then check which account you are in:

```
aws sso login --profile storefront
aws sts get-caller-identity --profile storefront
```

The result must show the member account. Pass `--profile storefront` to every `aws` and `cdk` command, or set `AWS_PROFILE=storefront` for the shell.

## CDK bootstrap

Bootstrap creates the `CDKToolkit` stack that `cdk deploy` needs. It is done once for the account and region:

```
npx cdk bootstrap --profile storefront
```

The command uses the account from the profile, so nothing in it has to be copied from a console. It needs no stage, because `dev` and `prod` share the account and region.

To check, open CloudFormation in `us-west-2` in the member account and look for the `CDKToolkit` stack. Running the command again prints "bootstrapped (no changes)".

## API Gateway logging role

API Gateway writes access logs with one IAM role for the whole account and region, and this account has none. The `Storefront-ApiGatewayAccount` stack creates the role and sets it as the account setting. It belongs to no stage, because `dev` and `prod` share the setting (decision 0002). Deploy it once, before the first API: an API with access logs does not deploy without the role. It costs nothing.

Before the first deploy, check that no role is set, so the stack does not replace one that something else relies on. The output must have no `cloudwatchRoleArn`. If it has one, stop and find out what uses it:

```
aws apigateway get-account --region us-west-2 --profile storefront
```

Then deploy, and run the same command again. `cloudwatchRoleArn` is now the role of the stack:

```
npm run deploy:api-gateway-account
aws apigateway get-account --region us-west-2 --profile storefront
```

The stack has CloudFormation termination protection on, because every API of the account depends on it, so `npm run destroy:api-gateway-account` fails until you turn it off:

```
aws cloudformation update-termination-protection --no-enable-termination-protection --stack-name Storefront-ApiGatewayAccount --region us-west-2 --profile storefront
npm run destroy:api-gateway-account
```

Destroying the stack deletes the role. Deploy the stack again before the next API. It turns termination protection back on.

## LaunchDarkly SDK keys

The `Storefront-Secrets` stack creates one empty secret for the SDK key of each LaunchDarkly environment (decision 0011). It belongs to no stage, so it is deployed once, without one, and a test run never destroys it. Deploy it, then put each key in. The `cdk` commands select the stack by its id in the app, `Secrets`, and not by its CloudFormation name `Storefront-Secrets`, which gives "No stacks match". `npx cdk ls` shows both, as `Secrets (Storefront-Secrets)`. In PowerShell, so that the key is typed hidden and stays out of the shell history:

```
npx cdk deploy --profile storefront Secrets
$key = Read-Host "dev SDK key" -MaskInput
aws secretsmanager put-secret-value --region us-west-2 --profile storefront --secret-id storefront-dev-secrets-launchdarkly-sdk-key --secret-string $key
```

Then repeat the last two commands with `prod` in the two places. Use the **SDK key** of the environment (LaunchDarkly: the gear icon, **Projects**, the project, **Environments**), not the mobile key or the client-side ID. To remove both secrets, run `npx cdk destroy --profile storefront Secrets`. Secrets Manager keeps a deleted secret for a recovery window and does not bill it meanwhile.

## API keys

The platform stack of a stage owns three API Gateway keys, `tests`, `services` and `admin` (decision 0005), and publishes only their ids to SSM. After each deploy of the stack, write the values to a local file that git ignores:

```
npm run get-api-keys -- --stage dev
```

The command reads the ids from `/storefront/<stage>/platform/<kind>-api-key-id` and the values from API Gateway, and writes `.api-keys/<stage>.json`, readable only by you. It prints the kinds and the path, never a value. The `dev` stack is destroyed often, and a deploy after that makes new keys, so run the command again.

## CI access

The `Storefront-CiAccess` stack lets GitHub Actions into the account with no stored key: the identity provider of GitHub (an account can hold one) and the role `storefront-ci-deploy`. It belongs to no stage and costs nothing. Deploy it once:

```sh
npm run deploy:ci-access
```

It prints the ARN of the role. Save it as the repository secret `AWS_CI_ROLE_ARN` (GitHub: **Settings**, **Secrets and variables**, **Actions**). It is not a key. It is a secret so that the account number stays out of the logs of a public repository.

- **Who can use the role:** a job of this repository that names the GitHub environment `dev`. A pull request from a fork gets no token. Anyone who can push a branch here can run such a job.
- **What the role can do:** deploy and destroy through the deploy and file publishing roles of the CDK bootstrap, and read the SSM parameters and API keys of `dev`.
- **What that amounts to:** the role is an administrator in effect. CloudFormation deploys with the execution role of the bootstrap, which has `AdministratorAccess`, so a job that holds the role can deploy anything, in `prod` too. Do not run code you do not trust in such a job.

Two workflows use it. They deploy and destroy with the `cdk-deploy` and `cdk-destroy` actions of [`fushinoryuu/gha-workflows`](https://github.com/fushinoryuu/gha-workflows).

- `End to end` (`.github/workflows/e2e.yaml`) runs on every pull request to `main`, except from a fork or a Dependabot branch. It deploys a copy of `Platform` and `Orders` of `dev` that belongs to the pull request, and runs the end-to-end tests against it. It destroys the copy only when the deploy fails or is cancelled, so after a deploy that worked it stays up, also when a test fails.
- `Cleanup up e2e testing stacks` (`.github/workflows/e2e-cleanup.yaml`) runs when a pull request to `main` is closed, merged or not, except from a fork or a Dependabot branch. It destroys the copy of that pull request and nothing else.

The copy is named after the ticket in the branch name: a branch `BEP-123-add-address-api` deploys `Storefront-dev-BEP-123-Platform` and `Storefront-dev-BEP-123-Orders`. The `get-jira-ticket` action of the same repository as the other two puts the key in `JIRA_TICKET`, and the names follow it ([conventions.md](conventions.md)). On a branch with no ticket key the action fails, before anything is deployed or destroyed. The runs of one branch, and its cleanup, wait for each other, and other branches run at the same time. Two pull requests with the same ticket share one copy, so do not have both open.

A stack that stays up can cost money while idle ([cost.md](cost.md)). Nothing but the cleanup destroys a copy, so after a cleanup that failed, destroy it by hand:

```
JIRA_TICKET=BEP-123 npm run destroy:orders -- -c stage=dev
JIRA_TICKET=BEP-123 npm run destroy:platform -- -c stage=dev
```

## Alarms

The CloudWatch alarms are off by default, in every stage, `prod` included, because they cost money by the month ([cost.md](cost.md)). The `ENABLE_ALARMS` environment variable turns them on. It is read when the stack is built:

```
ENABLE_ALARMS=true npm run deploy:orders -- -c stage=prod
```

- `true` creates the alarms. `false`, empty or not set creates none. Any other value stops the build with a one-line message.
- **A later deploy without the variable removes them.** Have it on every deploy of a stage that should keep its alarms. A workflow that deploys such a stage (Phase 6) has to set it too.
- A line `ENABLE_ALARMS=true` in the `.env` file at the repo root applies to every stage. A value set for one command wins over the file, so `ENABLE_ALARMS=false` in front leaves them out.
- A deployed stack keeps its alarms, or goes without, until it is deployed again.
- The `End to end` workflow does not set it, so the copy of a pull request has no alarms.
- The alarm topic of `Platform` and its subscriptions are there either way. With the alarms off, nothing sends an email when a stage breaks.

## Alarm emails

The alarm topic of the platform stack emails the addresses in the `ALARM_RECIPIENTS` environment variable, a comma-separated list. It is read when the stack is built, so no address is in the repo. Each address gets a confirmation email from AWS, and has to follow its link before it receives anything. An alarm sends an email only when the stack that has it was deployed with the alarms on (above).

Put the variable in a `.env` file at the repo root, which git ignores and the CDK app loads:

```
ALARM_RECIPIENTS=you@example.com
```

Or set it for one command, which wins over the file:

```
ALARM_RECIPIENTS=you@example.com npx cdk deploy --profile storefront -c stage=prod Platform
```

- A `.env` file applies to every stage. The stacks of `dev` are destroyed often, so a `dev` deploy with an address sends a new confirmation email after each destroy. Deploy `dev` without the variable unless you are checking the subscription (with `ALARM_RECIPIENTS=` on the command line, an empty value wins over the file).
- Have the variable on every deploy of a stage that has recipients. A deploy without it removes the subscription. When deploys move to a workflow (Phase 6), set it there once, as a repository variable, and it is always present. No file is needed there.
- A value that is not an email address stops the build with a one-line message that does not repeat the value.

## Availability in `us-west-2`

Checked on 2026-11-06 with the `storefront` profile.

- **EventBridge Pipes.** `aws pipes list-pipes --region us-west-2 --profile storefront` answered with an empty list and no error, so the service is available. The AWS General Reference also lists a Pipes endpoint for the region.
- **Aurora Serverless v2 scale to zero.** Every Aurora PostgreSQL engine version in the region, from 13.23 to 18.6, reports a minimum capacity of 0 ACUs (and a maximum of 256 or 384). To repeat the check:

```
aws rds describe-db-engine-versions --engine aurora-postgresql --region us-west-2 --profile storefront --query 'DBEngineVersions[?ServerlessV2FeaturesSupport.MinCapacity==`0`].{version:EngineVersion,min:ServerlessV2FeaturesSupport.MinCapacity,max:ServerlessV2FeaturesSupport.MaxCapacity}' --output table
```

Scale to zero therefore does not limit which engine version the database stack can use. The RDS Data API also has to support the version (see the [ROADMAP](ROADMAP.md) facts).

## Budget

An AWS Budget guards the spend before anything is deployed:

- A monthly cost budget in the management account, filtered to the member account, so it counts only this project.
- Email alerts at low thresholds, on actual and forecast spend. The limit and the addresses are the owner's choice and are not recorded here.
- Billing data lags by up to about a day, so the alert is a safety net, not a plan. [cost.md](cost.md) explains what the project costs and where.
- Tuning the thresholds after real usage is part of the Phase 6 cost review.

## What is not set up yet

- The `Customers`, `Shipping` and `Database` stacks, which are not built yet. In `prod`, `Platform` and `Orders` are deployed.
