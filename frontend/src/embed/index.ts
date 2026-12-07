// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
export interface VizOptions {
  src?: string
  toolbar?: string
  hideTabs?: boolean
  device?: string
  token?: string
  width?: string | number
  height?: string | number
}

export interface SummaryData {
  columns: Array<{ name: string }>
  data: unknown[][]
}

export interface VizFilter {
  field: string
  values: string[]
  exclude?: boolean
}

interface HostMessage {
  chartlane: 1
  id: number
  method: string
  args: unknown[]
}

interface FrameMessage {
  chartlane: 1
  id?: number | string
  method?: string
  event?: string
  data?: unknown
  result?: unknown
  error?: unknown
}

interface PendingRequest {
  id: number
  method: string
  args: unknown[]
  resolve: (value: unknown) => void
  reject: (reason?: unknown) => void
  timer?: ReturnType<typeof setTimeout>
  queued: boolean
  settled: boolean
}

const REQUEST_TIMEOUT = 30_000
const FRAME_EVENTS = new Set([
  'firstinteractive',
  'filterchanged',
  'parameterchanged',
  'markselectionchanged',
])

function dimension(value: string | null, fallback: string): string {
  if (value === null || value.trim() === '') return fallback
  const trimmed = value.trim()
  return /^\d+(?:\.\d+)?$/.test(trimmed) ? `${trimmed}px` : trimmed
}

function embedSource(
  source: string,
  toolbar: string | null,
  hideTabs: boolean,
  device: string | null,
): string {
  if (toolbar === null && !hideTabs && device === null) return source

  const hashStart = source.indexOf('#')
  const base = hashStart === -1 ? source : source.slice(0, hashStart)
  const hash = hashStart === -1 ? '' : source.slice(hashStart + 1)
  const queryStart = hash.indexOf('?')
  const route = queryStart === -1 ? hash : hash.slice(0, queryStart)
  const query = queryStart === -1 ? '' : hash.slice(queryStart + 1)
  const params = new URLSearchParams(query)

  if (toolbar !== null) params.set(':toolbar', toolbar)
  if (hideTabs) params.set(':tabs', 'no')
  if (device !== null) params.set(':device', device)

  // Keep the option spelling used by ChartLane URLs readable. URLSearchParams
  // percent-encodes ':' even though it is valid in these hash query keys.
  const serialized = params.toString().replace(/%3A/gi, ':')
  return `${base}#${route}?${serialized}`
}

function isFrameMessage(value: unknown): value is FrameMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { chartlane?: unknown }).chartlane === 1
  )
}

function asError(value: unknown): Error {
  if (value instanceof Error) return value
  if (typeof value === 'string') return new Error(value)
  if (typeof value === 'object' && value !== null && 'message' in value) {
    const message = (value as { message?: unknown }).message
    if (typeof message === 'string') return new Error(message)
  }
  return new Error(value === undefined ? 'ChartLane embed request failed' : String(value))
}

function isHTMLElement(value: unknown): value is HTMLElement {
  return typeof HTMLElement !== 'undefined' && value instanceof HTMLElement
}

export class ChartLaneViz extends HTMLElement {
  static get observedAttributes(): string[] {
    return ['src', 'toolbar', 'hide-tabs', 'device', 'token', 'width', 'height']
  }

  private iframe: HTMLIFrameElement | null = null
  private ready = false
  private listening = false
  private nextId = 1
  private queue: PendingRequest[] = []
  private requests = new Map<string, PendingRequest>()

  connectedCallback(): void {
    if (!this.iframe) {
      const iframe = this.ownerDocument.createElement('iframe')
      iframe.style.border = '0'
      iframe.style.width = dimension(this.getAttribute('width'), '100%')
      iframe.style.height = dimension(this.getAttribute('height'), '600px')
      iframe.referrerPolicy = 'strict-origin-when-cross-origin'
      iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin')
      this.iframe = iframe
      this.ready = false
      this.updateIframeSrc()
      this.appendChild(iframe)
    } else if (this.iframe.parentNode !== this) {
      this.appendChild(this.iframe)
    }

    if (!this.listening) {
      const view = this.ownerDocument.defaultView
      if (view) {
        view.addEventListener('message', this.onMessage)
        this.listening = true
      }
    }
  }

  disconnectedCallback(): void {
    if (!this.listening) return
    this.ownerDocument.defaultView?.removeEventListener('message', this.onMessage)
    this.listening = false
  }

  attributeChangedCallback(
    name: string,
    oldValue: string | null,
    newValue: string | null,
  ): void {
    if (oldValue === newValue) return

    if (name === 'token') {
      if (this.ready && newValue !== null) this.sendAuthenticate(newValue)
      return
    }

    if (!this.iframe) return

    if (name === 'width') {
      this.iframe.style.width = dimension(newValue, '100%')
      return
    }
    if (name === 'height') {
      this.iframe.style.height = dimension(newValue, '600px')
      return
    }

    if (name === 'src' || name === 'toolbar' || name === 'hide-tabs' || name === 'device') {
      this.ready = false
      this.updateIframeSrc()
    }
  }

  setToken(token: string): void {
    if (this.getAttribute('token') === token) {
      if (this.ready) this.sendAuthenticate(token)
      return
    }
    this.setAttribute('token', token)
  }

  applyFilterAsync(
    field: string,
    values: string[],
    options?: { exclude?: boolean },
  ): Promise<void> {
    const args: unknown[] = [field, values]
    if (options !== undefined) args.push(options)
    return this.call<void>('applyFilterAsync', args)
  }

  clearFilterAsync(field: string): Promise<void> {
    return this.call<void>('clearFilterAsync', [field])
  }

  changeParameterValueAsync(name: string, value: unknown): Promise<void> {
    return this.call<void>('changeParameterValueAsync', [name, value])
  }

  getSummaryDataAsync(): Promise<SummaryData> {
    return this.call<SummaryData>('getSummaryDataAsync', [])
  }

  exportImageAsync(): Promise<void> {
    return this.call<void>('exportImageAsync', [])
  }

  exportPDFAsync(): Promise<void> {
    return this.call<void>('exportPDFAsync', [])
  }

  refreshDataAsync(): Promise<void> {
    return this.call<void>('refreshDataAsync', [])
  }

  revertAllAsync(): Promise<void> {
    return this.call<void>('revertAllAsync', [])
  }

  getFiltersAsync(): Promise<VizFilter[]> {
    return this.call<VizFilter[]>('getFiltersAsync', [])
  }

  private updateIframeSrc(): void {
    const iframe = this.iframe
    if (!iframe) return

    const source = this.getAttribute('src')
    if (source === null) {
      iframe.removeAttribute('src')
      return
    }

    iframe.setAttribute(
      'src',
      embedSource(
        source,
        this.getAttribute('toolbar'),
        this.hasAttribute('hide-tabs'),
        this.getAttribute('device'),
      ),
    )
  }

  private frameOrigin(): string | null {
    if (!this.iframe) return null
    try {
      return new URL(this.iframe.src).origin
    } catch {
      return null
    }
  }

  private postToFrame(message: HostMessage): boolean {
    const iframe = this.iframe
    const target = iframe?.contentWindow
    const origin = this.frameOrigin()
    if (!iframe || !target || origin === null) return false

    try {
      // the frame-side bridge requires string ids (JSON message protocol)
      target.postMessage({ ...message, id: String(message.id) }, origin)
      return true
    } catch {
      return false
    }
  }

  private sendAuthenticate(token: string): void {
    if (!this.ready) return
    this.postToFrame({
      chartlane: 1,
      id: this.nextId++,
      method: 'authenticate',
      args: [token],
    })
  }

  private transmit(request: PendingRequest): boolean {
    const sent = this.postToFrame({
      chartlane: 1,
      id: request.id,
      method: request.method,
      args: request.args,
    })
    if (sent) request.queued = false
    return sent
  }

  private flushQueue(): void {
    const queued = this.queue
    this.queue = []

    for (const request of queued) {
      if (request.settled) continue
      request.queued = false
      if (!this.transmit(request) && !request.settled) {
        request.queued = true
        this.queue.push(request)
      }
    }
  }

  private settle(request: PendingRequest, error: Error | null, result?: unknown): void {
    if (request.settled) return
    request.settled = true
    this.requests.delete(String(request.id))
    if (request.timer !== undefined) clearTimeout(request.timer)
    this.queue = this.queue.filter((queued) => queued !== request)

    if (error) request.reject(error)
    else request.resolve(result)
  }

  private call<T>(method: string, args: unknown[]): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const request: PendingRequest = {
        id: this.nextId++,
        method,
        args,
        resolve: (value) => resolve(value as T),
        reject,
        queued: false,
        settled: false,
      }

      this.requests.set(String(request.id), request)
      request.timer = setTimeout(() => {
        this.settle(
          request,
          new Error(`ChartLane embed request timed out after 30 seconds: ${method}`),
        )
      }, REQUEST_TIMEOUT)

      if (!this.ready || !this.transmit(request)) {
        request.queued = true
        this.queue.push(request)
      }
    })
  }

  private readonly onMessage = (event: MessageEvent): void => {
    const iframe = this.iframe
    const target = iframe?.contentWindow
    if (!iframe || !target || event.source !== target) return

    const origin = this.frameOrigin()
    if (origin === null || event.origin !== origin) return
    if (!isFrameMessage(event.data)) return

    const message = event.data
    if (message.id !== undefined && ('result' in message || 'error' in message)) {
      const request = this.requests.get(String(message.id))
      if (request) {
        if ('error' in message) this.settle(request, asError(message.error))
        else this.settle(request, null, message.result)
      }
      return
    }

    if (typeof message.event !== 'string') return

    if (message.event === 'ready') {
      this.ready = true
      const token = this.getAttribute('token')
      if (token !== null) this.sendAuthenticate(token)
      this.flushQueue()
      this.dispatchEvent(new CustomEvent('ready'))
      return
    }

    if (FRAME_EVENTS.has(message.event)) {
      this.dispatchEvent(new CustomEvent(message.event, { detail: message.data }))
    }
  }
}

export function createViz(options?: VizOptions): ChartLaneViz
export function createViz(src: string, options?: Omit<VizOptions, 'src'>): ChartLaneViz
export function createViz(src: string, container: HTMLElement): ChartLaneViz
export function createViz(container: HTMLElement, options?: VizOptions): ChartLaneViz
export function createViz(options: VizOptions, container: HTMLElement): ChartLaneViz
export function createViz(
  input: string | VizOptions | HTMLElement = {},
  second?: VizOptions | Omit<VizOptions, 'src'> | HTMLElement,
): ChartLaneViz {
  let options: VizOptions
  let container: HTMLElement | undefined

  if (typeof input === 'string') {
    if (isHTMLElement(second)) {
      options = { src: input }
      container = second
    } else {
      options = { ...(second || {}), src: input }
    }
  } else if (isHTMLElement(input)) {
    container = input
    options = (second && !isHTMLElement(second) ? second : {}) as VizOptions
  } else {
    options = input
    if (isHTMLElement(second)) container = second
  }

  const viz = document.createElement('chartlane-viz') as ChartLaneViz
  if (options.src !== undefined) viz.setAttribute('src', options.src)
  if (options.toolbar !== undefined) viz.setAttribute('toolbar', options.toolbar)
  if (options.hideTabs) viz.setAttribute('hide-tabs', '')
  if (options.device !== undefined) viz.setAttribute('device', options.device)
  if (options.token !== undefined) viz.setAttribute('token', options.token)
  if (options.width !== undefined) viz.setAttribute('width', String(options.width))
  if (options.height !== undefined) viz.setAttribute('height', String(options.height))

  if (container) container.appendChild(viz)
  return viz
}

export interface ChartLaneEmbedApi {
  createViz: typeof createViz
  ChartLaneViz: typeof ChartLaneViz
}

declare global {
  interface Window {
    ChartLaneEmbed: ChartLaneEmbedApi
  }

  interface HTMLElementTagNameMap {
    'chartlane-viz': ChartLaneViz
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('chartlane-viz')) {
  customElements.define('chartlane-viz', ChartLaneViz)
}

if (typeof window !== 'undefined') {
  window.ChartLaneEmbed = { createViz, ChartLaneViz }
}
