import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { api, endpoint, page, source } from './api';

const endpointPage = page(endpoint);
const sourcePage = page(source);
const created = endpoint.extend({ signingSecret: z.string() });

export function Endpoints() {
  const client = useQueryClient();
  const [secret, setSecret] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const q = useQuery({
    queryKey: ['endpoints'],
    queryFn: () => api(endpointPage, 'GET', '/endpoints'),
  });
  const sources = useQuery({
    queryKey: ['sources'],
    queryFn: () => api(sourcePage, 'GET', '/sources'),
  });
  const create = useMutation({
    mutationFn: (v: { name: string; targetUrl: string }) => api(created, 'POST', '/endpoints', v),
    onSuccess: (e) => {
      setSecret(e.signingSecret);
      setError(undefined);
      void client.invalidateQueries({ queryKey: ['endpoints'] });
    },
    onError: (e) => {
      setError(e.message);
    },
  });
  const subscribe = useMutation({
    mutationFn: (v: { sourceId: string; endpointId: string }) =>
      api(z.unknown(), 'PUT', `/sources/${v.sourceId}/subscriptions/${v.endpointId}`, {}),
  });
  const toggle = useMutation({
    mutationFn: (v: { id: string; isActive: boolean }) =>
      api(endpoint, 'PATCH', `/endpoints/${v.id}`, { isActive: v.isActive }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['endpoints'] }),
  });
  return (
    <section>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const name = f.get('name');
          const targetUrl = f.get('targetUrl');
          if (typeof name === 'string' && typeof targetUrl === 'string')
            create.mutate({ name, targetUrl });
        }}
      >
        <input name="name" placeholder="name" />{' '}
        <input name="targetUrl" placeholder="https://..." size={40} />{' '}
        <button>Create endpoint</button>
      </form>
      {error !== undefined && <p style={{ color: 'crimson' }}>{error}</p>}
      {secret !== undefined && (
        <p>
          Signing secret (shown once): <code>{secret}</code>
        </p>
      )}
      {q.data?.items.map((e) => (
        <p key={e.id}>
          <strong>{e.name}</strong> → {e.targetUrl} ·{' '}
          {e.isActive ? 'active' : `disabled (${e.disabledReason ?? '?'})`}{' '}
          <button
            onClick={() => {
              toggle.mutate({ id: e.id, isActive: !e.isActive });
            }}
          >
            {e.isActive ? 'Disable' : 'Enable'}
          </button>{' '}
          Subscribe to:{' '}
          {sources.data?.items.map((s) => (
            <button
              key={s.id}
              onClick={() => {
                subscribe.mutate({ sourceId: s.id, endpointId: e.id });
              }}
            >
              {s.name}
            </button>
          ))}
        </p>
      ))}
      {subscribe.isSuccess && <p>Subscribed.</p>}
    </section>
  );
}
