package br.com.gameloop.estoquesimples.data;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.Calendar;
import java.util.Collections;
import java.util.TimeZone;

import br.com.gameloop.estoquesimples.CurrencyHelper;

/** Regras de peso e carga, iguais às da API (units.ts e vehicles.service.ts). */
public class VehicleLoadTest {

    private static final TimeZone SP = TimeZone.getTimeZone("America/Sao_Paulo");

    private static long em(int dia, int hora) {
        Calendar c = Calendar.getInstance(SP);
        c.clear();
        c.set(2026, Calendar.DECEMBER, dia, hora, 0, 0);
        return c.getTimeInMillis();
    }

    private static VehicleLoad.Item item(Double kg) {
        return new VehicleLoad.Item("Tijolo", "un", null, -10, kg, 0L);
    }

    @Test
    public void unidadeDePesoDispensaCadastro() {
        assertEquals(1d, VehicleLoad.unitWeight("kg", null), 0);
        assertEquals(1d, VehicleLoad.unitWeight(" KG. ", 7d), 0);
        assertEquals(0.001d, VehicleLoad.unitWeight("g", null), 0);
        assertTrue(VehicleLoad.soldByWeight("Kg"));
        assertFalse(VehicleLoad.soldByWeight("un"));
    }

    @Test
    public void pesoDesconhecidoNuncaViraZero() {
        assertNull(VehicleLoad.unitWeight("un", null));
        assertNull(VehicleLoad.unitWeight("un", 0d));
        assertNull(VehicleLoad.unitWeight(null, null));
        assertNull(VehicleLoad.weightOf(null, 10));
    }

    @Test
    public void pesoDaSaidaMultiplicaAQuantidadeSemSinal() {
        assertEquals(25d, VehicleLoad.weightOf(2.5d, -10), 0);
        assertEquals(0.3d, VehicleLoad.weightOf(0.1d, 3), 0);
    }

    @Test
    public void cargaSomaEContaOsSemPeso() {
        VehicleLoad c = VehicleLoad.of(Arrays.asList(item(100d), item(null), item(50.5d)));
        assertEquals(3, c.items);
        assertEquals(150.5d, c.weightKg, 0);
        assertEquals(1, c.withoutWeight);
        assertEquals(0, VehicleLoad.of(Collections.<VehicleLoad.Item>emptyList()).items);
    }

    @Test
    public void cargaComecaNaMeiaNoiteOuNaNovaCarga() {
        long agora = em(22, 15);
        assertEquals(em(22, 0), VehicleLoad.startOf(0L, agora, SP));
        assertEquals("carga fechada ontem não segura o dia de hoje",
                em(22, 0), VehicleLoad.startOf(em(21, 18), agora, SP));
        assertEquals(em(22, 10), VehicleLoad.startOf(em(22, 10), agora, SP));
    }

    @Test
    public void limiteSoEstouraQuandoPassa() {
        assertEquals(0d, VehicleLoad.overBy(8000d, 8000d), 0);
        assertEquals(0.5d, VehicleLoad.overBy(8000d, 8000.5d), 0);
        assertEquals("sem limite informado não há excesso", 0d, VehicleLoad.overBy(null, 1e9), 0);
    }

    /** O campo reabre com o texto formatado: precisa voltar ao mesmo número. */
    @Test
    public void pesoFormatadoVoltaAoMesmoNumero() {
        for (double peso : new double[]{8000d, 1234567d, 0.35d, 2.5d, 1200.5d, 0.0125d}) {
            assertEquals(peso, CurrencyHelper.parseCurrency(VehicleLoad.editable(peso), -1), 0);
        }
    }

    @Test
    public void pontoDeMilharNoPesoDoCaminhao() {
        assertEquals(8000d, VehicleLoad.parseKg("8.000", -1), 0);
        assertEquals(12500d, VehicleLoad.parseKg("12.500", -1), 0);
        assertEquals(8000.5d, VehicleLoad.parseKg("8.000,5", -1), 0);
        assertEquals(0.35d, VehicleLoad.parseKg("0.350", -1), 0);
        assertEquals(2.5d, VehicleLoad.parseKg("2.5", -1), 0);
        assertEquals(-1d, VehicleLoad.parseKg("", -1), 0);
    }

    /** O que a tela Editar mostra precisa ser relido igual: "8.950" virava 8,95. */
    @Test
    public void quantidadeEditavelVoltaIgualQuandoRelida() {
        for (double q : new double[]{0, 2.5, 10.125, 999, 1000, 8950, 1234567.5, -1500}) {
            assertEquals(q, Quantities.parse(VehicleLoad.editable(q)), 0.00001);
        }
    }
}
