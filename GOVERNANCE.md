# Governance

## Roles

- **Maintainer**: Prateek Bhargava, the project's creator. The maintainer sets direction, reviews and merges pull
  requests, cuts releases and is responsible for the project's security process.
- **Contributors**: anyone who opens an issue, a Discussion or a pull request.
- **Committers** (none yet): regular contributors may be invited to review and merge. Invitations and removals are
  recorded in this file.

## How decisions are made

- Day-to-day changes are decided in the pull request: a change is merged when the checks pass, the DCO check passes,
  and the maintainer (or a committer) approves it.
- Larger changes (new connectors, file format changes, anything that breaks compatibility) start as an issue or a
  Discussion so others can comment before code is written. The maintainer makes the final call and writes down the
  reason in the issue.
- The project prefers lazy consensus: if nobody objects within a reasonable time, the proposal goes ahead.

## Releases

Releases are tagged `vMAJOR.MINOR.PATCH` and built by the release workflow, which attaches build provenance
attestations. Only the maintainer publishes releases.

## Changes to this document

Changes to governance are made by pull request and approved by the maintainer.
