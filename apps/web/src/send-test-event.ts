import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api, friendlyError } from './api';
import { useToast } from './toast';

const sent = z.object({ eventId: z.string(), deliveries: z.number() });

export const sentTo = (n: number): string =>
  n === 0
    ? 'Test event stored, but no endpoint is subscribed to every event of this source, so nothing was delivered. Subscribe one on the Endpoints page.'
    : `Test event sent to ${String(n)} endpoint${n === 1 ? '' : 's'}. See it under Events.`;

export const postTestEvent = (sourceId: string) =>
  api(sent, 'POST', `/sources/${sourceId}/test-event`);

/** Sends the fixed test event through a source, and says where it went. */
export function useSendTestEvent() {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: postTestEvent,
    onSuccess: (r) => {
      toast(sentTo(r.deliveries));
      return client.invalidateQueries();
    },
    onError: (e) => {
      toast(`Could not send the test event: ${friendlyError(e)}`, 'err');
    },
  });
}
