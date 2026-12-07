# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava
"""A fake Tableau Server REST API (JSON, version 3.25 shapes) over a synthetic source_site, for the M14 tests. No real data or hosts.

make_fake_tableau(source_site) -> FastAPI app. `app.state.requests` records (method, path, query) of every call.
Auth: POST /api/3.25/auth/signin with a personal access token; every other call needs header X-Tableau-Auth.
"""
import io
import zipfile
from typing import Any, Dict, List

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse, PlainTextResponse, Response

V = "/api/3.25"


def _s(x):
    return str(x)


def _paged(request: Request, key: str, sub: str, items: List[dict]):
    size = int(request.query_params.get("pageSize", 100))
    page = int(request.query_params.get("pageNumber", 1))
    chunk = items[(page - 1) * size: page * size]
    return {"pagination": {"pageNumber": _s(page), "pageSize": _s(size), "totalAvailable": _s(len(items))},
            key: {sub: chunk}}


def _caps(rules: List[dict]):
    out = []
    for r in rules:
        out.append({r["granteeType"]: {"id": r["granteeId"]},
                    "capabilities": {"capability": [{"name": n, "mode": m} for n, m in r["capabilities"].items()]}})
    return {"granteeCapabilities": out}


def _strip_extracts(data: bytes) -> bytes:
    if data[:2] != b"PK":
        return data
    src = zipfile.ZipFile(io.BytesIO(data))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as out:
        for info in src.infolist():
            if not info.filename.lower().endswith((".hyper", ".tde")):
                out.writestr(info.filename, src.read(info.filename))
    return buf.getvalue()


def make_fake_tableau(source_site: Dict[str, Any], token_name="migration-pat", token_secret="s3cret") -> FastAPI:
    app = FastAPI()
    app.state.requests = []
    site = source_site["site"]
    tok = {"n": 1}
    app.state.signins = 0
    app.state.faults = {}          # path suffix -> [status, remaining, headers]; e.g. {"/projects": [503, 2, {}]}

    def token():
        return "tok-%s-%d" % (site["id"], tok["n"])
    app.state.revoke = lambda: tok.__setitem__("n", tok["n"] + 1)     # the current token stops working (Tableau tokens expire)

    @app.middleware("http")
    async def log(request: Request, call_next):
        app.state.requests.append((request.method, request.url.path, dict(request.query_params)))
        for suffix, fault in app.state.faults.items():
            if request.url.path.endswith(suffix) and fault[1] > 0:
                fault[1] -= 1
                return JSONResponse(status_code=fault[0], content={"error": {"summary": "injected fault", "detail": "x", "code": "500000"}},
                                    headers=fault[2])
        return await call_next(request)

    def auth(x_tableau_auth: str):
        if x_tableau_auth != token():
            raise HTTPException(401, "not signed in")

    def err(status, summary, code="400000"):
        return JSONResponse(status_code=status, content={"error": {"summary": summary, "detail": summary, "code": code}})

    @app.exception_handler(HTTPException)
    async def _h(request, exc):
        return err(exc.status_code, str(exc.detail))

    @app.post(V + "/auth/signin")
    async def signin(request: Request):
        body = (await request.json())["credentials"]
        if body.get("personalAccessTokenName") != token_name or body.get("personalAccessTokenSecret") != token_secret:
            return err(401, "Signin Error", "401001")
        if body.get("site", {}).get("contentUrl", "") not in (site["contentUrl"], ""):
            return err(401, "Signin Error", "401001")
        app.state.signins += 1
        return {"credentials": {"site": {"id": site["id"], "contentUrl": site["contentUrl"]}, "user": {"id": "u-admin"}, "token": token()}}

    @app.post(V + "/auth/signout")
    async def signout(x_tableau_auth: str = Header("")):
        auth(x_tableau_auth)
        return Response(status_code=204)

    @app.get(V + "/sites")
    async def sites(request: Request, x_tableau_auth: str = Header("")):
        auth(x_tableau_auth)
        return _paged(request, "sites", "site", [{"id": site["id"], "name": site["name"], "contentUrl": site["contentUrl"]}])

    @app.get(V + "/schedules")
    async def schedules(request: Request, x_tableau_auth: str = Header("")):
        auth(x_tableau_auth)
        return _paged(request, "schedules", "schedule", source_site["schedules"])

    base = V + "/sites/" + site["id"]

    def check_site(sid):
        if sid != site["id"]:
            raise HTTPException(404, "site not found")

    def named(item, extra=None):
        out = {k: v for k, v in item.items() if k in ("id", "name", "description", "contentUrl", "size", "createdAt", "updatedAt",
                                                      "contentPermissions", "type", "isCertified", "siteRole", "fullName", "domain")}
        out["owner"] = {"id": item["ownerId"]} if item.get("ownerId") else None
        if item.get("ownerId") is None:
            out.pop("owner")
        if item.get("parentId"):
            out["parentProjectId"] = item["parentId"]
        if item.get("projectId"):
            out["project"] = {"id": item["projectId"]}
        tags = item.get("tags")
        if tags is not None:
            out["tags"] = {"tag": [{"label": t} for t in tags]} if tags else {}
        out.update(extra or {})
        return out

    @app.get(base + "/projects")
    async def projects(request: Request, x_tableau_auth: str = Header("")):
        auth(x_tableau_auth)
        return _paged(request, "projects", "project", [named(p) for p in source_site["projects"]])

    @app.get(base + "/users")
    async def users(request: Request, x_tableau_auth: str = Header("")):
        auth(x_tableau_auth)
        return _paged(request, "users", "user", [named(u) for u in source_site["users"]])

    @app.get(base + "/groups")
    async def groups(request: Request, x_tableau_auth: str = Header("")):
        auth(x_tableau_auth)
        return _paged(request, "groups", "group", [{"id": g["id"], "name": g["name"], "domain": {"name": "local"}} for g in source_site["groups"]])

    @app.get(base + "/groups/{gid}/users")
    async def group_users(gid: str, request: Request, x_tableau_auth: str = Header("")):
        auth(x_tableau_auth)
        g = next(g for g in source_site["groups"] if g["id"] == gid)
        return _paged(request, "users", "user", [named(u) for u in source_site["users"] if u["id"] in g["userIds"]])

    for kind, key, sub in (("workbooks", "workbooks", "workbook"), ("datasources", "datasources", "datasource")):
        def make(kind=kind, key=key, sub=sub):
            @app.get(base + "/" + kind)
            async def lst(request: Request, x_tableau_auth: str = Header("")):
                auth(x_tableau_auth)
                return _paged(request, key, sub, [named(i) for i in source_site[kind]])

            @app.get(base + "/" + kind + "/{iid}/content")
            async def content(iid: str, request: Request, x_tableau_auth: str = Header("")):
                auth(x_tableau_auth)
                item = next((i for i in source_site[kind] if i["id"] == iid), None)
                if item is None:
                    raise HTTPException(404, "not found")
                data = item["content"]
                if request.query_params.get("includeExtract", "True").lower() == "false":
                    data = _strip_extracts(data)
                return Response(content=data, media_type="application/octet-stream")
        make()

    @app.get(base + "/workbooks/{wid}/views")
    async def views(wid: str, request: Request, x_tableau_auth: str = Header("")):
        auth(x_tableau_auth)
        wb = next((w for w in source_site["workbooks"] if w["id"] == wid), None)
        if wb is None:
            raise HTTPException(404, "not found")
        usage = request.query_params.get("includeUsageStatistics", "false").lower() == "true"
        out = []
        for v in wb["views"]:
            item = {"id": v["id"], "name": v["name"], "contentUrl": "%s/sheets/%s" % (wb["contentUrl"], v["viewUrlName"]),
                    "workbook": {"id": wid}}
            if usage:
                item["usage"] = {"totalViewCount": _s(v["viewCount"])}
            out.append(item)
        return {"views": {"view": out}}

    @app.get(base + "/views/{vid}/data")
    async def view_data(vid: str, request: Request, x_tableau_auth: str = Header("")):
        auth(x_tableau_auth)
        csv = source_site["viewData"].get(vid)
        if csv is None:
            raise HTTPException(404, "no data")
        return PlainTextResponse(csv, media_type="text/csv")

    def rules_for(kind, iid):
        return source_site["permissions"].get(kind + ":" + iid, [])

    @app.get(base + "/datasources/{did}/connections")
    async def ds_connections(did: str, x_tableau_auth: str = Header("")):
        auth(x_tableau_auth)
        conns = source_site.get("connections", {}).get(did)
        if conns is None:
            raise HTTPException(404, "not found")
        return {"connections": {"connection": conns}}

    @app.get(base + "/{kind}/{iid}/permissions")
    async def permissions(kind: str, iid: str, x_tableau_auth: str = Header("")):
        auth(x_tableau_auth)
        if kind not in ("projects", "workbooks", "datasources"):
            raise HTTPException(404, "not found")
        return {"permissions": _caps(rules_for(kind, iid))}

    @app.get(base + "/projects/{pid}/default-permissions/{kind}")
    async def default_permissions(pid: str, kind: str, x_tableau_auth: str = Header("")):
        auth(x_tableau_auth)
        return {"permissions": _caps(source_site["permissions"].get("default:%s:%s" % (pid, kind), []))}

    @app.get(base + "/tasks/extractRefreshes")
    async def extract_tasks(x_tableau_auth: str = Header("")):
        auth(x_tableau_auth)
        out = []
        for t in source_site["extractTasks"]:
            er = {"id": t["id"], "priority": "50", "consecutiveFailedCount": "0", "type": t["type"],
                  "schedule": {"id": t["scheduleId"]}}
            if t.get("workbookId"):
                er["workbook"] = {"id": t["workbookId"]}
            if t.get("datasourceId"):
                er["datasource"] = {"id": t["datasourceId"]}
            out.append({"extractRefresh": er})
        return {"tasks": {"task": out}}

    @app.get(base + "/subscriptions")
    async def subscriptions(request: Request, x_tableau_auth: str = Header("")):
        auth(x_tableau_auth)
        out = []
        for s in source_site["subscriptions"]:
            out.append({"id": s["id"], "subject": s["subject"], "attachImage": _s(s["attachImage"]).lower(),
                        "attachPdf": _s(s["attachPdf"]).lower(), "message": s.get("message", ""),
                        "content": {"id": s["contentId"], "type": s["contentType"]},
                        "schedule": {"id": s["scheduleId"]}, "user": {"id": s["userId"]}})
        return _paged(request, "subscriptions", "subscription", out)

    return app
