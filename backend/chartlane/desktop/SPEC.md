# ChartLane Desktop backend (sidecar) spec

The Electron shell starts `python -m chartlane.desktop.main --port 0`; the same FastAPI app as ChartLane Server runs on 127.0.0.1 with CHARTLANE_DEV=1 (anonymous local use) plus the router `chartlane.desktop.api` (prefix `/api/desktop`). All local state lives under `CHARTLANE_HOME` (default `~/.chartlane`). Python 3.9 compatible (no `X | Y`, no match). httpx, fastapi, duckdb, pytest installed; `keyring` may NOT be installed (optional import).

## files.py  (workbook files)
- `.chartlane` = UTF-8 JSON of the Workbook dict, wrapped: `{"chartlaneFormat": 1, "workbook": {...}}`.
- `.chartlanex` = zip: `workbook.json` (same wrapper), `manifest.json` `{"chartlaneFormat":1,"extracts":[{"name","file"}]}`, `extracts/<file>` parquet/duckdb files.
- `save_workbook(path, workbook: dict, extracts: Optional[Dict[str,str]] = None) -> str` : extension decides format; `.chartlanex` embeds `extracts` (name -> local file path); `.chartlane` with extracts raises `FileFormatError`. Writes atomically (temp file + replace). Returns the absolute path.
- `open_workbook(path, extract_dir: str) -> OpenResult` dataclass `(workbook: dict, path: str, kind: "chartlane"|"chartlanex", extracts: Dict[str,str])`; for `.chartlanex` unpacks extracts into `extract_dir` (safe against zip-slip: reject names with `..` or absolute) and returns name -> unpacked path.
- Raises `FileFormatError(ValueError)` for unknown extension, bad JSON, missing `workbook`, wrong `chartlaneFormat`, bad zip.

## recents.py
`RecentFiles(path: str, limit: int = 15)`: JSON list file. `add(file_path)` (moves to front, dedupes by absolute path, trims), `list()` -> `[{"path","name","kind","opened": iso8601}]` newest first, dropping paths that no longer exist, `remove(path)`, `clear()`. Corrupt file = empty list.

## keychain.py
`CredentialStore(service="ChartLane Desktop", fallback_path=None)`: `set(account, secret_dict)`, `get(account) -> Optional[dict]`, `delete(account)`, `backend_name -> "keyring"|"file"`. Uses `keyring` (try import, and a probing set/get/delete; if unavailable or it raises, use the fallback). Fallback = JSON file under fallback_path, values encrypted with Fernet (cryptography is installed) using a key stored in a sibling file with mode 0600 (created on first use). Secrets are never logged and never appear in exception text. Account names like `connection:<id>` or `server:<host>`.

## server_client.py  (talks to a ChartLane Server)
`ServerClient(base_url, transport=None)` (httpx.Client with cookie jar, `X-ChartLane-Client: web` header on every request, timeout 30s; `transport` injectable for tests).
- `signin(username, password, site="default") -> dict` POST `/api/server/auth/signin` {username,password,site}; returns the `me` payload; raises `ServerError(status, message)` on non-2xx (message = JSON `detail` or text); `signout()`; `me()` GET `/api/server/auth/me`; `providers()` GET `/api/server/auth/providers`.
- `projects() -> list` GET `/api/server/projects`; `list_items(kind, project_id=None, query=None)` kind "workbooks"|"datasources" GET `/api/server/<kind>` with params.
- `publish(kind, project_id, name, content, overwrite=False, description="", tags=None, comment="", connection_type="") -> dict` POST `/api/server/<kind>/publish` with body keys `projectId,name,content,overwrite,description,tags,comment,connectionType`; 409 raises `ServerError` with `.conflict == True`.
- `get_content(kind, item_id) -> dict` GET `/api/server/<kind>/<id>/content`.
- Session cookie and `base_url` can be exported/restored: `export_session() -> dict`, `ServerClient.from_session(d)`.
- `normalize_url("chartlane.corp.example/")` -> `https://chartlane.corp.example`; keeps explicit http(s); strips trailing slash.

## publish_prep.py  (what goes to the server)
`prepare_workbook(workbook, *, embed_credentials: bool, extract_mode: "live"|"extract")` -> deep copy safe to publish: removes local file paths of data sources (`path`/`file` keys under a datasource that point to the local disk are replaced by `{"local": false}` and the datasource gets `needsUpload: true` listing the names), removes any `password`, `secret`, `token` keys everywhere unless `embed_credentials` is True in which case a datasource's credentials are replaced by a `secretRef` placeholder `{"prompt": true}`; never copies raw passwords in either case. Returns `PublishPlan(content, warnings: list[str], datasource_names: list[str])`.

## api.py  (router prefix /api/desktop)
In-process state object `DesktopState` (current ServerClient or None, RecentFiles, CredentialStore, home dir) created lazily from `CHARTLANE_HOME`, overridable in tests via `api.set_state(...)`.
- GET `/status` -> `{"version","home","keychain": backend_name,"server": null|{"url","user","site"},"offline": bool}`.
- POST `/workbook/open` {path} -> `{"workbook","path","kind","extracts"}`; adds recent. POST `/workbook/save` {path, workbook, extracts?} -> `{"path"}`; adds recent. GET `/recents`; DELETE `/recents` ; POST `/recents/remove` {path}.
- POST `/tableau/open` {path} converts a .twb/.twbx/.tds/.tdsx with `chartlane.importer.convert.import_path(path, out_dir=<home>/extracts/imported/<stem>, filename=<basename>)` -> `{"workbook","report"}`; ImportError-like errors -> 400.
- Credentials: PUT `/credentials/{account}` {user,password}, GET `/credentials/{account}` -> `{"exists": bool, "user": str|null}` (never returns the password), DELETE.
- Server: POST `/server/signin` {url,user,password,site?,remember?} (stores a session in memory; with remember stores password in the credential store as `server:<host>`), POST `/server/signout`, GET `/server/projects`, GET `/server/items?kind=&projectId=&q=`, POST `/server/open` {kind,id} -> content, POST `/server/publish` {kind,projectId,name,workbook,overwrite,extractMode,embedCredentials,description,tags} -> server response + `warnings`. 401/409 from the server are passed through with the same status and `{"detail"}`. No server signed in -> 409 `{"detail":"not signed in"}`.
- Extracts: POST `/extract/refresh` {datasourceId} calls `chartlane.data` extract refresh through `chartlane.api.data` refresh logic (HTTP self-call is NOT used; import the function `refresh` used by POST /api/datasources/{id}/refresh if present, else 501). POST `/offline` {offline: bool} toggles state.offline; while offline `/server/*` return 503 `{"detail":"offline"}`.

## File layout of the api (each file <=400 lines)
- `state.py`: `DesktopState` (fields: `home`, `recents`, `credentials`, `client` (ServerClient|None), `server_info` (dict|None), `offline` bool; method `server()` returns the client or raises HTTPException 409 "not signed in" / 503 "offline"), `get_state()` (lazy, from CHARTLANE_HOME), `set_state(state)` for tests.
- `api_local.py`: `router` with status, workbook open/save, recents, tableau/open, credentials, extract/refresh, offline.
- `api_server.py`: `router` with the `/server/*` routes.
- `api.py`: `router = APIRouter(prefix="/api/desktop")` including both (so their paths are relative like `/status`, `/server/signin`).
- Extract refresh: `from chartlane.api.data import store` then `store.refresh(datasource_id)` (KeyError -> 404, other errors -> 400).
- Tests use `fastapi.testclient.TestClient` on a FastAPI app that includes only `chartlane.desktop.api.router`, with `set_state` pointing at tmp_path and a ServerClient built on `httpx.MockTransport` (a tiny fake server).

## main.py  (sidecar entry point)
`python -m chartlane.desktop.main [--port 0] [--home DIR]`: sets CHARTLANE_DEV=1 and CHARTLANE_HOME, picks a free port if 0, prints one line `CHARTLANE_READY {"port": N}` to stdout (flushed) once uvicorn accepted connections, serves `chartlane.app:app` on 127.0.0.1, serves the built frontend from `--static DIR` if given (mount `/` AFTER the API, with SPA fallback to index.html), exits cleanly on SIGTERM/stdin close. `find_free_port() -> int`.

# Addendum m15b (Tableau Desktop gap closing)

Registry facts: data sources live in `<CHARTLANE_HOME>/datasources.json` (list of records `{id,name,kind:"extract"|"live",rows,table,source,...}`); an extract's data is the parquet file `chartlane.data.store_tables.table_path(record["table"])`; read/write the registry with `chartlane.data.store_registry._read_registry/_write_registry`; workbook JSON has `datasources: [{"id","name",...}]`. `chartlane.data.store.add_connection(kind,url,table=,sql=,mode="live"|"extract",name=)` registers a connection (mode extract copies the relation into parquet); `chartlane.data.store.refresh(id)` re-runs a source (KeyError unknown).

## extract_pack.py
- `collect_extracts(workbook, tmp_dir) -> Dict[str,str]`: for every workbook datasource id whose registry record has kind "extract" and an existing parquet: entry `"<id>.parquet" -> path`; plus one entry `"datasources.json" -> <tmp_dir>/datasources.json` holding the list of those registry records (JSON). Ids not found are skipped. Empty dict when nothing to pack.
- `restore_extracts(extracts: Dict[str,str]) -> int`: if `datasources.json` is among the unpacked files: for each record, copy `<id>.parquet` to `table_path(record["table"])` (create dir; overwrite), and add the record to the registry when no record has that id (never overwrite an existing registry record; replace its parquet only). Returns number of data sources restored. Never raises on a missing parquet (skip). Resets cached readers via `chartlane.data.store.reset()` after copying.

## external_files.py
`attach_external_files(content: dict, files: Dict[str,str], limit_bytes: int = 20_000_000) -> Tuple[dict, List[str]]`: returns a copy of content with `externalFiles: [{"name","size","sha256","base64"}]` for files whose total size fits the limit (in the order given, smaller first); files that do not fit are listed (name, size, sha256 only, no base64) and a warning string `"<name> is too large to include (<MB> MB)"` is added; missing files give a warning. No files -> content unchanged and no key added.

## server_extras.py
Helpers around `ServerClient` (its `_request(method, path, **kw)` returns decoded JSON): `list_groups(client)` GET /api/server/groups, `list_users(client)` GET /api/server/users, `put_permissions(client, kind, item_id, rules)` PUT /api/server/<kind>/<id>/permissions json {"rules": rules} (kind "workbooks"|"datasources"), `build_rules(preset, kind, groups, owner_id=None) -> list`: presets `"project"` (returns None = leave as inherited from the project), `"owner_only"` (returns []), `"all_users_view"` (a rule for the group named "All Users" with capabilities {"Read":"allow","Connect":"allow"} for datasources and {"Read":"allow","Filter":"allow","ViewComments":"allow"} for workbooks; if that group is missing -> ValueError). Unknown preset -> ValueError.

## api_pack.py (router, same prefix and state as api_local)
POST `/workbook/save-packaged` {path, workbook}: path must end .chartlanex (else 400); collect_extracts into a temp dir, save_workbook(path, workbook, extracts) , add to recents; returns `{"path","extractCount": n, "bytes": size}`.

## api_extract.py (router)
- GET `/extract/list` -> `[{"id","name","kind","rows","sourceType": "file"|"connection"|"unknown","canRefreshOffline": bool,"lastRefreshed": iso|null}]` for all registry records (sourceType from record["source"]["type"]: "connection" -> connection, upload/file -> file; file sources can refresh offline).
- POST `/extract/create` {datasourceId, name?}: for a live connection record creates an extract through add_connection(kind,url,table,sql,mode="extract") using the record's source; offline -> 503 {"detail":"offline"}; unknown id -> 404; non-connection -> 400.
- POST `/extract/refresh-all` {ids?: [..]}: refreshes each (all extracts when ids missing) with chartlane.data.store.refresh; connection sources are skipped with status "skipped-offline" while state.offline, others "ok"/"error" with message; returns `{"results":[{"id","status","message"}]}`.

## prefs.py + api_prefs.py
`Preferences(path)`: JSON file with defaults `{"theme":"system","confirmOnClose":true,"openStartPage":true,"checkUpdates":false,"defaultProjectName":"","extractDirectory":""}`; `get()` merges file over defaults (unknown keys dropped, wrong types fall back to default), `update(patch)` validates types (bool/str) and persists atomically, raising ValueError on unknown key or wrong type. Router: GET `/preferences`, PUT `/preferences` (400 on ValueError), GET `/about` -> `{"name":"ChartLane Desktop","version","python","platform","backend":"chartlane-desktop-sidecar","home","copyright"}` (version from env CHARTLANE_DESKTOP_VERSION else "dev"). `DesktopState` is not modified: the router builds `Preferences(<state.home>/preferences.json)` lazily from get_state().home.
