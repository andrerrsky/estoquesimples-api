package br.com.gameloop.estoquesimples;

import android.app.Activity;
import android.content.ContentValues;
import android.database.Cursor;
import android.util.Log;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.appcompat.app.AlertDialog;

import org.json.JSONArray;

import br.com.gameloop.estoquesimples.data.LocalDb;
import br.com.gameloop.estoquesimples.data.Signature;
import br.com.gameloop.estoquesimples.sync.ApiClient;
import br.com.gameloop.estoquesimples.sync.ApiException;
import br.com.gameloop.estoquesimples.sync.SessionManager;

/**
 * "Ver assinatura". Feita neste aparelho, abre sem internet; feita em outro, é
 * buscada na nuvem na primeira vez e fica guardada.
 */
final class AssinaturaDialog {

    private AssinaturaDialog() {
    }

    /** @param detalhe produto, quantidade e data, para a assinatura dizer do que é. */
    static void abrir(Activity activity, String movementUuid, String pessoa, String detalhe) {
        LinearLayout box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        int p = CustomerUi.dp(activity, 20);
        box.setPadding(p, CustomerUi.dp(activity, 8), p, 0);
        box.addView(CustomerUi.text(activity, detalhe, R.style.TextAppearance_Estoque_Supporting));
        TextView aviso = CustomerUi.text(activity, "Carregando a assinatura…", R.style.TextAppearance_Estoque_Body);
        box.addView(CustomerUi.topo(activity, aviso, 12));
        AlertDialog dialog = new AlertDialog.Builder(activity)
                .setTitle("Assinatura de " + pessoa)
                .setView(box)
                .setPositiveButton("Fechar", null)
                .show();

        Signature local = Signature.parse(ler(movementUuid));
        if (!local.isEmpty()) {
            mostrar(activity, box, aviso, local, pessoa);
            return;
        }
        android.widget.Button acao = new android.widget.Button(activity, null, 0,
                R.style.Widget_Estoque_Button_Secondary);
        acao.setAllCaps(false);
        acao.setVisibility(android.view.View.GONE);
        box.addView(CustomerUi.topo(activity, acao, 12));
        aviso.setAccessibilityLiveRegion(android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE);
        buscar(activity, dialog, box, aviso, acao, movementUuid, pessoa);
    }

    private static void buscar(Activity activity, AlertDialog dialog, LinearLayout box, TextView aviso,
                               android.widget.Button acao, String movementUuid, String pessoa) {
        aviso.setText("Carregando a assinatura…");
        acao.setVisibility(android.view.View.GONE);
        new Thread(() -> {
            boolean entrar = false;
            Signature vinda = null;
            String erro = "Não foi possível abrir a assinatura. Confira a internet e tente de novo.";
            try {
                SessionManager session = SessionManager.get(activity.getApplicationContext());
                String empresa = session.workspaceId();
                if (empresa == null || !session.isSignedIn()) {
                    entrar = true;
                    erro = "Entre na sua conta para ver esta assinatura.";
                } else {
                    JSONArray tracos = new ApiClient().get("/v1/workspaces/" + empresa + "/movements/"
                            + movementUuid + "/signature", session.accessToken()).body.optJSONArray("strokes");
                    vinda = Signature.parse(tracos);
                    if (!vinda.isEmpty()) guardar(movementUuid, vinda.toJson());
                }
            } catch (ApiException e) {
                Log.w("AssinaturaDialog", "assinatura não lida", e);
                entrar = e.needsReauth() && !e.isAccountBlocked();
                erro = e.actionMessage();
            } catch (RuntimeException e) {
                Log.w("AssinaturaDialog", "assinatura não lida", e);
            }
            Signature resultado = vinda;
            String mensagem = erro;
            boolean pedeEntrada = entrar;
            activity.runOnUiThread(() -> {
                if (!Tela.viva(activity) || !dialog.isShowing()) return;
                if (resultado == null || resultado.isEmpty()) {
                    aviso.setText(mensagem);
                    acao.setText(pedeEntrada ? "Entrar" : "Tentar de novo");
                    acao.setVisibility(android.view.View.VISIBLE);
                    acao.setOnClickListener(v -> {
                        if (pedeEntrada) {
                            dialog.dismiss();
                            activity.startActivity(new android.content.Intent(activity, AccountActivity.class));
                        } else {
                            buscar(activity, dialog, box, aviso, acao, movementUuid, pessoa);
                        }
                    });
                } else {
                    mostrar(activity, box, aviso, resultado, pessoa);
                }
            });
        }).start();
    }

    private static void mostrar(Activity activity, LinearLayout box, TextView aviso,
                                Signature assinatura, String pessoa) {
        box.removeView(aviso);
        SignatureView quadro = new SignatureView(activity, assinatura, null);
        quadro.setContentDescription("Assinatura de " + pessoa);
        box.addView(CustomerUi.topo(activity, quadro, 12));
    }

    private static String ler(String uuid) {
        synchronized (MainActivity.DB_LOCK) {
            if (MainActivity.stock == null || !MainActivity.stock.isOpen()) return null;
            try (Cursor c = MainActivity.stock.rawQuery("SELECT signature FROM " + LocalDb.TABLE_MOVEMENTS
                    + " WHERE uuid=?", new String[]{uuid})) {
                return c.moveToFirst() && !c.isNull(0) ? c.getString(0) : null;
            }
        }
    }

    private static void guardar(String uuid, String tracos) {
        synchronized (MainActivity.DB_LOCK) {
            if (MainActivity.stock == null || !MainActivity.stock.isOpen()) return;
            ContentValues values = new ContentValues();
            values.put("signature", tracos);
            MainActivity.stock.update(LocalDb.TABLE_MOVEMENTS, values, "uuid=?", new String[]{uuid});
        }
    }
}
