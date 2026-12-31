package br.com.gameloop.estoquesimples;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class NomeParecidoTest {

    private static String buscar(String nome, String... cadastrados) {
        List<String[]> lista = new ArrayList<>();
        for (String c : cadastrados) {
            lista.add(new String[]{c, AddActivity.soLetras(c)});
        }
        return AddActivity.maisParecido(AddActivity.soLetras(nome), lista);
    }

    @Test
    public void ignoraAcentoEspacoECaixa() {
        assertEquals("Água Sanitária 2L", buscar("agua sanitaria 2 l", "Sabão", "Água Sanitária 2L"));
    }

    @Test
    public void mesmoComecoDeOitoLetras() {
        assertEquals("Café Torrado e Moído 500g", buscar("Cafe Torrado 500g", "Café Torrado e Moído 500g"));
    }

    @Test
    public void nomesDiferentesPassam() {
        assertNull(buscar("Detergente", "Sabão", "Água Sanitária 2L"));
    }
}
