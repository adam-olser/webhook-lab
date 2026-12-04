import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { api, page, source, type Source } from './api';
import { useToast } from './toast';
import { Copy, Empty, LoadError, Skeleton } from './ui';

const sourcePage = page(source);
const created = source.extend({ verifySecret: z.string().optional() });

const mask = (key: string) => `${key.slice(0, 4)}${'•'.repeat(12)}`;
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** The ingest URL is a capability, so it stays hidden until revealed. Copy always has the whole URL. */
function SourceCard({ source: s }: { source: Source }) {
  const [revealed, setRevealed] = useState(false);
  const base = `${window.location.origin}/api/v1/ingest/`;
  return (
    <article className="card item">
      <div className="row-flex">
        <h3>{s.name}</h3>
        <span className={`badge ${s.signed ? 'succeeded' : 'idle'}`}>
          {s.signed ? 'signed' : 'unsigned'}
        </span>
        <span className="grow" />
        <span className="muted">Created {day.format(new Date(s.createdAt))}</span>
      </div>
      <div className="field">
        <span className="label">Ingest URL</span>
        <div className="row-flex nowrap">
          <code className="url grow">
            POST {base}
            {revealed ? s.ingestKey : mask(s.ingestKey)}
          </code>
          <button
            className="btn"
            onClick={() => {
              setRevealed(!revealed);
            }}
          >
            {revealed ? 'Hide' : 'Reveal'}
          </button>
          <Copy text={`${base}${s.ingestKey}`} label="Copy ingest URL" />
        </div>
        <span className="muted hint">
          Anyone with this URL can send events. Treat it like a password.
        </span>
      </div>
    </article>
  );
}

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
      {q.isError && <LoadError error={q.error} what="sources" />}
      {q.isPending && <Skeleton rows={3} />}
      {q.data?.items.length === 0 && (
        <Empty>
          No sources yet. A source is one ingest URL: name it after whatever sends the webhooks.
        </Empty>
      )}
      <div className="list">
        {q.data?.items.map((s) => (
          <SourceCard key={s.id} source={s} />
        ))}
      </div>
    </section>
  );
}
