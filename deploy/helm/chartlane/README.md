# ChartLane Helm chart

Install: `helm install chartlane deploy/helm/chartlane -f my-values.yaml --wait=hookOnly`. Set at least `secret.*` (admin user and password, session secret) and the database URL in your values file; see `values.yaml`.

## Zero-downtime upgrades
- Order on `helm upgrade`: the **migrate Job** (pre-upgrade hook, weight -5; Secret and ConfigMap hooks at -10 run first) finishes before any Deployment changes, so new pods never see an old schema.
- **api and web** roll with `maxUnavailable: 0, maxSurge: 1`: a new pod must be Ready before an old one is stopped. Old pods keep serving for 5 s (`preStop: sleep 5`) while their endpoint leaves the Service (web then runs `nginx -s quit`); grace periods 60 s (api) and 30 s (web).
- **web does not restart on ConfigMap changes** (no checksum annotation: its nginx file is static and the api host is derived from the release name). api and worker do restart on ConfigMap changes (they read it as environment).
- **worker** rolls the same way; `worker.terminationGracePeriodSeconds` (default 300 s) must be at least the longest job so a running export or extract refresh can finish after SIGTERM (the worker finishes its current job before exiting: M8's behaviour, see `chartlane/jobs/worker.py`).
- Verified with `deploy/helm/check_render.py` (render checks). A request loop during `helm upgrade` on a real cluster is the acceptance test: 0 failed requests.

## First start

On the first start, set `CHARTLANE_ADMIN_USER` and `CHARTLANE_ADMIN_PASSWORD` to create the server administrator, or enable LDAP with `CHARTLANE_AUTH=ldap,local` and `CHARTLANE_LDAP_URI`. If no administrator exists and neither option is configured, ChartLane fails to start. Once an administrator exists, later starts may omit the admin password variables.
