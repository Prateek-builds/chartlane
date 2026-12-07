# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""Offline sanity check of `helm template` output (no cluster needed).

  helm template t deploy/helm/chartlane --set secrets.CHARTLANE_DB_URL=x --set secrets.CHARTLANE_SECRET=<32+ chars> | python deploy/helm/check_render.py
Checks: valid YAML, required fields per kind, Deployment selectors match pod labels, Services select existing pods,
referenced ConfigMaps / Secrets / PVCs / Services exist, containers are non-root, resources are set.
"""
import sys

import yaml


def main(text):
    docs = [d for d in yaml.safe_load_all(text) if d]
    by = {}
    for d in docs:
        assert d.get("apiVersion") and d.get("kind") and d["metadata"].get("name"), d
        by.setdefault(d["kind"], {})[d["metadata"]["name"]] = d
    errors = []

    def pods():
        for kind in ("Deployment", "Job"):
            for n, d in by.get(kind, {}).items():
                yield n, d["spec"]["template"]
        for n, d in by.get("CronJob", {}).items():
            yield n, d["spec"]["jobTemplate"]["spec"]["template"]

    for n, d in by.get("Deployment", {}).items():
        sel = d["spec"]["selector"]["matchLabels"]
        lab = d["spec"]["template"]["metadata"]["labels"]
        if any(lab.get(k) != v for k, v in sel.items()):
            errors.append("%s: selector does not match pod labels" % n)
    web = by.get("Deployment", {}).get([k for k in by.get("Deployment", {}) if k.endswith("-web")][0], None) if any(k.endswith("-web") for k in by.get("Deployment", {})) else None
    if web is not None:
        ru = web["spec"].get("strategy", {}).get("rollingUpdate", {})
        if str(ru.get("maxUnavailable")) != "0":
            errors.append("web: maxUnavailable must be 0 for zero-downtime upgrades")
        if "checksum/config" in (web["spec"]["template"]["metadata"].get("annotations") or {}):
            errors.append("web: must not restart on ConfigMap changes (checksum annotation)")
        if not any("preStop" in (c.get("lifecycle") or {}) for c in web["spec"]["template"]["spec"]["containers"]):
            errors.append("web: preStop hook missing")
    for n, d in by.get("Service", {}).items():
        sel = d["spec"].get("selector", {})
        if not any(all(t["metadata"]["labels"].get(k) == v for k, v in sel.items()) for _, t in pods()):
            errors.append("Service %s selects no pod template" % n)
    for n, t in pods():
        spec = t["spec"]
        vols = {v["name"]: v for v in spec.get("volumes", [])}
        for v in vols.values():
            if "persistentVolumeClaim" in v and v["persistentVolumeClaim"]["claimName"] not in by.get("PersistentVolumeClaim", {}):
                errors.append("%s: claim %s not rendered" % (n, v["persistentVolumeClaim"]["claimName"]))
        for c in spec["containers"]:
            for vm in c.get("volumeMounts", []):
                if vm["name"] not in vols:
                    errors.append("%s/%s: mount %s has no volume" % (n, c["name"], vm["name"]))
            for ef in c.get("envFrom", []):
                ref = ef.get("configMapRef") or ef.get("secretRef")
                kind = "ConfigMap" if "configMapRef" in ef else "Secret"
                if ref["name"] not in by.get(kind, {}):
                    errors.append("%s: %s %s not rendered" % (n, kind, ref["name"]))
            for e in c.get("env", []):
                ref = e.get("valueFrom", {}).get("secretKeyRef")
                if ref and by.get("Secret") and ref["name"] not in by["Secret"]:  # no Secret rendered = existingSecret, outside the chart
                    errors.append("%s: secret %s not rendered" % (n, ref["name"]))
                if ref and ref["name"] in by.get("Secret", {}) and ref["key"] not in by["Secret"].get(ref["name"], {}).get("stringData", by["Secret"].get(ref["name"], {}).get("data", {})):
                    errors.append("%s: secret key %s missing" % (n, ref["key"]))
            if not c.get("resources", {}).get("requests"):
                errors.append("%s/%s: no resource requests" % (n, c["name"]))
            sc = {**spec.get("securityContext", {}), **c.get("securityContext", {})}
            if not (sc.get("runAsNonRoot") or sc.get("runAsUser")):
                errors.append("%s/%s: may run as root" % (n, c["name"]))
    for n, d in by.get("Ingress", {}).items():
        for r in d["spec"]["rules"]:
            for p in r["http"]["paths"]:
                if p["backend"]["service"]["name"] not in by.get("Service", {}):
                    errors.append("Ingress %s -> missing service" % n)
    print("%d objects: %s" % (len(docs), ", ".join("%s x%d" % (k, len(v)) for k, v in sorted(by.items()))))
    for e in errors:
        print("ERROR", e)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.stdin.read()))
