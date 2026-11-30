import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { api, page, source } from './api';
import { useToast } from './toast';
import { Copy, Empty, Skeleton } from './ui';

const sourcePage = page(source);
const created = source.extend({ verifySecret: z.string().optional() });

export function Sources() {
  const client = useQueryClient();
  const toast = useToast();
  const [secret, setSecret] = useState<string | undefined>();
  const q = useQuery({
    queryKey: ['sources'],
    queryFn: () => api(sourcePage, 'GET', '/sources?limit=200'),
  });
  const create = useMutation({
    mutationFn: (v: { name: string; signed: boolean }) => api(created, 'POST', '/sources', v),
    onSuccess: (s) => {
      toast(`Source “${s.name}” created`);
      setSecret(s.verifySecret);
      void client.invalidateQueries({ queryKey: ['sources'] });
    },
  });
  const origin = window.location.origin;
  return (
    <section>
      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const name = f.get('name');
          if (typeof name === 'string' && name !== '')
            create.mutate({ name, signed: f.get('signed') === 'on' });
          e.currentTarget.reset();
        }}
      >
        <input name="name" placeholder="New source name" />
        <label>
          <input name="signed" type="checkbox" /> require signatures
        </label>
        <button className="btn primary">Create source</button>
      </form>
      {secret !== undefined && (
        <div className="banner ok">
          Verification secret, shown once: <code>{secret}</code> <Copy text={secret} />
        </div>
      )}
      {q.isError && <div className="banner err">Could not load sources.</div>}
      {q.isPending && <Skeleton rows={3} />}
      {q.data?.items.length === 0 && (
        <Empty>
          No sources yet. A source is one ingest URL: name it after whatever sends the webhooks.
        </Empty>
      )}
      <div className="list">
        {q.data?.items.map((s) => {
          const url = `${origin}/api/v1/ingest/${s.ingestKey}`;
          return (
            <div key={s.id} className="card item">
              <div className="row-flex">
                <strong>{s.name}</strong>
                <span className={`badge ${s.signed ? 'succeeded' : 'idle'}`}>
                  {s.signed ? 'signed' : 'unsigned'}
                </span>
                <span className="grow" />
                <Copy text={url} label="Copy ingest URL" />
              </div>
              <div className="mono muted" style={{ marginTop: 6, wordBreak: 'break-all' }}>
                POST {url}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
