import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { ApiError, api, getKey } from './api';

const HINT = 'webhook-lab-signed-in';

const authConfig = z.object({ github: z.boolean(), keyLogin: z.boolean() });
export type AuthConfig = z.infer<typeof authConfig>;
const whoAmI = z.object({
  user: z.object({ id: z.string(), email: z.string(), avatarUrl: z.string().nullable() }),
  via: z.enum(['session', 'key']),
});
type Who = z.infer<typeof whoAmI>;

/** If the configuration cannot be read, offer the one method that always works. */
const FALLBACK: AuthConfig = { github: false, keyLogin: true };

/**
 * A non-secret note that this browser signed in before, so a visit to the root can ask the server
 * whether the cookie is still good. The cookie itself is httpOnly, so the page cannot see it.
 */
export const hasSignedInBefore = (): boolean => localStorage.getItem(HINT) === '1';
export const forgetSignedIn = (): void => {
  localStorage.removeItem(HINT);
};

export type Auth =
  | { status: 'loading' }
  | { status: 'in'; via: 'key' | 'session'; email?: string; avatarUrl?: string }
  | { status: 'out'; config: AuthConfig };

/**
 * Who is using the dashboard. A pasted key means signed in (the pages report a rejected key
 * themselves). Otherwise, when the page needs to know, the server is asked about the cookie.
 * Nothing is asked of a visitor who is only looking at the showcase.
 */
export function useAuth({ key, admin }: { key: string; admin: boolean }): Auth {
  const ask = key === '' && (admin || hasSignedInBefore());
  const session = useQuery({
    queryKey: ['auth', 'session'],
    enabled: ask,
    refetchInterval: false,
    staleTime: Infinity,
    queryFn: async (): Promise<Who | null> => {
      try {
        const who = await api(whoAmI, 'GET', '/auth/session');
        localStorage.setItem(HINT, '1');
        return who;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) forgetSignedIn();
        return null;
      }
    },
  });
  const signedOut = ask && session.data === null;
  const config = useQuery({
    queryKey: ['auth', 'config'],
    enabled: signedOut,
    refetchInterval: false,
    staleTime: Infinity,
    queryFn: async (): Promise<AuthConfig> => {
      try {
        return await api(authConfig, 'GET', '/auth/config');
      } catch {
        return FALLBACK;
      }
    },
  });

  if (key !== '' || getKey() !== '') return { status: 'in', via: 'key' };
  if (!ask) return { status: 'out', config: FALLBACK };
  if (session.data === undefined) return { status: 'loading' };
  if (session.data !== null)
    return {
      status: 'in',
      via: session.data.via,
      email: session.data.user.email,
      ...(session.data.user.avatarUrl === null ? {} : { avatarUrl: session.data.user.avatarUrl }),
    };
  if (config.data === undefined) return { status: 'loading' };
  return { status: 'out', config: config.data };
}
