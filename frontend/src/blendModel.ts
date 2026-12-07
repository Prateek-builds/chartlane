// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { BlendSpec, SheetSpec } from './types';

type BlendSecondary = BlendSpec['secondaries'][number];

export function role(
  sheet: SheetSpec,
  datasourceId: string,
): 'primary' | 'secondary' | null {
  if (sheet.datasource === datasourceId) {
    return 'primary';
  }

  if (
    sheet.blend?.secondaries.some(
      (secondary) => secondary.datasource === datasourceId,
    )
  ) {
    return 'secondary';
  }

  return null;
}

export function linkState(
  sheet: SheetSpec,
  datasourceId: string,
  field: string,
): 'active' | 'inactive' | null {
  const blend = sheet.blend;
  if (!blend) {
    return null;
  }

  if (datasourceId === sheet.datasource) {
    let found = false;

    for (const secondary of blend.secondaries) {
      for (const link of secondary.links) {
        if (link.primaryField !== field) {
          continue;
        }

        found = true;
        if (link.active) {
          return 'active';
        }
      }
    }

    return found ? 'inactive' : null;
  }

  const secondary = blend.secondaries.find(
    (candidate) => candidate.datasource === datasourceId,
  );
  const link = secondary?.links.find(
    (candidate) => candidate.secondaryField === field,
  );

  if (!link) {
    return null;
  }

  return link.active ? 'active' : 'inactive';
}

export function toggleLink(
  sheet: SheetSpec,
  datasourceId: string,
  field: string,
): SheetSpec {
  const blend = sheet.blend;
  if (!blend) {
    return sheet;
  }

  if (datasourceId === sheet.datasource) {
    const state = linkState(sheet, datasourceId, field);
    if (state === null) {
      return sheet;
    }

    // A primary field represents all of its links. Toggle them together so
    // that a mixed active/inactive state first becomes fully inactive.
    const active = state === 'inactive';
    const secondaries = blend.secondaries.map((secondary) => {
      let changed = false;
      const links = secondary.links.map((link) => {
        if (link.primaryField !== field || link.active === active) {
          return link;
        }

        changed = true;
        return { ...link, active };
      });

      return changed ? { ...secondary, links } : secondary;
    });

    return {
      ...sheet,
      blend: {
        ...blend,
        secondaries,
      },
    };
  }

  const secondaryIndex = blend.secondaries.findIndex(
    (secondary) => secondary.datasource === datasourceId,
  );
  if (secondaryIndex < 0) {
    return sheet;
  }

  const secondary = blend.secondaries[secondaryIndex];
  const linkIndex = secondary.links.findIndex(
    (link) => link.secondaryField === field,
  );

  let nextSecondary: BlendSecondary;
  if (linkIndex < 0) {
    nextSecondary = {
      ...secondary,
      links: [
        ...secondary.links,
        {
          primaryField: field,
          secondaryField: field,
          active: true,
        },
      ],
    };
  } else {
    nextSecondary = {
      ...secondary,
      links: secondary.links.map((link, index) =>
        index === linkIndex ? { ...link, active: !link.active } : link,
      ),
    };
  }

  const secondaries = blend.secondaries.slice();
  secondaries[secondaryIndex] = nextSecondary;

  return {
    ...sheet,
    blend: {
      ...blend,
      secondaries,
    },
  };
}

export function defaultLinks(
  primaryFields: string[],
  secondaryFields: string[],
): Array<{
  primaryField: string;
  secondaryField: string;
  active: true;
}> {
  const links: Array<{
    primaryField: string;
    secondaryField: string;
    active: true;
  }> = [];

  for (const primaryField of primaryFields) {
    const normalizedPrimary = primaryField.toLowerCase();
    const secondaryField = secondaryFields.find(
      (candidate) => candidate.toLowerCase() === normalizedPrimary,
    );

    if (secondaryField !== undefined) {
      links.push({
        primaryField,
        secondaryField,
        active: true,
      });
    }
  }

  return links;
}

export function addSecondary(
  sheet: SheetSpec,
  datasourceId: string,
  primaryFields: string[],
  secondaryFields: string[],
): SheetSpec {
  const blend = sheet.blend;

  if (!blend) {
    return {
      ...sheet,
      blend: {
        primary: sheet.datasource,
        secondaries: [
          {
            datasource: datasourceId,
            links: defaultLinks(primaryFields, secondaryFields),
          },
        ],
      },
    };
  }

  if (
    blend.secondaries.some(
      (secondary) => secondary.datasource === datasourceId,
    )
  ) {
    if (blend.primary === sheet.datasource) {
      return sheet;
    }

    return {
      ...sheet,
      blend: {
        ...blend,
        primary: sheet.datasource,
      },
    };
  }

  return {
    ...sheet,
    blend: {
      ...blend,
      primary: sheet.datasource,
      secondaries: [
        ...blend.secondaries,
        {
          datasource: datasourceId,
          links: defaultLinks(primaryFields, secondaryFields),
        },
      ],
    },
  };
}
