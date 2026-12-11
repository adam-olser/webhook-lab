import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { api, friendlyError } from './api';
import { useToast } from './toast';

const pending = z.object({ deviceName: z.string() });

/**
 * Approves a command-line sign-in: the person types the code the tool showed, sees the name of the
 * device that asked, and only then approves. The tool then receives a new API key (listed below).
 */
export function CliApproval() {
  const [typed, setTyped] = useState('');
  const client = useQueryClient();
  const toast = useToast();
  const check = useMutation({
    mutationFn: (code: string) =>
      api(pending, 'GET', `/cli/pending?code=${encodeURIComponent(code)}`),
  });
  const approve = useMutation({
    mutationFn: (code: string) => api(z.unknown(), 'POST', '/cli/approve', { code }),
    onSuccess: () => {
      toast('The command line is signed in. Its key is in the list below.');
      check.reset();
      setTyped('');
      return client.invalidateQueries({ queryKey: ['api-keys'] });
    },
    onError: (e) => {
      toast(`Could not approve: ${friendlyError(e)}`, 'err');
    },
  });
  return (
    <section>
      <h2 className="section-title">Sign in the command line</h2>
      <div className="card panel">
        <p className="muted">
          Run the tool&apos;s login command, then type the code it shows. You will see which device
          asked before you approve.
        </p>
        <label htmlFor="cli-code" className="label">
          Code from the command line
        </label>
        <div className="panel-row">
          <input
            id="cli-code"
            value={typed}
            autoComplete="off"
            placeholder="ABCD-2345"
            onChange={(e) => {
              setTyped(e.target.value);
              check.reset();
            }}
          />
          <button
            className="btn"
            disabled={typed.trim() === '' || check.isPending}
            onClick={() => {
              check.mutate(typed);
            }}
          >
            Check code
          </button>
        </div>
        {check.isError && <p className="muted">No sign-in is waiting for that code.</p>}
        {check.data !== undefined && (
          <div className="panel-row">
            <span>
              Sign in <strong>{check.data.deviceName}</strong>?
            </span>
            <button
              className="btn primary"
              disabled={approve.isPending}
              onClick={() => {
                approve.mutate(typed);
              }}
            >
              Approve
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
