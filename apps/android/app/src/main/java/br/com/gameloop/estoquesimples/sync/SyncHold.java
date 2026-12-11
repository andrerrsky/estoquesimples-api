package br.com.gameloop.estoquesimples.sync;

import android.content.Context;
import android.os.PowerManager;

/**
 * O que dizer quando a pessoa pediu para sincronizar, há rede, e a rodada não
 * começou em alguns segundos.
 *
 * Antes a mensagem era "vai rodar assim que o aparelho tiver conexão" — mas
 * esse caminho só é alcançado <b>com</b> rede (sem rede, o aviso de conexão
 * aparece antes). Quem estava com internet testava três redes e concluía que
 * o serviço não funcionava (chamado #1018). Quem segura a rodada aqui é o
 * Android: economia de bateria ou a restrição de segundo plano que fabricantes
 * como a Xiaomi aplicam por app.
 */
public final class SyncHold {

    private SyncHold() {
    }

    public static String message(Context context) {
        PowerManager power = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        return text(power != null && power.isPowerSaveMode());
    }

    /** Classe pura para ser testada: o projeto não tem Robolectric. */
    static String text(boolean economiaDeBateria) {
        if (economiaDeBateria) {
            return "A economia de bateria está segurando a sincronização. Ela roda quando "
                    + "a economia for desligada ou o aparelho carregar. Nada do que você lançou se perde.";
        }
        return "Sua internet está funcionando, mas o Android ainda não liberou a sincronização. "
                + "Ela roda sozinha em instantes. Se demorar, deixe a economia de bateria do app "
                + "em \"Sem restrições\". Nada do que você lançou se perde.";
    }
}
