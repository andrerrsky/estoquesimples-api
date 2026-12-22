package br.com.gameloop.estoquesimples.data;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * O que uma saída pode levar a mais quando a empresa controla empréstimo ou
 * caminhão (versão 57).
 *
 * Um objeto só, e não mais seis parâmetros soltos, porque estes campos andam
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

    public MovementExtras(String loanTo, String loanDueOn, String loanMovementUuid,
                          String vehicleUuid, String vehicleName, Double weightKg) {
        this.loanTo = limpo(loanTo);
        this.loanDueOn = this.loanTo == null ? null : limpo(loanDueOn);
        this.loanMovementUuid = limpo(loanMovementUuid);
        this.vehicleUuid = limpo(vehicleUuid);
        this.vehicleName = this.vehicleUuid == null ? null : limpo(vehicleName);
        this.weightKg = weightKg;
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
        return new MovementExtras(loanTo, loanDueOn, loanMovementUuid, uuid, name, weight);
    }

    public boolean isEmpty() {
        return loanTo == null && loanDueOn == null && loanMovementUuid == null
                && vehicleUuid == null && weightKg == null;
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
    }

    /** Lê os mesmos campos de uma alteração da nuvem ou de uma cópia em JSON. */
    public static MovementExtras from(JSONObject json) {
        return new MovementExtras(texto(json, "loanTo"), texto(json, "loanDueOn"),
                texto(json, "loanMovementId"), texto(json, "vehicleId"),
                texto(json, "vehicleName"),
                json.isNull("weightKg") ? null : Double.valueOf(json.optDouble("weightKg", 0d)));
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
