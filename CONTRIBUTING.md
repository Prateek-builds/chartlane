# Contributing to ChartLane

Thank you for helping. This file explains how changes get in.

## Before you start

- For anything larger than a small fix, open an issue or a Discussion first so we can agree on the approach.
- Issues labelled `good first issue` are a good place to start.
- Be kind; see [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Making a change

1. Fork the repository and create a branch.
2. Write or update a test that shows the change (a failing test first for bug fixes).
3. Keep the change small and focused; one topic per pull request.
4. Run the checks locally:
   ```bash
   cd backend && .venv/bin/pytest -q
   cd frontend && npx vitest run && npx tsc --noEmit -p .
   ```
5. Open a pull request and fill in the template.

Code style: follow the surrounding code. New source files start with the two-line licence header used everywhere else
(`SPDX-License-Identifier: Apache-2.0` and a copyright line naming you or the project).

Never add third-party data, fonts, images or sounds without a licence that allows redistribution, and never add
material you are not free to share (for example data, workbooks or screenshots belonging to someone else).

## Developer Certificate of Origin (DCO)

ChartLane uses the [Developer Certificate of Origin 1.1](https://developercertificate.org/) instead of a contributor
licence agreement. By signing off a commit you certify that you wrote it, or otherwise have the right to submit it
under the project's licence (Apache License 2.0).

Sign off every commit by adding a line to the commit message:

```
Signed-off-by: Your Name <your.email@example.com>
```

`git commit -s` adds it for you. The name must be your real name or a consistent public identity, and the email must
reach you. A pull request with an unsigned commit fails the DCO check; fix it with `git rebase --signoff main` and
push again.

## Licence of contributions

Contributions are licensed under the Apache License 2.0, as stated in section 5 of the licence. You keep the copyright
of your contribution.
