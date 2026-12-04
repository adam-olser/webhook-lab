import { useQuery } from '@tanstack/react-query';
import { api, endpoint, page, source } from './api';

const endpointPage = page(endpoint);
const sourcePage = page(source);

export function useEndpointNames(): Map<string, string> {
  const q = useQuery({
    queryKey: ['endpoints'],
    queryFn: () => api(endpointPage, 'GET', '/endpoints?limit=200'),
  });
  return new Map((q.data?.items ?? []).map((e) => [e.id, e.name]));
}

/** Sources with an id-to-name map: events carry a source id, the UI shows the name. */
export function useSources() {
  const q = useQuery({
    queryKey: ['sources'],
    queryFn: () => api(sourcePage, 'GET', '/sources?limit=200'),
  });
  const items = q.data?.items ?? [];
  return { items, names: new Map(items.map((s) => [s.id, s.name])) };
}
