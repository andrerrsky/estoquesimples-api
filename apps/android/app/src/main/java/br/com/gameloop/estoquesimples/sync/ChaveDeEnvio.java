package br.com.gameloop.estoquesimples.sync;

import java.util.UUID;

/**
 * Identificador de um envio, para o servidor não gravar o mesmo texto duas
 * vezes quando a resposta se perde e a pessoa toca de novo.
 *
 * Vale enquanto o conteúdo for o mesmo. Se a pessoa mudou o texto, é outro
 * envio: com a chave antiga o servidor devolveria o anterior e a correção
 * sumiria.
 */
public final class ChaveDeEnvio {

    private String id;
    private String conteudo;

    public ChaveDeEnvio() {
    }

    /** Recupera a chave guardada quando o sistema recriou a tela. */
    public ChaveDeEnvio(String id, String conteudo) {
        this.id = id;
        this.conteudo = conteudo;
    }

    public synchronized String para(String conteudo) {
        if (id == null || !conteudo.equals(this.conteudo)) {
            id = UUID.randomUUID().toString();
            this.conteudo = conteudo;
        }
        return id;
    }

    /** O servidor confirmou: o próximo envio é outro, mesmo com texto igual. */
    public synchronized void concluido(String enviado) {
        // Outro envio pode ter começado enquanto este terminava: a chave é dele.
        if (enviado.equals(id)) {
            id = null;
            conteudo = null;
        }
    }

    public synchronized String id() {
        return id;
    }

    public synchronized String conteudo() {
        return conteudo;
    }
}
