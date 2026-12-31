package br.com.gameloop.estoquesimples;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.branding.BrandApplier;
import br.com.gameloop.estoquesimples.branding.BrandStore;

import android.content.Context;
import android.os.Bundle;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.view.ViewGroup;

import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;

/**
 * Activity base que aplica edge-to-edge de forma segura em todas as telas.
 */
public abstract class BaseActivity extends AppCompatActivity {

    /** A marca com que esta tela foi desenhada (cores e logotipo entram no onCreate). */
    private String brandKey = "";

    /** Marca trocada enquanto a tela está visível: refaz a tela com as cores novas. */
    private final BrandStore.Listener brandListener = () -> runOnUiThread(this::recreateIfBrandChanged);

    /**
     * As opções da empresa podem chegar da nuvem com a tela aberta (ligadas na
     * web, ou logo depois de atualizar o app): o menu confere na hora de abrir.
     */
    @Override
    public boolean onPrepareOptionsMenu(android.view.Menu menu) {
        AppMenu.prepare(this, menu);
        return super.onPrepareOptionsMenu(menu);
    }

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        // Registro de erros (Admin › Erros): quedas do app e falhas inesperadas.
        br.com.gameloop.estoquesimples.diagnostics.ErrorReporter.install(this);
        // O que for gravado nesta tela entra na fila da nuvem, mesmo que o app
        // tenha renascido direto nela.
        br.com.gameloop.estoquesimples.sync.SyncBootstrap.prepararFila(this);
        // Identidade visual da empresa: antes de qualquer layout ser inflado.
        BrandApplier.apply(this);
        brandKey = BrandStore.key(BrandStore.current(this));
        EdgeToEdgeHelper.enable(this);
        // A moeda escolhida define vírgula ou ponto: as leituras em segundo plano
        // formatam números e precisam encontrá-la já lida.
        CurrencyHelper.getCurrencySymbol(this);
        super.onCreate(savedInstanceState);
        EstoqueFirebaseMessagingService.ensureChannel(this);
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Uma linha por tela: o nome da Activity é o identificador do evento.
        Analytics.screen(this);
        BrandStore.addListener(brandListener);
        // A marca pode ter mudado com esta tela em segundo plano (atrás de outra,
        // ou com o app minimizado): ao voltar, ela já aparece com o visual novo.
        recreateIfBrandChanged();
        // Voltou para o app: traz o que mudou em outros aparelhos. Trocar de
        // tela dentro do app não repete a rodada (só depois de um minuto).
        br.com.gameloop.estoquesimples.sync.SyncScheduler.syncIfStale(this);
    }

    @Override
    protected void onPause() {
        BrandStore.removeListener(brandListener);
        super.onPause();
    }

    /**
     * Fecha o teclado junto com a tela. Sem isso, sair do cadastro (voltar,
     * seta da barra ou salvar) deixava o teclado aberto por cima da lista: ele
     * pertence à janela que está saindo e o sistema não o recolhe sozinho.
     */
    @Override
    public void finish() {
        hideKeyboard();
        super.finish();
    }

    protected void hideKeyboard() {
        View focus = getCurrentFocus();
        View target = focus != null ? focus : getWindow().getDecorView();
        InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null && target != null) {
            imm.hideSoftInputFromWindow(target.getWindowToken(), 0);
        }
        if (focus != null) {
            focus.clearFocus();
        }
    }

    private void recreateIfBrandChanged() {
        if (isFinishing() || isDestroyed()) {
            return;
        }
        String now = BrandStore.key(BrandStore.current(this));
        if (!now.equals(brandKey)) {
            brandKey = now;
            recreate();
        }
    }

    /** Margem lateral com que esta tela foi desenhada (muda em telas largas). */
    private int margemLateral;

    /**
     * Telas com formulário em diálogo não são recriadas ao girar (configChanges
     * no manifesto): recriar apagava o que estava digitado. O único recurso que
     * muda com a largura é a margem lateral, reaplicada aqui.
     */
    @Override
    public void onConfigurationChanged(@androidx.annotation.NonNull android.content.res.Configuration nova) {
        super.onConfigurationChanged(nova);
        int margem = getResources().getDimensionPixelSize(R.dimen.screen_padding_horizontal);
        if (margemLateral > 0 && margem != margemLateral) {
            trocarMargem(findViewById(android.R.id.content), margemLateral, margem);
        }
        margemLateral = margem;
    }

    private static void trocarMargem(View view, int antes, int depois) {
        if (view == null) {
            return;
        }
        if (view.getPaddingLeft() == antes && view.getPaddingRight() == antes) {
            view.setPadding(depois, view.getPaddingTop(), depois, view.getPaddingBottom());
        }
        if (view instanceof ViewGroup) {
            ViewGroup grupo = (ViewGroup) view;
            for (int i = 0; i < grupo.getChildCount(); i++) {
                trocarMargem(grupo.getChildAt(i), antes, depois);
            }
        }
    }

    @Override
    public void setContentView(int layoutResID) {
        super.setContentView(layoutResID);
        margemLateral = getResources().getDimensionPixelSize(R.dimen.screen_padding_horizontal);
        EdgeToEdgeHelper.applyInsets(this);
        BrandApplier.applyChrome(this);
    }

    @Override
    public void setContentView(View view) {
        super.setContentView(view);
        EdgeToEdgeHelper.applyInsets(this);
    }

    @Override
    public void setContentView(View view, ViewGroup.LayoutParams params) {
        super.setContentView(view, params);
        EdgeToEdgeHelper.applyInsets(this);
    }
}
