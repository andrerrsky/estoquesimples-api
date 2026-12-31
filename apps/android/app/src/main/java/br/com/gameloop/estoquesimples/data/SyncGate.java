package br.com.gameloop.estoquesimples.data;

/**
 * Chave geral da fila de saída.
 *
 * Os repositórios precisam saber se vale a pena enfileirar uma operação, mas
 * não deveriam conhecer sessão, assinatura ou configuração remota. Este
 * interruptor é a única coisa que atravessa: quem entende dessas regras o
 * atualiza, e a camada de dados só lê.
 *
 * Começa desligado. Enquanto o usuário não entrar numa conta, nada é
 * enfileirado — a fila existiria só para ser descartada, já que a primeira
 * sincronização envia o banco inteiro de qualquer forma.
 *
 * <p><b>São duas perguntas, não uma.</b> "Este aparelho sincroniza?" e "estou
 * neste instante aplicando o que veio da nuvem?" já foram o mesmo booleano, e
 * a confusão custava dados: bastava a sincronização desligar o interruptor
 * durante uma leitura para que tudo o que o usuário digitasse naquela janela
 * fosse gravado no SQLite sem operação correspondente na fila — salvo na tela,
 * invisível para a nuvem, para sempre.
 *
 * <p>{@link #isActive()} responde só a primeira, e é ligada por ter sessão e
 * empresa escolhida. Perder a assinatura ou tomar um 403 <b>não</b> a desliga:
 * a fila é justamente o registro do que precisa subir quando o acesso voltar;
 * o que para são as tentativas de rede. A segunda pergunta é
 * {@link #isApplyingRemote()}, marcada por thread, então ela nunca alcança a
 * thread principal onde o usuário digita.
 */
public final class SyncGate {

    private static volatile boolean active;

    /** Alguém que conhece sessão e configuração já respondeu neste processo? */
    private static volatile boolean decidido;
    private static volatile java.util.concurrent.Callable<Boolean> decisor;

    /**
     * Marcada apenas na thread que está gravando o que chegou do servidor.
     *
     * Precisa ser por thread, e não global: a sincronização roda em segundo
     * plano enquanto a pessoa continua mexendo no estoque, e uma marca global
     * suprimiria também as alterações dela.
     */
    private static final ThreadLocal<Boolean> applyingRemote = new ThreadLocal<>();

    /** Quem quer saber que a fila cresceu (para sincronizar logo em seguida). */
    public interface EnqueueListener {
        void onEnqueued(int pendentes);
    }

    private static volatile EnqueueListener enqueueListener;

    private SyncGate() {
    }

    public static void setEnqueueListener(EnqueueListener listener) {
        enqueueListener = listener;
    }

    /**
     * Uma operação acabou de entrar na fila. A camada de dados não sabe
     * agendar nada; só avisa, e quem conhece o WorkManager decide o que fazer.
     */
    public static void notifyEnqueued(int pendentes) {
        EnqueueListener listener = enqueueListener;
        if (listener != null) {
            try {
                listener.onEnqueued(pendentes);
            } catch (RuntimeException ignored) {
                // Um ouvinte com defeito não pode derrubar a gravação.
            }
        }
    }

    public static boolean isActive() {
        return active;
    }

    public static void setActive(boolean value) {
        active = value;
        decidido = true;
    }

    /**
     * Quem responde na primeira gravação, se ninguém respondeu antes.
     *
     * O processo pode renascer direto numa tela do meio (o Android encerra o
     * app em segundo plano e restaura só a de cima), e na abertura normal a
     * decisão esperava a rede. Nos dois casos o que se gravava com o
     * interruptor ainda sem resposta nunca entrava na fila.
     */
    public static void setDecisor(java.util.concurrent.Callable<Boolean> quem) {
        decisor = quem;
    }

    private static void decidirSeFalta() {
        java.util.concurrent.Callable<Boolean> quem = decisor;
        if (decidido || quem == null) {
            return;
        }
        try {
            setActive(quem.call());
        } catch (Exception semResposta) {
            // Continua sem decisão: a próxima gravação pergunta de novo.
        }
    }

    /**
     * Liga ou desliga a supressão nesta thread. Sempre em try/finally, e só na
     * thread da sincronização.
     */
    public static void suppressForRemoteApply(boolean value) {
        if (value) {
            applyingRemote.set(Boolean.TRUE);
        } else {
            applyingRemote.remove();
        }
    }

    public static boolean isApplyingRemote() {
        return Boolean.TRUE.equals(applyingRemote.get());
    }

    /**
     * Resposta única para os repositórios: esta gravação precisa virar
     * operação na fila?
     *
     * O que veio da nuvem não vira: reenviá-lo seria devolver ao servidor o que
     * ele acabou de mandar. Tudo o mais que é gravado com o aparelho
     * configurado para sincronizar vira, sem exceção.
     */
    public static boolean shouldEnqueue() {
        if (isApplyingRemote()) {
            return false;
        }
        decidirSeFalta();
        return active;
    }
}
