package br.com.gameloop.estoquesimples.data;

import android.database.sqlite.SQLiteDatabase;
import android.util.Log;

import java.util.ArrayList;
import java.util.List;

/**
 * A mesma alteração em vários itens, numa transação só: uma por item fazia
 * centenas de gravações em disco e segurava o app por muitos segundos.
 *
 * <p>Um item que falha não pode levar os outros junto. No SQLite, uma transação
 * interna que falha desfaz a externa inteira; por isso, se algum der errado, o
 * lote recomeça item a item e só o que falhou fica de fora.
 */
public final class Lote {

    public interface Passo {
        /** @return o que quem chamou precisa guardar deste item, ou null se falhou */
        String aplicar(String item) throws Exception;
    }

    private Lote() {
    }

    /** Chamar fora da thread da tela, com a trava do banco. */
    public static List<String> aplicar(SQLiteDatabase db, List<String> itens, Passo passo) {
        List<String> feitos = new ArrayList<>(itens.size());
        db.beginTransaction();
        try {
            for (String item : itens) {
                String feito = passo.aplicar(item);
                if (feito == null) {
                    throw new IllegalStateException("item não aplicado");
                }
                feitos.add(feito);
            }
            db.setTransactionSuccessful();
            return feitos;
        } catch (Exception e) {
            Log.w("Lote", "um item falhou; refazendo um por um", e);
        } finally {
            db.endTransaction();
        }
        feitos.clear();
        for (String item : itens) {
            try {
                String feito = passo.aplicar(item);
                if (feito != null) {
                    feitos.add(feito);
                }
            } catch (Exception e) {
                Log.e("Lote", "item não aplicado", e);
            }
        }
        return feitos;
    }
}
