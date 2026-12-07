// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../serverApi';
import { SignIn } from './SignIn';

vi.mock('../serverApi', () => {
  class ApiError extends Error {
    status: number;

    constructor(status: number, message: string) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
    }
  }

  return { ApiError, serverApi: {} };
});

function fillForm() {
  fireEvent.change(screen.getByTestId('signin-username'), {
    target: { value: 'alice' },
  });
  fireEvent.change(screen.getByTestId('signin-password'), {
    target: { value: 'secret' },
  });
}

const ssoErrorCases = [
  {
    code: 'disabled',
    message: 'Single sign-on is not enabled',
  },
  {
    code: 'bad_response',
    message: 'The identity provider response could not be verified',
  },
  {
    code: 'bad_state',
    message: 'The sign-in attempt expired, please try again',
  },
  {
    code: 'replay',
    message: 'This sign-in response was already used',
  },
  {
    code: 'no_username',
    message: 'The identity provider did not send a username',
  },
  {
    code: 'idp_unreachable',
    message: 'The identity provider could not be reached',
  },
  {
    code: 'not_licensed',
    message: 'You are not licensed for this site',
  },
  {
    code: 'inactive',
    message: 'This account is deactivated',
  },
  {
    code: 'unexpected_error',
    message: 'Single sign-on failed',
  },
];

describe('SignIn', () => {
  it('renders labelled fields and focuses the username', () => {
    render(<SignIn onSignIn={vi.fn(async () => {})} />);

    expect(screen.getByRole('heading', { name: 'ChartLane Server' })).toBeInTheDocument();
    expect(screen.getByLabelText('Username')).toBe(screen.getByTestId('signin-username'));
    expect(screen.getByLabelText('Password')).toBe(screen.getByTestId('signin-password'));
    expect(screen.getByTestId('signin-username')).toHaveFocus();
  });

  it('submits the entered credentials through the form', async () => {
    const onSignIn = vi.fn(async (_username: string, _password: string) => {});
    render(<SignIn onSignIn={onSignIn} />);
    fillForm();

    fireEvent.submit(screen.getByTestId('signin-form'));

    await waitFor(() => expect(onSignIn).toHaveBeenCalledWith('alice', 'secret'));
  });

  it('shows the standard message for an authentication failure', async () => {
    const onSignIn = vi.fn(async () => {
      throw new ApiError(401, 'Bad credentials');
    });
    render(<SignIn onSignIn={onSignIn} />);
    fillForm();

    fireEvent.submit(screen.getByTestId('signin-form'));

    expect(await screen.findByTestId('signin-error')).toHaveTextContent(
      'Invalid username or password',
    );
    expect(screen.getByTestId('signin-submit')).toBeEnabled();
  });

  it('shows other API error messages', async () => {
    const onSignIn = vi.fn(async () => {
      throw new ApiError(500, 'Server unavailable');
    });
    render(<SignIn onSignIn={onSignIn} />);
    fillForm();

    fireEvent.submit(screen.getByTestId('signin-form'));

    expect(await screen.findByTestId('signin-error')).toHaveTextContent('Server unavailable');
  });

  it('disables the submit button and prevents duplicate submissions while busy', () => {
    const onSignIn = vi.fn(
      (_username: string, _password: string) => new Promise<void>(() => {}),
    );
    render(<SignIn onSignIn={onSignIn} />);
    fillForm();

    fireEvent.click(screen.getByTestId('signin-submit'));
    fireEvent.submit(screen.getByTestId('signin-form'));

    expect(screen.getByTestId('signin-submit')).toBeDisabled();
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('renders a separator and secondary-button links for SSO providers', () => {
    const samlUrl = 'https://chartlane.example.test/auth/saml/login?site=default';
    const oidcUrl = 'https://chartlane.example.test/auth/oidc/login';

    render(
      <SignIn
        onSignIn={vi.fn(async () => {})}
        ssoProviders={[
          { protocol: 'saml', label: 'Corporate SAML', loginUrl: samlUrl },
          { protocol: 'oidc', label: 'Corporate OIDC', loginUrl: oidcUrl },
        ]}
      />,
    );

    expect(screen.getByText('or')).toBeInTheDocument();

    const samlLink = screen.getByRole('link', { name: 'Sign in with Corporate SAML' });
    expect(samlLink).toBe(screen.getByTestId('signin-sso-saml'));
    expect(samlLink).toHaveClass('srv-signin-sso-button');
    expect(samlLink).toHaveAttribute('href', samlUrl);
    expect(samlLink).not.toHaveAttribute('target');

    const oidcLink = screen.getByRole('link', { name: 'Sign in with Corporate OIDC' });
    expect(oidcLink).toBe(screen.getByTestId('signin-sso-oidc'));
    expect(oidcLink).toHaveClass('srv-signin-sso-button');
    expect(oidcLink).toHaveAttribute('href', oidcUrl);
    expect(oidcLink).not.toHaveAttribute('target');
  });

  it('does not render the SSO section for an empty provider list', () => {
    render(<SignIn onSignIn={vi.fn(async () => {})} ssoProviders={[]} />);

    expect(screen.queryByText('or')).not.toBeInTheDocument();
    expect(screen.queryByTestId('signin-sso-saml')).not.toBeInTheDocument();
    expect(screen.queryByTestId('signin-sso-oidc')).not.toBeInTheDocument();
  });

  it.each(ssoErrorCases)('shows the SSO error message for $code', ({ code, message }) => {
    render(<SignIn onSignIn={vi.fn(async () => {})} ssoError={code} />);

    const alert = screen.getByTestId('signin-sso-error');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveClass('srv-signin-error');
    expect(alert).toHaveTextContent(message);
    expect(screen.getByRole('alert')).toBe(alert);
  });
});
