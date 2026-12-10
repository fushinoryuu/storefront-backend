#!/usr/bin/env bash
# Writes the ticket of the branch in BRANCH to the outputs of the step: `BEP-123-some-change` gives `ticket=bep123`.
# The stacks of a pull request are named after it, so a branch without a key fails here, before anything is deployed.
set -euo pipefail

if [[ ! "$BRANCH" =~ ^BEP-([0-9]+)(-|$) ]]; then
    echo "::error::The branch $BRANCH does not start with a ticket key, as in BEP-123-add-address-api. The stacks of a pull request are named after its ticket, so there are none to deploy or destroy (docs/conventions.md)."
    exit 1
fi

echo "ticket=bep${BASH_REMATCH[1]}" >> "$GITHUB_OUTPUT"
