package br.com.gameloop.estoquesimples.sync;

/**
 * Quando uma chamada que ficou sem resposta pode ser repetida sozinha.
 *
 * Sem resposta não quer dizer "não chegou": o servidor pode ter criado a
 * empresa ou a solicitação e só a resposta ter se perdido. Repetir às cegas
 * criava duas, ou dizia "e-mail já existe" a quem acabara de se cadastrar.
 */
final class RepeticaoDeRede {

    private RepeticaoDeRede() {
    }

    /**
     * @param comChave a chamada leva uma chave que o servidor usa para reconhecer a repetição
     * @param enviado  o corpo começou a sair do aparelho; o servidor pode ter recebido
     */
    static boolean podeRepetir(String metodo, String caminho, boolean comChave, boolean enviado) {
        if (!"POST".equals(metodo)) {
            // GET não muda nada; PUT e DELETE deixam o mesmo resultado na segunda vez.
            return true;
        }
        return !enviado || comChave || reconhecidoPeloServidor(caminho);
    }

    /**
     * POSTs em que o servidor já reconhece a repetição sem chave no cabeçalho:
     * o envio da fila (cada operação tem opId) e a renovação da sessão (o
     * mesmo token vale de novo por dias; ver docs/sessao-do-app.md).
     */
    private static boolean reconhecidoPeloServidor(String caminho) {
        return caminho.endsWith("/sync/push") || caminho.equals("/v1/auth/refresh");
    }
}
