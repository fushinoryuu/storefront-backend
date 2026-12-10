/**
 * The subject that GitHub puts in the token of a job that names the environment `dev` of this repository. The numbers are the ids of the owner and of the repository,
 * so another repository that takes the name later has another subject. `gh api repos/{owner}/{repo}/actions/oidc/customization/sub` prints the first part.
 */
export const githubDevSubject = 'repo:fushinoryuu@9158516/storefront-backend@1435055015:environment:dev';
