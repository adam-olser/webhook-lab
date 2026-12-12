import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { api, friendlyError, apiKeyRow, sessionRow } from './api';
import { CliApproval } from './CliApproval';
import { DeleteAccount } from './DeleteAccount';
import { Usage } from './Usage';
import { useSignOut } from './session';
import { useToast } from './toast';
import { Copy, Empty, LoadError, Rel, Skeleton } from './ui';

const sessionList = z.object({ items: z.array(sessionRow) });
const keyList = z.object({ items: z.array(apiKeyRow) });
const created = apiKeyRow.extend({ key: z.string() });

/** Where you are signed in, and the API keys that scripts use. Both can be revoked here. */
export function Access() {
  const client = useQueryClient();
  const toast = useToast();
  const signOut = useSignOut();
  const [shown, setShown] = useState<string | undefined>();
  const sessions = useQuery({
    queryKey: ['sessions'],
    queryFn: () => api(sessionList, 'GET', '/sessions'),
  });
  const keys = useQuery({
    queryKey: ['api-keys'],
    queryFn: () => api(keyList, 'GET', '/api-keys'),
  });
  const revokeSession = useMutation({
    mutationFn: (id: string) => api(z.unknown(), 'DELETE', `/sessions/${id}`),
    onSuccess: () => {
      toast('Session revoked');
      return client.invalidateQueries({ queryKey: ['sessions'] });
    },
  });
  const revokeKey = useMutation({
    mutationFn: (id: string) => api(z.unknown(), 'DELETE', `/api-keys/${id}`),
    onSuccess: () => {
      toast('Key revoked');
      return client.invalidateQueries({ queryKey: ['api-keys'] });
    },
  });
  const create = useMutation({
    mutationFn: (name: string) => api(created, 'POST', '/api-keys', { name }),
    onSuccess: (k) => {
      setShown(k.key);
      return client.invalidateQueries({ queryKey: ['api-keys'] });
    },
    onError: (e) => {
      toast(friendlyError(e), 'err');
    },
  });

  return (
    <div className="stack">
      <Usage />
      <section>
        <h2 className="section-title">Sessions</h2>
        {sessions.isError && <LoadError error={sessions.error} what="sessions" />}
        {sessions.isPending && <Skeleton rows={2} />}
        {sessions.data?.items.length === 0 && <Empty>No browser sessions.</Empty>}
        <ul className="card rows" aria-label="Sessions">
          {sessions.data?.items.map((s) => (
            <li key={s.id}>
              <div className="grow">
                <strong>{s.deviceLabel ?? 'Unknown device'}</strong>
                {s.current && <span className="badge succeeded">this device</span>}
                <div className="muted hint">
                  Signed in <Rel iso={s.createdAt} />, last seen <Rel iso={s.lastSeenAt} />
                </div>
              </div>
              {s.current ? (
                <button className="btn small" onClick={signOut}>
                  Sign out of this device
                </button>
              ) : (
                <button
                  className="btn small"
                  aria-label={`Revoke ${s.deviceLabel ?? 'Unknown device'}`}
                  onClick={() => {
                    revokeSession.mutate(s.id);
                  }}
                >
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="section-title">API keys</h2>
        <form
          className="toolbar"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const name = new FormData(form).get('name');
            if (typeof name === 'string' && name.trim() !== '') create.mutate(name.trim());
            form.reset();
          }}
        >
          <label htmlFor="key-name" className="muted">
            Name
          </label>
          <input id="key-name" name="name" placeholder="e.g. ci" />
          <button className="btn primary">Create key</button>
        </form>
        {shown !== undefined && (
          <div className="banner ok">
            API key, shown once: <code>{shown}</code> <Copy text={shown} />
          </div>
        )}
        {keys.isError && <LoadError error={keys.error} what="API keys" />}
        {keys.isPending && <Skeleton rows={2} />}
        <ul className="card rows" aria-label="API keys">
          {keys.data?.items.map((k) => (
            <li key={k.id}>
              <div className="grow">
                <strong>{k.name}</strong>
                {k.revokedAt !== null && <span className="badge failed">revoked</span>}
                <div className="muted hint">
                  <code>{k.prefix}</code> · created <Rel iso={k.createdAt} /> ·{' '}
                  {k.lastUsedAt === null ? (
                    'never used'
                  ) : (
                    <>
                      last used <Rel iso={k.lastUsedAt} />
                    </>
                  )}
                </div>
              </div>
              {k.revokedAt === null && (
                <button
                  className="btn small"
                  aria-label={`Revoke key ${k.name}`}
                  onClick={() => {
                    revokeKey.mutate(k.id);
                  }}
                >
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
      <CliApproval />
      <DeleteAccount />
    </div>
  );
}
