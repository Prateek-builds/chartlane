# ChartLane Desktop

ChartLane Desktop packages three components:

- the Electron 33 shell, compiled from `desktop/src` to `desktop/dist`;
- the local Python sidecar, built by PyInstaller as the onedir application
  `chartlane-backend`;
- the web UI, built from `frontend` into `frontend/dist`.

During packaging, `desktop/backend-bin` is copied to the application's
`resources/backend` directory and `frontend/dist` is copied to
`resources/web`. Installers are written to `desktop/release`.

## Run in development

Development requires Node.js and npm, Python 3.9 or newer, and the backend's
Python dependencies. The Python interpreter selected by
`CHARTLANE_BACKEND_PYTHON` must be able to import the ChartLane backend and all of its
runtime dependencies.

From the repository root on macOS or Linux, one way to prepare a development
environment is:

