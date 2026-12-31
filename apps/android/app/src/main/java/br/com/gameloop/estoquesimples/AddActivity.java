package br.com.gameloop.estoquesimples;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.photos.PhotoViewer;

import br.com.gameloop.estoquesimples.data.LocalDb;
import br.com.gameloop.estoquesimples.data.MovementRepository;
import br.com.gameloop.estoquesimples.data.ProductRepository;

import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import androidx.appcompat.app.AlertDialog;
import android.os.Bundle;
import android.util.Log;
import android.view.MenuItem;
import android.view.View;
import android.view.WindowManager;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.Toast;

import com.google.android.material.textfield.TextInputLayout;



import java.util.ArrayList;
import java.util.List;

public class AddActivity extends BaseActivity {

    /** De onde o cadastro foi aberto (vira `origin` no evento). */
    static final String EXTRA_ORIGEM = "br.com.gameloop.estoquesimples.ADD_ORIGIN";
    /** O que já tinha sido digitado no cadastro rápido. */
    static final String EXTRA_NOME = "br.com.gameloop.estoquesimples.ADD_NAME";
    static final String EXTRA_QUANTIDADE = "br.com.gameloop.estoquesimples.ADD_AMOUNT";

    /** Início da medição de abandono do formulário (ver onDestroy). */
    private long formularioAbertoEm;
    /** O produto foi gravado: a saída não é abandono. */
    private boolean produtoSalvo;

    private EditText productName;
    private EditText productAmount;
    private EditText productValue;
    private EditText productCost;
    private Spinner currencySpinner;
    private TextInputLayout nameLayout;
    private TextInputLayout amountLayout;
    private TextInputLayout valueLayout;
    private TextInputLayout unitLayout;
    private ScrollView scrollView;
    private EditText productDescription;
    private EditText productCategory;
    private EditText productSku;
    private EditText productBarcode;
    private EditText productSupplier;
    private EditText productLocation;
    private EditText productMinStock;
    private EditText productUnit;
    private DiscardGuard discardGuard;
    private ImageView productPhoto;

    private String newPhotoPath;
    private FotoDoFormulario foto;

    /** Gravação do produto: do processo, para girar não salvar duas vezes nem perder o aviso. */
    private static final Operacao<Salvo> SALVAR = new Operacao<>();

    private static final class Salvo {
        String nome;
        String minimo;
        boolean comFoto;
        boolean comCodigo;
    }

    private final Carga parecidos = new Carga(this);
    /** Nomes do catálogo já sem acento nem espaço, lidos no primeiro uso. */
    private volatile List<String[]> nomes;

    private static final String TAG = "AddActivity";

    // Keys para salvar estado
    private static final String STATE_PHOTO_PATH = "photoPath";

    @Override
    protected void onCreate(Bundle savedInstanceState) {

        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_add);

        // Inicializar campos com verificação de erro
        productName = (EditText) findViewById(R.id.addName);
        productAmount = (EditText) findViewById(R.id.addAmount);
        productValue = (EditText) findViewById(R.id.addValue);
        productCost = (EditText) findViewById(R.id.addCost);
        CostField.bind(this, findViewById(R.id.addCostLayout), productCost, productValue);
        productDescription = (EditText) findViewById(R.id.addDescription);
        if (savedInstanceState == null) {
            // Antes do discardGuard.watch: isto não é digitação da pessoa aqui.
            productName.setText(getIntent().getStringExtra(EXTRA_NOME));
            productAmount.setText(getIntent().getStringExtra(EXTRA_QUANTIDADE));
        }
        productCategory = (EditText) findViewById(R.id.addCategory);
        productSku = (EditText) findViewById(R.id.addSku);
        productBarcode = (EditText) findViewById(R.id.addBarcode);
        productSupplier = (EditText) findViewById(R.id.addSupplier);
        productLocation = (EditText) findViewById(R.id.addLocation);
        productMinStock = (EditText) findViewById(R.id.addMinStock);
        productUnit = (EditText) findViewById(R.id.addUnit);
        WeightField.bind(this, findViewById(R.id.addWeightLayout), productUnit);
        discardGuard = new DiscardGuard(this, "Descartar cadastro?");
        // Dica inline ao sair do campo Nome: o aviso de nome parecido só
        // aparecia no Salvar, depois de preencher tudo.
        checarParecido = () -> {
            if (nameLayout == null) return;
            final android.content.Context app = getApplicationContext();
            final String nome = productName.getText().toString().trim();
            parecidos.pedir(() -> new String[]{nomeParecido(app, nome)}, achado -> nameLayout.setHelperText(
                    achado[0] == null ? null : "Parecido com \u201c" + achado[0] + "\u201d já cadastrado."));
        };
        productName.addTextChangedListener(new android.text.TextWatcher() {
            @Override
            public void beforeTextChanged(CharSequence cs, int a, int b, int c) {
            }

            @Override
            public void onTextChanged(CharSequence cs, int a, int b, int c) {
                productName.removeCallbacks(checarParecido);
                productName.postDelayed(checarParecido, 400);
            }

            @Override
            public void afterTextChanged(android.text.Editable e) {
            }
        });
        discardGuard.watch(productName, productAmount, productValue, productCost, productDescription, productCategory,
                productSku, productBarcode, productSupplier, productLocation, productMinStock, productUnit,
                (EditText) findViewById(R.id.addWeight));
        discardGuard.recuperar(savedInstanceState);
        FieldSuggestions.attach(this,
                (android.widget.AutoCompleteTextView) findViewById(R.id.addCategory),
                (android.widget.AutoCompleteTextView) findViewById(R.id.addUnit),
                (android.widget.AutoCompleteTextView) findViewById(R.id.addSupplier));
        productPhoto = (ImageView) findViewById(R.id.addPhoto);
        currencySpinner = (Spinner) findViewById(R.id.addCurrencySpinner);
        nameLayout = findViewById(R.id.addNameLayout);
        amountLayout = findViewById(R.id.addAmountLayout);
        valueLayout = findViewById(R.id.addValueLayout);
        unitLayout = findViewById(R.id.addUnitLayout);
        scrollView = findViewById(R.id.addScrollView);

        setupCurrencySpinner();

        // Quanto do formulário a pessoa preenche antes de desistir: é a única
        // evidência que sustenta (ou derruba) a ideia de uma segunda porta de
        // entrada para o cadastro. Só contagem e duração — nada do que foi
        // digitado sai do aparelho (docs/analytics.md).
        formularioAbertoEm = android.os.SystemClock.elapsedRealtime();
        String origem = getIntent().getStringExtra(EXTRA_ORIGEM);
        final boolean primeiraVez = savedInstanceState == null;
        final android.content.Context app = getApplicationContext();
        // O sorteio lê o identificador da sessão, que pode esperar o Keystore.
        new Carga(this).pedir(() -> CadastroRapido.noGrupo(app), grupoRapido -> {
            if (primeiraVez) {
                Analytics.track(this, "product_form.opened", Analytics.props(
                        "mode", CadastroRapido.MODO_COMPLETO, "quickGroup", grupoRapido, "origin", origem));
            }
            // Só para o grupo que tem o cadastro rápido, senão a comparação entre
            // os dois grupos deixaria de valer.
            View vindoRapido = findViewById(R.id.addQuickMode);
            vindoRapido.setVisibility(grupoRapido && !CadastroRapido.MODO_RAPIDO.equals(origem)
                    ? View.VISIBLE : View.GONE);
            vindoRapido.setOnClickListener(v -> trocarParaRapido());
        });

        // Verificar se os campos obrigatórios foram inicializados
        if (productName == null) {
            Log.e(TAG, "Failed to initialize productName from layout");
        }
        if (productAmount == null) {
            Log.e(TAG, "Failed to initialize productAmount from layout");
        }
        if (productValue == null) {
            Log.e(TAG, "Failed to initialize productValue from layout");
        }
        if (productPhoto == null) {
            Log.e(TAG, "Failed to initialize productPhoto from layout");
        }

        // Verificar se algum campo obrigatório falhou
        if (!areFieldsInitialized()) {
            Toast.makeText(this, "Não foi possível abrir o cadastro. Tente de novo.", Toast.LENGTH_LONG).show();
            Log.e(TAG, "Critical fields not initialized, closing activity");
            finish();
            return;
        }

        getSupportActionBar().setDisplayHomeAsUpEnabled(true);
        getSupportActionBar().setTitle("Novo produto");

        // Cadastro começa pelo nome, já com o teclado: um toque a menos por produto.
        this.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE
                | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        if (productName != null) {
            productName.requestFocus();
        }

        // Restaurar estado salvo se existir
        if (savedInstanceState != null) {
            newPhotoPath = savedInstanceState.getString(STATE_PHOTO_PATH);

            // Se havia uma foto, exibi-la
            if (newPhotoPath != null && !newPhotoPath.isEmpty()) {
                displayPhoto(newPhotoPath);
            }
        }
        // Depois do estado guardado: uma foto que ficou pronta enquanto a tela
        // era recriada chega aqui mesmo, e é mais nova que a do estado.
        foto = new FotoDoFormulario(this, savedInstanceState, caminho -> {
            newPhotoPath = caminho;
            discardGuard.markDirty();
            displayPhoto(caminho);
        }, codigo -> {
            Analytics.track(this, "barcode.scanned", Analytics.props("context", "add"));
            productBarcode.setText(codigo);
        });

        SALVAR.acompanhar(this, this::salvou);
    }

    /** "Cadastrar vários, um atrás do outro": troca esta tela pelo cadastro rápido. */
    private void trocarParaRapido() {
        EditText peso = findViewById(R.id.addWeight);
        int outros = camposPreenchidos()
                - (productName.getText().toString().trim().isEmpty() ? 0 : 1)
                - (productAmount.getText().toString().trim().isEmpty() ? 0 : 1)
                + (peso.getText().toString().trim().isEmpty() ? 0 : 1);
        if (outros == 0 && !foto.preparando()) {
            irParaRapido();
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("Trocar de cadastro?")
                .setMessage("O cadastro rápido leva só o nome e a quantidade. "
                        + "O resto do que você preencheu aqui será perdido.")
                .setPositiveButton("Trocar", (d, w) -> irParaRapido())
                .setNegativeButton("Continuar aqui", null)
                .show();
    }

    private void irParaRapido() {
        CadastroRapido.escolher(this, CadastroRapido.MODO_RAPIDO);
        // Quem trocou de tela não abandonou o cadastro.
        produtoSalvo = true;
        // Lá a quantidade é em unidades: "1,5" viraria 15 num campo só de algarismos.
        String quantidade = productAmount.getText().toString().trim();
        startActivity(new Intent(this, QuickAddActivity.class)
                .putExtra(EXTRA_ORIGEM, CadastroRapido.MODO_COMPLETO)
                .putExtra(EXTRA_NOME, productName.getText().toString().trim())
                .putExtra(EXTRA_QUANTIDADE, quantidade.matches("\\d+") ? quantidade : ""));
        finish();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        // Salvar o estado da foto
        if (newPhotoPath != null) {
            outState.putString(STATE_PHOTO_PATH, newPhotoPath);
        }
        // Nulos se a tela fechou no meio do onCreate.
        if (discardGuard != null) discardGuard.guardar(outState);
        if (foto != null) foto.guardar(outState);
    }

    @Override
    protected void onPause() {
        if (isFinishing()) {
            SALVAR.esquecer();
        }
        if (foto != null) foto.pausou();
        super.onPause();
    }

    private static final int MENU_SAVE = 9001;

    /**
     * Abandono do cadastro.
     *
     * Em {@code onDestroy} com {@code isFinishing()}, e não em
     * {@code onPause}: pausar acontece em rotação, troca de app, seletor de
     * foto e leitura de código de barras, e mediria ruído como desistência.
     */
    @Override
    protected void onDestroy() {
        if (!produtoSalvo && isFinishing() && formularioAbertoEm > 0) {
            Analytics.track(this, "product_form.abandoned", Analytics.props(
                    "fields_filled", camposPreenchidos(),
                    "duration_ms", android.os.SystemClock.elapsedRealtime() - formularioAbertoEm));
        }
        SALVAR.largar(this);
        if (foto != null) foto.largar();
        super.onDestroy();
    }

    /** Quantos dos 13 campos tinham algo escrito na hora de sair. */
    private int camposPreenchidos() {
        EditText[] campos = {productName, productAmount, productValue, productCost,
                productDescription, productCategory, productSku, productBarcode,
                productSupplier, productLocation, productMinStock, productUnit};
        int preenchidos = newPhotoPath != null ? 1 : 0;
        for (EditText campo : campos) {
            if (campo != null && campo.getText() != null
                    && campo.getText().toString().trim().length() > 0) {
                preenchidos++;
            }
        }
        return preenchidos;
    }

    @Override
    public boolean onCreateOptionsMenu(android.view.Menu menu) {
        // "Salvar" também no topo: o formulário tem duas telas e meia de
        // altura e o botão do rodapé só aparece depois de rolar tudo.
        menu.add(android.view.Menu.NONE, MENU_SAVE, android.view.Menu.NONE, "Salvar")
                .setShowAsAction(MenuItem.SHOW_AS_ACTION_ALWAYS);
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == android.R.id.home) {
            getOnBackPressedDispatcher().onBackPressed();
            return true;
        }
        if (item.getItemId() == MENU_SAVE) {
            addProduct(null);
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    private boolean similarConfirmed;

    /**
     * "Cafe Torrado 500g" ao lado de "Café Torrado e Moído 500g" é o erro
     * clássico de estoque dividido em dois cadastros. Antes de salvar, um
     * nome parecido com um existente pede confirmação.
     */
    private String nomeParecido(android.content.Context app, String name) {
        String alvo = soLetras(name);
        if (alvo.length() < 4) {
            return null;
        }
        List<String[]> lista = nomes;
        if (lista == null) {
            lista = new ArrayList<>();
            try (android.database.Cursor c = MainActivity.banco(app).rawQuery(
                    "SELECT name FROM Estoque WHERE " + LocalDb.ACTIVE_PRODUCTS, null)) {
                while (c.moveToNext()) {
                    String limpo = soLetras(c.getString(0));
                    if (!limpo.isEmpty()) {
                        lista.add(new String[]{c.getString(0), limpo});
                    }
                }
            }
            nomes = lista;
        }
        return maisParecido(alvo, lista);
    }

    private static final java.util.regex.Pattern NAO_LETRAS = java.util.regex.Pattern.compile("[^a-z0-9]");

    static String soLetras(String texto) {
        return NAO_LETRAS.matcher(MainActivity.fold(texto)).replaceAll("");
    }

    /** @param nomes pares (nome como está, nome passado por {@link #soLetras}) */
    static String maisParecido(String alvo, List<String[]> nomes) {
        for (String[] existente : nomes) {
            String e = existente[1];
            // Igual sem acento ("Agua 2L" e "Água 2L") também cai no contains.
            if (e.contains(alvo) || alvo.contains(e)
                    || (alvo.length() >= 8 && e.regionMatches(0, alvo, 0, 8))) {
                return existente[0];
            }
        }
        return null;
    }

    /** Dica de nome parecido, agendada enquanto a pessoa digita. */
    private Runnable checarParecido;

    public void addProduct(View v) {
        if (SALVAR.emAndamento()) {
            return;
        }
        if (similarConfirmed) {
            gravar();
            return;
        }
        final android.content.Context app = getApplicationContext();
        final String nome = productName.getText().toString().trim();
        // A dica ainda agendada invalidaria este pedido, e o toque se perderia.
        productName.removeCallbacks(checarParecido);
        // Um segundo toque refaz o pedido e invalida o primeiro: só um salva.
        parecidos.pedir(() -> new String[]{nomeParecido(app, nome)}, achado -> {
            if (achado[0] == null) {
                gravar();
            } else {
                perguntarDoParecido(achado[0]);
            }
        }, this::gravar);
    }

    private AlertDialog perguntaDoParecido;

    private void perguntarDoParecido(String existente) {
        if (perguntaDoParecido != null && perguntaDoParecido.isShowing()) {
            return;
        }
        perguntaDoParecido = new AlertDialog.Builder(this)
                .setTitle("Produto parecido já existe")
                .setMessage("\u201c" + existente + "\u201d já está cadastrado. Se for o mesmo produto, "
                        + "registre uma entrada nele em vez de criar outro cadastro.")
                .setPositiveButton("Ver produto", (d, w) -> {
                    if (MainActivity.instance != null) {
                        MainActivity.instance.searchFor(existente);
                    }
                    setResult(RESULT_CANCELED);
                    finish();
                })
                .setNeutralButton("Cadastrar mesmo assim", (d, w) -> {
                    similarConfirmed = true;
                    gravar();
                })
                .setNegativeButton("Voltar", null)
                .show();
    }

    private void gravar() {
        if (SALVAR.emAndamento()) {
            return;
        }

        if (!isValid()) {
            return;
        }

        if (foto.preparando()) {
            Toast.makeText(this, "Preparando a foto… tente salvar em instantes.", Toast.LENGTH_SHORT).show();
            return;
        }

            final ContentValues insertValues = new ContentValues();
            insertValues.put("name", productName.getText().toString().trim());
            insertValues.put("amount", productAmount.getText().toString().trim());
            String valorDigitado = productValue.getText().toString().trim();
            insertValues.put("value", valorDigitado.isEmpty() ? "0" : CurrencyHelper.sanitizeForStorage(valorDigitado));
            String custoDigitado = CostField.forStorage(productCost);
            if (custoDigitado == null) {
                insertValues.putNull("cost");
            } else {
                insertValues.put("cost", custoDigitado);
            }
            WeightField.put(insertValues, findViewById(R.id.addWeightLayout));
            insertValues.put("description", productDescription != null ? productDescription.getText().toString().trim() : "");
            
            // Novos campos com verificação null
            insertValues.put("category", productCategory != null ? productCategory.getText().toString().trim() : "");
            insertValues.put("sku", productSku != null ? productSku.getText().toString().trim() : "");
            insertValues.put("barcode", productBarcode != null ? productBarcode.getText().toString().trim() : "");
            insertValues.put("supplier", productSupplier != null ? productSupplier.getText().toString().trim() : "");
            insertValues.put("location", productLocation != null ? productLocation.getText().toString().trim() : "");
            insertValues.put("min_stock", productMinStock != null ? productMinStock.getText().toString().trim() : "");
            // Sem unidade o número ficava solto ("Quantidade 10"); o app já trata
            // o vazio como unidade inteira, então assume "un".
            String unidadeDigitada = productUnit != null ? productUnit.getText().toString().trim() : "";
            insertValues.put("unit", unidadeDigitada.isEmpty() ? "un" : unidadeDigitada);

            if (newPhotoPath != null) {
                insertValues.put("photo", newPhotoPath);
            }

            final android.content.Context app = getApplicationContext();
            final Salvo salvo = new Salvo();
            salvo.nome = insertValues.getAsString("name");
            salvo.minimo = insertValues.getAsString("min_stock");
            salvo.comFoto = newPhotoPath != null;
            salvo.comCodigo = !insertValues.getAsString("barcode").isEmpty();
            SALVAR.iniciar("Salvando…", () -> {
                synchronized (MainActivity.DB_LOCK) {
                    return new ProductRepository(MainActivity.banco(app))
                            .create(insertValues, MovementRepository.CADASTRO) == null ? null : salvo;
                }
            }, feito -> {
                if (feito == null) {
                    return;
                }
                Analytics.track(app, "product.created", Analytics.props(
                        "withPhoto", feito.comFoto, "withBarcode", feito.comCodigo));
                AvisoEstoque.minimoDefinido(app, null, feito.minimo);
                if (MainActivity.instance != null) {
                    MainActivity.instance.showProductAfterSave(feito.nome, true);
                }
                Carga.fora(() -> LowStockScheduler.checkAndScheduleNotifications(app));
            });
    }

    private void salvou(Salvo feito) {
        if (feito == null) {
            Feedback.show(this, "Não foi possível salvar o produto. Tente de novo.");
            return;
        }
        produtoSalvo = true;
        setResult(RESULT_OK);
        // finish() direto em vez de aviso: a confirmação aparece na lista, ao
        // voltar (MainActivity).
        if (getCallingActivity() == null) {
            // Aberto pelo "Novo" de outra seção (Histórico, Relatórios…):
            // volta para a lista, onde o produto aparece com a confirmação.
            startActivity(new Intent(this, MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                    .putExtra(MainActivity.EXTRA_PRODUCT_ADDED, true));
        }
        finish();
    }

    /**
     * Verifica se todos os campos obrigatórios foram inicializados
     * @return true se todos os campos obrigatórios não são null
     */
    private boolean areFieldsInitialized() {
        if (productName == null) {
            Log.e(TAG, "productName is null");
            return false;
        }
        if (productAmount == null) {
            Log.e(TAG, "productAmount is null");
            return false;
        }
        if (productValue == null) {
            Log.e(TAG, "productValue is null");
            return false;
        }
        return true;
    }

    private void setupCurrencySpinner() {
        if (currencySpinner == null) return;
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this,
                android.R.layout.simple_spinner_item, CurrencyHelper.AVAILABLE_CURRENCIES);
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        currencySpinner.setAdapter(adapter);

        String current = CurrencyHelper.getCurrencySymbol(this);
        for (int i = 0; i < CurrencyHelper.AVAILABLE_CURRENCIES.length; i++) {
            if (CurrencyHelper.AVAILABLE_CURRENCIES[i].equals(current)) {
                currencySpinner.setSelection(i);
                break;
            }
        }

        if (valueLayout != null) {
            valueLayout.setHint(getString(R.string.currency_label_value, current));
        }

        currencySpinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override
            public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                String selected = CurrencyHelper.AVAILABLE_CURRENCIES[position];
                CurrencyHelper.setCurrencySymbol(AddActivity.this, selected);
                if (valueLayout != null) {
                    valueLayout.setHint(getString(R.string.currency_label_value, selected));
                }
            }
            @Override
            public void onNothingSelected(AdapterView<?> parent) {}
        });
    }

    public boolean isValid() {

        // Verificação adicional de segurança
        if (!areFieldsInitialized()) {
            Log.e(TAG, "Cannot validate: fields not initialized");
            Toast.makeText(this, "Não foi possível salvar. Tente de novo.", Toast.LENGTH_LONG).show();
            return false;
        }

        boolean nameOk;
        try {
            String name = productName.getText().toString().trim();

            if (name.isEmpty() || name.equals("null")) {
                nameOk = FormValidation.check(nameLayout, true, "Informe o nome do produto.");
            } else {
                // Verificar se o produto já existe (com tratamento de erro)
                boolean duplicate = false;
                try {
                    duplicate = new ProductRepository(MainActivity.banco(this)).existsByName(name);
                } catch (Exception e) {
                    Log.e(TAG, "Error checking if product exists", e);
                    // Não bloquear a validação por este erro
                }
                nameOk = FormValidation.check(nameLayout, duplicate,
                        "Já existe um produto com este nome.");
            }
        } catch (Exception e) {
            Log.e(TAG, "Error validating product name", e);
            nameOk = FormValidation.check(nameLayout, true, "Não foi possível validar o nome.");
        }

        boolean amountOk;
        try {
            String amount = productAmount.getText().toString().trim();
            amountOk = FormValidation.check(amountLayout, amount.isEmpty() || amount.equals("null"),
                    "Informe a quantidade.");
        } catch (Exception e) {
            Log.e(TAG, "Error validating product amount", e);
            amountOk = FormValidation.check(amountLayout, true, "Não foi possível validar a quantidade.");
        }

        // Unidade só da lista: "10un" ou "kilo" quebravam os totais por unidade.
        try {
            String unidadeDigitada = productUnit.getText().toString();
            if (!Unidades.valida(unidadeDigitada)) {
                amountOk = FormValidation.check(unitLayout, true, "Escolha uma unidade da lista (un, kg, g, L, ml, caixa, pacote…).") && amountOk;
            } else {
                FormValidation.check(unitLayout, false, null);
            }
        } catch (Exception ignored) {
        }

        // Unidade inteira não aceita fração (ver Unidades).
        try {
            String unidade = productUnit.getText().toString();
            double qtd = CurrencyHelper.parseCurrency(productAmount.getText().toString().trim(), 0);
            if (amountOk && Unidades.inteira(unidade) && Unidades.fracionada(qtd)) {
                amountOk = FormValidation.check(amountLayout, true, Unidades.mensagemFracao(unidade));
            }
        } catch (Exception ignored) {
        }

        boolean valueOk;
        try {
            // Valor é opcional: quem só quer contar estoque não precisa inventar preço.
            valueOk = FormValidation.check(valueLayout, false, null);
        } catch (Exception e) {
            Log.e(TAG, "Error validating product value", e);
            valueOk = FormValidation.check(valueLayout, true, "Não foi possível validar o valor.");
        }

        boolean allValid = nameOk && amountOk && valueOk;
        if (!allValid) {
            FormValidation.focusFirstError(scrollView, nameLayout, amountLayout, unitLayout, valueLayout);
        }
        return allValid;

    }

    public void addTakeCameraPhoto(View v) {
        foto.tirar();
    }

    public void addTakeGalleryPhoto(View v) {
        foto.daGaleria();
    }

    public void scanBarcode(View v) {
        foto.lerCodigo();
    }

    private void displayPhoto(String photoPath) {
        if (PhotoPathHelper.isContentUri(photoPath)) {
            ImageLoadHelper.loadFormPhotoFromUri(this, Uri.parse(photoPath), productPhoto);
        } else {
            ImageLoadHelper.loadFormPhoto(this, photoPath, productPhoto);
        }
        // Em tela cheia dentro do app, como em Editar.
        productPhoto.setOnClickListener(v -> PhotoViewer.show(this, photoPath,
                productName.getText().toString().trim()));
    }
}
