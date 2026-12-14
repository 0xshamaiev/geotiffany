import { describe, expect, it } from 'vitest';
import { fieldTypes, getTag, registerTag } from '../src/globals.js';

describe('registerTag()', () => {
  it('shall register simple tags', () => {
    registerTag(0xbea1, 'TestTag');
    const tag = getTag(0xbea1);
    expect(tag).toBeDefined();
    expect(tag?.tag).toBe(0xbea1);
    expect(tag?.name).toBe('TestTag');
    expect(tag?.type).toBeUndefined();
    expect(tag?.isArray).toBe(false);
    expect(tag?.eager).toBe(false);
  });

  it('shall register tags with type name', () => {
    registerTag(0xbea2, 'TestTagRational', 'RATIONAL');
    const tag = getTag(0xbea2);
    expect(tag?.tag).toBe(0xbea2);
    expect(tag?.name).toBe('TestTagRational');
    expect(tag?.type).toBe(fieldTypes.RATIONAL);
    expect(tag?.isArray).toBe(false);
    expect(tag?.eager).toBe(false);
  });

  it('shall register tags with numeric type', () => {
    registerTag(0xbea3, 'TestTagRationalNum', fieldTypes.RATIONAL);
    const tag = getTag(0xbea3);
    expect(tag?.tag).toBe(0xbea3);
    expect(tag?.name).toBe('TestTagRationalNum');
    expect(tag?.type).toBe(fieldTypes.RATIONAL);
    expect(tag?.isArray).toBe(false);
    expect(tag?.eager).toBe(false);
  });

  it('shall register array tags', () => {
    registerTag(0xbea4, 'TestTagArray', undefined, true);
    const tag = getTag(0xbea4);
    expect(tag?.tag).toBe(0xbea4);
    expect(tag?.name).toBe('TestTagArray');
    expect(tag?.type).toBeUndefined();
    expect(tag?.isArray).toBe(true);
    expect(tag?.eager).toBe(false);
  });

  it('shall register typed array tags', () => {
    registerTag(0xbea5, 'TestTagArrayTyped', 'LONG', true);
    const tag = getTag(0xbea5);
    expect(tag?.tag).toBe(0xbea5);
    expect(tag?.name).toBe('TestTagArrayTyped');
    expect(tag?.type).toBe(fieldTypes.LONG);
    expect(tag?.isArray).toBe(true);
    expect(tag?.eager).toBe(false);
  });
});
