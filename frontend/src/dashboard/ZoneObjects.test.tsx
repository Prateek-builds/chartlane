// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ObjectBody } from './ZoneObjects';
import type { Zone2 } from './spec2';

function makeZone(
  type: Zone2['type'],
  overrides: Partial<Zone2> = {},
): Zone2 {
  return {
    id: 'zone-1',
    type,
    ...overrides,
  } as Zone2;
}

function renderObject(zone: Zone2, hidden: Set<string> = new Set()) {
  const onToggle = vi.fn();
  const onNavigate = vi.fn();
  const onDownload = vi.fn();
  const result = render(
    <ObjectBody
      zone={zone}
      hidden={hidden}
      onToggle={onToggle}
      onNavigate={onNavigate}
      onDownload={onDownload}
    />,
  );

  return { ...result, onToggle, onNavigate, onDownload };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ObjectBody', () => {
  it('renders read-only pre-wrapped text and linkifies HTTP URLs', () => {
    const { container } = renderObject(
      makeZone('text', {
        text: 'Read https://example.com/docs then http://example.net\nSecond line',
      }),
    );

    const body = container.firstElementChild as HTMLElement;
    const links = screen.getAllByRole('link');

    expect(body.style.whiteSpace).toBe('pre-wrap');
    expect(body.querySelectorAll('br')).toHaveLength(1);
    expect(body.textContent).toContain('Second line');
    expect(
      body.querySelector('input, textarea, [contenteditable="true"]'),
    ).toBeNull();

    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      'https://example.com/docs',
      'http://example.net',
    ]);
    expect(links[0].getAttribute('target')).toBe('_blank');
    expect(links[0].getAttribute('rel')).toBe('noopener noreferrer');
    expect(links[1].getAttribute('target')).toBe('_blank');
    expect(links[1].getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('defaults text zones to 12px and left alignment', () => {
    const { container } = renderObject(
      makeZone('text', { text: 'Default formatting' }),
    );

    const body = container.firstElementChild as HTMLElement;

    expect(body.style.fontSize).toBe('12px');
    expect(body.style.textAlign).toBe('left');
  });

  it('applies text formatting and vertical-fill layout styles', () => {
    const { container } = renderObject(
      makeZone('text', {
        text: 'Formatted text',
        fontSize: 18,
        bold: true,
        italic: true,
        color: 'red',
        align: 'center',
      }),
    );

    const body = container.firstElementChild as HTMLElement;

    expect(body.style.fontSize).toBe('18px');
    expect(body.style.fontWeight).toBe('bold');
    expect(body.style.fontStyle).toBe('italic');
    expect(body.style.color).toBe('red');
    expect(body.style.textAlign).toBe('center');
    expect(body.style.height).toBe('100%');
    expect(body.style.boxSizing).toBe('border-box');
    expect(body.style.padding).toBe('4px');
    expect(body.style.overflow).toBe('hidden');
    expect(body.style.display).not.toBe('flex');
  });

  it('renders formatted runs in order with zone fallbacks and linkified URLs', () => {
    const { container } = renderObject(
      makeZone('text', {
        text: 'Unused zone text',
        fontSize: 16,
        bold: true,
        italic: true,
        color: 'red',
        runs: [
          { text: 'First\nhttps://example.com/run', italic: false },
          {
            text: ' second',
            fontSize: 22,
            bold: false,
            color: 'blue',
          },
        ],
      }),
    );

    const body = container.firstElementChild as HTMLElement;
    const runSpans = body.querySelectorAll('span');

    expect(runSpans).toHaveLength(2);
    expect(body.textContent).toBe(
      'First\nhttps://example.com/run second',
    );

    expect(runSpans[0].style.fontSize).toBe('16px');
    expect(runSpans[0].style.fontWeight).toBe('bold');
    expect(runSpans[0].style.fontStyle).toBe('normal');
    expect(runSpans[0].style.color).toBe('red');
    expect(runSpans[0].textContent).toBe(
      'First\nhttps://example.com/run',
    );

    expect(runSpans[1].style.fontSize).toBe('22px');
    expect(runSpans[1].style.fontWeight).toBe('normal');
    expect(runSpans[1].style.fontStyle).toBe('italic');
    expect(runSpans[1].style.color).toBe('blue');
    expect(runSpans[1].textContent).toBe(' second');

    const link = screen.getByRole('link', {
      name: 'https://example.com/run',
    });
    expect(runSpans[0].contains(link)).toBe(true);
    expect(link.getAttribute('href')).toBe('https://example.com/run');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it.each([
    ['fit', 'contain'],
    ['standard', 'contain'],
    ['entire', 'contain'],
    ['fit_width', 'cover'],
    ['fit_height', 'cover'],
  ] as const)('maps image fit %s to %s', (fit, expected) => {
    const { container } = renderObject(
      makeZone('image', { src: '/chart.png', fit }),
    );
    const image = container.querySelector('img') as HTMLImageElement;

    expect(image.style.objectFit).toBe(expected);
  });

  it('renders an image with its title as alt text and wraps it in its target link', () => {
    renderObject(
      makeZone('image', {
        src: 'https://images.example.com/chart.png',
        title: 'Architecture',
        target: { url: 'https://example.com/details' },
      }),
    );

    const image = screen.getByRole('img', {
      name: 'Architecture',
    }) as HTMLImageElement;
    const link = screen.getByRole('link');

    expect(image.getAttribute('src')).toBe(
      'https://images.example.com/chart.png',
    );
    expect(link.querySelector('img')).toBe(image);
    expect(link.getAttribute('href')).toBe('https://example.com/details');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('renders an image placeholder when no source is available', () => {
    renderObject(makeZone('image'));

    expect(screen.getByText('Image')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('renders a web card with the host name instead of an iframe', () => {
    const { container } = renderObject(
      makeZone('web', { url: 'https://sub.example.com/path?q=1' }),
    );

    expect(screen.getByText('sub.example.com')).toBeTruthy();
    expect(container.querySelector('iframe')).toBeNull();

    const link = screen.getByRole('link', { name: 'Open page' });
    expect(link.getAttribute('href')).toBe(
      'https://sub.example.com/path?q=1',
    );
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('renders a message when a web zone has no URL', () => {
    renderObject(makeZone('web'));

    expect(screen.getByText('No web page URL')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('renders an empty div for a blank zone', () => {
    const { container } = renderObject(makeZone('blank'));
    const blank = container.firstElementChild;

    expect(blank?.tagName).toBe('DIV');
    expect(blank?.childNodes.length).toBe(0);
  });

  it('toggles its target and reflects visibility with aria-pressed', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const zone = makeZone('button', {
      label: 'Toggle details',
      text: 'Ignored text',
      toggles: 'details-zone',
      target: { url: 'https://example.com/should-not-open' },
    });
    const harness = renderObject(zone);

    const button = screen.getByRole('button', { name: 'Toggle details' });
    expect(button.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(button);
    expect(harness.onToggle).toHaveBeenCalledWith('details-zone');
    expect(harness.onNavigate).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();

    harness.rerender(
      <ObjectBody
        zone={zone}
        hidden={new Set(['details-zone'])}
        onToggle={harness.onToggle}
        onNavigate={harness.onNavigate}
        onDownload={harness.onDownload}
      />,
    );

    expect(
      screen
        .getByRole('button', { name: 'Toggle details' })
        .getAttribute('aria-pressed'),
    ).toBe('false');
  });

  it('navigates to a sheet or dashboard before considering a target URL', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const harness = renderObject(
      makeZone('button', {
        text: 'Go to dashboard',
        target: {
          sheet: 'Sales',
          dashboard: 'Executive',
          url: 'https://example.com/should-not-open',
        },
      }),
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Go to dashboard' }),
    );

    expect(harness.onNavigate).toHaveBeenCalledWith({
      sheet: 'Sales',
      dashboard: 'Executive',
    });
    expect(harness.onToggle).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it('opens a URL target in a new tab', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const harness = renderObject(
      makeZone('button', {
        text: 'Visit site',
        target: { url: 'https://example.com/landing' },
      }),
    );

    const button = screen.getByRole('button', { name: 'Visit site' });
    expect(button.getAttribute('aria-pressed')).toBeNull();

    fireEvent.click(button);

    expect(open).toHaveBeenCalledWith(
      'https://example.com/landing',
      '_blank',
      'noopener,noreferrer',
    );
    expect(harness.onToggle).not.toHaveBeenCalled();
    expect(harness.onNavigate).not.toHaveBeenCalled();
  });

  it('disables a button with no action and explains why', () => {
    const harness = renderObject(makeZone('button'));
    const button = screen.getByRole('button', {
      name: 'Button',
    }) as HTMLButtonElement;

    expect(button.disabled).toBe(true);
    expect(button.getAttribute('title')).toBe('No target');

    fireEvent.click(button);
    expect(harness.onToggle).not.toHaveBeenCalled();
    expect(harness.onNavigate).not.toHaveBeenCalled();
    expect(harness.onDownload).not.toHaveBeenCalled();
  });

  it('uses the default download label and passes the zone to onDownload', () => {
    const zone = makeZone('download');
    const harness = renderObject(zone);

    fireEvent.click(screen.getByRole('button', { name: 'Download' }));

    expect(harness.onDownload).toHaveBeenCalledWith(zone);
  });

  it('uses a custom download label', () => {
    renderObject(makeZone('download', { label: 'Export CSV' }));

    expect(
      screen.getByRole('button', { name: 'Export CSV' }),
    ).toBeTruthy();
  });

  it('renders an extension warning with its test id and raw detail', () => {
    renderObject(
      makeZone('extension', {
        id: 'extension-7',
        raw: 'extension-manifest',
        label: 'Friendly extension name',
      }),
    );

    const box = screen.getByTestId('ext-extension-7');
    expect(box.textContent).toContain('Extension not supported');
    expect(box.textContent).toContain('extension-manifest');
    expect(box.textContent).not.toContain('Friendly extension name');
  });

  it('falls back to the extension label when raw detail is absent', () => {
    renderObject(
      makeZone('extension', {
        id: 'extension-label',
        label: 'Custom extension',
      }),
    );

    const box = screen.getByTestId('ext-extension-label');
    expect(box.textContent).toContain('Extension not supported');
    expect(box.textContent).toContain('Custom extension');
  });

  it('renders an unsupported-object warning with raw detail', () => {
    renderObject(
      makeZone('unsupported', { raw: 'unknown-zone-definition' }),
    );

    expect(screen.getByText('Unsupported object')).toBeTruthy();
    expect(screen.getByText('unknown-zone-definition')).toBeTruthy();
  });

  it.each(['sheet', 'filter', 'parameter', 'legend', 'container'] as const)(
    'returns null for %s zones',
    (type) => {
      const { container } = renderObject(makeZone(type));

      expect(container.firstChild).toBeNull();
    },
  );
});
