package br.com.gameloop.estoquesimples.data;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;

public class TrocaDeArquivoTest {

    @Rule
    public final TemporaryFolder pasta = new TemporaryFolder();

    private File banco;
    private File novo;

    @Before
    public void preparar() throws IOException {
        banco = pasta.newFile("estoque");
        Files.write(banco.toPath(), "antigo".getBytes());
        novo = new File(pasta.getRoot(), "estoque.novo");
    }

    @Test
    public void trocaOConteudoEApagaODiarioAntigo() throws IOException {
        File wal = pasta.newFile("estoque-wal");
        File shm = pasta.newFile("estoque-shm");
        TrocaDeArquivo.copiar(new ByteArrayInputStream("novo".getBytes()), novo);
        TrocaDeArquivo.trocar(novo, banco);

        assertEquals("novo", texto(banco));
        assertFalse(novo.exists());
        assertFalse(wal.exists());
        assertFalse(shm.exists());
    }

    @Test
    public void copiaInterrompidaNoMeioNaoTocaNoBancoNemDeixaPedaco() throws IOException {
        InputStream quebrado = new InputStream() {
            private int lidos;

            @Override
            public int read() throws IOException {
                if (lidos++ > 100_000) throw new IOException("cartão removido");
                return 'x';
            }
        };
        try {
            TrocaDeArquivo.copiar(quebrado, novo);
            fail("deveria falhar");
        } catch (IOException esperado) {
            assertEquals("antigo", texto(banco));
            assertFalse(novo.exists());
        }
    }

    @Test
    public void arquivoVazioNaoSubstituiOBanco() throws IOException {
        TrocaDeArquivo.copiar(new ByteArrayInputStream(new byte[0]), novo);
        try {
            TrocaDeArquivo.trocar(novo, banco);
            fail("deveria falhar");
        } catch (IOException esperado) {
            assertEquals("antigo", texto(banco));
        }
    }

    /** Girar a tela interrompia a thread; a cópia não pode parar por isso. */
    @Test
    public void threadInterrompidaTerminaACopia() throws IOException {
        byte[] grande = new byte[3_000_000];
        java.util.Arrays.fill(grande, (byte) 7);
        Thread.currentThread().interrupt();
        try {
            TrocaDeArquivo.copiar(new ByteArrayInputStream(grande), novo);
            TrocaDeArquivo.trocar(novo, banco);
        } finally {
            assertTrue(Thread.interrupted());
        }
        assertArrayEquals(grande, Files.readAllBytes(banco.toPath()));
    }

    private static String texto(File arquivo) throws IOException {
        return new String(Files.readAllBytes(arquivo.toPath()));
    }
}
