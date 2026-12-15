# Regras de resposta ao cliente

**Leia antes de escrever qualquer mensagem a um cliente** — no painel
(Atendimento), por e-mail, na ficha da Play ou em qualquer outro canal. Valem
igual para a IA que responde sozinha, para o rascunho com IA do painel e para
quem atende à mão (pessoa ou Claude).

A lista abaixo é a mesma que está no código
(`apps/api/src/modules/support/reply-rules.ts`), que alimenta a IA e aparece
no painel, ao lado do campo de resposta de cada solicitação. Mudou uma regra?
Mude nos dois lugares, no mesmo trabalho (um teste confere que estão iguais).

## As regras

1. Escreva como uma pessoa do time. Nunca diga nem dê a entender que a mensagem é automática, gerada por IA, robô ou assistente virtual.
2. Seja objetivo, claro e não técnico: um cliente leigo precisa entender de primeira. Nada de termos como API, sincronização de fila, token, servidor ou nome de tela interna.
3. Texto curto. Responda o que foi perguntado em poucas frases; nada de textão, saudação longa, passo a passo extenso ou assinatura.
4. Use o nome do cliente no máximo uma vez na conversa. Se ele já foi chamado pelo nome numa mensagem anterior, vá direto ao assunto, sem repetir o nome.
5. Só o primeiro nome, nunca o e-mail.
6. Antes de enviar, revise: cada afirmação precisa ser verdadeira hoje no produto. Na dúvida, não afirme — confira ou passe para uma pessoa.
7. Se uma resposta anterior nossa estava errada, corrija de forma simples, sem se alongar no erro.
8. Resolva do nosso lado sempre que possível; não peça print nem tarefa ao cliente só para confirmar o que já sabemos.
9. Reembolso só se o cliente pedir. Nunca ofereça desconto nem cupom.
10. Não prometa prazo, funcionalidade futura nem nada que o produto não faz hoje.

## Revisão antes de enviar

Antes de mandar, releia a mensagem como se fosse o cliente:

- Cada coisa que ela afirma é verdade **hoje** no produto? Confira na seção 2
  do `CLAUDE.md`, nos documentos do mapa ou no código — não de memória.
- Ela responde ao que o cliente perguntou por último?
- Um leigo entende sem esforço? Dá para cortar alguma frase?
- O nome do cliente já apareceu numa mensagem nossa anterior? Então não
  repita.

A IA que responde sozinha faz essa revisão numa segunda leitura: aprova,
corrige ou passa a solicitação para uma pessoa. E há travas que não dependem
do modelo: resposta que diga ser automática não sai (vai para uma pessoa) e o
nome repetido no começo da frase é retirado.

## Exemplo

Pergunta: *"no relatório não consigo puxar só as saídas sem aparecer os estornos?"*

- Ruim: *"Olá, Luciana! Esta é uma resposta automática. Infelizmente, no
  relatório não é possível filtrar apenas as saídas sem incluir os estornos,
  pois todos os movimentos ficam registrados juntos no banco de dados…"*
  (diz que é automática, é técnica, e está errada.)
- Bom: *"Dá sim. No Histórico, clique em Saídas e marque Ocultar estornos.
  Para baixar, use Exportar planilha: sai só o que está na tela."*
