import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { api, friendlyError, endpoint, page, source } from './api';
import { useToast } from './toast';
import { Copy, Empty, LoadError, Skeleton } from './ui';

const endpointPage = page(endpoint);
const sourcePage = page(source);
const created = endpoint.extend({ signingSecret: z.string() });

const WHY_DISABLED: Record<string, string> = {
  gone_410:
    'The receiver answered 410 Gone, so deliveries stopped. Enable it again when the URL works.',
  manual: 'Disabled by you. Enable it to resume deliveries.',
};

export function Endpoints() {
  const client = useQueryClient();
  const toast = useToast();
  const [secret, setSecret] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const refresh = () => client.invalidateQueries({ queryKey: ['endpoints'] });
  const q = useQuery({
    queryKey: ['endpoints'],
    queryFn: () => api(endpointPage, 'GET', '/endpoints?limit=200'),
  });
  const sources = useQuery({
    queryKey: ['sources'],
    queryFn: () => api(sourcePage, 'GET', '/sources?limit=200'),
  });
  const create = useMutation({
    mutationFn: (v: { name: string; targetUrl: string }) => api(created, 'POST', '/endpoints', v),
    onSuccess: (e) => {
      toast(`Endpoint “${e.name}” created`);
      setSecret(e.signingSecret);
      setError(undefined);
      void refresh();
    },
    onError: (e) => {
      setError(
        e.message.includes('TARGET_URL_REJECTED')
          ? 'That URL was rejected (private addresses are blocked unless ALLOW_PRIVATE_DESTINATIONS=true).'
          : friendlyError(e),
      );
    },
  });
  const subscribe = useMutation({
    mutationFn: (v: { sourceId: string; endpointId: string; filter: string | null }) =>
      api(z.unknown(), 'PUT', `/sources/${v.sourceId}/subscriptions/${v.endpointId}`, {
        eventTypeFilter: v.filter,
      }),
    onSuccess: () => {
      toast('Subscription saved');
    },
  });
  const toggle = useMutation({
    mutationFn: (v: { id: string; isActive: boolean }) =>
      api(endpoint, 'PATCH', `/endpoints/${v.id}`, { isActive: v.isActive }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(z.unknown(), 'DELETE', `/endpoints/${id}`),
    onSuccess: refresh,
  });
  return (
    <section>
      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const name = f.get('name');
          const targetUrl = f.get('targetUrl');
          if (typeof name === 'string' && typeof targetUrl === 'string')
            create.mutate({ name, targetUrl });
        }}
      >
        <input name="name" placeholder="Name" />
        <input name="targetUrl" placeholder="https://example.com/hook" size={42} />
        <button className="btn primary">Create endpoint</button>
      </form>
      {error !== undefined && <div className="banner err">{error}</div>}
      {secret !== undefined && (
        <div className="banner ok">
          Signing secret, shown once: <code>{secret}</code> <Copy text={secret} />
        </div>
      )}
      {q.isError && <LoadError error={q.error} what="endpoints" />}
      {q.isPending && <Skeleton rows={3} />}
      {q.data?.items.length === 0 && (
        <Empty>No endpoints yet. An endpoint is a URL of yours that should receive events.</Empty>
      )}
      <div className="list">
        {q.data?.items.map((e) => (
          <div key={e.id} className="card item">
            <div className="row-flex">
              <strong>{e.name}</strong>
              <span className={`badge ${e.isActive ? 'succeeded' : 'failed'}`}>
                {e.isActive ? 'active' : `disabled: ${e.disabledReason ?? '?'}`}
              </span>
              <span className="grow" />
              <button
                className="btn small"
                onClick={() => {
                  toggle.mutate({ id: e.id, isActive: !e.isActive });
                }}
              >
                {e.isActive ? 'Disable' : 'Enable'}
              </button>
              <button
                className="btn small"
                onClick={() => {
                  remove.mutate(e.id);
                }}
              >
                Archive
              </button>
            </div>
            <div className="mono muted url-line">{e.targetUrl}</div>
            {!e.isActive && WHY_DISABLED[e.disabledReason ?? ''] !== undefined && (
              <p className="muted hint">{WHY_DISABLED[e.disabledReason ?? '']}</p>
            )}
            <form
              className="row-flex"
              onSubmit={(ev) => {
                ev.preventDefault();
                const f = new FormData(ev.currentTarget);
                const sourceId = f.get('source');
                const filter = f.get('filter');
                if (typeof sourceId === 'string' && sourceId !== '') {
                  subscribe.mutate({
                    sourceId,
                    endpointId: e.id,
                    filter: typeof filter === 'string' && filter !== '' ? filter : null,
                  });
                }
              }}
            >
              <span className="muted">Subscribe to</span>
              <select name="source">
                <option value="">source…</option>
                {sources.data?.items.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <input name="filter" placeholder="event type (empty = all)" />
              <button className="btn small">Save</button>
            </form>
          </div>
        ))}
      </div>
    </section>
  );
}
