package br.com.gameloop.estoquesimples.data;

import android.content.ContentValues;
import android.database.Cursor;

/** Ponte entre {@link MovementExtras} e as colunas do histórico, num lugar só. */
public final class MovementColumns {

    /** Na ordem que {@link #read} espera. */
    public static final String EXTRAS =
            "loan_to, loan_due_on, loan_movement_id, vehicle_id, vehicle_name, weight_kg, "
                    + "taken_by, signed";

    /** As mesmas, com o desenho da assinatura: só para montar o envio. */
    public static final String EXTRAS_WITH_SIGNATURE = EXTRAS + ", signature";

    private MovementColumns() {
    }

    /** Lê as colunas de {@link #EXTRAS} a partir da posição dada. */
    public static MovementExtras read(Cursor c, int inicio) {
        return read(c, inicio, false);
    }

    /** Lê as colunas de {@link #EXTRAS_WITH_SIGNATURE} a partir da posição dada. */
    public static MovementExtras readWithSignature(Cursor c, int inicio) {
        return read(c, inicio, true);
    }

    private static MovementExtras read(Cursor c, int inicio, boolean comDesenho) {
        return new MovementExtras(texto(c, inicio), texto(c, inicio + 1), texto(c, inicio + 2),
                texto(c, inicio + 3), texto(c, inicio + 4),
                c.isNull(inicio + 5) ? null : Double.valueOf(c.getDouble(inicio + 5)),
                texto(c, inicio + 6), c.getInt(inicio + 7) == 1,
                comDesenho ? texto(c, inicio + 8) : null);
    }

    /** Só o que existe; o resto da linha fica nulo. */
    public static void write(ContentValues values, MovementExtras extras) {
        if (extras == null) return;
        if (extras.loanTo != null) values.put("loan_to", extras.loanTo);
        if (extras.loanDueOn != null) values.put("loan_due_on", extras.loanDueOn);
        if (extras.loanMovementUuid != null) values.put("loan_movement_id", extras.loanMovementUuid);
        if (extras.vehicleUuid != null) values.put("vehicle_id", extras.vehicleUuid);
        if (extras.vehicleName != null) values.put("vehicle_name", extras.vehicleName);
        if (extras.weightKg != null) values.put("weight_kg", extras.weightKg);
        writeTaker(values, extras);
        if (extras.signature != null) values.put("signature", extras.signature);
    }

    /** Só quem retirou, para completar uma linha que já existia. */
    static void writeTaker(ContentValues values, MovementExtras extras) {
        if (extras.takenBy != null) values.put("taken_by", extras.takenBy);
        if (extras.signed) values.put("signed", 1);
    }

    private static String texto(Cursor c, int i) {
        return c.isNull(i) ? null : c.getString(i);
    }
}
