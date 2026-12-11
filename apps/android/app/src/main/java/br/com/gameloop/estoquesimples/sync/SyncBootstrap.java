package br.com.gameloop.estoquesimples.sync;

import android.content.Context;
import android.util.Log;

import java.util.concurrent.Executors;

import br.com.gameloop.estoquesimples.billing.LinkPurchaseWorker;
import br.com.gameloop.estoquesimples.billing.PendingPurchase;
import br.com.gameloop.estoquesimples.data.LocalDb;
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
 * Enquanto a decisão não é tomada, o interruptor fica desligado. Errar para o
 * lado de não enfileirar é recuperável — a sincronização seguinte reenvia o
 * estado atual do registro. Errar para o outro lado encheria a fila de
 * operações de um usuário que nem tem conta.
 */
public final class SyncBootstrap {

    private static final String TAG = "SyncBootstrap";

    private SyncBootstrap() {
    }

    public static void start(Context context) {
        Context appContext = context.getApplicationContext();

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
                Log.e(TAG, "falha ao inicializar a sincronização", e);
                SyncGate.setActive(false);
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
     * Sair da conta pelo menu apaga o vínculo, então ali o portão fecha.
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

    /**
     * A sessão terminou sem a pessoa sair da conta: os dados ainda pertencem a
     * uma empresa e o que se lançar fica esperando um novo login para subir.
     */
    public static boolean awaitingSignIn(Context context) {
        return !SessionManager.get(context).isSignedIn() && linkedWorkspace(context) != null;
    }

    private static String linkedWorkspace(Context context) {
        try {
            return new SyncMeta(LocalDb.open(context)).get(SyncMeta.WORKSPACE_ID);
        } catch (RuntimeException e) {
            return null;
        }
    }

}
