// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmbedCodeDialog } from './EmbedCodeDialog';
import { buildEmbedUrl } from './embedUrl';

const WORKBOOK_ID = 17;
const VIEW = 'Sales / Overview';
const NOTE =
  'Allowed domains and connected apps are managed under Administration > Connected apps';

function renderDialog() {
  const onClose = vi.fn();
  render(
    <EmbedCodeDialog
      workbookId={WORKBOOK_ID}
      view={VIEW}
      onClose={onClose}
    />,
  );
  return { onClose };
}

function readCode(testId: string): string {
  const element = screen.getByTestId(testId);
  if (element instanceof HTMLTextAreaElement) {
    return element.value;
  }
  return element.textContent ?? '';
}

function installClipboardMock() {
  const writeText = vi.fn((_text: string) => Promise.resolve());
  const previousDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    'clipboard',
  );

  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });

  return {
    writeText,
    restore() {
      if (previousDescriptor) {
        Object.defineProperty(navigator, 'clipboard', previousDescriptor);
      } else {
        Reflect.deleteProperty(navigator, 'clipboard');
      }
    },
  };
}

afterEach(() => {
  cleanup();
});

describe('EmbedCodeDialog', () => {
  it('renders the default options and read-only embed snippets', () => {
    renderDialog();

    const origin = window.location.origin;
    const url = buildEmbedUrl(origin, WORKBOOK_ID, VIEW);

    expect(screen.getByTestId('embed-code-dialog')).toBeTruthy();
    expect(
      (screen.getByTestId('embed-opt-toolbar') as HTMLSelectElement).value,
    ).toBe('top');
    expect(
      (screen.getByTestId('embed-opt-tabs') as HTMLInputElement).checked,
    ).toBe(false);
    expect(
      (screen.getByTestId('embed-opt-device') as HTMLSelectElement).value,
    ).toBe('default');

    expect(readCode('embed-code-iframe')).toBe(
      `<iframe src="${url}" width="100%" height="700" style="border:0"></iframe>`,
    );
    expect(readCode('embed-code-component')).toBe(
      `<script src="${origin}/embed/chartlane-embed.js"></script>\n` +
        `<chartlane-viz src="${url}"></chartlane-viz>`,
    );
    expect(
      (screen.getByTestId('embed-code-iframe') as HTMLTextAreaElement)
        .readOnly,
    ).toBe(true);
    expect(
      (screen.getByTestId('embed-code-component') as HTMLTextAreaElement)
        .readOnly,
    ).toBe(true);
    expect(screen.getByText(NOTE)).toBeTruthy();
  });

  it('updates both snippets live and emits only non-default component attributes', () => {
    renderDialog();

    fireEvent.change(screen.getByTestId('embed-opt-toolbar'), {
      target: { value: 'bottom' },
    });
    fireEvent.click(screen.getByTestId('embed-opt-tabs'));
    fireEvent.change(screen.getByTestId('embed-opt-device'), {
      target: { value: 'phone' },
    });

    const origin = window.location.origin;
    const url = buildEmbedUrl(origin, WORKBOOK_ID, VIEW, {
      toolbar: 'bottom',
      tabs: false,
      device: 'phone',
    });

    expect(readCode('embed-code-iframe')).toBe(
      `<iframe src="${url}" width="100%" height="700" style="border:0"></iframe>`,
    );
    expect(readCode('embed-code-component')).toBe(
      `<script src="${origin}/embed/chartlane-embed.js"></script>\n` +
        `<chartlane-viz src="${url}" toolbar="bottom" hide-tabs device="phone"></chartlane-viz>`,
    );

    fireEvent.change(screen.getByTestId('embed-opt-toolbar'), {
      target: { value: 'top' },
    });

    const topToolbarUrl = buildEmbedUrl(origin, WORKBOOK_ID, VIEW, {
      toolbar: 'top',
      tabs: false,
      device: 'phone',
    });

    expect(readCode('embed-code-component')).toBe(
      `<script src="${origin}/embed/chartlane-embed.js"></script>\n` +
        `<chartlane-viz src="${topToolbarUrl}" hide-tabs device="phone"></chartlane-viz>`,
    );
  });

  it('copies the exact iframe and web component snippets', () => {
    const clipboard = installClipboardMock();

    try {
      renderDialog();

      const iframeSnippet = readCode('embed-code-iframe');
      const componentSnippet = readCode('embed-code-component');

      fireEvent.click(screen.getByTestId('embed-copy-iframe'));
      fireEvent.click(screen.getByTestId('embed-copy-component'));

      expect(clipboard.writeText).toHaveBeenCalledTimes(2);
      expect(clipboard.writeText).toHaveBeenNthCalledWith(1, iframeSnippet);
      expect(clipboard.writeText).toHaveBeenNthCalledWith(
        2,
        componentSnippet,
      );
    } finally {
      clipboard.restore();
    }
  });

  it('uses the dialog close behavior', () => {
    const { onClose } = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
