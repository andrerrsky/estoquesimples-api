package br.com.gameloop.estoquesimples.data;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

import java.util.List;

public class SignatureTest {

    private static final String RISCO = "[[40,180,80,60,120,180,160,60,200,180]]";

    @Test
    public void desenhaDentroDoQuadroEVoltaIgual() {
        Signature s = new Signature();
        assertTrue(s.start(-10, 500));
        s.extend(100, 100);
        s.extend(101, 100); // perto demais: não entra
        s.extend(900, 20);
        assertEquals("[[0,240,100,100,600,20]]", s.toJson());
        assertFalse("três pontos ainda não são assinatura", s.isSigned());
        s.start(10, 10);
        s.extend(50, 50);
        assertTrue(s.isSigned());
        assertEquals(s.toJson(), Signature.parse(s.toJson()).toJson());
        s.clear();
        assertTrue(s.isEmpty() && !s.isSigned());
    }

    @Test
    public void nuncaPassaDosTetosDaApi() {
        Signature s = new Signature();
        for (int t = 0; t < 400; t++) {
            s.start(0, 0);
            for (int i = 0; i < 3000; i++) s.extend(i % 2 == 0 ? 600 : 0, i % 240);
        }
        int total = 0;
        for (List<Integer> traco : s.strokes()) {
            assertTrue(traco.size() <= 4000 && traco.size() % 2 == 0);
            total += traco.size();
        }
        assertTrue(s.strokes().size() <= 200 && total <= 12_000);
    }

    @Test
    public void lixoViraVazio() {
        assertTrue(Signature.parse((String) null).isEmpty());
        assertTrue(Signature.parse("nada").isEmpty());
        assertTrue(Signature.parse("[[1],3,null]").isEmpty());
    }

    @Test
    public void consumoLevaNomeEAssinatura() throws Exception {
        JSONObject json = new JSONObject();
        MovementExtras.EMPTY.withTaker(" José ", RISCO).putInto(json);
        assertEquals("José", json.getString("takenBy"));
        assertEquals(RISCO, json.getJSONArray("signature").toString());
        assertEquals(2, json.length());
    }

    @Test
    public void emprestimoAssinadoNaoRepeteONome() throws Exception {
        MovementExtras e = MovementExtras.loan("Ana", null).withTaker("Outro", RISCO).withVehicle("v", "M", 2d);
        assertNull(e.takenBy);
        assertEquals("Ana", e.person());
        assertTrue(e.signed);
        JSONObject json = new JSONObject();
        e.putInto(json);
        assertFalse(json.has("takenBy"));
        assertTrue(json.has("signature"));
    }

    @Test
    public void semNomeNaoHaAssinaturaEOEstornoNaoAssina() throws Exception {
        assertTrue(MovementExtras.EMPTY.withTaker("  ", RISCO).isEmpty());
        assertFalse(MovementExtras.EMPTY.withTaker(null, RISCO).signed);
        MovementExtras estorno = MovementExtras.EMPTY.withTaker("José", RISCO).withoutSignature();
        assertEquals("José", estorno.takenBy);
        assertFalse(estorno.signed);
        assertEquals("Retirada de José estornada", estorno.takerLine("cancelamento"));
        assertEquals("Retirado por José", estorno.takerLine("saida"));
    }

    @Test
    public void daNuvemVemSoQueExiste() throws Exception {
        MovementExtras lido = MovementExtras.from(new JSONObject("{\"takenBy\":\"José\",\"signed\":true}"));
        assertTrue(lido.signed);
        assertNull(lido.signature);
        assertFalse(MovementExtras.from(new JSONObject("{\"takenBy\":null}")).signed);
    }
}
