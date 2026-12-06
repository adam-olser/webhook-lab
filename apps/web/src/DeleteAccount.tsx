import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { api } from './api';
import { useSignOut } from './session';
import { useToast } from './toast';

/** What the API wants typed; the button stays off until it is, so a click cannot be an accident. */
const PHRASE = 'delete my account';

export function DeleteAccount() {
  const [typed, setTyped] = useState('');
  const signOut = useSignOut();
  const toast = useToast();
  const remove = useMutation({
    mutationFn: () => api(z.unknown(), 'POST', '/account/delete', { confirm: PHRASE }),
    onSuccess: signOut,
    onError: (e) => {
      toast(`Could not delete the account: ${e.message}`, 'err');
    },
  });
  return (
    <section>
      <h2 className="section-title">Delete account</h2>
      <div className="card panel">
        <p className="muted">
          This removes your sources, endpoints, events, deliveries and keys, and signs you out. It
          cannot be undone.
        </p>
        <label htmlFor="confirm-delete" className="label">
          Type <strong>{PHRASE}</strong> to confirm
        </label>
        <div className="panel-row">
          <input
            id="confirm-delete"
            value={typed}
            autoComplete="off"
            onChange={(e) => {
              setTyped(e.target.value);
            }}
          />
          <button
            className="btn danger"
            disabled={typed !== PHRASE || remove.isPending}
            onClick={() => {
              remove.mutate();
            }}
          >
            Delete my account
          </button>
        </div>
      </div>
    </section>
  );
}
