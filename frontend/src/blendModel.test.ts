// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { emptySheet } from './types';
import type { BlendSpec, SheetSpec } from './types';
import {
  addSecondary,
  defaultLinks,
  linkState,
  role,
  toggleLink,
} from './blendModel';

function blendFixture(): BlendSpec {
  return {
    primary: 'primary',
    secondaries: [
      {
        datasource: 'secondary-a',
        links: [
          {
            primaryField: 'Region',
            secondaryField: 'Region',
            active: false,
          },
          {
            primaryField: 'Segment',
            secondaryField: 'Segment',
            active: false,
          },
          {
            primaryField: 'Category',
            secondaryField: 'Category',
            active: true,
          },
        ],
      },
      {
        datasource: 'secondary-b',
        links: [
          {
            primaryField: 'Region',
            secondaryField: 'Area',
            active: true,
          },
          {
            primaryField: 'Sales',
            secondaryField: 'Sales',
            active: true,
          },
        ],
      },
    ],
  };
}

function makeSheet(blend: BlendSpec | null = null): SheetSpec {
  return {
    ...emptySheet('primary'),
    blend,
  };
}

describe('blendModel', () => {
  it('identifies primary, secondary, and unrelated datasources', () => {
    const sheet = makeSheet(blendFixture());

    expect(role(sheet, 'primary')).toBe('primary');
    expect(role(sheet, 'secondary-a')).toBe('secondary');
    expect(role(sheet, 'secondary-b')).toBe('secondary');
    expect(role(sheet, 'unknown')).toBeNull();
    expect(role(emptySheet('primary'), 'primary')).toBe('primary');
    expect(role(emptySheet('primary'), 'secondary-a')).toBeNull();
  });

  it('reads link state for a secondary datasource', () => {
    const sheet = makeSheet(blendFixture());

    expect(linkState(sheet, 'secondary-a', 'Category')).toBe('active');
    expect(linkState(sheet, 'secondary-a', 'Region')).toBe('inactive');
    expect(linkState(sheet, 'secondary-a', 'Missing')).toBeNull();
    expect(linkState(sheet, 'unknown', 'Category')).toBeNull();
    expect(
      linkState(emptySheet('primary'), 'secondary-a', 'Category'),
    ).toBeNull();
  });

  it('aggregates primary link state across every secondary', () => {
    const sheet = makeSheet(blendFixture());

    expect(linkState(sheet, 'primary', 'Region')).toBe('active');
    expect(linkState(sheet, 'primary', 'Segment')).toBe('inactive');
    expect(linkState(sheet, 'primary', 'Sales')).toBe('active');
    expect(linkState(sheet, 'primary', 'Missing')).toBeNull();
    expect(linkState(emptySheet('primary'), 'primary', 'Region')).toBeNull();
  });

  it('toggles an existing secondary link without mutating the sheet', () => {
    const sheet = makeSheet(blendFixture());
    const categoryLink = (value: SheetSpec) =>
      value.blend?.secondaries
        .find((secondary) => secondary.datasource === 'secondary-a')
        ?.links.find((link) => link.secondaryField === 'Category');

    const toggled = toggleLink(sheet, 'secondary-a', 'Category');

    expect(toggled).not.toBe(sheet);
    expect(toggled.blend).not.toBe(sheet.blend);
    expect(categoryLink(toggled)?.active).toBe(false);
    expect(categoryLink(sheet)?.active).toBe(true);

    const restored = toggleLink(toggled, 'secondary-a', 'Category');
    expect(categoryLink(restored)?.active).toBe(true);
    expect(categoryLink(toggled)?.active).toBe(false);
  });

  it('adds a same-named active link when a secondary field has no link', () => {
    const sheet = makeSheet(blendFixture());
    const toggled = toggleLink(sheet, 'secondary-a', 'Country');
    const originalSecondary = sheet.blend?.secondaries.find(
      (secondary) => secondary.datasource === 'secondary-a',
    );
    const nextSecondary = toggled.blend?.secondaries.find(
      (secondary) => secondary.datasource === 'secondary-a',
    );

    expect(nextSecondary?.links).toHaveLength(4);
    expect(nextSecondary?.links[3]).toEqual({
      primaryField: 'Country',
      secondaryField: 'Country',
      active: true,
    });
    expect(originalSecondary?.links).toHaveLength(3);
    expect(
      originalSecondary?.links.some(
        (link) => link.secondaryField === 'Country',
      ),
    ).toBe(false);
  });

  it('toggles all matching primary links together', () => {
    const sheet = makeSheet(blendFixture());
    const regionStates = (value: SheetSpec) =>
      value.blend?.secondaries
        .flatMap((secondary) => secondary.links)
        .filter((link) => link.primaryField === 'Region')
        .map((link) => link.active);

    const deactivated = toggleLink(sheet, 'primary', 'Region');
    expect(regionStates(deactivated)).toEqual([false, false]);
    expect(regionStates(sheet)).toEqual([false, true]);

    const activated = toggleLink(deactivated, 'primary', 'Region');
    expect(regionStates(activated)).toEqual([true, true]);
    expect(regionStates(deactivated)).toEqual([false, false]);
  });

  it('returns the original sheet when a toggle cannot change anything', () => {
    const withoutBlend = emptySheet('primary');
    expect(toggleLink(withoutBlend, 'primary', 'Region')).toBe(withoutBlend);
    expect(toggleLink(withoutBlend, 'secondary-a', 'Region')).toBe(
      withoutBlend,
    );

    const sheet = makeSheet(blendFixture());
    expect(toggleLink(sheet, 'unknown', 'Region')).toBe(sheet);
    expect(toggleLink(sheet, 'primary', 'Missing')).toBe(sheet);
  });

  it('creates default links for case-insensitive same-named fields', () => {
    expect(
      defaultLinks(
        ['Region', 'Order Date', 'Sales', 'Profit'],
        ['region', 'Sales', 'ORDER DATE', 'Amount'],
      ),
    ).toEqual([
      {
        primaryField: 'Region',
        secondaryField: 'region',
        active: true,
      },
      {
        primaryField: 'Order Date',
        secondaryField: 'ORDER DATE',
        active: true,
      },
      {
        primaryField: 'Sales',
        secondaryField: 'Sales',
        active: true,
      },
    ]);
    expect(defaultLinks([], ['Region'])).toEqual([]);
    expect(defaultLinks(['Region'], [])).toEqual([]);
  });

  it('creates a blend when adding the first secondary datasource', () => {
    const sheet = emptySheet('primary');
    const next = addSecondary(
      sheet,
      'secondary-a',
      ['Region', 'Sales'],
      ['region', 'Amount'],
    );

    expect(next.blend).toEqual({
      primary: 'primary',
      secondaries: [
        {
          datasource: 'secondary-a',
          links: [
            {
              primaryField: 'Region',
              secondaryField: 'region',
              active: true,
            },
          ],
        },
      ],
    });
    expect(sheet.blend).toBeUndefined();
  });

  it('extends an existing blend without duplicating a secondary', () => {
    const sheet = makeSheet(blendFixture());
    const next = addSecondary(
      sheet,
      'secondary-c',
      ['Region', 'Missing'],
      ['REGION'],
    );

    expect(next.blend?.primary).toBe('primary');
    expect(next.blend?.secondaries).toHaveLength(3);
    expect(next.blend?.secondaries[2]).toEqual({
      datasource: 'secondary-c',
      links: [
        {
          primaryField: 'Region',
          secondaryField: 'REGION',
          active: true,
        },
      ],
    });
    expect(sheet.blend?.secondaries).toHaveLength(2);

    const duplicate = addSecondary(
      next,
      'secondary-c',
      ['Region'],
      ['REGION'],
    );
    expect(duplicate).toBe(next);
    expect(duplicate.blend?.secondaries).toHaveLength(3);
  });
});
