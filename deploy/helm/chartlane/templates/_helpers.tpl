{{/*
Expand the chart name, bounded to the Kubernetes label/name limit.
*/}}
{{- define "chartlane.name" -}}
{{- .Chart.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Create the release-chart name used for every namespaced ChartLane object.
*/}}
{{- define "chartlane.fullname" -}}
{{- printf "%s-%s" .Release.Name (include "chartlane.name" .) | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Common labels for ChartLane resources. Component-specific selector labels are
provided by chartlane.selectorLabels.
*/}}
{{- define "chartlane.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
app.kubernetes.io/name: {{ include "chartlane.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{/*
Selector labels for one workload. Call with:
  dict "ctx" . "component" "api"
*/}}
{{- define "chartlane.selectorLabels" -}}
{{- $ctx := .ctx -}}
app.kubernetes.io/name: {{ include "chartlane.name" $ctx }}
app.kubernetes.io/instance: {{ $ctx.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{/*
Render an image as repository:tag. Call with:
  dict "ctx" . "img" .Values.api.image
A configured global imageRegistry is prepended to the repository. An empty
image tag falls back to the chart appVersion.
*/}}
{{- define "chartlane.image" -}}
{{- $ctx := .ctx -}}
{{- $repository := .img.repository -}}
{{- $registry := $ctx.Values.global.imageRegistry -}}
{{- if $registry -}}
{{- $repository = printf "%s/%s" (trimSuffix "/" $registry) (trimPrefix "/" $repository) -}}
{{- end -}}
{{- $tag := default $ctx.Chart.AppVersion .img.tag -}}
{{- printf "%s:%s" $repository $tag -}}
{{- end -}}

{{/*
Use an operator-provided Secret when configured; otherwise use the Secret
rendered by this chart.
*/}}
{{- define "chartlane.secretName" -}}
{{- if .Values.secrets.existingSecret -}}
{{- .Values.secrets.existingSecret -}}
{{- else -}}
{{- printf "%s-secrets" (include "chartlane.fullname" .) -}}
{{- end -}}
{{- end -}}

{{/*
Name of the shared application ConfigMap.
*/}}
{{- define "chartlane.configName" -}}
{{- printf "%s-config" (include "chartlane.fullname" .) -}}
{{- end -}}

{{/*
Secret-backed environment entries shared by API, worker, migration, and backup
containers. Workloads also use envFrom with chartlane.configName. The ConfigMap
supplies optional Redis and S3 configuration; feature templates supply any
additional credentials specific to those features.
*/}}
{{- define "chartlane.commonEnv" -}}
- name: CHARTLANE_STRICT_ROUTES
  value: "1"
- name: CHARTLANE_DB_URL
  valueFrom:
    secretKeyRef:
      name: {{ include "chartlane.secretName" . }}
      key: CHARTLANE_DB_URL
- name: CHARTLANE_SECRET
  valueFrom:
    secretKeyRef:
      name: {{ include "chartlane.secretName" . }}
      key: CHARTLANE_SECRET
- name: CHARTLANE_ADMIN_USER
  valueFrom:
    secretKeyRef:
      name: {{ include "chartlane.secretName" . }}
      key: CHARTLANE_ADMIN_USER
- name: CHARTLANE_ADMIN_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "chartlane.secretName" . }}
      key: CHARTLANE_ADMIN_PASSWORD
- name: CHARTLANE_LDAP_BIND_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ include "chartlane.secretName" . }}
      key: CHARTLANE_LDAP_BIND_PASSWORD
- name: CHARTLANE_EXTRACT_DIR
  value: "/data/extracts"
{{- end -}}

{{/*
Pod-level securityContext for all ChartLane workloads. Container securityContexts
additionally disable privilege escalation and drop all capabilities; API and
worker containers use readOnlyRootFilesystem=false, while web uses true with
emptyDir mounts for /tmp and /var/cache/nginx.
*/}}
{{- define "chartlane.podSecurity" -}}
runAsNonRoot: true
runAsUser: 10001
fsGroup: 10001
seccompProfile:
  type: RuntimeDefault
{{- end -}}
