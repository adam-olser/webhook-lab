import { useQuery } from '@tanstack/react-query';
import { api, stats } from './api';

export function StatsBar() {
  const q = useQuery({ queryKey: ['stats'], queryFn: () => api(stats, 'GET', '/stats') });
  if (q.isError)
    return <p style={{ color: 'crimson' }}>API error: {q.error.message} (wrong key?)</p>;
  const d = q.data?.deliveries ?? {};
  return (
    <p style={{ display: 'flex', gap: 16 }}>
      {['pending', 'processing', 'succeeded', 'failed', 'cancelled'].map((s) => (
        <span key={s}>
          {s}: <strong>{d[s] ?? 0}</strong>
        </span>
      ))}
    </p>
  );
}
