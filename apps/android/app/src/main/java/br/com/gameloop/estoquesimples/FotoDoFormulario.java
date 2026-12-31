package br.com.gameloop.estoquesimples;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Log;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.PickVisualMediaRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.journeyapps.barcodescanner.ScanContract;
import com.journeyapps.barcodescanner.ScanOptions;

import java.io.File;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.function.Consumer;

import br.com.gameloop.estoquesimples.photos.ImageOptimizer;

/**
 * Câmera, galeria e leitor de código dos formulários de produto (cadastrar e
 * editar).
 *
 * <p>O preparo da foto pertence ao processo, e não à tela: girar, ou o Android
 * fechar a tela enquanto a câmera está aberta, não pode perder a foto.
 *
 * <p>Criar no {@code onCreate}: os pedidos de resultado precisam estar
 * registrados antes de a tela começar.
 */
final class FotoDoFormulario {

    private static final String TAG = "FotoDoFormulario";
    private static final String ESTADO_ARQUIVO = "lastPhotoName";
    private static final String ESTADO_ESPERA = "camera_espera";

    private static final Operacao<String> PREPARO = new Operacao<>();

    /** O que a pessoa pediu antes de o Android perguntar da câmera. */
    private static final int NADA = 0;
    private static final int FOTO = 1;
    private static final int CODIGO = 2;

    private final AppCompatActivity activity;
    private final ActivityResultLauncher<Intent> camera;
    private final ActivityResultLauncher<PickVisualMediaRequest> galeria;
    private final ActivityResultLauncher<String> permissao;
    private final ActivityResultLauncher<ScanOptions> leitor;
    private String arquivo;
    private int espera = NADA;

    /**
     * @param fotoPronta recebe o caminho da foto já reduzida
     * @param codigoLido recebe o código de barras
     */
    FotoDoFormulario(AppCompatActivity activity, Bundle estado,
                     Consumer<String> fotoPronta, Consumer<String> codigoLido) {
        this.activity = activity;
        if (estado != null) {
            arquivo = estado.getString(ESTADO_ARQUIVO);
            espera = estado.getInt(ESTADO_ESPERA, NADA);
        }
        camera = activity.registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(), resultado -> {
                    if (resultado.getResultCode() == Activity.RESULT_OK) {
                        prepararDaCamera();
                    }
                });
        // O seletor de fotos do Android não pede permissão.
        galeria = activity.registerForActivityResult(
                new ActivityResultContracts.PickVisualMedia(), uri -> {
                    if (uri != null) {
                        Context app = activity.getApplicationContext();
                        PREPARO.iniciar("Preparando a foto…", () -> ImageOptimizer.importUri(app, uri), null);
                    }
                });
        permissao = activity.registerForActivityResult(
                new ActivityResultContracts.RequestPermission(), permitiu -> {
                    int pedido = espera;
                    espera = NADA;
                    if (!permitiu) {
                        Feedback.showPermissionDenied(activity, pedido == CODIGO
                                ? "Sem acesso à câmera não dá para ler o código. Permita nas configurações."
                                : "Sem acesso à câmera não dá para tirar a foto. Permita nas configurações.");
                    } else if (pedido == CODIGO) {
                        abrirLeitor();
                    } else if (pedido == FOTO) {
                        abrirCamera();
                    }
                });
        leitor = activity.registerForActivityResult(new ScanContract(), resultado -> {
            // Sem conteúdo é quem voltou sem ler: não há o que avisar.
            if (resultado.getContents() != null) {
                codigoLido.accept(resultado.getContents());
            }
        });
        PREPARO.acompanhar(activity, caminho -> {
            if (caminho == null) {
                Feedback.show(activity, "Não foi possível usar esta foto. Tente de novo.");
            } else {
                fotoPronta.accept(caminho);
            }
        });
    }

    void guardar(Bundle estado) {
        estado.putString(ESTADO_ARQUIVO, arquivo);
        estado.putInt(ESTADO_ESPERA, espera);
    }

    /** Chamar no onPause: a foto de um cadastro abandonado não pode cair no próximo. */
    void pausou() {
        if (activity.isFinishing()) {
            PREPARO.esquecer();
        }
    }

    void largar() {
        PREPARO.largar(activity);
    }

    boolean preparando() {
        return PREPARO.emAndamento();
    }

    void daGaleria() {
        try {
            galeria.launch(new PickVisualMediaRequest.Builder()
                    .setMediaType(ActivityResultContracts.PickVisualMedia.ImageOnly.INSTANCE)
                    .build());
        } catch (ActivityNotFoundException e) {
            Log.e(TAG, "sem seletor de fotos", e);
            Feedback.show(activity, "Não encontramos um app de fotos neste aparelho.");
        }
    }

    void tirar() {
        if (podeUsarCamera(FOTO)) {
            abrirCamera();
        }
    }

    void lerCodigo() {
        if (podeUsarCamera(CODIGO)) {
            abrirLeitor();
        }
    }

    private boolean podeUsarCamera(int pedido) {
        if (ContextCompat.checkSelfPermission(activity, Manifest.permission.CAMERA)
                == PackageManager.PERMISSION_GRANTED) {
            return true;
        }
        espera = pedido;
        permissao.launch(Manifest.permission.CAMERA);
        return false;
    }

    private void abrirLeitor() {
        ScanOptions opcoes = new ScanOptions();
        opcoes.setDesiredBarcodeFormats(ScanOptions.ALL_CODE_TYPES);
        opcoes.setPrompt("Aponte a câmera para o código de barras");
        opcoes.setCameraId(0);
        opcoes.setBeepEnabled(true);
        opcoes.setBarcodeImageEnabled(false);
        opcoes.setOrientationLocked(false);
        opcoes.setCaptureActivity(ScannerActivity.class);
        leitor.launch(opcoes);
    }

    private void abrirCamera() {
        try {
            File pasta = PhotoPathHelper.getImagesFolder(activity);
            if (pasta == null || (!pasta.isDirectory() && !pasta.mkdirs())) {
                throw new IllegalStateException("sem pasta de imagens");
            }
            arquivo = "es_" + new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.ROOT).format(new Date()) + ".jpg";
            Uri destino = FileProvider.getUriForFile(activity,
                    activity.getPackageName() + ".fileprovider", new File(pasta, arquivo));
            camera.launch(new Intent(MediaStore.ACTION_IMAGE_CAPTURE)
                    .putExtra(MediaStore.EXTRA_OUTPUT, destino)
                    .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION));
        } catch (ActivityNotFoundException e) {
            arquivo = null;
            Feedback.show(activity, "Não encontramos um app de câmera neste aparelho.");
        } catch (RuntimeException e) {
            arquivo = null;
            Log.e(TAG, "falha ao abrir a câmera", e);
            Feedback.show(activity, "Não foi possível abrir a câmera. Tente de novo.");
        }
    }

    private void prepararDaCamera() {
        final Context app = activity.getApplicationContext();
        final String nome = arquivo;
        PREPARO.iniciar("Preparando a foto…", () -> {
            File pasta = PhotoPathHelper.getImagesFolder(app);
            File original = pasta == null || nome == null ? null : new File(pasta, nome);
            if (original == null || original.length() == 0) {
                Log.e(TAG, "a câmera não gravou a foto");
                return null;
            }
            return ImageOptimizer.importCameraFile(app, original);
        }, null);
    }
}
