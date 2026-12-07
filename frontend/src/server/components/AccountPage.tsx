// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useId, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { serverApi } from '../serverApi';
import type { Profile } from '../account';
import { useSession } from '../session';
import { useToast } from './Toast';
import '../styles/account.css';

const START_PAGE_LABELS: Record<string, string> = {
  explore: 'Explore',
  favorites: 'Favorites',
  recents: 'Recents',
  subscriptions: 'Subscriptions',
  catalog: 'Catalog',
};

const LANGUAGE_LABELS: Record<string, string> = { en: 'English' };

function timeZones(current: string): string[] {
  let zones: string[] = [];
  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
    zones = supported ? supported('timeZone') : [];
  } catch {
    zones = [];
  }
  if (zones.length === 0) {
    zones = ['UTC', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Asia/Kolkata', 'Asia/Tokyo', 'Australia/Sydney'];
  }
  const all = new Set(['UTC', ...zones]);
  all.add(current);
  return Array.from(all).sort();
}

/** My Account: name, email, time zone, language and the page to start on after signing in. */
export function AccountPage() {
  const { refresh } = useSession();
  const { show } = useToast();
  const id = useId();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [timeZone, setTimeZone] = useState('UTC');
  const [language, setLanguage] = useState('en');
  const [startPage, setStartPage] = useState('explore');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordBusy, setPasswordBusy] = useState(false);

  function fill(next: Profile): void {
    setProfile(next);
    setDisplayName(next.displayName);
    setEmail(next.email ?? '');
    setTimeZone(next.preferences.timeZone);
    setLanguage(next.preferences.language);
    setStartPage(next.preferences.startPage);
  }

  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => serverApi.profile())
      .then((next) => active && fill(next))
      .catch((cause: unknown) => active && setError(cause instanceof Error ? cause.message : 'Could not load your account'));
    return () => {
      active = false;
    };
  }, []);

  const zones = useMemo(() => timeZones(timeZone), [timeZone]);

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (profile === null || saving) return;
    setSaving(true);
    setError(null);
    try {
      const next = await serverApi.updateProfile({
        ...(profile.identityManaged ? {} : { displayName, email }),
        timeZone,
        language,
        startPage,
      });
      fill(next);
      await refresh();
      show('Account settings saved.', 'success');
    } catch (cause: unknown) {
      setError(cause instanceof Error && cause.message ? cause.message : 'Could not save your account');
    } finally {
      setSaving(false);
    }
  }

  async function changePassword(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (passwordBusy) return;
    if (newPassword.length < 8) {
      setPasswordError('The new password must contain at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('The new passwords do not match.');
      return;
    }
    setPasswordBusy(true);
    setPasswordError(null);
    try {
      await serverApi.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      show('Password changed. Your other sessions were signed out.', 'success');
    } catch (cause: unknown) {
      setPasswordError(cause instanceof Error && cause.message ? cause.message : 'Could not change the password.');
    } finally {
      setPasswordBusy(false);
    }
  }

  if (profile === null) {
    return error !== null ? (
      <p className="srv-error" role="alert" data-testid="account-error">{error}</p>
    ) : (
      <p className="srv-muted" role="status">Loading your account…</p>
    );
  }

  return (
    <div className="srv-account-page" data-testid="account-page">
      <h1 className="srv-account-title">My Account</h1>
      <form className="srv-account-form" onSubmit={(event) => void save(event)}>
        <div className="srv-account-field">
          <label htmlFor={`${id}-username`}>Username</label>
          <input id={`${id}-username`} data-testid="account-username" type="text" value={profile.username} readOnly />
        </div>
        <div className="srv-account-field">
          <label htmlFor={`${id}-name`}>Full name</label>
          <input id={`${id}-name`} data-testid="account-name" type="text" value={displayName} disabled={profile.identityManaged || saving} onChange={(event) => setDisplayName(event.target.value)} />
        </div>
        <div className="srv-account-field">
          <label htmlFor={`${id}-email`}>Email</label>
          <input id={`${id}-email`} data-testid="account-email" type="email" value={email} disabled={profile.identityManaged || saving} onChange={(event) => setEmail(event.target.value)} />
        </div>
        {profile.identityManaged && (
          <p className="srv-muted" data-testid="account-managed">
            Your name and email come from your organisation's directory ({profile.authSource}) and cannot be changed here.
          </p>
        )}
        <div className="srv-account-field">
          <label htmlFor={`${id}-zone`}>Time zone</label>
          <select id={`${id}-zone`} data-testid="account-timezone" value={timeZone} disabled={saving} onChange={(event) => setTimeZone(event.target.value)}>
            {zones.map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </select>
        </div>
        <div className="srv-account-field">
          <label htmlFor={`${id}-language`}>Language</label>
          <select id={`${id}-language`} data-testid="account-language" value={language} disabled={saving} onChange={(event) => setLanguage(event.target.value)}>
            {profile.options.languages.map((code) => (
              <option key={code} value={code}>
                {LANGUAGE_LABELS[code] ?? code}
              </option>
            ))}
          </select>
        </div>
        <div className="srv-account-field">
          <label htmlFor={`${id}-start`}>Start page</label>
          <select id={`${id}-start`} data-testid="account-startpage" value={startPage} disabled={saving} onChange={(event) => setStartPage(event.target.value)}>
            {profile.options.startPages.map((page) => (
              <option key={page} value={page}>
                {START_PAGE_LABELS[page] ?? page}
              </option>
            ))}
          </select>
        </div>
        {error !== null && (
          <p className="srv-error" role="alert" data-testid="account-error">
            {error}
          </p>
        )}
        <div className="srv-account-actions">
          <button type="submit" className="srv-btn srv-btn-primary" data-testid="account-save" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>

      {!profile.identityManaged && (
        <form className="srv-account-form srv-account-password" data-testid="account-password-form" onSubmit={(event) => void changePassword(event)}>
          <h2 className="srv-account-subtitle">Change password</h2>
          <div className="srv-account-field">
            <label htmlFor={`${id}-pw-current`}>Current password</label>
            <input id={`${id}-pw-current`} data-testid="account-pw-current" type="password" autoComplete="current-password" value={currentPassword} disabled={passwordBusy} onChange={(event) => setCurrentPassword(event.target.value)} />
          </div>
          <div className="srv-account-field">
            <label htmlFor={`${id}-pw-new`}>New password</label>
            <input id={`${id}-pw-new`} data-testid="account-pw-new" type="password" autoComplete="new-password" value={newPassword} disabled={passwordBusy} onChange={(event) => setNewPassword(event.target.value)} />
          </div>
          <div className="srv-account-field">
            <label htmlFor={`${id}-pw-confirm`}>Confirm new password</label>
            <input id={`${id}-pw-confirm`} data-testid="account-pw-confirm" type="password" autoComplete="new-password" value={confirmPassword} disabled={passwordBusy} onChange={(event) => setConfirmPassword(event.target.value)} />
          </div>
          {passwordError !== null && (
            <p className="srv-error" role="alert" data-testid="account-pw-error">
              {passwordError}
            </p>
          )}
          <div className="srv-account-actions">
            <button type="submit" className="srv-btn srv-btn-primary" data-testid="account-pw-save" disabled={passwordBusy || !currentPassword || !newPassword}>
              {passwordBusy ? 'Changing…' : 'Change password'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
