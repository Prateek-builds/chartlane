// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useId, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { buildEmbedUrl } from './embedUrl';
import type { EmbedDevice, EmbedToolbar } from './embedUrl';

function copyToClipboard(text: string): void {
  const clipboard = navigator.clipboard;
  if (!clipboard) {
    return;
  }

  void clipboard.writeText(text).catch(() => undefined);
}

export function EmbedCodeDialog({
  workbookId,
  view,
  onClose,
}: {
  workbookId: number;
  view: string;
  onClose: () => void;
}) {
  const id = useId();
  const toolbarId = `${id}-toolbar`;
  const tabsId = `${id}-tabs`;
  const deviceId = `${id}-device`;

  const [toolbar, setToolbar] = useState<EmbedToolbar>('top');
  const [hideTabs, setHideTabs] = useState(false);
  const [device, setDevice] = useState<EmbedDevice | 'default'>('default');

  const origin = window.location.origin;
  const url = buildEmbedUrl(origin, workbookId, view, {
    toolbar,
    tabs: !hideTabs,
    device: device === 'default' ? null : device,
  });

  const iframeSnippet =
    `<iframe src="${url}" width="100%" height="700" style="border:0"></iframe>`;

  const componentAttributes = [`src="${url}"`];
  if (toolbar !== 'top') {
    componentAttributes.push(`toolbar="${toolbar}"`);
  }
  if (hideTabs) {
    componentAttributes.push('hide-tabs');
  }
  if (device !== 'default') {
    componentAttributes.push(`device="${device}"`);
  }

  const componentSnippet =
    `<script src="${origin}/embed/chartlane-embed.js"></script>\n` +
    `<chartlane-viz ${componentAttributes.join(' ')}></chartlane-viz>`;

  return (
    <Dialog title="Embed code" onClose={onClose} wide>
      <div className="srv-embed-dialog" data-testid="embed-code-dialog">
        <div className="srv-embed-options">
          <div className="srv-embed-field">
            <label htmlFor={toolbarId}>Toolbar</label>
            <select
              id={toolbarId}
              data-testid="embed-opt-toolbar"
              value={toolbar}
              onChange={(event) => {
                setToolbar(event.target.value as EmbedToolbar);
              }}
            >
              <option value="top">Top</option>
              <option value="bottom">Bottom</option>
              <option value="no">No</option>
            </select>
          </div>

          <div className="srv-embed-field srv-embed-checkbox-field">
            <input
              id={tabsId}
              data-testid="embed-opt-tabs"
              type="checkbox"
              checked={hideTabs}
              onChange={(event) => setHideTabs(event.target.checked)}
            />
            <label htmlFor={tabsId}>Hide tabs</label>
          </div>

          <div className="srv-embed-field">
            <label htmlFor={deviceId}>Device</label>
            <select
              id={deviceId}
              data-testid="embed-opt-device"
              value={device}
              onChange={(event) => {
                setDevice(event.target.value as EmbedDevice | 'default');
              }}
            >
              <option value="default">Default</option>
              <option value="desktop">Desktop</option>
              <option value="tablet">Tablet</option>
              <option value="phone">Phone</option>
            </select>
          </div>
        </div>

        <section className="srv-embed-section">
          <h3>Iframe</h3>
          <textarea
            className="srv-embed-code"
            data-testid="embed-code-iframe"
            aria-label="Iframe embed code"
            value={iframeSnippet}
            readOnly
            rows={3}
            spellCheck={false}
            style={{
              boxSizing: 'border-box',
              fontFamily: 'monospace',
              width: '100%',
            }}
          />
          <button
            type="button"
            className="srv-embed-copy"
            data-testid="embed-copy-iframe"
            onClick={() => copyToClipboard(iframeSnippet)}
          >
            Copy iframe code
          </button>
        </section>

        <section className="srv-embed-section">
          <h3>Web component</h3>
          <textarea
            className="srv-embed-code"
            data-testid="embed-code-component"
            aria-label="Web component embed code"
            value={componentSnippet}
            readOnly
            rows={4}
            spellCheck={false}
            style={{
              boxSizing: 'border-box',
              fontFamily: 'monospace',
              width: '100%',
            }}
          />
          <button
            type="button"
            className="srv-embed-copy"
            data-testid="embed-copy-component"
            onClick={() => copyToClipboard(componentSnippet)}
          >
            Copy web component code
          </button>
        </section>

        <p className="srv-embed-note">
          Allowed domains and connected apps are managed under Administration &gt;
          Connected apps
        </p>
      </div>
    </Dialog>
  );
}
