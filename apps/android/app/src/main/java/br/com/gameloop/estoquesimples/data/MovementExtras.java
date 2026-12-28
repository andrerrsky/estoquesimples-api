package br.com.gameloop.estoquesimples.data;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * O que uma saída pode levar a mais quando a empresa controla empréstimo,
 * caminhão (versão 57) ou quem retira (versão 59).
 *
 * Um objeto só, e não vários parâmetros soltos, porque estes campos andam
 * sempre juntos: gravação, estorno, envio, carga inicial e cópia precisam
 * carregar todos ou nenhum. Um deles esquecido no caminho faz um empréstimo
 * chegar ao outro aparelho como venda.
 */
public final class MovementExtras {

    /** Quem está com a mercadoria; também é o que tira a movimentação das vendas. */
    public final String loanTo;
    /** Devolução combinada, {@code YYYY-MM-DD}. */
    public final String loanDueOn;
    /** Na devolução (e no estorno dela), a saída que está voltando. */
    public final String loanMovementUuid;
    public final String vehicleUuid;
    /** Cópia do nome: o histórico continua legível sem o caminhão. */
    public final String vehicleName;
    /** Peso total em quilos. Nulo é "não sei", nunca zero. */
    public final Double weightKg;
    /** Quem retirou o que não volta. No empréstimo, o nome é {@link #loanTo}. */
    public final String takenBy;
    /** Existe assinatura, aqui ou na nuvem. */
    public final boolean signed;
    /**
     * Os traços ({@link Signature}), só ao gravar e ao enviar. As listas não
     * carregam: um histórico grande levaria megabytes para a memória.
     */
    public final String signature;

    public static final MovementExtras EMPTY =
            new MovementExtras(null, null, null, null, null, null);

    public MovementExtras(String loanTo, String loanDueOn, String loanMovementUuid,
                          String vehicleUuid, String vehicleName, Double weightKg) {
        this(loanTo, loanDueOn, loanMovementUuid, vehicleUuid, vehicleName, weightKg,
                null, false, null);
    }

    MovementExtras(String loanTo, String loanDueOn, String loanMovementUuid,
                   String vehicleUuid, String vehicleName, Double weightKg,
                   String takenBy, boolean signed, String signature) {
        this.loanTo = limpo(loanTo);
        this.loanDueOn = this.loanTo == null ? null : limpo(loanDueOn);
        this.loanMovementUuid = limpo(loanMovementUuid);
        this.vehicleUuid = limpo(vehicleUuid);
        this.vehicleName = this.vehicleUuid == null ? null : limpo(vehicleName);
        this.weightKg = weightKg;
        this.takenBy = this.loanTo == null ? limpo(takenBy) : null;
        // Assinatura sem nome não prova nada, e a API a descarta.
        boolean temNome = person() != null;
        this.signature = temNome ? limpo(signature) : null;
        this.signed = temNome && (signed || this.signature != null);
    }

    /** Saída emprestada, com ou sem data combinada. */
    public static MovementExtras loan(String to, String dueOn) {
        return new MovementExtras(to, dueOn, null, null, null, null);
    }

    /** Devolução de um empréstimo. */
    public static MovementExtras giveBack(String loanUuid, String to) {
        return new MovementExtras(to, null, loanUuid, null, null, null);
    }

    public MovementExtras withVehicle(String uuid, String name, Double weight) {
        return new MovementExtras(loanTo, loanDueOn, loanMovementUuid, uuid, name, weight,
                takenBy, signed, signature);
    }

    /** @param name ignorado no empréstimo, que já diz quem levou. */
    public MovementExtras withTaker(String name, String strokes) {
        return new MovementExtras(loanTo, loanDueOn, loanMovementUuid, vehicleUuid, vehicleName,
                weightKg, name, false, strokes);
    }

    /** Para o estorno: diz de quem era, mas ninguém assinou o estorno. */
    public MovementExtras withoutSignature() {
        return new MovementExtras(loanTo, loanDueOn, loanMovementUuid, vehicleUuid, vehicleName,
                weightKg, takenBy, false, null);
    }

    /** Quem está com a mercadoria ou a retirou, ou nulo. */
    public String person() {
        return loanTo != null ? loanTo : takenBy;
    }

    /** "Retirado por José", ou nulo. No estorno, a retirada foi desfeita. */
    public String takerLine(String tipo) {
        if (takenBy == null) return null;
        return MovementRepository.CANCELAMENTO.equalsIgnoreCase(tipo)
                ? "Retirada de " + takenBy + " estornada" : "Retirado por " + takenBy;
    }

    public boolean isEmpty() {
        return loanTo == null && loanDueOn == null && loanMovementUuid == null
                && vehicleUuid == null && weightKg == null && takenBy == null;
    }

    /**
     * Acrescenta ao corpo só o que existe: servidor que ainda não conhece os
     * campos recusaria o corpo inteiro por causa de um nulo.
     */
    public void putInto(JSONObject json) throws JSONException {
        if (loanTo != null) json.put("loanTo", loanTo);
        if (loanDueOn != null) json.put("loanDueOn", loanDueOn);
        if (loanMovementUuid != null) json.put("loanMovementId", loanMovementUuid);
        if (vehicleUuid != null) {
            json.put("vehicleId", vehicleUuid);
            if (vehicleName != null) json.put("vehicleName", vehicleName);
        }
        if (weightKg != null) json.put("weightKg", weightKg);
        if (takenBy != null) json.put("takenBy", takenBy);
        if (signature != null) json.put("signature", new JSONArray(signature));
    }

    /** Lê os mesmos campos de uma alteração da nuvem ou de uma cópia em JSON. */
    public static MovementExtras from(JSONObject json) {
        return new MovementExtras(texto(json, "loanTo"), texto(json, "loanDueOn"),
                texto(json, "loanMovementId"), texto(json, "vehicleId"),
                texto(json, "vehicleName"),
                json.isNull("weightKg") ? null : Double.valueOf(json.optDouble("weightKg", 0d)),
                texto(json, "takenBy"), json.optBoolean("signed", false), null);
    }

    private static String texto(JSONObject json, String campo) {
        return json.isNull(campo) ? null : json.optString(campo, null);
    }

    private static String limpo(String valor) {
        if (valor == null) return null;
        String t = valor.trim();
        return t.isEmpty() ? null : t;
    }
}
