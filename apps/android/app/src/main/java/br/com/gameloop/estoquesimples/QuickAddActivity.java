package br.com.gameloop.estoquesimples;

import android.content.ContentValues;
import android.content.Intent;
import android.database.sqlite.SQLiteDatabase;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;

import com.google.android.material.textfield.TextInputLayout;

import java.util.ArrayList;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.data.MovementRepository;
import br.com.gameloop.estoquesimples.data.ProductRepository;

/**
 * Cadastro rápido: nome e quantidade, um produto atrás do outro.
 *
 * A tela não fecha ao salvar: limpa os dois campos e devolve o cursor ao nome,
 * para quem está montando o estoque pela primeira vez. Preço, código e o resto
 * ficam no formulário completo ({@link AddActivity}), a um toque daqui e em
 * Editar depois. Quem decide qual das duas abre é {@link CadastroRapido}.
 */
public class QuickAddActivity extends BaseActivity {

    private static final String TAG = "QuickAddActivity";
    private static final String STATE_CADASTRADOS = "cadastrados";
    private static final int MENU_PRONTO = 9002;
    /** Quantos dos últimos cadastrados ficam à vista. */
    private static final int ULTIMOS_VISIVEIS = 8;

    private TextInputLayout nameLayout;
    private TextInputLayout amountLayout;
    private EditText nameField;
    private EditText amountField;
    private ScrollView scrollView;
    private TextView contador;
    private LinearLayout lista;
    /** Linhas "Café · 10 un" desta visita, da mais antiga para a mais nova. */
    private ArrayList<String> cadastrados = new ArrayList<>();
    private long abertoEm;

    private final ActivityResultLauncher<Intent> completo =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                if (result.getResultCode() == RESULT_OK) {
                    // Salvou pelo formulário completo: o caminho terminou lá.
                    int total = cadastrados.size() + 1;
                    cadastrados.add("");
                    setResult(RESULT_OK, new Intent().putExtra(MainActivity.EXTRA_PRODUCTS_ADDED, total));
                    voltarParaLista(total);
                }
            });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_quick_add);
        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle("Novo produto");
        }

        nameLayout = findViewById(R.id.quickNameLayout);
        amountLayout = findViewById(R.id.quickAmountLayout);
        nameField = findViewById(R.id.quickName);
        amountField = findViewById(R.id.quickAmount);
        scrollView = findViewById(R.id.quickScrollView);
        contador = findViewById(R.id.quickCount);
        lista = findViewById(R.id.quickList);

        findViewById(R.id.quickSave).setOnClickListener(v -> cadastrar());
        findViewById(R.id.quickFull).setOnClickListener(v -> abrirCompleto());
        amountField.setOnEditorActionListener((v, action, event) -> {
            if (action == EditorInfo.IME_ACTION_DONE) {
                cadastrar();
                return true;
            }
            return false;
        });

        getOnBackPressedDispatcher().addCallback(this, new androidx.activity.OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                sair();
            }
        });

        abertoEm = SystemClock.elapsedRealtime();
        if (savedInstanceState == null) {
            Analytics.track(this, "product_form.opened", Analytics.props(
                    "mode", CadastroRapido.MODO_RAPIDO, "quickGroup", true,
                    "origin", getIntent().getStringExtra(AddActivity.EXTRA_ORIGEM)));
            // Veio do formulário completo: o que já foi digitado vem junto.
            nameField.setText(getIntent().getStringExtra(AddActivity.EXTRA_NOME));
            amountField.setText(getIntent().getStringExtra(AddActivity.EXTRA_QUANTIDADE));
        } else {
            ArrayList<String> salvos = savedInstanceState.getStringArrayList(STATE_CADASTRADOS);
            if (salvos != null) {
                cadastrados = salvos;
            }
        }
        mostrarCadastrados();
        nameField.requestFocus();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        outState.putStringArrayList(STATE_CADASTRADOS, cadastrados);
    }

    @Override
    protected void onDestroy() {
        if (isFinishing() && cadastrados.isEmpty()) {
            Analytics.track(this, "product_form.abandoned", Analytics.props(
                    "mode", CadastroRapido.MODO_RAPIDO,
                    "fields_filled", (texto(nameField).isEmpty() ? 0 : 1) + (texto(amountField).isEmpty() ? 0 : 1),
                    "duration_ms", SystemClock.elapsedRealtime() - abertoEm));
        }
        super.onDestroy();
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        menu.add(Menu.NONE, MENU_PRONTO, Menu.NONE, "Concluir")
                .setShowAsAction(MenuItem.SHOW_AS_ACTION_ALWAYS);
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == android.R.id.home) {
            sair();
            return true;
        }
        if (item.getItemId() == MENU_PRONTO) {
            // "Concluir" com um produto digitado quer dizer "guarde este também".
            if (!texto(nameField).isEmpty() && !cadastrar()) {
                return true;
            }
            voltarParaLista(cadastrados.size());
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    private static String texto(EditText campo) {
        return campo == null || campo.getText() == null ? "" : campo.getText().toString().trim();
    }

    private static final long TOQUE_REPETIDO_MS = 800;
    private long salvoEm = -TOQUE_REPETIDO_MS;

    /** Grava o que está na tela e a deixa pronta para o próximo. */
    private boolean cadastrar() {
        String nome = texto(nameField);
        String quantidade = texto(amountField);
        if (nome.isEmpty() && quantidade.isEmpty()
                && SystemClock.elapsedRealtime() - salvoEm < TOQUE_REPETIDO_MS) {
            // Segundo toque no mesmo "Salvar": o produto já foi, e reclamar do
            // campo vazio pareceria que não.
            return true;
        }
        SQLiteDatabase db;
        try {
            db = MainActivity.banco(this);
        } catch (RuntimeException e) {
            Log.e(TAG, "falha ao abrir o banco", e);
            Toast.makeText(this, "Não foi possível salvar. Tente de novo.", Toast.LENGTH_LONG).show();
            return false;
        }

        boolean nomeOk;
        if (nome.isEmpty()) {
            nomeOk = FormValidation.check(nameLayout, true, "Informe o nome do produto.");
        } else {
            boolean repetido;
            synchronized (MainActivity.DB_LOCK) {
                repetido = new ProductRepository(db).existsByName(nome);
            }
            nomeOk = FormValidation.check(nameLayout, repetido, "Já existe um produto com este nome.");
        }
        // Aqui todo produto é contado por unidade, então o campo só aceita
        // algarismos; peso e litro estão no formulário completo.
        boolean quantidadeOk = FormValidation.check(amountLayout, quantidade.isEmpty(),
                "Informe a quantidade.");
        if (!nomeOk || !quantidadeOk) {
            FormValidation.focusFirstError(scrollView, nameLayout, amountLayout);
            return false;
        }

        ContentValues valores = new ContentValues();
        valores.put("name", nome);
        valores.put("amount", quantidade);
        valores.put("value", "0");
        valores.putNull("cost");
        for (String campo : new String[]{"description", "category", "sku", "barcode",
                "supplier", "location", "min_stock"}) {
            valores.put(campo, "");
        }
        valores.put("unit", "un");

        String uuid = null;
        try {
            synchronized (MainActivity.DB_LOCK) {
                uuid = new ProductRepository(db).create(valores, MovementRepository.CADASTRO);
            }
        } catch (RuntimeException e) {
            Log.e(TAG, "falha ao gravar o produto", e);
        }
        if (uuid == null) {
            Toast.makeText(this, "Não foi possível salvar. Tente de novo.", Toast.LENGTH_LONG).show();
            return false;
        }

        cadastrados.add(nome + " · " + quantidade + " un");
        CadastroRapido.escolher(this, CadastroRapido.MODO_RAPIDO);
        Analytics.track(this, "product.created", Analytics.props(
                "withPhoto", false, "withBarcode", false, "quick", true));
        setResult(RESULT_OK, new Intent()
                .putExtra(MainActivity.EXTRA_PRODUCTS_ADDED, cadastrados.size()));
        if (MainActivity.instance != null) {
            MainActivity.instance.showProductAfterSave(nome, true);
        }

        salvoEm = SystemClock.elapsedRealtime();
        nameField.setText("");
        amountField.setText("");
        // Depois do evento atual: com teclado físico ou leitor de código, a
        // soltura do Enter chegaria no campo do nome e o pularia.
        nameField.post(() -> nameField.requestFocus());
        mostrarCadastrados();
        return true;
    }

    private void mostrarCadastrados() {
        int total = cadastrados.size();
        View bloco = findViewById(R.id.quickAdded);
        bloco.setVisibility(total == 0 ? View.GONE : View.VISIBLE);
        contador.setText(Texto.plural(total, "produto cadastrado", "produtos cadastrados"));
        lista.removeAllViews();
        for (int i = total - 1; i >= Math.max(0, total - ULTIMOS_VISIVEIS); i--) {
            TextView linha = (TextView) getLayoutInflater().inflate(R.layout.item_quick_added, lista, false);
            linha.setText(cadastrados.get(i));
            lista.addView(linha);
        }
    }

    private void abrirCompleto() {
        CadastroRapido.escolher(this, CadastroRapido.MODO_COMPLETO);
        completo.launch(new Intent(this, AddActivity.class)
                .putExtra(AddActivity.EXTRA_ORIGEM, CadastroRapido.MODO_RAPIDO)
                .putExtra(AddActivity.EXTRA_NOME, texto(nameField))
                .putExtra(AddActivity.EXTRA_QUANTIDADE, texto(amountField)));
    }

    /** Voltar: o que já foi cadastrado está salvo; só o digitado agora se perde. */
    private void sair() {
        if (texto(nameField).isEmpty() && texto(amountField).isEmpty()) {
            voltarParaLista(cadastrados.size());
            return;
        }
        new com.google.android.material.dialog.MaterialAlertDialogBuilder(this)
                .setTitle("Descartar este produto?")
                .setMessage(cadastrados.isEmpty()
                        ? "O que você digitou nesta tela será perdido."
                        : "Os que você já cadastrou estão salvos. Só este, que ainda não foi, será perdido.")
                .setPositiveButton("Descartar", (d, w) -> voltarParaLista(cadastrados.size()))
                .setNegativeButton("Continuar", null)
                .show();
    }

    private void voltarParaLista(int adicionados) {
        if (adicionados > 0 && getCallingActivity() == null) {
            // Aberta pelo "Novo" de outra seção: a confirmação aparece na lista.
            startActivity(new Intent(this, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                    .putExtra(MainActivity.EXTRA_PRODUCT_ADDED, true)
                    .putExtra(MainActivity.EXTRA_PRODUCTS_ADDED, adicionados));
        }
        finish();
    }
}
