// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useState } from 'react';
import { useToast } from '../components/Toast';
import { serverApi } from '../serverApi';
import { useSession } from '../session';
import type { SsoOverview, SsoView } from '../sso';
import { OidcCard } from './OidcCard';
import { SamlCard } from './SamlCard';
import '../styles/sso.css';

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === 'string' ? error : 'Request failed';
}

export function SsoPage() {
  const { show } = useToast();
  const { me } = useSession();
  const isServerAdmin = me?.user.serverAdmin === true;
  const [overview, setOverview] = useState<SsoOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadOverview = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError('');

    try {
      const nextOverview = await serverApi.ssoOverview();
      setOverview(nextOverview);
    } catch (loadError) {
      const message = errorMessage(loadError);
      setOverview(null);
      setError(message);
      show(message, 'error');
    } finally {
      setLoading(false);
    }
  }, [show]);

  useEffect(() => {
    if (isServerAdmin) {
      void loadOverview();
    }
  }, [isServerAdmin, loadOverview]);

  const handleSamlSaved = useCallback((view: SsoView): void => {
    setOverview((current) =>
      current === null ? current : { ...current, saml: view },
    );
  }, []);

  const handleOidcSaved = useCallback((view: SsoView): void => {
    setOverview((current) =>
      current === null ? current : { ...current, oidc: view },
    );
  }, []);

  if (!isServerAdmin) {
    return (
      <div className="srv-sso-forbidden" data-testid="sso-forbidden">
        Server administrator required
      </div>
    );
  }

  if (loading) {
    return (
      <div className="srv-sso-loading" data-testid="sso-loading" role="status">
        Loading...
      </div>
    );
  }

  if (error.length > 0 || overview === null) {
    return (
      <div className="srv-sso-error" data-testid="sso-error" role="alert">
        {error.length > 0 ? error : 'Request failed'}
      </div>
    );
  }

  return (
    <section
      className="srv-sso-page"
      data-testid="sso-page"
      aria-labelledby="srv-sso-title"
    >
      <h1 className="srv-sso-title" id="srv-sso-title">
        Single sign-on
      </h1>
      <p className="srv-sso-intro">
        Users sign in with your identity provider. Their groups are synced at
        every sign-in, like LDAP groups.
      </p>
      <div className="srv-sso-cards">
        <SamlCard view={overview.saml} onSaved={handleSamlSaved} />
        <OidcCard view={overview.oidc} onSaved={handleOidcSaved} />
      </div>
    </section>
  );
}
