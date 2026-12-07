# syntax=docker/dockerfile:1
# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Prateek Bhargava

FROM node:22-alpine AS build
WORKDIR /build

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/index.html frontend/vite.config.ts frontend/vite.embed.config.ts frontend/tsconfig.json ./
COPY frontend/src ./src
RUN npm run build

FROM nginx:1.27-alpine

ENV CHARTLANE_API_HOST=api
# Origins that may embed ChartLane views in an iframe (CSP frame-ancestors), space separated, e.g. "https://portal.example.org https://*.corp.example". Empty = only ChartLane itself.
ENV CHARTLANE_EMBED_ANCESTORS=""

RUN rm -f /etc/nginx/conf.d/default.conf \
    && rm -rf /usr/share/nginx/html/* \
    && sed -i 's|^[[:space:]]*pid[[:space:]].*|pid /tmp/nginx.pid;|' /etc/nginx/nginx.conf \
    && mkdir -p \
        /tmp/nginx_client_temp \
        /tmp/nginx_proxy_temp \
        /tmp/nginx_fastcgi_temp \
        /tmp/nginx_uwsgi_temp \
        /tmp/nginx_scgi_temp \
    && chown -R nginx:nginx \
        /etc/nginx/conf.d \
        /tmp/nginx_client_temp \
        /tmp/nginx_proxy_temp \
        /tmp/nginx_fastcgi_temp \
        /tmp/nginx_uwsgi_temp \
        /tmp/nginx_scgi_temp

COPY deploy/docker/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /build/dist /usr/share/nginx/html

USER nginx
EXPOSE 8080
