// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ZoneProps } from './ZoneProps';
import type { Zone2 } from './spec2';

function makeZone(overrides: Partial<Zone2> = {}): Zone2 {
  return {
    id: 'zone-1',
    type: 'container',
    ...overrides,
  } as Zone2;
}

function setup(
  zone: Zone2,
  zones: Zone2[] = [zone],
  sheets: string[] = ['Sheet 1', 'Sheet 2'],
) {
  const onChange = vi.fn();
  render(
    <ZoneProps
      zone={zone}
      zones={zones}
      sheets={sheets}
      onChange={onChange}
    />,
  );

  return { onChange };
}

function input(label: string): HTMLInputElement {
  return screen.getByLabelText(label) as HTMLInputElement;
}

function select(label: string): HTMLSelectElement {
  return screen.getByLabelText(label) as HTMLSelectElement;
}

afterEach(() => {
  cleanup();
});

describe('ZoneProps', () => {
  it('edits outer and inner padding and background', () => {
    const zone = makeZone({
      padding: { outer: 4, inner: 2 },
      background: '#ff0000',
    });
    const { onChange } = setup(zone);

    expect(input('Outer padding').value).toBe('4');
    expect(input('Outer padding').getAttribute('min')).toBe('0');
    expect(input('Inner padding').value).toBe('2');
    expect(input('Inner padding').getAttribute('min')).toBe('0');
    expect(input('Background').type).toBe('color');
    expect(input('No background').checked).toBe(false);

    fireEvent.change(input('Outer padding'), { target: { value: '8' } });
    expect(onChange).toHaveBeenLastCalledWith({
      padding: { outer: 8, inner: 2 },
    });

    fireEvent.change(input('Inner padding'), { target: { value: '6' } });
    expect(onChange).toHaveBeenLastCalledWith({
      padding: { outer: 4, inner: 6 },
    });

    fireEvent.change(input('Background'), {
      target: { value: '#00ff00' },
    });
    expect(onChange).toHaveBeenLastCalledWith({ background: '#00ff00' });

    fireEvent.click(input('No background'));
    expect(onChange).toHaveBeenLastCalledWith({ background: null });
  });

  it('restores a background colour when No background is cleared', () => {
    const { onChange } = setup(makeZone({ background: null }));

    expect(input('No background').checked).toBe(true);
    expect(input('Background').value).toBe('#ffffff');

    fireEvent.click(input('No background'));
    expect(onChange).toHaveBeenCalledWith({ background: '#ffffff' });
  });

  it('edits every border property and removes the border', () => {
    const zone = makeZone({
      border: { color: '#112233', width: 2, style: 'dashed' },
    });
    const { onChange } = setup(zone);

    expect(input('Border').checked).toBe(true);
    expect(input('Border colour').type).toBe('color');
    expect(input('Border colour').value).toBe('#112233');
    expect(input('Border width').value).toBe('2');
    expect(select('Border style').value).toBe('dashed');

    fireEvent.change(input('Border colour'), {
      target: { value: '#445566' },
    });
    expect(onChange).toHaveBeenLastCalledWith({
      border: { color: '#445566', width: 2, style: 'dashed' },
    });

    fireEvent.change(input('Border width'), { target: { value: '3' } });
    expect(onChange).toHaveBeenLastCalledWith({
      border: { color: '#112233', width: 3, style: 'dashed' },
    });

    fireEvent.change(select('Border style'), {
      target: { value: 'dotted' },
    });
    expect(onChange).toHaveBeenLastCalledWith({
      border: { color: '#112233', width: 2, style: 'dotted' },
    });

    fireEvent.click(input('Border'));
    expect(onChange).toHaveBeenLastCalledWith({ border: undefined });
  });

  it('creates a usable border when the Border checkbox is enabled', () => {
    const { onChange } = setup(makeZone({ border: undefined }));

    expect(input('Border').checked).toBe(false);
    fireEvent.click(input('Border'));

    expect(onChange).toHaveBeenCalledWith({
      border: { color: '#000000', width: 1, style: 'solid' },
    });
  });

  it('handles title, caption, and visibility defaults and changes', () => {
    const { onChange } = setup(makeZone({ visible: false }));

    expect(input('Show title').id).toBe('showTitle');
    expect(input('Show title').checked).toBe(true);
    expect(input('Show caption').id).toBe('showCaption');
    expect(input('Show caption').checked).toBe(false);
    expect(input('Visible').checked).toBe(false);

    fireEvent.click(input('Show title'));
    expect(onChange).toHaveBeenLastCalledWith({ showTitle: false });

    fireEvent.click(input('Show caption'));
    expect(onChange).toHaveBeenLastCalledWith({ showCaption: true });

    fireEvent.click(input('Visible'));
    expect(onChange).toHaveBeenLastCalledWith({ visible: true });
  });

  it('shows and edits the sheet fit options', () => {
    const { onChange } = setup(
      makeZone({ type: 'sheet', fit: 'fit_width' }),
    );

    const fit = select('Fit');
    expect(fit.value).toBe('fit_width');
    expect(Array.from(fit.options, (option) => option.textContent)).toEqual([
      'Standard',
      'Fit width',
      'Fit height',
      'Entire view',
    ]);
    expect(Array.from(fit.options, (option) => option.value)).toEqual([
      'standard',
      'fit_width',
      'fit_height',
      'entire',
    ]);

    fireEvent.change(fit, { target: { value: 'entire' } });
    expect(onChange).toHaveBeenCalledWith({ fit: 'entire' });
  });

  it('toggles whether a sheet zone is used as a filter', () => {
    const { onChange } = setup(
      makeZone({ type: 'sheet', useAsFilter: true }),
    );

    expect(input('Use as filter').checked).toBe(true);
    fireEvent.click(input('Use as filter'));
    expect(onChange).toHaveBeenCalledWith({ useAsFilter: false });
  });

  it('edits container distribution', () => {
    const { onChange } = setup(
      makeZone({ type: 'container', distribute: true }),
    );

    expect(input('Distribute evenly').checked).toBe(true);
    fireEvent.click(input('Distribute evenly'));
    expect(onChange).toHaveBeenCalledWith({ distribute: false });
  });

  it('edits a button label and its container toggle target', () => {
    const button = makeZone({
      id: 'button-1',
      type: 'button',
      label: 'Press',
      toggles: 'container-1',
      target: { url: 'https://old.example' },
    });
    const firstContainer = makeZone({
      id: 'container-1',
      type: 'container',
    });
    const secondContainer = makeZone({
      id: 'container-2',
      type: 'container',
    });
    const sheet = makeZone({ id: 'sheet-zone', type: 'sheet' });
    const { onChange } = setup(button, [
      button,
      firstContainer,
      secondContainer,
      sheet,
    ]);

    const action = select('Action');
    expect(action.value).toBe('toggle');
    expect(Array.from(action.options, (option) => option.textContent)).toEqual([
      'Show/hide a container',
      'Go to sheet',
      'Go to dashboard',
      'Open URL',
      'None',
    ]);

    const container = select('Container');
    expect(Array.from(container.options, (option) => option.value)).toEqual([
      '',
      'container-1',
      'container-2',
    ]);

    fireEvent.change(input('Button label'), { target: { value: 'Open' } });
    expect(onChange).toHaveBeenLastCalledWith({ label: 'Open' });

    fireEvent.change(container, { target: { value: 'container-2' } });
    expect(onChange).toHaveBeenLastCalledWith({
      toggles: 'container-2',
      target: undefined,
    });
  });

  it('changes button actions while clearing the previous target', () => {
    const button = makeZone({
      type: 'button',
      toggles: 'container-1',
    });
    const { onChange } = setup(button);

    fireEvent.change(select('Action'), { target: { value: 'url' } });
    expect(onChange).toHaveBeenCalledWith({
      target: {
        sheet: undefined,
        dashboard: undefined,
        url: '',
      },
      toggles: undefined,
    });
  });

  it('edits a button sheet target and supports the None action', () => {
    const button = makeZone({
      type: 'button',
      target: {
        sheet: 'Sheet 1',
        dashboard: 'Old dashboard',
        url: 'https://old.example',
      },
    });
    const { onChange } = setup(button);

    expect(select('Action').value).toBe('sheet');
    expect(Array.from(select('Sheet').options, (option) => option.value)).toEqual(
      ['', 'Sheet 1', 'Sheet 2'],
    );

    fireEvent.change(select('Sheet'), { target: { value: 'Sheet 2' } });
    expect(onChange).toHaveBeenLastCalledWith({
      target: {
        sheet: 'Sheet 2',
        dashboard: undefined,
        url: undefined,
      },
      toggles: undefined,
    });

    fireEvent.change(select('Action'), { target: { value: 'none' } });
    expect(onChange).toHaveBeenLastCalledWith({
      target: undefined,
      toggles: undefined,
    });
  });

  it('edits a button dashboard target', () => {
    const button = makeZone({
      type: 'button',
      target: {
        dashboard: 'Overview',
        url: 'https://old.example',
      },
    });
    const { onChange } = setup(button);

    expect(select('Action').value).toBe('dashboard');
    expect(input('Dashboard').value).toBe('Overview');

    fireEvent.change(input('Dashboard'), {
      target: { value: 'Sales dashboard' },
    });
    expect(onChange).toHaveBeenCalledWith({
      target: {
        sheet: undefined,
        dashboard: 'Sales dashboard',
        url: undefined,
      },
      toggles: undefined,
    });
  });

  it('edits a button URL target', () => {
    const button = makeZone({
      type: 'button',
      target: { url: 'https://old.example' },
    });
    const { onChange } = setup(button);

    expect(select('Action').value).toBe('url');
    fireEvent.change(input('URL'), {
      target: { value: 'https://new.example/path' },
    });

    expect(onChange).toHaveBeenCalledWith({
      target: {
        sheet: undefined,
        dashboard: undefined,
        url: 'https://new.example/path',
      },
      toggles: undefined,
    });
  });

  it('edits image source, fit, and link URL', () => {
    const zone = makeZone({
      type: 'image',
      src: 'https://images.example/old.png',
      fit: 'standard',
      target: {
        url: 'https://old.example',
        sheet: 'Keep me',
      },
    });
    const { onChange } = setup(zone);

    fireEvent.change(input('Image URL'), {
      target: { value: 'https://images.example/new.png' },
    });
    expect(onChange).toHaveBeenLastCalledWith({
      src: 'https://images.example/new.png',
    });

    fireEvent.change(select('Fit'), { target: { value: 'fit_height' } });
    expect(onChange).toHaveBeenLastCalledWith({ fit: 'fit_height' });

    fireEvent.change(input('Link URL'), {
      target: { value: 'https://new.example' },
    });
    expect(onChange).toHaveBeenLastCalledWith({
      target: {
        url: 'https://new.example',
        sheet: 'Keep me',
      },
    });
  });

  it('edits a web zone URL', () => {
    const { onChange } = setup(
      makeZone({ type: 'web', url: 'https://old.example' }),
    );

    expect(input('URL').value).toBe('https://old.example');
    fireEvent.change(input('URL'), {
      target: { value: 'https://new.example' },
    });
    expect(onChange).toHaveBeenCalledWith({ url: 'https://new.example' });
  });

  it('edits text zone content in a textarea', () => {
    const { onChange } = setup(
      makeZone({ type: 'text', text: 'Original text' }),
    );

    const text = screen.getByLabelText('Text') as HTMLTextAreaElement;
    expect(text.tagName).toBe('TEXTAREA');
    expect(text.value).toBe('Original text');

    fireEvent.change(text, { target: { value: 'Updated text' } });
    expect(onChange).toHaveBeenCalledWith({ text: 'Updated text' });
  });

  it('shows and edits integer geometry for a floating zone', () => {
    const zone = makeZone({
      floating: true,
      x: 10,
      y: 20,
      w: 300,
      h: 200,
    });
    const { onChange } = setup(zone);

    expect(input('Position X').type).toBe('number');
    expect(input('Position X').value).toBe('10');
    expect(input('Position X').min).toBe('0');
    expect(input('Position X').step).toBe('1');
    expect(input('Position Y').value).toBe('20');
    expect(input('Position Y').min).toBe('0');
    expect(input('Position Y').step).toBe('1');
    expect(input('Width').value).toBe('300');
    expect(input('Width').min).toBe('1');
    expect(input('Width').step).toBe('1');
    expect(input('Height').value).toBe('200');
    expect(input('Height').min).toBe('1');
    expect(input('Height').step).toBe('1');

    fireEvent.change(input('Position X'), { target: { value: '15' } });
    expect(onChange).toHaveBeenLastCalledWith({ x: 15 });

    fireEvent.change(input('Position Y'), { target: { value: '25' } });
    expect(onChange).toHaveBeenLastCalledWith({ y: 25 });

    fireEvent.change(input('Width'), { target: { value: '640' } });
    expect(onChange).toHaveBeenLastCalledWith({ w: 640 });

    fireEvent.change(input('Height'), { target: { value: '480' } });
    expect(onChange).toHaveBeenLastCalledWith({ h: 480 });
  });

  it('uses valid defaults for floating zone geometry', () => {
    setup(makeZone({ floating: true }));

    expect(input('Position X').value).toBe('0');
    expect(input('Position Y').value).toBe('0');
    expect(input('Width').value).toBe('1');
    expect(input('Height').value).toBe('1');
  });

  it('does not show floating geometry or layer controls for tiled zones', () => {
    setup(makeZone({ floating: false }));

    expect(screen.queryByLabelText('Position X')).toBeNull();
    expect(screen.queryByLabelText('Position Y')).toBeNull();
    expect(screen.queryByLabelText('Width')).toBeNull();
    expect(screen.queryByLabelText('Height')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Layer' })).toBeNull();
  });

  it('brings a floating zone to the front and sends it to the back', () => {
    const zone = makeZone({
      id: 'zone-1',
      floating: true,
      order: 2,
    });
    const zones = [
      zone,
      makeZone({ id: 'zone-2', order: 7 }),
      makeZone({ id: 'zone-3', order: -4 }),
      makeZone({ id: 'zone-4' }),
    ];
    const { onChange } = setup(zone, zones);

    expect(screen.getByRole('group', { name: 'Layer' })).toBeTruthy();

    fireEvent.click(
      screen.getByRole('button', { name: 'Bring to front' }),
    );
    expect(onChange).toHaveBeenLastCalledWith({ order: 8 });

    fireEvent.click(screen.getByRole('button', { name: 'Send to back' }));
    expect(onChange).toHaveBeenLastCalledWith({ order: -5 });
  });

  it('counts zones without an order as zero when changing layers', () => {
    const zone = makeZone({ id: 'zone-1', floating: true });
    const orderedZone = makeZone({ id: 'zone-2', order: 5 });
    const { onChange } = setup(zone, [zone, orderedZone]);

    fireEvent.click(
      screen.getByRole('button', { name: 'Bring to front' }),
    );
    expect(onChange).toHaveBeenLastCalledWith({ order: 6 });

    fireEvent.click(screen.getByRole('button', { name: 'Send to back' }));
    expect(onChange).toHaveBeenLastCalledWith({ order: -1 });
  });
});
