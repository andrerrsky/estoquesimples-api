package br.com.gameloop.estoquesimples.data;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;

/**
 * Troca do arquivo do banco sem nunca deixar um banco pela metade.
 *
 * Copiar por cima do arquivo em uso zera o destino antes de escrever: qualquer
 * interrupção no meio destrói os dados. Aqui o conteúdo novo é gravado por
 * inteiro ao lado, e só então assume o lugar por {@code rename}, que o sistema
 * de arquivos faz de uma vez: ou vale o antigo, ou vale o novo.
 *
 * <p>Sem dependência do Android, para poder ser testada.
 */
final class TrocaDeArquivo {

    private TrocaDeArquivo() {
    }

    /**
     * Grava o fluxo inteiro em {@code destino} e só volta quando está no disco.
     * Falhou no meio, o pedaço gravado é apagado.
     *
     * <p>Usa fluxos comuns e não {@code FileChannel}: um canal se fecha sozinho
     * quando a thread é interrompida, no meio da cópia.
     */
    static void copiar(InputStream origem, File destino) throws IOException {
        boolean completo = false;
        try (FileOutputStream saida = new FileOutputStream(destino)) {
            byte[] buffer = new byte[64 * 1024];
            int lidos;
            while ((lidos = origem.read(buffer)) != -1) {
                saida.write(buffer, 0, lidos);
            }
            saida.flush();
            // Sem isto, uma queda de energia logo após o rename deixaria o nome
            // certo apontando para um arquivo vazio.
            saida.getFD().sync();
            completo = true;
        } finally {
            if (!completo) {
                destino.delete();
            }
        }
    }

    /**
     * {@code novo} assume o lugar de {@code banco}. Os dois precisam estar na
     * mesma pasta e a conexão com o banco, fechada.
     *
     * <p>O diário ({@code -wal} e {@code -shm}) é apagado antes da troca:
     * aplicado sobre o arquivo novo, ele o corromperia. Quem chama já o
     * consolidou no banco antigo.
     */
    static void trocar(File novo, File banco) throws IOException {
        if (!novo.isFile() || novo.length() == 0L) {
            throw new IOException("arquivo novo ausente ou vazio");
        }
        apagarDiario(banco);
        if (!novo.renameTo(banco)) {
            throw new IOException("não foi possível trocar o arquivo do banco");
        }
    }

    static void apagarDiario(File banco) throws IOException {
        for (String sufixo : new String[]{"-wal", "-shm", "-journal"}) {
            File diario = new File(banco.getPath() + sufixo);
            if (diario.exists() && !diario.delete()) {
                throw new IOException("não foi possível remover " + diario.getName());
            }
        }
    }
}
