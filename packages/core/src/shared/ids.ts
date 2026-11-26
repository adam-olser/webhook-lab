import { z } from 'zod';

/** Branded ids: a plain string, or an id of another kind, no longer type-checks (rules T3). */
export const deliveryIdSchema = z.uuid().brand<'DeliveryId'>();
export const eventIdSchema = z.uuid().brand<'EventId'>();
export const endpointIdSchema = z.uuid().brand<'EndpointId'>();
export const sourceIdSchema = z.uuid().brand<'SourceId'>();

export type DeliveryId = z.infer<typeof deliveryIdSchema>;
export type EventId = z.infer<typeof eventIdSchema>;
export type EndpointId = z.infer<typeof endpointIdSchema>;
export type SourceId = z.infer<typeof sourceIdSchema>;
