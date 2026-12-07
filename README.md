# ChartLane

ChartLane is a free, self-hosted analytics and dashboard platform for teams that run on their own servers. It covers
the whole loop: connect to a database or upload a file, build charts by dragging fields onto shelves, combine them into
dashboards, and publish them to a web server with projects, permissions, schedules and subscriptions. A desktop app
runs the same authoring experience on one machine.

ChartLane can also import Tableau workbooks (`.twb`, `.twbx`) and data sources (`.tds`, `.tdsx`), report what it
could and could not convert, and download a workbook again in Tableau's format. That makes it a practical alternative
for teams moving off Tableau.
ChartLane is not affiliated with Tableau or Salesforce; "Tableau" is their trademark, used here only to name the file format.

Status: early (0.1). Expect rough edges; see [ROADMAP.md](ROADMAP.md).

## What is in this repository

| Folder | What it is |
|---|---|
| `backend/` | Python 3.9+ server: FastAPI, DuckDB, sqlglot. Calculation language, query compiler with dialects for DuckDB, PostgreSQL, MySQL, Trino and Exasol, the Tableau importer and exporter, the web server (projects, permissions, SSO, schedules), and the migration tool. Package `chartlane`. |
| `frontend/` | React and TypeScript web app (authoring, dashboards, server pages), built with Vite. |
| `desktop/` | Electron shell for ChartLane Desktop. |
| `deploy/` | Dockerfiles and a Helm chart. |
| `demo/` | A synthetic data generator and synthetic Tableau files used by the tests. |
| `contracts/` | The workbook JSON format and the API contract. |
| `docs/` | Design notes. |

## Quick start (synthetic demo data, a few minutes)

You need Python 3.9 or newer and Node.js 20 or newer.

```bash
# backend (terminal 1)
cd backend
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]"
CHARTLANE_DEV=1 CHARTLANE_HOME=/tmp/chartlane-demo \
CHARTLANE_SECRET=change-me-change-me-change-me-0000 \
CHARTLANE_ADMIN_USER=admin CHARTLANE_ADMIN_PASSWORD='choose-a-password' \
.venv/bin/uvicorn chartlane.app:app --port 8751
```

```bash
# frontend (terminal 2)
cd frontend
npm ci
npm run dev        # http://localhost:8750, proxies /api to :8751
```

On first start the backend creates the administrator from `CHARTLANE_ADMIN_USER` / `CHARTLANE_ADMIN_PASSWORD` and a demo
data source from `demo/generate.py` (deterministic synthetic sales data). Choose your own password; there is no default.

Run the tests:

```bash
cd backend && .venv/bin/pytest -q
cd frontend && npx vitest run && npx tsc --noEmit -p .
```

Some importer tests use Tableau's own public test files. They are not stored here; fetch them with
`python3 tools/fetch_real_samples.py` (the tests skip cleanly without them).

Containers and Kubernetes: see `deploy/docker/README.md` and `deploy/helm/chartlane/README.md`.
The Tableau Hyper API is optional (`pip install ".[hyper]"`, or `--build-arg REQUIRE_HYPER=1` for images); it is not
part of the default install or images.

## How it was built

ChartLane was designed and directed by its maintainer, and most of the code was written with AI coding tools working
from written specifications, with every change checked by automated tests and by review. Contributions are welcome
under the same rules: tests first, small reviewable changes.

## Contributing, security and conduct

- [CONTRIBUTING.md](CONTRIBUTING.md): how to propose changes; every commit needs a DCO sign-off.
- [SECURITY.md](SECURITY.md): report vulnerabilities privately.
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) and [GOVERNANCE.md](GOVERNANCE.md).
- Questions and ideas: GitHub Discussions.

## Licence

Apache License 2.0; see [LICENSE](LICENSE) and [NOTICE](NOTICE). Third-party components are listed in
[THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES). The ChartLane name is covered by [TRADEMARKS.md](TRADEMARKS.md).
