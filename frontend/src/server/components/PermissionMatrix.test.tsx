// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PermissionRule } from '../types';
import { PermissionMatrix } from './PermissionMatrix';

vi.mock('../serverApi', () => ({ serverApi: {} }));

describe('PermissionMatrix', () => {
  it('renders grantees, capability labels, and all three cell states', () => {
    const rules: PermissionRule[] = [
      {
        granteeType: 'user',
        granteeId: 7,
        granteeName: 'Ada',
        capabilities: { Read: 'allow' },
      },
      {
        granteeType: 'group',
        granteeId: 2,
        granteeName: 'Analysts',
        capabilities: { CustomCap: 'deny' },
      },
    ];

    render(
      <PermissionMatrix
        caps={['Read', 'CustomCap']}
        rules={rules}
        readOnly={false}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByRole('columnheader', { name: 'View' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'CustomCap' })).toBeInTheDocument();
    expect(screen.getByTestId('perm-row-user-7')).toHaveTextContent('Ada');
    expect(screen.getByTestId('perm-row-group-2')).toHaveTextContent('Analysts');
    expect(screen.getByTestId('perm-cell-user-7-Read')).toHaveAttribute(
      'aria-label',
      'View: allow',
    );
    expect(screen.getByTestId('perm-cell-group-2-CustomCap')).toHaveAttribute(
      'aria-label',
      'CustomCap: deny',
    );
    expect(screen.getByTestId('perm-cell-user-7-CustomCap')).toHaveAttribute(
      'aria-label',
      'CustomCap: unspecified',
    );
    expect(screen.getByTestId('perm-cell-user-7-CustomCap')).toBeEmptyDOMElement();
    expect(screen.getByTestId('perm-remove-group-2')).toBeInTheDocument();
  });

  it('cycles allow, deny, and unspecified without dropping the grantee', () => {
    const onChange = vi.fn();
    const base: PermissionRule = {
      granteeType: 'user',
      granteeId: 7,
      granteeName: 'Ada',
      capabilities: {},
    };
    const allow: PermissionRule[] = [{ ...base, capabilities: { Read: 'allow' } }];
    const deny: PermissionRule[] = [{ ...base, capabilities: { Read: 'deny' } }];
    const cleared: PermissionRule[] = [{ ...base, capabilities: {} }];
    const props = { caps: ['Read'], readOnly: false, onChange };

    const { rerender } = render(<PermissionMatrix {...props} rules={[base]} />);
    fireEvent.click(screen.getByTestId('perm-cell-user-7-Read'));
    expect(onChange).toHaveBeenLastCalledWith(allow);

    rerender(<PermissionMatrix {...props} rules={allow} />);
    fireEvent.click(screen.getByTestId('perm-cell-user-7-Read'));
    expect(onChange).toHaveBeenLastCalledWith(deny);

    rerender(<PermissionMatrix {...props} rules={deny} />);
    fireEvent.click(screen.getByTestId('perm-cell-user-7-Read'));
    expect(onChange).toHaveBeenLastCalledWith(cleared);
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it('disables cells and hides remove buttons in read-only mode', () => {
    const onChange = vi.fn();
    const rules: PermissionRule[] = [
      {
        granteeType: 'user',
        granteeId: 7,
        granteeName: 'Ada',
        capabilities: { Read: 'allow' },
      },
    ];

    render(
      <PermissionMatrix caps={['Read']} rules={rules} readOnly onChange={onChange} />,
    );

    const cell = screen.getByTestId('perm-cell-user-7-Read');
    expect(cell).toBeDisabled();
    expect(screen.queryByTestId('perm-remove-user-7')).not.toBeInTheDocument();
    fireEvent.click(cell);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('removes only the selected rule', () => {
    const onChange = vi.fn();
    const ada: PermissionRule = {
      granteeType: 'user',
      granteeId: 7,
      granteeName: 'Ada',
      capabilities: {},
    };
    const analysts: PermissionRule = {
      granteeType: 'group',
      granteeId: 2,
      granteeName: 'Analysts',
      capabilities: { Read: 'deny' },
    };

    render(
      <PermissionMatrix
        caps={['Read']}
        rules={[ada, analysts]}
        readOnly={false}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByTestId('perm-remove-user-7'));

    expect(onChange).toHaveBeenCalledWith([analysts]);
  });

  it('applies a template to one grantee and shows an empty-state hint without rules', () => {
    const onChange = vi.fn();
    const rule: PermissionRule = { granteeType: 'group', granteeId: 2, granteeName: 'Analysts', capabilities: { Delete: 'allow' } };
    const { rerender } = render(
      <PermissionMatrix caps={['Read', 'Write', 'Delete']} rules={[rule]} readOnly={false} onChange={onChange} />,
    );
    fireEvent.change(screen.getByTestId('perm-template-group-2'), { target: { value: 'view' } });
    expect(onChange).toHaveBeenCalledWith([{ ...rule, capabilities: { Read: 'allow' } }]);
    expect(screen.queryByTestId('perm-empty')).not.toBeInTheDocument();

    rerender(<PermissionMatrix caps={['Read']} rules={[]} readOnly={false} onChange={onChange} />);
    expect(screen.getByTestId('perm-empty')).toHaveTextContent('No permissions are set');
  });

  it('shows no template picker when read only', () => {
    const rule: PermissionRule = { granteeType: 'user', granteeId: 1, granteeName: 'Ada', capabilities: {} };
    render(<PermissionMatrix caps={['Read']} rules={[rule]} readOnly onChange={vi.fn()} />);
    expect(screen.queryByTestId('perm-template-user-1')).not.toBeInTheDocument();
  });
});
