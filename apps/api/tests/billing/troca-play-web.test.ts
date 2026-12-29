import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { BillingService, RtdnType } from '../../src/modules/billing/billing.service.js';
import { todayBrazil } from '../../src/modules/billing/asaas/asaas-state.js';
import { AsaasBillingService } from '../../src/modules/billing/asaas/asaas-billing.service.js';
import type { SubscriptionPurchaseV2 } from '../../src/modules/billing/play-client.js';
import { AppError, ErrorCode } from '../../src/platform/http/errors.js';
import { createTestApp, registerUser, resetDatabase, type RegisteredUser, type TestContext } from '../helpers/test-app.js';

/** Troca da assinatura da Google Play pela da web sem ficar sem plano no meio. */

let context: TestContext;
const TOKEN = 'token-da-play-trocada';
const expiry = new Date(Date.now() + 16 * 86_400_000);

beforeAll(async () => {
  context = await createTestApp();
});
afterAll(async () => {
  await context.close();
});
beforeEach(async () => {
  await resetDatabase(context);
  context.asaas.reset();
  await context.services.db.execute(sql`UPDATE plans SET web_price_monthly_cents = 2990, web_price_yearly_cents = 29900 WHERE key = 'basico'`);
});

function play(state: 'ACTIVE' | 'CANCELED' | 'EXPIRED'): void {
  const purchase: SubscriptionPurchaseV2 = {
    subscriptionState: `SUBSCRIPTION_STATE_${state}`,
    startTime: new Date(Date.now() - 86_400_000).toISOString(),
    acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    lineItems: [
      {
        productId: 'assinatura',
        expiryTime: expiry.toISOString(),
        autoRenewingPlan: { autoRenewEnabled: state === 'ACTIVE' },
        offerDetails: { basePlanId: 'plano-basico' },
      },
    ],
  };
  context.play.setSubscription(TOKEN, purchase);
}

async function assinantePlay(): Promise<{ owner: RegisteredUser; ws: string }> {
  const owner = await registerUser(context);
  const ws = (await context.app.inject({ method: 'POST', url: '/v1/workspaces', headers: owner.authHeader, payload: { name: 'Loja' } })).json().id as string;
  play('ACTIVE');
  expect((await link(owner, ws)).statusCode).toBeLessThan(300);
  return { owner, ws };
}

const link = (user: RegisteredUser, ws: string) =>
  context.app.inject({ method: 'POST', url: `/v1/workspaces/${ws}/billing/subscriptions`, headers: user.authHeader, payload: { purchaseToken: TOKEN } });
const web = async (user: RegisteredUser, ws: string) =>
  (await context.app.inject({ method: 'GET', url: `/v1/workspaces/${ws}/billing/web`, headers: user.authHeader })).json();
const checkout = (user: RegisteredUser, ws: string, body: Record<string, unknown> = {}) =>
  context.app.inject({
    method: 'POST',
    url: `/v1/workspaces/${ws}/billing/web/checkout`,
    headers: user.authHeader,
    payload: { name: 'Maria da Silva', cpfCnpj: '529.982.247-25', cycle: 'MONTHLY', billingType: 'CREDIT_CARD', ...body },
  });
const avisos = async (user: RegisteredUser) =>
  ((await context.app.inject({ method: 'GET', url: '/v1/notifications', headers: user.authHeader })).json().items as Array<{ type: string }>).map((item) => item.type);

describe('troca da Google Play para a web', () => {
  it('com a renovação ligada recusa; cancelada na Play, contrata sem interromper o plano', async () => {
    const { owner, ws } = await assinantePlay();
    const refused = await checkout(owner, ws);
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.message).toContain('cancele antes a renovação');
    expect(context.asaas.subscriptions.size).toBe(0);

    // Cancelou na Play e a notificação ainda não chegou: o checkout confere na hora.
    play('CANCELED');
    const done = await checkout(owner, ws);
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({ state: 'ativa', payment: { status: 'PENDING', dueDate: todayBrazil(expiry) } });

    const view = await web(owner, ws);
    expect(view.subscription).toMatchObject({ provider: 'asaas', state: 'ativa', startedAt: null, currentPeriodEnd: expiry.toISOString() });
    const direito = await new BillingService(context.services).getEntitlement(ws);
    expect(direito).toMatchObject({ active: true, planKey: 'basico', provider: 'asaas' });

    // Nada foi pago ainda: "pagamento confirmado" só depois da 1ª cobrança.
    expect(await avisos(owner)).not.toContain('billing.payment_confirmed');
    context.asaas.setPaymentStatus([...context.asaas.payments.values()][0]!.id, 'RECEIVED');
    await new AsaasBillingService(context.services).refreshSubscription(view.subscription.id);
    expect(await avisos(owner)).toContain('billing.payment_confirmed');
    const paid = (await web(owner, ws)).subscription;
    expect(paid.startedAt).not.toBeNull();
    expect(new Date(paid.currentPeriodEnd).getTime()).toBeGreaterThan(expiry.getTime() + 27 * 86_400_000);
  });

  it('o "conferir" da página enxerga o cancelamento feito na Play', async () => {
    const { owner, ws } = await assinantePlay();
    play('CANCELED');
    const fresh = await context.app.inject({ method: 'POST', url: `/v1/workspaces/${ws}/billing/web/refresh`, headers: owner.authHeader });
    expect(fresh.json().subscription).toMatchObject({ provider: 'google_play', state: 'cancelada_mas_ativa' });
  });

  it('falha do Asaas no meio não tira o período já pago', async () => {
    const { owner, ws } = await assinantePlay();
    play('CANCELED');
    context.asaas.failNext = new AppError(503, ErrorCode.BILLING_UNAVAILABLE, 'fora do ar');
    expect((await checkout(owner, ws)).statusCode).toBe(503);
    expect((await web(owner, ws)).subscription).toMatchObject({ provider: 'google_play', state: 'cancelada_mas_ativa' });
  });

  it('o app reenviando a compra antiga não derruba a assinatura da web', async () => {
    const { owner, ws } = await assinantePlay();
    play('CANCELED');
    await checkout(owner, ws);
    const again = await link(owner, ws);
    expect(again.statusCode).toBeLessThan(300);
    expect((await web(owner, ws)).subscription).toMatchObject({ provider: 'asaas', state: 'ativa' });
    expect([...context.asaas.subscriptions.values()].every((item) => !item.deleted)).toBe(true);
    // O fim do período na Play também não muda nada.
    play('EXPIRED');
    await new BillingService(context.services).refreshFromGoogle(TOKEN, RtdnType.EXPIRED);
    expect((await web(owner, ws)).subscription).toMatchObject({ provider: 'asaas', state: 'ativa' });
  });

  it('renovação religada na Play depois da troca avisa o proprietário, uma vez só', async () => {
    const { owner, ws } = await assinantePlay();
    play('CANCELED');
    await checkout(owner, ws);
    expect(await avisos(owner)).not.toContain('billing.double_charge');
    play('ACTIVE');
    await new BillingService(context.services).refreshFromGoogle(TOKEN);
    await link(owner, ws);
    expect((await avisos(owner)).filter((type) => type === 'billing.double_charge')).toHaveLength(1);
    expect((await web(owner, ws)).subscription.provider).toBe('asaas');
  });

  it('reembolso na Play depois da troca encerra o período herdado', async () => {
    const { owner, ws } = await assinantePlay();
    play('CANCELED');
    await checkout(owner, ws);
    play('EXPIRED');
    await new BillingService(context.services).refreshFromGoogle(TOKEN, RtdnType.REVOKED);
    expect((await web(owner, ws)).subscription).toMatchObject({ provider: 'asaas', state: 'pendente' });
    expect((await new BillingService(context.services).getEntitlement(ws)).active).toBe(false);
  });
});
