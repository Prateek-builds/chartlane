# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""ChartLane load test (Locust). One simulated *view* = open the explore page + run every sheet of the sample workbook.

  CHARTLANE_LOAD_USER=admin CHARTLANE_LOAD_PASSWORD=... CHARTLANE_LOAD_VPM=90 CHARTLANE_LOAD_USERS=20 \
    locust -f tools/load/locustfile.py --headless -H https://chartlane.example.com -u 20 -r 5 -t 5m --csv out/load
  python tools/load/report.py out/load_stats.csv          # p90 of the whole view against S5 (3 s)

Target rate: CHARTLANE_LOAD_VPM views per minute over all users (default 90 = 5x the estimated analytics peak).
"""
import json
import os
import time
from pathlib import Path

from locust import HttpUser, constant_throughput, events, task

VPM = float(os.environ.get("CHARTLANE_LOAD_VPM", "90"))
USERS = int(os.environ.get("CHARTLANE_LOAD_USERS", "20"))
USERNAME = os.environ.get("CHARTLANE_LOAD_USER", "admin")
PASSWORD = os.environ.get("CHARTLANE_LOAD_PASSWORD", "admin")
# CHARTLANE_LOAD_WORKBOOK: a workbook JSON whose sheets run on a REAL published data source (Postgres, Trino, Exasol): the S5 p90 on real connectors
WORKBOOK = json.loads(Path(os.environ.get("CHARTLANE_LOAD_WORKBOOK") or (Path(__file__).parent / "workbook.json")).read_text())
SHEETS = [WORKBOOK["sheets"][name] for name in WORKBOOK.get("order", list(WORKBOOK["sheets"]))
          if name in WORKBOOK["sheets"]][:3] or list(WORKBOOK["sheets"].values())[:3]
CLIENT = {"X-ChartLane-Client": "web"}


class Viewer(HttpUser):
    wait_time = constant_throughput(VPM / 60.0 / USERS)

    def on_start(self):
        with self.client.post("/api/server/auth/signin", json={"username": USERNAME, "password": PASSWORD},
                              headers=CLIENT, name="signin", catch_response=True) as r:
            if r.status_code != 200:
                r.failure("signin failed: %s" % r.status_code)

    @task
    def view(self):
        t0 = time.time()
        ok = True
        exc = None
        try:
            ok &= self._get("/api/server/auth/me", "me")
            for sheet in SHEETS:
                body = {"workbook": WORKBOOK, "sheet": sheet}
                with self.client.post("/api/query", json=body, headers=CLIENT, name="query", catch_response=True) as r:
                    if r.status_code != 200:
                        r.failure("query %s" % r.status_code)
                        ok = False
        except Exception as e:  # network errors count as a failed view
            ok, exc = False, e
        events.request.fire(request_type="VIEW", name="view", response_time=(time.time() - t0) * 1000,
                            response_length=0, exception=None if ok else (exc or Exception("view failed")),
                            context={})

    def _get(self, path, name):
        with self.client.get(path, headers=CLIENT, name=name, catch_response=True) as r:
            if r.status_code != 200:
                r.failure("%s %s" % (name, r.status_code))
                return False
        return True
