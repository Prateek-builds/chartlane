# ChartLane images

| Image | Dockerfile target | Notes |
|---|---|---|
| `chartlane-api` | `api.Dockerfile --target api` | FastAPI; no browser (image/PDF exports are queued for the worker) |
| `chartlane-worker` | `api.Dockerfile --target worker` | same code + Node, Playwright and Chromium for exports, PDF subscriptions and thumbnails |
| `chartlane-web` | `web.Dockerfile` | built frontend behind nginx |

## Platform and the optional Hyper API

The Dockerfile does not pin a platform; the build command chooses it. Images are built **without** the Tableau
Hyper API by default. To convert Hyper extracts inside `.twbx/.tdsx` files, build for linux/amd64 with
`--build-arg REQUIRE_HYPER=1` (read the Hyper API notice in THIRD_PARTY_NOTICES first), because `tableauhyperapi` (Hyper extract conversion for `.twbx/.tdsx`) has no
linux/arm64 wheel. On an arm64 host (Apple silicon, an arm64 server) a plain `docker build` works natively: `requirements.txt`
carries a platform marker, Hyper is then unavailable (`GET /readyz` -> `details.hyper: false`, every import report has
`hyperAvailable: false`) and Hyper extracts import without data. Everything else, including exports, runs on arm64.

```bash
# with the optional Hyper API (x86_64 nodes): amd64, fails if the Hyper API is missing
docker buildx build --platform linux/amd64 --build-arg REQUIRE_HYPER=1 -f deploy/docker/api.Dockerfile --target api    -t <registry>/chartlane-api:<tag> .
docker buildx build --platform linux/amd64 --build-arg REQUIRE_HYPER=1 -f deploy/docker/api.Dockerfile --target worker -t <registry>/chartlane-worker:<tag> .
docker buildx build --platform linux/amd64 -f deploy/docker/web.Dockerfile                                         -t <registry>/chartlane-web:<tag> .

# development / arm64 host (no emulation needed)
docker build -f deploy/docker/api.Dockerfile --target api    -t chartlane-api:dev .
docker build -f deploy/docker/api.Dockerfile --target worker -t chartlane-worker:dev .
docker build -f deploy/docker/web.Dockerfile                 -t chartlane-web:dev .
```
Check: `docker run --rm <image> python -c "from chartlane.importer import hyper; print(hyper.available())"` prints `True` on an amd64 image built with `REQUIRE_HYPER=1`.
