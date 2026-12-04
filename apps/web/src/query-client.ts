import { QueryClient } from '@tanstack/react-query';

/**
 * Everything polls every 3 s so the dashboard feels live, except a query that has failed and never
 * had data. Polling it would reset it to "loading" each time and the page would flicker between a
 * skeleton and the error; the error stays until the user retries or changes page.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchInterval: (query) =>
          query.state.status === 'error' && query.state.data === undefined ? false : 3000,
      },
    },
  });
}
