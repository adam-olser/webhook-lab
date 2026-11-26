import { describe, expect, it } from 'vitest';
import { deliveryIdSchema } from './ids';

describe('id schemas', () => {
  it('accepts a uuid and rejects anything else', () => {
    expect(deliveryIdSchema.parse('0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b')).toBeTypeOf('string');
    expect(() => deliveryIdSchema.parse('not-a-uuid')).toThrow();
  });
});
