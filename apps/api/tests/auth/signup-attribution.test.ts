import { describe, expect, it } from 'vitest';

describe('referenciador sem UTM', () => {
  it('grava a família quando não há campanha e ignora família inválida', async () => {
    const { attributionToStore, signupAttributionSchema } = await import('../../src/modules/auth/signup-attribution.js');
    const now = new Date('2026-12-16T12:00:00Z');
    const parsed = signupAttributionSchema.parse({ ref: 'chatgpt', landing: '/blog/x' });
    expect(attributionToStore(parsed, now)).toMatchObject({ ref: 'chatgpt', landing: '/blog/x', consent: 'none' });
    expect(attributionToStore(signupAttributionSchema.parse({ landing: '/' }), now)).toBeNull();
    expect(signupAttributionSchema.safeParse({ ref: 'http://x.com/segredo' }).success).toBe(false);
  });
});
