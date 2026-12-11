import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api, friendlyError } from './api';
import { postTestEvent, sentTo } from './send-test-event';
import { useToast } from './toast';

const created = z.object({ id: z.string() });

/**
 * Makes what a first delivery needs and sends it: a source, the built-in demo receiver as an
 * endpoint, the subscription between them, then the test event. It reuses what the account has, so
 * a repeat after a failure carries on where it stopped. A subscription is only written when this
 * run created one of the two, so one the account set up itself is never overwritten.
 */
async function setUpDemo(have: {
  sourceId?: string | undefined;
  endpointId?: string | undefined;
}): Promise<number> {
  const sourceId =
    have.sourceId ?? (await api(created, 'POST', '/sources', { name: 'demo', signed: false })).id;
  const endpointId =
    have.endpointId ??
    (
      await api(created, 'POST', '/endpoints', {
        name: 'demo receiver',
        targetUrl: `${window.location.origin}/hooks/demo`,
      })
    ).id;
  if (have.sourceId === undefined || have.endpointId === undefined)
    await api(z.unknown(), 'PUT', `/sources/${sourceId}/subscriptions/${endpointId}`, {});
  return (await postTestEvent(sourceId)).deliveries;
}

export function useDemoSetup() {
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: setUpDemo,
    onSuccess: (deliveries) => {
      toast(sentTo(deliveries));
    },
    onError: (e) => {
      toast(`Could not set up the demo: ${friendlyError(e)}`, 'err');
    },
    // Whatever was made stays, so the checklist shows it either way.
    onSettled: () => client.invalidateQueries(),
  });
}
