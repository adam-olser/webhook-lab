import { useQuery } from '@tanstack/react-query';
import { api, endpoint, page, source } from './api';

const endpointPage = page(endpoint);
const sourcePage = page(source);

export function useEndpoints() {
  const q = useQuery({
    queryKey: ['endpoints'],
    queryFn: () => api(endpointPage, 'GET', '/endpoints?limit=200'),
  });
  const items = q.data?.items ?? [];
  return { items, names: new Map(items.map((e) => [e.id, e.name])), loaded: q.isSuccess };
}

export const useEndpointNames = (): Map<string, string> => useEndpoints().names;

/** Sources with an id-to-name map: events carry a source id, the UI shows the name. */
export function useSources() {
  const q = useQuery({
    queryKey: ['sources'],
    queryFn: () => api(sourcePage, 'GET', '/sources?limit=200'),
  });
  const items = q.data?.items ?? [];
  return { items, names: new Map(items.map((s) => [s.id, s.name])), loaded: q.isSuccess };
}
