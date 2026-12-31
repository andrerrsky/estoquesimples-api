package br.com.gameloop.estoquesimples;

import android.content.Context;
import android.util.AttributeSet;
import android.widget.ScrollView;

/**
 * Os avisos do topo da Início, limitados a uma parte da altura da tela.
 *
 * Com letra grande ou o aparelho deitado, dois avisos juntos ocupavam tudo e a
 * lista de produtos sumia. Passando do limite, os avisos rolam.
 */
public class AreaDeAvisos extends ScrollView {

    private static final float PARTE_DA_TELA = 0.4f;
    private static final int ALTURA_MINIMA_DP = 480;

    public AreaDeAvisos(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    @Override
    protected void onMeasure(int larguraSpec, int alturaSpec) {
        if (getResources().getConfiguration().screenHeightDp < ALTURA_MINIMA_DP) {
            // Celular deitado: o que sobra mal dá um produto. O aviso volta ao
            // endireitar o aparelho.
            setMeasuredDimension(MeasureSpec.getSize(larguraSpec), 0);
            return;
        }
        int limite = Math.round(getRootView().getHeight() * PARTE_DA_TELA);
        if (limite <= 0) {
            limite = Math.round(getResources().getDisplayMetrics().heightPixels * PARTE_DA_TELA);
        }
        if (MeasureSpec.getMode(alturaSpec) != MeasureSpec.UNSPECIFIED) {
            limite = Math.min(limite, MeasureSpec.getSize(alturaSpec));
        }
        super.onMeasure(larguraSpec, MeasureSpec.makeMeasureSpec(limite, MeasureSpec.AT_MOST));
    }
}
