import { useQuery } from '@tanstack/react-query';
import { api, usage } from './api';

const ROWS = [
  ['sources', 'Sources'],
  ['endpoints', 'Endpoints'],
  ['apiKeys', 'API keys'],
  ['eventsToday', 'Events in the last 24 hours'],
] as const;

const count = (n: number) => n.toLocaleString('en-US');

/** What the account has used against its limits. Quiet when it cannot be read: it is only a hint. */
export function Usage() {
  const q = useQuery({
    queryKey: ['usage'],
    queryFn: () => api(usage, 'GET', '/account/usage'),
  });
  if (q.data === undefined) return null;
  const data = q.data;
  return (
    <section>
      <h2 className="section-title">Usage</h2>
      {data.unlimited ? (
        <p className="muted">There are no limits on this account.</p>
      ) : (
        <ul className="card rows" aria-label="Usage">
          {ROWS.map(([key, label]) => {
            const { used, max } = data[key];
            if (max === null) return null;
            const note = used >= max ? 'limit reached' : used >= max * 0.8 ? 'almost full' : null;
            return (
              <li key={key}>
                <div className="grow">
                  <strong>{label}</strong>
                  <div className="muted hint">
                    {count(used)} of {count(max)}
                    {note !== null && <span className="badge failed">{note}</span>}
                  </div>
                </div>
                <meter min={0} max={max} value={Math.min(used, max)} aria-label={label} />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
