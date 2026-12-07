# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Read Locust's `--csv` stats file and judge the p90 of the whole view against S5 (3000 ms).

  python tools/load/report.py out/load_stats.csv [--limit-ms 3000]
Exit 0 when p90(view) is under the limit and there are no failures, 1 otherwise.
"""
import argparse
import csv
import sys


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("stats")
    ap.add_argument("--limit-ms", type=float, default=3000.0)
    a = ap.parse_args(argv)
    rows = {r["Name"]: r for r in csv.DictReader(open(a.stats))}
    print("%-10s %8s %6s %8s %8s %8s %8s" % ("name", "requests", "fail", "p50", "p90", "p99", "max"))
    for name, r in rows.items():
        print("%-10s %8s %6s %8s %8s %8s %8s" % (name[:10], r["Request Count"], r["Failure Count"], r["50%"], r["90%"], r["99%"], r["Max Response Time"]))
    view = rows.get("view")
    if not view:
        print("no 'view' row found", file=sys.stderr)
        return 1
    p90 = float(view["90%"])
    fails = int(view["Failure Count"])
    verdict = "PASS" if p90 < a.limit_ms and fails == 0 else "FAIL"
    print("S5: view p90 = %.0f ms (limit %.0f ms), failures %d -> %s" % (p90, a.limit_ms, fails, verdict))
    return 0 if verdict == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
