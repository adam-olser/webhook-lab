import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { Access } from './Access';
import { api, getKey, setKey } from './api';
import { forgetSignedIn, useAuth } from './auth';
import { Deliveries } from './Deliveries';
import { Endpoints } from './Endpoints';
import { Events } from './Events';
import { SignOutContext } from './session';
import { Link, navigate, useRoute, useSearch } from './navigation';
import { routeHref } from './router';
import type { DeliveryStatus } from './explorer-model';
import { parseDeliveries, writeDeliveries } from './url-state';
import { AttentionBanner } from './AttentionBanner';
import { AdminShell } from './Shell';
import { Showcase } from './Showcase';
import { LOGIN_NOTICE, SignIn } from './SignIn';
import { Sources } from './Sources';
import { StatsBar } from './StatsBar';
import { Skeleton } from './ui';

/** The result GitHub's redirect left in the address (`/?login=denied`), read once and then removed. */
function useLoginResult(): string | undefined {
  const [result] = useState(() => new URLSearchParams(window.location.search).get('login'));
  useEffect(() => {
    if (result !== null) window.history.replaceState(null, '', window.location.pathname);
  }, [result]);
  return result ?? undefined;
}

export function App() {
  const client = useQueryClient();
  const [key, setKeyState] = useState(getKey());
  const result = useLoginResult();
  const route = useRoute();
  const auth = useAuth({ key, admin: route.name === 'app' });
  const search = useSearch();

  if (route.name === 'showcase') return <Showcase />;
  if (route.name === 'not-found') return <NotFound />;
  const tab = route.page;
  // The status filter and the range are in the address (?status=failed&period=6h). Picking a
  // status from another page moves to Deliveries; changing it there replaces the entry.
  const { view, status } = parseDeliveries(search);
  const setStatus = (s: DeliveryStatus | undefined) => {
    navigate(
      `${routeHref({ name: 'app', page: 'Deliveries' })}${writeDeliveries({ view, status: s })}`,
      { replace: tab === 'Deliveries' },
    );
  };
  if (auth.status === 'loading')
    return (
      <div className="wrap">
        <Skeleton rows={3} />
      </div>
    );
  if (auth.status === 'out')
    return (
      <SignIn
        config={auth.config}
        notice={result === undefined ? undefined : LOGIN_NOTICE[result]}
        onKey={(k) => {
          setKey(k);
          setKeyState(k);
        }}
      />
    );

  /** Ends the session on the server (a no-op for a pasted key), then forgets everything here. */
  const signOut = async () => {
    try {
      await api(z.unknown(), 'POST', '/auth/logout');
    } catch {
      // Signing out locally must not depend on the server answering.
    }
    setKey('');
    setKeyState('');
    forgetSignedIn();
    // Drop the data pages' caches, but keep the live auth query and tell it nobody is signed in:
    // clearing the whole cache would detach it, and the screen would never change.
    client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
    client.setQueryData(['auth', 'session'], null);
  };

  return (
    <SignOutContext.Provider
      value={() => {
        void signOut();
      }}
    >
      <AdminShell
        page={tab}
        onSignOut={() => {
          void signOut();
        }}
        account={auth.email}
        avatarUrl={auth.avatarUrl}
      >
        <AttentionBanner />
        <StatsBar active={tab === 'Deliveries' ? status : undefined} onPick={setStatus} />
        {tab === 'Events' && <Events />}
        {tab === 'Deliveries' && <Deliveries />}
        {tab === 'Sources' && <Sources />}
        {tab === 'Endpoints' && <Endpoints />}
        {tab === 'Access' && <Access />}
      </AdminShell>
    </SignOutContext.Provider>
  );
}

function NotFound() {
  return (
    <div className="wrap">
      <h1>Page not found</h1>
      <p className="muted">
        There is nothing at this address. <Link href="/">Public page</Link> or{' '}
        <Link href="/events">dashboard</Link>.
      </p>
    </div>
  );
}
