import { describe, expectTypeOf, it } from 'vitest';
import type { DeliveryId, EndpointId, EventId, SourceId } from './ids';

describe('branded ids', () => {
  it('are strings that do not convert into each other', () => {
    expectTypeOf<DeliveryId>().toExtend<string>();
    expectTypeOf<DeliveryId>().not.toEqualTypeOf<EventId>();
    expectTypeOf<EventId>().not.toEqualTypeOf<EndpointId>();
    expectTypeOf<EndpointId>().not.toEqualTypeOf<SourceId>();
    expectTypeOf<EventId>().not.toExtend<DeliveryId>();
    expectTypeOf<DeliveryId>().not.toExtend<EventId>();
  });
  it('a plain string is not an id', () => {
    expectTypeOf<string>().not.toExtend<DeliveryId>();
  });
});
