# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem. Report it privately through GitHub's
**Security > Report a vulnerability** form on this repository (private vulnerability reporting).
Include the version or commit, the steps to reproduce, and the impact you expect.

You should get an acknowledgement within 7 days. We will agree a disclosure date with you; the default is 90 days
after the report or when a fix is released, whichever comes first. Reporters are credited unless they ask not to be.

## Supported versions

ChartLane is at 0.x: only the latest release receives security fixes.

## Defaults you must change

ChartLane ships no working default password or secret. Before exposing a server:

- `CHARTLANE_SECRET` must be set to a random value of at least 32 characters (the Helm chart refuses to render
  without it).
- `CHARTLANE_ADMIN_PASSWORD` has no default; the first administrator is created from it on first start. Choose a strong
  password and remove the variable after the first start if your deployment allows it.
- The Helm chart's `CHARTLANE_ADMIN_USER` defaults to `admin`; change it if you prefer a less predictable name.
- `CHARTLANE_DEV=1` relaxes checks for local development. Never set it on a server reachable by others.
- `docker/trino/docker-compose.yml` is a local test stack for the database parity tests. Its PostgreSQL user and
  password (`chartlane` / `chartlane`) are for that throwaway stack only; never reuse it in production.
- The test suites use obviously fake secrets (for example `e2e-secret-...`); they are not credentials for anything.
