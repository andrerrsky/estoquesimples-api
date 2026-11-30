# Oferta de dezembro 2026

Aprovada pelo dono em 30/11/2026, para depois da Black Friday (que terminou com
1 resgate do `BF26` na web e nenhum pagante novo entre 25 e 30/11).

## Oferta

| Canal | Oferta | Observação |
|---|---|---|
| Web (Asaas) | Cupom **`DEZ26`**: anual **R$ 159,90** à vista (de R$ 199,90, 20% off, "R$ 13,33/mês"); mensal 1º mês **R$ 19,99**, depois R$ 24,99 | 02/12/2026 00:00 a 31/12/2026 23:59 (Brasília); 1 uso por empresa e por CPF/CNPJ, como todo cupom |
| Android (Play) | Nenhuma oferta nova: continua a oferta de entrada R$ 19,99 nos 2 primeiros meses | Apps antigos pegam a 1ª oferta que a Play devolve; mexer nisso não compensa |

Por que esses números:

- A Black Friday (anual R$ 119,90) tem de continuar sendo o menor preço do ano;
  dezembro fica entre ela e o preço cheio.
- Anual à vista: caixa adiantado e 12 meses de permanência. Líquido ≈ R$ 155
  depois do Asaas, perto de 3× o CAC máximo de R$ 55 (CLAUDE.md §2).
- O mensal ganhou um desconto pequeno no 1º mês (R$ 5) só porque a web mostra
  a campanha com as duas ofertas lado a lado (`hasPrices` exige as duas).
- Mensagem para o dono que trabalha sozinho (94% da base): produtos sem
  limite, Análise Avançada, conferências ilimitadas, celular e computador
  iguais. Equipe entra como bônus.

## Divulgação

- **E-mail** (`modules/lifecycle`, `EMAIL_CAMPAIGNS`): `dez2026_launch` (03/12),
  `dez2026_mid` (15/12), `dez2026_last_day` (31/12), a partir das 10 h, com as
  mesmas regras de público, cota e descadastro da Black Friday. Link:
  `/app/plano?cupom=DEZ26` (o login guarda o destino), `utm_campaign=dez2026`.
- **Push**: campanha "com conta, sem assinatura" agendada no painel para 05/12.
- **Web**: faixa do topo, cartão da página Plano e aviso de limite mostram o
  cupom em destaque sozinhos (`PromotionsService.featured`), com o rótulo do
  cupom ("Oferta de dezembro").
- O app Android nunca menciona o preço da web (política de pagamentos da Play).
