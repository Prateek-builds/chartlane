// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useRef, useState } from 'react';
import type {
  ChangeEvent,
  FormEvent,
  KeyboardEvent as ReactKeyboardEvent,
  ReactNode,
} from 'react';
import { navigate, routeHref, useRoute } from '../router';
import { useSession } from '../session';
import '../styles/shell.css';

export interface ShellProps {
  children: ReactNode;
}

export function Shell({ children }: ShellProps) {
  const { me, signOut, switchSite } = useSession();
  const route = useRoute();
  const [searchQuery, setSearchQuery] = useState(() =>
    route.name === 'search' ? (route.query.get('q') ?? '') : '',
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const userButtonRef = useRef<HTMLButtonElement>(null);

  // Phone layout: the navigation is a drawer; close it when the page changes or Escape is pressed.
  const routeKey = `${route.name}:${JSON.stringify(route.params)}`;
  useEffect(() => {
    setNavOpen(false);
  }, [routeKey]);

  useEffect(() => {
    if (!navOpen) {
      return undefined;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setNavOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [navOpen]);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }

    const handleOutsideClick = (event: MouseEvent) => {
      if (
        menuRef.current !== null &&
        event.target instanceof Node &&
        !menuRef.current.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        userButtonRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [menuOpen]);

  const submitSearch = (): void => {
    navigate(`/search?q=${encodeURIComponent(searchQuery)}`);
  };

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    submitSearch();
  };

  const handleSearchKeyDown = (
    event: ReactKeyboardEvent<HTMLInputElement>,
  ): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      submitSearch();
    }
  };

  const handleSiteChange = (event: ChangeEvent<HTMLSelectElement>): void => {
    void switchSite(event.target.value);
  };

  const handleSignOut = (): void => {
    setMenuOpen(false);
    void signOut();
  };

  if (me === null) {
    return null;
  }

  const adminActive = route.name.startsWith('admin-');

  return (
    <div className="srv-shell" data-testid="shell">
      <header className="srv-shell-bar">
        <button
          type="button"
          className="srv-shell-nav-toggle"
          data-testid="nav-toggle"
          aria-label={navOpen ? 'Close navigation' : 'Open navigation'}
          aria-expanded={navOpen}
          aria-controls="srv-shell-nav"
          onClick={() => setNavOpen((open) => !open)}
        >
          <span aria-hidden="true">☰</span>
        </button>
        <a
          className="srv-shell-brand"
          href={routeHref('explore')}
          aria-label="ChartLane Server home"
        >
          <span className="srv-shell-hex" aria-hidden="true">
            <svg
              viewBox="0 0 32 32"
              focusable="false"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M16 3 27 9.4v13.2L16 29 5 22.6V9.4Z" />
              <path d="M10.5 11.5h11M16 11.5v10" />
            </svg>
          </span>
          <span className="srv-shell-brand-name">ChartLane Server</span>
        </a>

        <nav
          id="srv-shell-nav"
          className="srv-shell-nav"
          aria-label="Primary navigation"
          data-open={navOpen ? 'true' : 'false'}
        >
          <form className="srv-shell-nav-search" role="search" onSubmit={handleSearchSubmit}>
            <input
              className="srv-shell-search-input"
              data-testid="nav-search-input"
              type="search"
              aria-label="Search content"
              placeholder="Search content"
              autoComplete="off"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
          </form>
          <a
            className="srv-shell-nav-link"
            data-testid="nav-explore"
            href={routeHref('explore')}
            aria-current={route.name === 'explore' ? 'page' : undefined}
          >
            Explore
          </a>
          <a
            className="srv-shell-nav-link"
            data-testid="nav-favorites"
            href={routeHref('favorites')}
            aria-current={route.name === 'favorites' ? 'page' : undefined}
          >
            Favorites
          </a>
          <a
            className="srv-shell-nav-link"
            data-testid="nav-recents"
            href={routeHref('recents')}
            aria-current={route.name === 'recents' ? 'page' : undefined}
          >
            Recents
          </a>
          <a
            className="srv-shell-nav-link"
            data-testid="nav-subscriptions"
            href={routeHref('subscriptions')}
            aria-current={route.name === 'subscriptions' ? 'page' : undefined}
          >
            Subscriptions
          </a>
          <a
            className="srv-shell-nav-link"
            data-testid="nav-collections"
            href={routeHref('collections')}
            aria-current={route.name === 'collections' || route.name === 'collection' ? 'page' : undefined}
          >
            Collections
          </a>
          <a
            className="srv-shell-nav-link"
            data-testid="nav-catalog"
            href={routeHref('catalog')}
            aria-current={route.name === 'catalog' ? 'page' : undefined}
          >
            Catalog
          </a>
          {me.isAdmin && (
            <a
              className="srv-shell-nav-link"
              data-testid="nav-admin"
              href={routeHref('admin-users')}
              aria-current={adminActive ? 'page' : undefined}
            >
              Admin
            </a>
          )}
        </nav>

        <div className="srv-shell-tools">
          <form
            className="srv-shell-search"
            role="search"
            onSubmit={handleSearchSubmit}
          >
            <input
              className="srv-shell-search-input"
              data-testid="search-input"
              type="search"
              aria-label="Search"
              placeholder="Search content"
              autoComplete="off"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={handleSearchKeyDown}
            />
            <button className="srv-shell-search-submit" type="submit">
              Search
            </button>
          </form>

          {me.sites.length > 1 && (
            <select
              className="srv-shell-site-switcher"
              data-testid="site-switcher"
              aria-label="Switch site"
              title="Switch site"
              value={me.site.contentUrl}
              onChange={handleSiteChange}
            >
              {me.sites.map((site) => (
                <option key={site.id} value={site.contentUrl}>
                  {site.name}
                </option>
              ))}
            </select>
          )}

          <div className="srv-shell-user" ref={menuRef}>
            <button
              ref={userButtonRef}
              className="srv-shell-user-button"
              data-testid="user-menu"
              type="button"
              aria-expanded={menuOpen}
              aria-controls="srv-shell-user-popup"
              aria-haspopup="menu"
              onClick={() => setMenuOpen((open) => !open)}
            >
              <span>{me.user.displayName}</span>
              <span className="srv-shell-user-chevron" aria-hidden="true">
                ▾
              </span>
            </button>

            {menuOpen && (
              <div
                id="srv-shell-user-popup"
                className="srv-shell-user-popup"
                role="menu"
                aria-label="Account"
              >
                <div className="srv-shell-user-details">
                  <span className="srv-shell-user-name">
                    {me.user.displayName}
                  </span>
                  <span className="srv-shell-user-role">{me.siteRole}</span>
                  <span className="srv-shell-user-site">{me.site.name}</span>
                </div>
                <a
                  className="srv-shell-account"
                  data-testid="my-account"
                  role="menuitem"
                  href={routeHref('account')}
                  onClick={() => setMenuOpen(false)}
                >
                  My Account
                </a>
                <button
                  className="srv-shell-signout"
                  data-testid="signout"
                  type="button"
                  role="menuitem"
                  onClick={handleSignOut}
                >
                  Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {navOpen && (
        <div
          className="srv-shell-scrim"
          data-testid="nav-scrim"
          onClick={() => setNavOpen(false)}
          aria-hidden="true"
        />
      )}

      <main className="srv-shell-body">{children}</main>
    </div>
  );
}
