import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { Access } from './Access';
import { api, getKey, setKey } from './api';
import { forgetSignedIn, hasSignedInBefore, useAuth } from './auth';
import { Deliveries } from './Deliveries';
import { Endpoints } from './Endpoints';
import { Events } from './Events';
import { SignOutContext } from './session';
import { AdminShell, type Page } from './Shell';
import { Showcase } from './Showcase';
import { LOGIN_NOTICE, SignIn } from './SignIn';
import { Sources } from './Sources';
import { StatsBar } from './StatsBar';
import { Skeleton } from './ui';

/**
 * `#/admin` is the dashboard. Anyone with a stored key, a browser that signed in before, or one that
 * GitHub just sent back with a sign-in result lands there; everyone else sees the showcase.
 */
function useAdminRoute(known: boolean, returning: boolean): boolean {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const on = () => {
      setHash(window.location.hash);
    };
    window.addEventListener('hashchange', on);
    return () => {
      window.removeEventListener('hashchange', on);
    };
  }, []);
  if (hash === '#/admin') return true;
  if (hash === '#/showcase') return false;
  return known || returning;
}

/** The result GitHub's redirect left in the address (`/?login=denied`), read once and then removed. */
function useLoginResult(): string | undefined {
  const [result] = useState(() => new URLSearchParams(window.location.search).get('login'));
  useEffect(() => {
    if (result !== null)
      window.history.replaceState(null, '', window.location.pathname + window.location.hash);
  }, [result]);
  return result ?? undefined;
}

export function App() {
  const client = useQueryClient();
  const [key, setKeyState] = useState(getKey());
  const result = useLoginResult();
  const admin = useAdminRoute(key !== '' || hasSignedInBefore(), result !== undefined);
  const auth = useAuth({ key, admin });
  const [tab, setTab] = useState<Page>('Events');
  const [status, setStatus] = useState<string | undefined>();

  if (!admin) return <Showcase />;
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
        onPage={setTab}
        onSignOut={() => {
          void signOut();
        }}
        account={auth.email}
      >
        <StatsBar
          active={tab === 'Deliveries' ? status : undefined}
          onPick={(s) => {
            setStatus(s);
            if (s !== undefined) setTab('Deliveries');
          }}
        />
        {tab === 'Events' && <Events />}
        {tab === 'Deliveries' && <Deliveries status={status} onStatus={setStatus} />}
        {tab === 'Sources' && <Sources />}
        {tab === 'Endpoints' && <Endpoints />}
        {tab === 'Access' && <Access />}
      </AdminShell>
    </SignOutContext.Provider>
  );
}
