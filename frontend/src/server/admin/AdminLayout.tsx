// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { ReactNode } from 'react';
import { routeHref } from '../router';
import { useSession } from '../session';
import '../styles/admin.css';

export interface AdminLayoutProps {
  children: ReactNode;
}

export function AdminLayout({ children }: AdminLayoutProps) {
  const { me } = useSession();
  const isAdmin = me?.isAdmin ?? false;
  const isServerAdmin = me?.user.serverAdmin ?? false;

  return (
    <div className="srv-admin-layout" data-testid="admin-layout">
      <aside className="srv-admin-sidebar">
        <h2 className="srv-admin-heading">Administration</h2>
        <nav className="srv-admin-nav" aria-label="Administration">
          <a
            className="srv-admin-nav-link"
            data-testid="admin-nav-users"
            href={routeHref('admin-users')}
          >
            Users
          </a>
          <a
            className="srv-admin-nav-link"
            data-testid="admin-nav-groups"
            href={routeHref('admin-groups')}
          >
            Groups
          </a>
          {isServerAdmin ? (
            <a
              className="srv-admin-nav-link"
              data-testid="admin-nav-sites"
              href={routeHref('admin-sites')}
            >
              Sites
            </a>
          ) : null}
          {isServerAdmin ? (
            <a
              className="srv-admin-nav-link"
              data-testid="admin-nav-sso"
              href={routeHref('admin-sso')}
            >
              Single sign-on
            </a>
          ) : null}
          {isAdmin ? (
            <a
              className="srv-admin-nav-link"
              data-testid="admin-nav-status"
              href={routeHref('admin-status')}
            >
              Server status
            </a>
          ) : null}
          {isAdmin ? (
            <a
              className="srv-admin-nav-link"
              data-testid="admin-nav-embed"
              href={routeHref('admin-embed')}
            >
              Connected apps
            </a>
          ) : null}
          <a
            className="srv-admin-nav-link"
            data-testid="admin-nav-schedules"
            href={routeHref('admin-schedules')}
          >
            Schedules
          </a>
          <a
            className="srv-admin-nav-link"
            data-testid="admin-nav-tasks"
            href={routeHref('admin-tasks')}
          >
            Tasks
          </a>
          <a
            className="srv-admin-nav-link"
            data-testid="admin-nav-runs"
            href={routeHref('admin-runs')}
          >
            Runs
          </a>
          {isAdmin ? (
            <a
              className="srv-admin-nav-link"
              data-testid="admin-nav-migration"
              href="/migrate"
            >
              Server migration
            </a>
          ) : null}
          <a
            className="srv-admin-nav-link"
            data-testid="admin-nav-usage"
            href={routeHref('admin-usage')}
          >
            Usage
          </a>
          {isAdmin ? (
            <a
              className="srv-admin-nav-link"
              data-testid="admin-migration"
              href="/migrate"
            >
              Migration
            </a>
          ) : null}
        </nav>
      </aside>

      <div className="srv-admin-content">
        {isAdmin ? (
          children
        ) : (
          <div
            className="srv-admin-no-access"
            data-testid="no-access"
            role="alert"
          >
            You do not have access
          </div>
        )}
      </div>
    </div>
  );
}
