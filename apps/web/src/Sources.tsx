import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { api, page, source } from './api';

const sourcePage = page(source);
const created = source.extend({ verifySecret: z.string().optional() });

export function Sources() {
  const client = useQueryClient();
  const [secret, setSecret] = useState<string | undefined>();
  const q = useQuery({ queryKey: ['sources'], queryFn: () => api(sourcePage, 'GET', '/sources') });
  const create = useMutation({
    mutationFn: (v: { name: string; signed: boolean }) => api(created, 'POST', '/sources', v),
    onSuccess: (s) => {
      setSecret(s.verifySecret);
      void client.invalidateQueries({ queryKey: ['sources'] });
    },
  });
  const origin = window.location.origin;
  return (
    <section>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const name = f.get('name');
          if (typeof name === 'string' && name !== '')
            create.mutate({ name, signed: f.get('signed') === 'on' });
          e.currentTarget.reset();
        }}
      >
        <input name="name" placeholder="source name" />{' '}
        <label>
          <input name="signed" type="checkbox" /> signed
        </label>{' '}
        <button>Create source</button>
      </form>
      {secret !== undefined && (
        <p>
          Verification secret (shown once): <code>{secret}</code>
        </p>
      )}
      {q.data?.items.map((s) => (
        <p key={s.id}>
          <strong>{s.name}</strong> {s.signed ? '(signed)' : '(unsigned)'}
          <br />
          <code>
            POST {origin}/api/v1/ingest/{s.ingestKey}
          </code>
          <br />
          <small>id {s.id}</small>
        </p>
      ))}
    </section>
  );
}
