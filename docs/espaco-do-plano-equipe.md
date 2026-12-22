# Espaço do plano Equipe (web)

Convite para assinar no fim de **Estoque, Histórico e Relatórios**, só no
plano gratuito. Decidido em 22/12/2026, depois do estudo sobre pôr anúncios.

## Por que não há anúncios de terceiros

- O app já teve (Appodeal), retirados em 08/09/2026. Na rede AdMob, o total
  foi de US$ 72,58 em 347 mil exibições (US$ 0,21 por mil). O que veio de
  outras redes não está nesse número.
- As três telas somaram 1.843 exibições na web em 30 dias: mesmo a US$ 1 por
  mil, menos de US$ 2 por mês. Um assinante rende em média R$ 17,56 líquidos.
- O script do AdSense rodaria na página que mostra estoque e clientes, e a
  política de privacidade diz que esse conteúdo não vai ao Google. Também
  exigiria abrir a CSP e dar um login de teste ao robô do Google.

Se um dia houver anúncio de terceiros, quem comprou a antiga **Versão PRO**
fica isento: ela prometia "sem anúncios".

## Regras

Em `apps/web/src/lib/upgrade-slot.ts` (testadas em `tests/upgrade-slot.test.ts`):

- só no gratuito, para quem pode assinar (`assinatura.gerenciar`);
- empresa com **7 dias ou mais**: a primeira semana é para cadastrar;
- no Estoque, some a partir de 80% do limite, onde já há o aviso do limite;
- não aparece em tela vazia (Estoque e Histórico) nem na impressão;
- é sempre o **último bloco** da página: sumir não move nada.

Fica fora de cadastro, leitor de código, conferência, clientes, importação,
plano, conta e suporte. Sem tela cheia, pop-up ou faixa fixa.

## Como medir

`upgrade_slot.viewed` e `upgrade_slot.clicked` (por `screen`); na página
Plano, `paywall.viewed` com `trigger=espaco_<tela>`; na compra,
`purchase.completed` com `origin=espaco_<tela>`. Revisar em **22/01/2027**:
se quase ninguém tocar, tirar; se ajudar a assinar, levar ao app.
