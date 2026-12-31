package br.com.gameloop.estoquesimples.sync;

import android.content.Context;
import android.util.Log;

import java.util.concurrent.Executors;

import br.com.gameloop.estoquesimples.billing.LinkPurchaseWorker;
import br.com.gameloop.estoquesimples.billing.PendingPurchase;
import br.com.gameloop.estoquesimples.data.LocalDb;
import br.com.gameloop.estoquesimples.data.OutboxRepository;
import br.com.gameloop.estoquesimples.data.SyncGate;
import br.com.gameloop.estoquesimples.data.SyncMeta;

/**
 * Liga a camada de sincronização quando o app abre.
 *
 * O trabalho pesado fica no {@link SyncWorker}; aqui só se decide se a fila de
 * saída deve começar a receber operações. Essa decisão precisa acontecer cedo,
 * antes da primeira alteração do usuário, senão uma edição feita nos primeiros
 * segundos do app não seria enfileirada e nunca chegaria à nuvem.
 *
 * Até a rede responder, vale o que está guardado no aparelho (sessão, empresa
 * e a última configuração): a primeira gravação pergunta e já fica na fila.
 * Não enfileirar não se recupera sozinho; sobra só a conferência de saldo, que
 * roda de tempos em tempos. Quem não tem conta continua sem fila.
 */
public final class SyncBootstrap {

    private static final String TAG = "SyncBootstrap";

    private SyncBootstrap() {
    }

    /**
     * Liga a fila de saída a este processo, sem rede e sem espera. Toda tela
     * chama: o app pode renascer em qualquer uma delas.
     */
    public static void prepararFila(Context context) {
        Context appContext = context.getApplicationContext();
        SyncGate.setDecisor(() -> queueActive(
                appContext, new RemoteConfig(appContext), SessionManager.get(appContext)));

        // Toda gravação que vira operação na fila pede uma sincronização
        // logo em seguida, e o ícone da barra passa a mostrar quantas esperam.
        SyncGate.setEnqueueListener(pendentes -> {
            SyncStatus.setPendentes(pendentes);
            // Sem sessão (esperando novo login) a fila cresce, mas não há com
            // quem falar: agendar rodada só gastaria bateria.
            if (SessionManager.get(appContext).isSignedIn()) {
                SyncScheduler.syncSoon(appContext);
            }
        });
    }

    public static void start(Context context) {
        Context appContext = context.getApplicationContext();
        prepararFila(appContext);

        // Uma thread avulsa e não o WorkManager: isto precisa terminar em
        // segundos, e agendar trabalho para decidir se há trabalho seria dar
        // uma volta desnecessária.
        Executors.newSingleThreadExecutor().execute(() -> {
            try {
                RemoteConfig config = new RemoteConfig(appContext);
                config.refresh();

                SessionManager session = SessionManager.get(appContext);
                boolean pronto = config.isSyncEnabled()
                        && config.isProtocolSupported()
                        && session.isSignedIn()
                        && session.workspaceId() != null
                        && new EntitlementManager(appContext).canSync();

                // A fila não depende do direito de rede: sem assinatura, ou
                // esperando novo login, o que se lança continua sendo anotado
                // para subir quando o acesso voltar.
                SyncGate.setActive(queueActive(appContext, config, session));

                // Compra feita e app fechado antes da vinculação: retoma aqui.
                PendingPurchase pending = new PendingPurchase(appContext);
                if (pending.hasToken() && !pending.isPermanentError()) {
                    LinkPurchaseWorker.enqueue(appContext);
                }

                if (pronto) {
                    SyncScheduler.schedulePeriodic(appContext);
                    SyncScheduler.syncNow(appContext);
                } else {
                    // Não cancela o agendamento periódico: é justamente ele que
                    // vai perceber quando a assinatura for renovada ou a flag
                    // voltar a ficar ligada.
                    Log.d(TAG, "sincronização inativa nesta abertura");
                }
            } catch (Exception e) {
                // A fila fica como estava: desligá-la aqui deixaria de anotar
                // o que a pessoa gravasse até a próxima abertura.
                Log.e(TAG, "falha ao inicializar a sincronização", e);
            }
        });
    }

    /**
     * A fila de saída deve anotar o que se grava neste aparelho?
     *
     * Sim com sessão e empresa, e sim também quando a sessão terminou sozinha
     * (refresh recusado, sessão vencida) mas os dados do aparelho continuam
     * vinculados a uma empresa na nuvem. Antes, o portão fechava assim que a
     * sessão caía, e tudo o que a pessoa lançava offline até entrar de novo
     * era gravado no SQLite sem operação na fila: ao entrar na mesma empresa
     * não havia mescla (o vínculo continuava no sync_meta) e aquelas
     * movimentações nunca chegavam à nuvem.
     *
     * Desde a v52 sair pelo menu também mantém o vínculo e a fila: a troca de
     * empresa é que esvazia o banco, e ela não deixa perder o que está pendente.
     */
    public static boolean queueActive(Context context, RemoteConfig config, SessionManager session) {
        if (!config.isSyncEnabled() || !config.isProtocolSupported()) {
            return false;
        }
        if (session.isSignedIn()) {
            return session.workspaceId() != null;
        }
        return linkedWorkspace(context) != null;
    }

    /** Nada a avisar sobre login. */
    public static final int NOTICE_NONE = 0;
    /** A sessão terminou sozinha (refresh recusado, vencida). */
    public static final int NOTICE_SESSION_ENDED = 1;
    /** Saiu pelo menu, e há lançamentos deste aparelho esperando subir. */
    public static final int NOTICE_PENDING = 2;

    /**
     * O que dizer a quem está sem sessão com dados vinculados a uma empresa.
     *
     * Desde a v52, sair pelo menu também mantém a fila: o que estava pendente,
     * e o que se lançar depois, sobe quando alguém entrar de novo nesta empresa
     * por este aparelho. Quem saiu de propósito só é lembrado se houver algo
     * esperando; quem teve a sessão encerrada é sempre avisado.
     */
    public static int signInNotice(Context context) {
        SessionManager session = SessionManager.get(context);
        if (session.isSignedIn() || linkedWorkspace(context) == null) {
            return NOTICE_NONE;
        }
        if (!session.wasManualSignOut()) {
            return NOTICE_SESSION_ENDED;
        }
        return pendingCount(context) > 0 ? NOTICE_PENDING : NOTICE_NONE;
    }

    /** Há aviso de login a mostrar no lugar do convite a criar conta. */
    public static boolean awaitingSignIn(Context context) {
        return signInNotice(context) != NOTICE_NONE;
    }

    private static int pendingCount(Context context) {
        try {
            OutboxRepository outbox = new OutboxRepository(LocalDb.open(context));
            return outbox.pendingCount() + outbox.failedCount();
        } catch (RuntimeException e) {
            return 0;
        }
    }

    private static String linkedWorkspace(Context context) {
        try {
            return new SyncMeta(LocalDb.open(context)).get(SyncMeta.WORKSPACE_ID);
        } catch (RuntimeException e) {
            return null;
        }
    }

}
