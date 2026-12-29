package br.com.gameloop.estoquesimples;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.provider.Settings;

import androidx.activity.result.ActivityResultLauncher;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;

import com.google.android.material.dialog.MaterialAlertDialogBuilder;

import br.com.gameloop.estoquesimples.analytics.Analytics;

/**
 * Oferece ligar o aviso de estoque baixo na hora em que ele faz sentido.
 *
 * Do Android 13 em diante a notificação precisa de permissão, e o app só a
 * pedia num interruptor das Configurações: 81% dos aparelhos estavam sem ela
 * (29/12/2026), então quem definia o estoque mínimo nunca era avisado. O
 * momento agora é logo depois de definir o mínimo, ou quando um produto com
 * mínimo já está baixo. O app explica antes de o Android perguntar, porque o
 * Android só deixa perguntar duas vezes.
 */
final class AvisoEstoque {

    static final String GATILHO_MINIMO = "minimo";
    static final String GATILHO_BAIXO = "estoque_baixo";

    static final int MAX_CONVITES = 2;
    static final long INTERVALO_MS = 30L * 24 * 3_600_000L;

    private static final String PREFS = "aviso_estoque";
    private static final String VEZES = "vezes";
    private static final String ULTIMO_EM = "ultimo_em";
    private static final String PEDIDO_AO_SISTEMA = "pedido_ao_sistema";
    private static final String ACABOU_DE_DEFINIR = "acabou_de_definir";

    private AvisoEstoque() {
    }

    /** Regra pura: no máximo dois convites, com 30 dias entre eles. */
    static boolean deveConvidar(boolean exigePermissao, boolean temPermissao, boolean avisoLigado,
                                int vezes, long ultimoEm, long agora) {
        return exigePermissao
                && !temPermissao
                && avisoLigado
                && vezes < MAX_CONVITES
                && (vezes == 0 || agora - ultimoEm >= INTERVALO_MS);
    }

    /** O estoque mínimo foi preenchido ou mudou: o convite aparece na volta à lista. */
    static void minimoDefinido(Context context, String antes, String depois) {
        double novo = CurrencyHelper.parseCurrency(depois == null ? "" : depois.trim(), 0);
        double velho = CurrencyHelper.parseCurrency(antes == null ? "" : antes.trim(), 0);
        if (novo > 0 && novo != velho) {
            prefs(context).edit().putBoolean(ACABOU_DE_DEFINIR, true).apply();
        }
    }

    /**
     * Mostra o convite, se couber. Devolve true quando ele está na tela, para
     * nenhum outro pedido (avaliação na Play) aparecer por cima.
     */
    static boolean talvezConvidar(AppCompatActivity activity, ActivityResultLauncher<String> permissao) {
        SharedPreferences prefs = prefs(activity);
        boolean definiu = prefs.getBoolean(ACABOU_DE_DEFINIR, false);
        int vezes = prefs.getInt(VEZES, 0);
        long agora = System.currentTimeMillis();
        if (!deveConvidar(Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU,
                new NotificationHelper(activity).hasNotificationPermission(),
                SettingsActivity.isLowStockAlertsEnabled(activity),
                vezes, prefs.getLong(ULTIMO_EM, 0L), agora)) {
            return false;
        }
        // A consulta ao banco só roda para quem ainda pode ver o convite.
        if (!definiu && !LowStockScheduler.checkIfHasLowStockProducts(activity)) {
            return false;
        }
        prefs.edit()
                .remove(ACABOU_DE_DEFINIR)
                .putInt(VEZES, vezes + 1)
                .putLong(ULTIMO_EM, agora)
                .apply();
        Analytics.track(activity, "notification.permission_viewed",
                Analytics.props("trigger", definiu ? GATILHO_MINIMO : GATILHO_BAIXO));
        new MaterialAlertDialogBuilder(activity)
                .setTitle("Quer um aviso quando estiver acabando?")
                .setMessage("O app manda um aviso no celular quando um produto chega ao estoque mínimo. "
                        + "Assim dá tempo de repor.")
                .setPositiveButton("Quero o aviso", (d, w) -> pedir(activity, permissao))
                .setNegativeButton("Agora não", (d, w) -> respondeu(activity, false, "convite"))
                .setOnCancelListener(d -> respondeu(activity, false, "convite"))
                .show();
        return true;
    }

    private static void pedir(AppCompatActivity activity, ActivityResultLauncher<String> permissao) {
        String nome = "android.permission.POST_NOTIFICATIONS";
        boolean jaPediu = prefs(activity).getBoolean(PEDIDO_AO_SISTEMA, false);
        if (jaPediu && !ActivityCompat.shouldShowRequestPermissionRationale(activity, nome)) {
            // O Android não pergunta de novo a quem já recusou: o caminho que
            // sobra é a tela de notificações do app, no aparelho.
            respondeu(activity, false, "configuracoes");
            activity.startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, activity.getPackageName()));
            return;
        }
        prefs(activity).edit().putBoolean(PEDIDO_AO_SISTEMA, true).apply();
        permissao.launch(nome);
    }

    static void respondeu(Context context, boolean aceitou, String passo) {
        Analytics.track(context, "notification.permission_answered",
                Analytics.props("granted", aceitou, "step", passo));
        if (aceitou) {
            LowStockScheduler.checkAndScheduleNotifications(context);
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
}
