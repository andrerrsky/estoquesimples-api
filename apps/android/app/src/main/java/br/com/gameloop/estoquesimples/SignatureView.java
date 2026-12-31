package br.com.gameloop.estoquesimples;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.view.MotionEvent;
import android.view.View;

import androidx.core.content.ContextCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

import java.util.List;

import br.com.gameloop.estoquesimples.data.Signature;

/** Quadro da assinatura: para assinar com o dedo ou a caneta, ou só para ver. */
@SuppressLint("ViewConstructor")
final class SignatureView extends View {

    private final Signature signature;
    private final Runnable aoMudar;
    private final Paint tinta = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint linha = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path path = new Path();
    /** Só o dedo que começou desenha: a palma apoiada na tela não risca. */
    private int dedo = MotionEvent.INVALID_POINTER_ID;

    /** @param aoMudar chamado a cada mudança, ou {@code null} para só mostrar. */
    SignatureView(Context context, Signature signature, Runnable aoMudar) {
        super(context);
        this.signature = signature;
        this.aoMudar = aoMudar;
        setBackgroundResource(R.drawable.bg_surface);
        tinta.setColor(ContextCompat.getColor(context, R.color.color_text));
        tinta.setStyle(Paint.Style.STROKE);
        tinta.setStrokeCap(Paint.Cap.ROUND);
        tinta.setStrokeJoin(Paint.Join.ROUND);
        linha.setColor(ContextCompat.getColor(context, R.color.color_disabled));
    }

    int tracos() {
        return signature.strokes().size();
    }

    @Override
    protected void onMeasure(int widthSpec, int heightSpec) {
        int largura = MeasureSpec.getSize(widthSpec);
        setMeasuredDimension(largura, Math.round(largura * (float) Signature.HEIGHT / Signature.WIDTH));
    }

    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        float escala = getWidth() / (float) Signature.WIDTH;
        canvas.save();
        canvas.scale(escala, escala);
        linha.setStrokeWidth(1.5f);
        canvas.drawLine(40, 190, 560, 190, linha);
        tinta.setStrokeWidth(5f);
        for (List<Integer> traco : signature.strokes()) {
            path.reset();
            path.moveTo(traco.get(0), traco.get(1));
            // Traço de um ponto só vira um pingo (o do "i").
            if (traco.size() == 2) path.lineTo(traco.get(0) + 0.1f, traco.get(1));
            for (int i = 2; i + 1 < traco.size(); i += 2) path.lineTo(traco.get(i), traco.get(i + 1));
            canvas.drawPath(path, tinta);
        }
        canvas.restore();
    }

    /**
     * Com o teclado aberto, o primeiro toque só o fecha: o diálogo muda de
     * tamanho nessa hora, e um risco em andamento sairia do lugar.
     */
    private boolean fecharTeclado() {
        WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(this);
        if (insets == null || !insets.isVisible(WindowInsetsCompat.Type.ime())) return false;
        CustomListView.esconderTeclado(getContext(), this);
        postDelayed(() -> requestRectangleOnScreen(new Rect(0, 0, getWidth(), getHeight())), 300);
        return true;
    }

    @SuppressLint("ClickableViewAccessibility")
    @Override
    public boolean onTouchEvent(MotionEvent event) {
        if (aoMudar == null) return super.onTouchEvent(event);
        float escala = Signature.WIDTH / (float) Math.max(1, getWidth());
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                if (fecharTeclado()) return true;
                // O diálogo rola; sem isto, o risco para baixo viraria rolagem.
                getParent().requestDisallowInterceptTouchEvent(true);
                dedo = signature.start(event.getX() * escala, event.getY() * escala)
                        ? event.getPointerId(0) : MotionEvent.INVALID_POINTER_ID;
                break;
            case MotionEvent.ACTION_MOVE:
                int i = dedo == MotionEvent.INVALID_POINTER_ID ? -1 : event.findPointerIndex(dedo);
                if (i < 0) return true;
                // O Android junta vários pontos num evento só; sem eles a curva fica quadrada.
                for (int h = 0; h < event.getHistorySize(); h++) {
                    signature.extend(event.getHistoricalX(i, h) * escala, event.getHistoricalY(i, h) * escala);
                }
                signature.extend(event.getX(i) * escala, event.getY(i) * escala);
                break;
            case MotionEvent.ACTION_POINTER_UP:
                if (event.getPointerId(event.getActionIndex()) != dedo) return true;
                dedo = MotionEvent.INVALID_POINTER_ID;
                break;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                dedo = MotionEvent.INVALID_POINTER_ID;
                break;
            default:
                return true;
        }
        aoMudar.run();
        invalidate();
        return true;
    }
}
