import { describe, expect, it } from 'vitest';
import { extractEventType } from './event-type';

describe('extractEventType', () => {
  it('prefers the webhook-event-type header', () => {
    expect(extractEventType({ 'webhook-event-type': 'a.b' }, { type: 'x' })).toBe('a.b');
  });
  it('falls back to $.type in a JSON object', () => {
    expect(extractEventType({}, { type: 'invoice.paid' })).toBe('invoice.paid');
  });
  it.each([[null], [[]], [{ type: 5 }], [{}], ['str']])('is undefined for %j', (payload) => {
    expect(extractEventType({}, payload)).toBeUndefined();
  });
});
