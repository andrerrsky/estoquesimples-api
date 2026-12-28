package br.com.gameloop.estoquesimples.data;

import org.json.JSONArray;
import org.json.JSONException;

import java.util.ArrayList;
import java.util.List;

/**
 * Traços da assinatura de quem retirou, no mesmo quadro da web e da API
 * (600 x 240). Cada traço é x, y, x, y... em inteiros. Guardar traços, e não
 * uma imagem, deixa a assinatura caber na fila de envio junto da saída.
 */
public final class Signature {

    public static final int WIDTH = 600;
    public static final int HEIGHT = 240;

    /** Abaixo dos tetos da API: no limite, o desenho para em vez de a saída falhar. */
    static final int MAX_STROKES = 200;
    static final int MAX_STROKE_VALUES = 4000;
    static final int MAX_VALUES = 6000;
    /** O mesmo mínimo da API: um toque sem querer não é assinatura. */
    private static final int MIN_VALUES = 10;
    /** Pontos mais próximos que isto não mudam o traço e só engordam o registro. */
    private static final int MIN_STEP = 3;

    private final List<List<Integer>> strokes = new ArrayList<>();
    private int size;

    /** Lê o que veio do banco ou da API; qualquer coisa estranha vira vazio. */
    public static Signature parse(JSONArray json) {
        Signature s = new Signature();
        for (int i = 0; json != null && i < json.length(); i++) {
            JSONArray pontos = json.optJSONArray(i);
            if (pontos == null || pontos.length() < 2) continue;
            List<Integer> traco = new ArrayList<>();
            for (int j = 0; j + 1 < pontos.length(); j += 2) {
                traco.add(limitar(pontos.optInt(j), WIDTH));
                traco.add(limitar(pontos.optInt(j + 1), HEIGHT));
            }
            s.strokes.add(traco);
            s.size += traco.size();
        }
        return s;
    }

    public static Signature parse(String json) {
        try {
            return parse(json == null ? null : new JSONArray(json));
        } catch (JSONException e) {
            return new Signature();
        }
    }

    /** @return falso quando não cabe mais nada. */
    public boolean start(float x, float y) {
        if (strokes.size() >= MAX_STROKES || size + 2 > MAX_VALUES) return false;
        List<Integer> traco = new ArrayList<>();
        traco.add(limitar(x, WIDTH));
        traco.add(limitar(y, HEIGHT));
        strokes.add(traco);
        size += 2;
        return true;
    }

    public void extend(float x, float y) {
        if (strokes.isEmpty()) return;
        List<Integer> traco = strokes.get(strokes.size() - 1);
        if (traco.size() + 2 > MAX_STROKE_VALUES || size + 2 > MAX_VALUES) return;
        int px = limitar(x, WIDTH);
        int py = limitar(y, HEIGHT);
        if (Math.hypot(px - traco.get(traco.size() - 2), py - traco.get(traco.size() - 1)) < MIN_STEP) return;
        traco.add(px);
        traco.add(py);
        size += 2;
    }

    public void clear() {
        strokes.clear();
        size = 0;
    }

    public boolean isEmpty() {
        return strokes.isEmpty();
    }

    /** Tem desenho suficiente para valer como assinatura. */
    public boolean isSigned() {
        return size >= MIN_VALUES;
    }

    public List<List<Integer>> strokes() {
        return strokes;
    }

    public String toJson() {
        JSONArray json = new JSONArray();
        for (List<Integer> traco : strokes) {
            JSONArray pontos = new JSONArray();
            for (Integer v : traco) pontos.put(v.intValue());
            json.put(pontos);
        }
        return json.toString();
    }

    private static int limitar(float valor, int max) {
        return Math.min(max, Math.max(0, Math.round(valor)));
    }
}
