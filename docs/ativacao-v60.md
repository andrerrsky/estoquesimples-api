# Versão 60 do app: começo, conta e assinatura

Quatro mudanças aprovadas pelo dono em 29/12/2026, saídas da análise dos
números daquele dia. Cada uma tem uma meta; sem ela não dá para saber se fica.

| Mudança | Ponto de partida | Meta |
| --- | --- | --- |
| Convite de conta abre em "Criar conta" | 44% de quem toca cria conta (122 de 277) | 60% |
| Cadastro rápido e "Já tenho uma planilha" | cerca de 10% fazem 10+ produtos em 24 h | 15% |
| Plano anual na Google Play | só mensal | 25% das assinaturas novas da Play |
| Aviso de estoque baixo e de limite | 81% dos aparelhos sem notificação | aceite ≥ 40%; 3 assinaturas em 30 dias |

## Convite em "Criar conta"

`AccountActivity.criarConta(contexto, origem)` é a porta de todo convite de
cadastro (faixa da lista, ícone da barra, assinatura, blog). Quem tem e-mail e
senha lembrados no aparelho continua caindo em "Entrar", assim como sessão
encerrada, "Já tenho conta" e o menu.

Funil: `signup.prompt_clicked` → `account_form.viewed` → `signup.started` →
`signup.submitted` → `signup.failed` (motivo) ou `user.registered`. Entrar com o
Google no Android só depois, se o motivo de desistência apontar para isso.

## Cadastro rápido

`QuickAddActivity`: nome e quantidade, e a tela continua aberta para o próximo.
O formulário completo não mudou e está a um toque, com o que já foi digitado.
Só aceita número inteiro, porque ali todo produto é "un"; peso e litro ficam no
completo.

Quem decide é `CadastroRapido`: aparelhos do grupo abrem o rápido até 10
produtos; depois disso, ou se a pessoa trocar de tela, vale a última escolha
dela. O grupo é metade dos aparelhos, com sorteio **independente** do convite de
conta. Para mudar a fatia ou desligar sem versão nova, a linha `experiments` de
`app_config`:

```json
{ "quickAdd": { "enabled": true, "percent": 50 } }
```

Essa linha guarda todos os experimentos: preserve os outros ao editar.
Comparar os grupos pelo `quickGroup` de `product_form.opened`, por 6 a 8 semanas.

## Plano anual na Google Play

O app mostra "Pagar por mês" e "Pagar por ano" só quando a Play devolve o plano
básico `plano-basico-anual` do produto `assinatura`. Sem ele, a tela é a de
antes. O mensal vem marcado. A economia e o valor por mês são calculados com os
preços da Play, arredondados contra nós (`PlanoAnual`).

No servidor, o sufixo `-anual` indica o mesmo plano com outra periodicidade
(`play-price.ts`): sem isso a compra anual seria recusada como produto
desconhecido, e o financeiro contaria o valor do ano todos os meses.

**No ar desde 29/12/2026:** R$ 199,90 por ano, só no Brasil, igual à web. Nos
outros países a Play não devolve o plano e o app mostra só o mensal. As versões
anteriores à 60 procuram exatamente `plano-basico` e ignoram o anual.

Trocar de mensal para anual com a assinatura ativa não existe no app.

## Avisos

- `AvisoEstoque`: depois de definir o estoque mínimo, ou com um produto já
  abaixo dele, o app explica e só então o Android pergunta. No máximo duas
  vezes, com 30 dias entre elas.
- `TetoDoPlano`: faixa aos 80%, 90% e 100% do teto **da empresa** (30 ou 50),
  só para o proprietário; fechada, volta no degrau seguinte.
