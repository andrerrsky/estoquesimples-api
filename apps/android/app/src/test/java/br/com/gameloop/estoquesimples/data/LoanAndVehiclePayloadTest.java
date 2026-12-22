package br.com.gameloop.estoquesimples.data;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

/** Corpo que sai do aparelho; a API valida com schema estrito. */
public class LoanAndVehiclePayloadTest {

    @Test
    public void saidaComumNaoLevaNenhumCampoNovo() throws Exception {
        JSONObject json = new JSONObject();
        new MovementExtras(null, "2026-12-30", null, null, "Mercedes", null).putInto(json);
        assertEquals(0, json.length());
        assertTrue(new MovementExtras(" ", null, null, null, null, null).isEmpty());
    }

    @Test
    public void emprestimoNoCaminhaoVaiEVolta() throws Exception {
        MovementExtras e = MovementExtras.loan(" João ", "2026-12-30").withVehicle("v1", "Mercedes", 12.5);
        JSONObject json = new JSONObject();
        e.putInto(json);
        assertEquals("João", json.getString("loanTo"));
        assertEquals("2026-12-30", json.getString("loanDueOn"));
        assertFalse(json.has("loanMovementId"));
        assertEquals("v1", json.getString("vehicleId"));
        assertEquals(12.5, json.getDouble("weightKg"), 0);
        MovementExtras lido = MovementExtras.from(json);
        assertEquals("João", lido.loanTo);
        assertEquals("Mercedes", lido.vehicleName);
        assertEquals(12.5, lido.weightKg, 0);
    }

    @Test
    public void nuloDaNuvemContinuaNulo() throws Exception {
        MovementExtras lido = MovementExtras.from(new JSONObject(
                "{\"loanTo\":null,\"vehicleId\":\"v1\",\"vehicleName\":\"M\",\"weightKg\":null}"));
        assertNull(lido.loanTo);
        assertNull("peso desconhecido não vira zero", lido.weightKg);
        assertFalse(lido.isEmpty());
    }

    @Test
    public void devolucaoApontaParaASaida() throws Exception {
        JSONObject json = new JSONObject();
        MovementExtras.giveBack("saida-1", "João").putInto(json);
        assertEquals("saida-1", json.getString("loanMovementId"));
        assertEquals("João", json.getString("loanTo"));
        assertEquals(2, json.length());
    }

    @Test
    public void caminhaoSoMandaACargaQuandoElaFoiFechadaAqui() throws Exception {
        JSONObject edicao = VehicleRepository.payload("v1", "Mercedes", null, null, null, null);
        assertFalse(edicao.has("loadStartedAt"));
        assertTrue(edicao.has("plate") && edicao.isNull("plate"));
        assertTrue(edicao.has("maxWeightKg") && edicao.isNull("maxWeightKg"));
        JSONObject carga = VehicleRepository.payload("v1", "Mercedes", "ABC1D23", 8000d, null, 123L);
        assertEquals(123L, carga.getLong("loadStartedAt"));
        assertEquals(8000d, carga.getDouble("maxWeightKg"), 0);
        JSONObject fim = VehicleRepository.tombstone("v1", 9L);
        assertEquals(2, fim.length());
        assertEquals(9L, fim.getLong("deletedAt"));
    }
}
