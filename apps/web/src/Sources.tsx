import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { api, friendlyError, page, source, type Source } from './api';
import { useSendTestEvent } from './send-test-event';
import { useToast } from './toast';
import { Copy, Empty, LoadError, Skeleton } from './ui';

const sourcePage = page(source);
const created = source.extend({ verifySecret: z.string().optional() });

const mask = (key: string) => `${key.slice(0, 4)}${'•'.repeat(12)}`;
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** The ingest URL is a capability, so it stays hidden until revealed. Copy always has the whole URL. */
function SourceCard({ source: s }: { source: Source }) {
  const [revealed, setRevealed] = useState(false);
  const send = useSendTestEvent();
  const base = `${window.location.origin}/api/v1/ingest/`;
  const example = (key: string) =>
    `curl -X POST ${base}${key} \\\n  -H 'content-type: application/json' \\\n  -d '{"type":"demo.created"}'`;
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
            className="btn small"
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
      <div className="row-flex">
        <button
          className="btn small"
          disabled={send.isPending}
          onClick={() => {
            send.mutate(s.id);
          }}
        >
          Send test event
        </button>
        <span className="muted hint">
          Goes through this source like a real event, to the endpoints subscribed to all of its
          events.
        </span>
      </div>
      <details className="example">
        <summary>Send an event yourself</summary>
        {s.signed ? (
          <p className="muted hint">
            This source requires a signature, so a plain request is refused.{' '}
            <a href="/docs/sending-events">How to sign an event</a>.
          </p>
        ) : (
          <div className="row-flex nowrap">
            <pre className="grow" data-testid="example">
              {example(revealed ? s.ingestKey : mask(s.ingestKey))}
            </pre>
            <Copy text={example(s.ingestKey)} label="Copy example" />
          </div>
        )}
      </details>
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
    onError: (e) => {
      toast(friendlyError(e), 'err');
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
