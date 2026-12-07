# syntax=docker/dockerfile:1
# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava

# The platform is chosen by the build command, not pinned here. By default the image does NOT contain the Tableau
# Hyper API (GET /readyz details.hyper is false; Hyper extracts inside .twbx/.tdsx import without data). To add it,
# build for linux/amd64 (tableauhyperapi ships no linux/arm64 wheel) with `--build-arg REQUIRE_HYPER=1`, after reading
# the Hyper API notice in THIRD_PARTY_NOTICES.
FROM python:3.12-slim AS api
ARG REQUIRE_HYPER=0

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONPATH=/app/backend \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        libpq5 \
        libstdc++6 \
        postgresql-client \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 chartlane \
    && useradd --uid 10001 --gid chartlane --create-home --shell /usr/sbin/nologin chartlane \
    && mkdir -p /data/extracts \
    && chown chartlane:chartlane /data/extracts

COPY deploy/docker/requirements.txt /tmp/requirements.txt
RUN python -m pip install -r /tmp/requirements.txt \
    && rm /tmp/requirements.txt \
    && if [ "$REQUIRE_HYPER" = "1" ]; then python -m pip install "tableauhyperapi==0.0.26479" && python -c "import tableauhyperapi" || (echo "REQUIRE_HYPER=1 but tableauhyperapi did not install: build for linux/amd64" >&2; exit 1); fi

WORKDIR /app/backend
COPY --chown=chartlane:chartlane backend/ /app/backend/
COPY --chown=chartlane:chartlane demo/generate.py /app/demo/generate.py

USER 10001
EXPOSE 8000
HEALTHCHECK NONE

CMD ["uvicorn", "chartlane.app:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "2"]

FROM api AS worker

# Exports (PNG/PDF), PDF subscriptions and thumbnails: chartlane/jobs/render.py runs
# `node /app/frontend/src/server/render/shot.mjs`, which drives Chromium through Playwright against the
# in-cluster web service (CHARTLANE_RENDER_BASE_URL, set by the Helm chart).
USER root
ARG PLAYWRIGHT_VERSION=1.65.1
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/playwright \
    NODE_ENV=production
RUN apt-get update \
    && apt-get install -y --no-install-recommends nodejs npm ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && cd /app \
    && npm install --no-audit --no-fund "@playwright/test@${PLAYWRIGHT_VERSION}" \
    && npx playwright install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/* /root/.npm \
    && chmod -R a+rX /opt/playwright /app/node_modules
COPY --chown=chartlane:chartlane frontend/src/server/render/shot.mjs /app/frontend/src/server/render/shot.mjs
ENV CHARTLANE_RENDER_SCRIPT=/app/frontend/src/server/render/shot.mjs

USER 10001
CMD ["python", "-m", "chartlane.jobs.worker"]
