package br.com.gameloop.estoquesimples;

import br.com.gameloop.estoquesimples.photos.PhotoViewer;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.photos.PhotoFiles;

import br.com.gameloop.estoquesimples.data.MovementRepository;
import br.com.gameloop.estoquesimples.data.ProductRepository;
import br.com.gameloop.estoquesimples.data.Quantities;

import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import android.os.Bundle;
import androidx.appcompat.app.AlertDialog;
import android.util.Log;
import android.view.MenuItem;
import android.view.View;
import android.view.WindowManager;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;
import android.widget.Toast;

import com.google.android.material.textfield.TextInputLayout;



public class EditActivity extends BaseActivity {

    /** Quantidade carregada do banco ao abrir a tela, para saber se ela mudou ao salvar. */
    private double originalAmount = 0d;

    private ImageView photo;
    private TextView name;
    private TextView amount;
    private TextView value;
    private TextView cost;
    private Spinner currencySpinner;
    private TextInputLayout nameLayout;
    private TextInputLayout amountLayout;
    private TextInputLayout valueLayout;
    private TextInputLayout unitLayout;
    private ScrollView scrollView;
    private TextView description;
    private TextView category;
    private TextView sku;
    private TextView barcode;
    private TextView supplier;
    private TextView location;
    private TextView minStock;
    /** O mínimo que estava gravado, para saber se a pessoa o definiu agora. */
    private String originalMinStock;
    private TextView unit;
    private DiscardGuard discardGuard;

    public String productName;

    /**
     * Identificador estável do produto em edição.
     *
     * Resolvido uma única vez ao abrir a tela. Guardar o nome não serve:
     * renomear o produto mudaria a chave no meio da própria edição, que é
     * exatamente como o histórico ficava órfão.
     */
    private String productUuid;

    private String newPhotoPath;
    /** A foto ficou pronta antes de o aviso de descarte existir (tela recriada). */
    private boolean fotoTrocada;
    private FotoDoFormulario foto;

    /** Gravação do produto: do processo, para dois toques não gravarem duas vezes. */
    private static final Operacao<Salvo> SALVAR = new Operacao<>();

    private static final class Salvo {
        String nome;
        String minimo;
        String minimoAntes;
        /** Por que não foi salvo; nulo se deu certo. */
        String recusa;
    }

    /** Foto que o produto tinha ao abrir a tela (para limpar o arquivo ao trocar/remover). */
    private String originalPhotoPath;
    /** O usuário pediu para remover a foto do produto. */
    private boolean removePhoto;
    private Button removePhotoButton;

    // Constantes
    private static final String TAG = "EditActivity";

    // Keys para salvar estado
    private static final String STATE_PHOTO_PATH = "photoPath";
    private static final String STATE_REMOVE_PHOTO = "removePhoto";

    @Override
    protected void onCreate(Bundle savedInstanceState) {

        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_edit);

        productName = null;
        newPhotoPath = null;

        if (getIntent().hasExtra("productName")) {
            productName = getIntent().getStringExtra("productName");
        } else {
            Toast.makeText(EditActivity.this, "Não foi possível abrir o produto.", Toast.LENGTH_SHORT).show();
            finish();
            return;
        }

        // Inicializar campos com verificação de erro
        photo = (ImageView) findViewById(R.id.editPhoto);
        removePhotoButton = findViewById(R.id.editRemovePhoto);
        if (removePhotoButton != null) {
            removePhotoButton.setOnClickListener(v -> removeCurrentPhoto());
        }
        name = (TextView) findViewById(R.id.editName);
        amount = (TextView) findViewById(R.id.editAmount);
        value = (TextView) findViewById(R.id.editValue);
        cost = (TextView) findViewById(R.id.editCost);
        description = (TextView) findViewById(R.id.editDescription);
        category = (TextView) findViewById(R.id.editCategory);
        sku = (TextView) findViewById(R.id.editSku);
        barcode = (TextView) findViewById(R.id.editBarcode);
        supplier = (TextView) findViewById(R.id.editSupplier);
        location = (TextView) findViewById(R.id.editLocation);
        minStock = (TextView) findViewById(R.id.editMinStock);
        unit = (TextView) findViewById(R.id.editUnit);
        FieldSuggestions.attach(this,
                (android.widget.AutoCompleteTextView) findViewById(R.id.editCategory),
                (android.widget.AutoCompleteTextView) findViewById(R.id.editUnit),
                (android.widget.AutoCompleteTextView) findViewById(R.id.editSupplier));
        currencySpinner = (Spinner) findViewById(R.id.editCurrencySpinner);
        nameLayout = findViewById(R.id.editNameLayout);
        amountLayout = findViewById(R.id.editAmountLayout);
        valueLayout = findViewById(R.id.editValueLayout);
        unitLayout = findViewById(R.id.editUnitLayout);
        scrollView = findViewById(R.id.editScrollView);

        setupCurrencySpinner();

        // Verificar se os campos obrigatórios foram inicializados
        if (name == null) {
            Log.e(TAG, "Failed to initialize name from layout");
        }
        if (amount == null) {
            Log.e(TAG, "Failed to initialize amount from layout");
        }
        if (value == null) {
            Log.e(TAG, "Failed to initialize value from layout");
        }
        if (photo == null) {
            Log.e(TAG, "Failed to initialize photo from layout");
        }

        // Verificar se algum campo obrigatório falhou
        if (!areFieldsInitialized()) {
            Toast.makeText(this, "Não foi possível abrir o produto. Tente de novo.", Toast.LENGTH_LONG).show();
            Log.e(TAG, "Critical fields not initialized, closing activity");
            finish();
            return;
        }

        name.setText(productName);

        // Carregar dados do produto com tratamento de erro
        if (!getItemValuesByName(productName)) {
            Toast.makeText(EditActivity.this, "Não foi possível abrir o produto. Tente de novo.", Toast.LENGTH_SHORT).show();
            finish();
            return;
        }

        getSupportActionBar().setDisplayHomeAsUpEnabled(true);
        getSupportActionBar().setTitle("Editar produto");

        this.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN);

        // Restaurar estado salvo se existir
        if (savedInstanceState != null) {
            String savedPhotoPath = savedInstanceState.getString(STATE_PHOTO_PATH);
            
            if (savedPhotoPath != null) {
                newPhotoPath = savedPhotoPath;
            }
            if (savedInstanceState.getBoolean(STATE_REMOVE_PHOTO, false)) {
                removeCurrentPhoto();
            }
            
            // Se havia uma foto nova não salva, exibi-la
            if (newPhotoPath != null && !newPhotoPath.isEmpty()) {
                displayPhoto(newPhotoPath);
            }
        }
        // Depois do estado guardado: uma foto que ficou pronta enquanto a tela
        // era recriada chega aqui mesmo, e é mais nova que a do estado.
        foto = new FotoDoFormulario(this, savedInstanceState, caminho -> {
            removePhoto = false;
            newPhotoPath = caminho;
            fotoTrocada = true;
            if (discardGuard != null) discardGuard.markDirty();
            displayPhoto(caminho);
        }, codigo -> {
            Analytics.track(this, "barcode.scanned", Analytics.props("context", "edit"));
            barcode.setText(codigo);
        });

        SALVAR.acompanhar(this, this::salvou);
    }

    @Override
    protected void onPause() {
        if (isFinishing()) {
            SALVAR.esquecer();
        }
        if (foto != null) foto.pausou();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        SALVAR.largar(this);
        if (foto != null) foto.largar();
        super.onDestroy();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        // Salvar o estado da foto
        if (newPhotoPath != null) {
            outState.putString(STATE_PHOTO_PATH, newPhotoPath);
        }
        if (discardGuard != null) discardGuard.guardar(outState);
        if (foto != null) foto.guardar(outState);
        outState.putBoolean(STATE_REMOVE_PHOTO, removePhoto);
    }

    /** Tira a foto do produto (efeito só ao salvar) e mostra o ícone padrão. */
    private void removeCurrentPhoto() {
        removePhoto = true;
        newPhotoPath = null;
        if (photo != null) {
            ImageLoadHelper.showFormPlaceholder(photo);
            photo.setOnClickListener(null);
        }
        if (removePhotoButton != null) {
            removePhotoButton.setVisibility(View.GONE);
        }
        if (discardGuard != null) discardGuard.markDirty();
    }

    private void showRemovePhotoButton(boolean show) {
        if (removePhotoButton != null) {
            removePhotoButton.setVisibility(show ? View.VISIBLE : View.GONE);
        }
    }
    
    /**
     * Normaliza uma quantidade armazenada para exibição no campo de edição:
     * remove o ".0" de inteiros e não usa separador de milhar (o texto é
     * gravado bruto ao salvar). Retorna "0" para valores nulos/vazios.
     */
    private static String formatAmountForEdit(String stored) {
        if (stored == null || stored.trim().isEmpty() || stored.equalsIgnoreCase("null")) {
            return "0";
        }
        // Mesmo formato da lista ("2,5"), não o cru do banco ("2.5"): a tela
        // de edição era a única com ponto decimal ao lado de "39,90". Mas sem o
        // ponto de milhar da lista: "8.950" era relido como 8,95 ao salvar, e o
        // estoque caía mil vezes sem a pessoa ter tocado na quantidade.
        return br.com.gameloop.estoquesimples.data.VehicleLoad.editable(CurrencyHelper.parseCurrency(stored, 0));
    }

    private static final int MENU_SAVE = 9001;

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
            editProduct(null);
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    /**
     * Verifica se todos os campos obrigatórios foram inicializados
     * @return true se todos os campos obrigatórios não são null
     */
    private boolean areFieldsInitialized() {
        if (name == null) {
            Log.e(TAG, "name is null");
            return false;
        }
        if (amount == null) {
            Log.e(TAG, "amount is null");
            return false;
        }
        if (value == null) {
            Log.e(TAG, "value is null");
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
                CurrencyHelper.setCurrencySymbol(EditActivity.this, selected);
                if (valueLayout != null) {
                    valueLayout.setHint(getString(R.string.currency_label_value, selected));
                }
            }
            @Override
            public void onNothingSelected(AdapterView<?> parent) {}
        });
    }

    /**
     * Busca os valores do produto por nome usando query parametrizada (segura contra SQL injection)
     * @param productName Nome do produto
     * @return true se os dados foram carregados com sucesso, false caso contrário
     */
    private boolean getItemValuesByName(String productName) {
        if (productName == null || productName.trim().isEmpty()) {
            Log.e(TAG, "Product name is null or empty");
            return false;
        }

        final SQLiteDatabase db;
        try {
            db = MainActivity.banco(this);
        } catch (RuntimeException e) {
            Log.e(TAG, "falha ao abrir o banco", e);
            return false;
        }
        productUuid = new ProductRepository(db).findUuidByName(productName);
        if (productUuid == null) {
            Log.e(TAG, "Produto sem identificador: " + productName);
            return false;
        }

        Cursor cursor = null;
        try {
            cursor = db.rawQuery(
                "SELECT description, amount, value, photo, category, sku, barcode, supplier, location, min_stock, unit, cost, unit_weight_kg "
                    + "FROM Estoque WHERE uuid=?",
                new String[]{productUuid}
            );

            if (cursor != null && cursor.moveToFirst()) {
                String columnDescription = cursor.getString(0);
                String columnAmount = cursor.getString(1);
                String columnValue = cursor.getString(2);
                String columnPhoto = cursor.getString(3);
                String columnCategory = cursor.getString(4);
                String columnSku = cursor.getString(5);
                String columnBarcode = cursor.getString(6);
                String columnSupplier = cursor.getString(7);
                String columnLocation = cursor.getString(8);
                String columnMinStock = cursor.getString(9);
                originalMinStock = columnMinStock;
                String columnUnit = cursor.getString(10);
                String columnCost = cursor.getString(11);

                // Usar valores padrão para campos nulos
                description.setText(columnDescription != null ? columnDescription : "");
                // Quantidade/estoque mínimo: normalizar para não exibir ".0" em inteiros
                // (sem separador de milhar, pois o texto é gravado bruto ao salvar)
                String amountForEdit = formatAmountForEdit(columnAmount);
                amount.setText(amountForEdit);
                // Precisa nascer do MESMO texto exibido no campo, não do valor
                // bruto do banco: formatAmountForEdit arredonda para 2 casas
                // (DecimalFormat "0.##"). Comparar o bruto (ex.: 10.125) com o
                // que sai do campo ao salvar sem tocar em nada (10.13) disparava
                // o diálogo de motivo e um evento de histórico por um produto
                // que o usuário nunca mudou — só para quantidades com 3+ casas
                // decimais (unidades como kg/litro).
                originalAmount = Quantities.parse(amountForEdit);
                // "49.9" cru do banco virava um campo que não parecia dinheiro;
                // o mesmo formato da lista ("49,90") deixa claro o que se edita.
                value.setText(CurrencyHelper.formatNumber(CurrencyHelper.parseCurrency(columnValue, 0.0)));
                ((TextView) findViewById(R.id.editWeight)).setText(WeightField.forEdit(cursor.getString(12)));
                if (cost != null) {
                    cost.setText(CostField.forEdit(columnCost));
                    CostField.bind(this, findViewById(R.id.editCostLayout), cost, value);
                }
                category.setText(columnCategory != null ? columnCategory : "");
                sku.setText(columnSku != null ? columnSku : "");
                barcode.setText(columnBarcode != null ? columnBarcode : "");
                supplier.setText(columnSupplier != null ? columnSupplier : "");
                location.setText(columnLocation != null ? columnLocation : "");
                // Mínimo não cadastrado fica vazio, não "0" (o card mostra "-").
                minStock.setText(CurrencyHelper.parseCurrency(columnMinStock, 0) > 0
                        ? formatAmountForEdit(columnMinStock) : "");
                unit.setText(columnUnit != null ? columnUnit : "");

                // Carregar foto se disponível (com migração de caminhos legados)
                originalPhotoPath = PhotoPathHelper.isEmptyPhotoReference(columnPhoto) ? null : columnPhoto;
                if (!PhotoPathHelper.isEmptyPhotoReference(columnPhoto)) {
                    showRemovePhotoButton(true);
                    try {
                        if (photo == null) {
                            Log.e(TAG, "photo field is null, cannot display photo");
                        } else {
                            String displayPath = columnPhoto;
                            if (PhotoPathHelper.needsMigration(this, columnPhoto)) {
                                String migrated = PhotoPathHelper.migrateStoredPath(this, columnPhoto);
                                if (migrated != null && !migrated.equals(columnPhoto)
                                        && PhotoPathHelper.isInAppFolder(this, migrated)) {
                                    displayPath = migrated;
                                    newPhotoPath = migrated;
                                    ContentValues photoUpdate = new ContentValues();
                                    photoUpdate.put("photo", migrated);
                                    db.update("Estoque", photoUpdate, "uuid=?", new String[]{productUuid});
                                }
                            }
                            ImageLoadHelper.loadFormPhoto(this, displayPath, photo);
                            abrirAoTocar(displayPath);
                        }
                    } catch (Exception e) {
                        Log.e(TAG, "Error loading photo", e);
                    }
                }

                return true;
            } else {
                Log.e(TAG, "Product not found in database: " + productName);
                return false;
            }
        } catch (Exception e) {
            Log.e(TAG, "Error loading product data", e);
            return false;
        } finally {
            if (cursor != null) {
                cursor.close();
            }
        }
    }

    @Override
    protected void onPostCreate(Bundle savedInstanceState) {
        super.onPostCreate(savedInstanceState);
        // Depois do onCreate, que já preencheu os campos com o produto: a
        // partir daqui qualquer mudança conta como alteração não salva.
        discardGuard = new DiscardGuard(this, "Descartar alterações?");
        discardGuard.watch(name, amount, value, cost, description, category, sku, barcode, supplier,
                location, minStock, unit, (TextView) findViewById(R.id.editWeight));
        // Tela recriada com alterações por salvar: Voltar continua perguntando.
        discardGuard.recuperar(savedInstanceState);
        if (fotoTrocada) discardGuard.markDirty();
        WeightField.bind(this, findViewById(R.id.editWeightLayout), unit);

        if (getIntent() != null && getIntent().getBooleanExtra("fixQuantity", false) && amountLayout != null) {
            // Veio do selo "quantidade quebrada": já rola até a quantidade com a
            // explicação, em vez de abrir o formulário genérico no topo.
            FormValidation.check(amountLayout, true, Unidades.mensagemFracao(unit.getText().toString()));
            FormValidation.focusFirstError(scrollView, amountLayout);
            amount.postDelayed(() -> {
                amount.requestFocus();
                if (amount instanceof android.widget.EditText) {
                    ((android.widget.EditText) amount).selectAll();
                }
            }, 400);
        }
    }

    public void editProduct(View v) {

        if (SALVAR.emAndamento() || (ajuste != null && ajuste.isShowing()) || !isValid()) {
            return;
        }

        double targetAmount = Quantities.parse(
                amount.getText().toString().replace(" ", "").trim());

        // Mudar a quantidade por aqui é, na prática, um ajuste de estoque —
        // só que sem o diálogo de Entrada/Saída, ninguém perguntava o motivo.
        // O histórico ficava com um evento "edicao" mudo, indistinguível de
        // uma correção de cadastro. Perguntar aqui também fecha essa lacuna.
        if (Double.compare(targetAmount, originalAmount) != 0) {
            promptAdjustmentNote(targetAmount);
        } else {
            saveProduct(targetAmount, null);
        }
    }

    private AlertDialog ajuste;

    private void promptAdjustmentNote(double targetAmount) {
        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        int padding = (int) (getResources().getDisplayMetrics().density * 16);
        container.setPadding(padding, padding, padding, padding);

        TextInputLayout noteLayout = FormValidation.addField(container,
                "Motivo do ajuste (opcional)",
                android.text.InputType.TYPE_CLASS_TEXT
                        | android.text.InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        final EditText inputNote = noteLayout.getEditText();

        ajuste = new AlertDialog.Builder(this)
                .setTitle("Quantidade alterada")
                .setMessage("De " + formatAmountForEdit(Quantities.forStorage(originalAmount))
                        + " para " + formatAmountForEdit(Quantities.forStorage(targetAmount))
                        + ". Isso fica registrado no histórico como um ajuste.\n\n"
                        + "Nada foi salvo ainda — as outras alterações desta tela continuam aqui.")
                .setView(container)
                // "Voltar e revisar" em vez de "Cancelar": nada foi gravado até
                // aqui, e "Cancelar" ao lado de outros campos editados (nome,
                // preço) sugeria perder a tela inteira, não só a quantidade.
                .setNegativeButton("Voltar e revisar", (dialog, which) -> dialog.dismiss())
                .setPositiveButton("Salvar", (dialog, which) -> {
                    String note = inputNote == null ? "" : inputNote.getText().toString().trim();
                    saveProduct(targetAmount, note.isEmpty() ? null : note);
                })
                .show();
    }

    private void saveProduct(double targetAmount, String adjustmentNote) {
        if (foto.preparando()) {
            Toast.makeText(this, "Preparando a foto… tente salvar em instantes.", Toast.LENGTH_SHORT).show();
            return;
        }
            final ContentValues updateValues = new ContentValues();
            updateValues.put("name", name.getText().toString().trim());
            String valorDigitado = value.getText().toString().trim();
            updateValues.put("value", valorDigitado.isEmpty() ? "0" : CurrencyHelper.sanitizeForStorage(valorDigitado));
            if (cost != null) {
                String custoDigitado = CostField.forStorage(cost);
                if (custoDigitado == null) {
                    updateValues.putNull("cost");
                } else {
                    updateValues.put("cost", custoDigitado);
                }
            }
            WeightField.put(updateValues, findViewById(R.id.editWeightLayout));
            updateValues.put("description", description != null ? description.getText().toString().trim() : "");
            
            // Novos campos com verificação null
            updateValues.put("category", category != null ? category.getText().toString().trim() : "");
            updateValues.put("sku", sku != null ? sku.getText().toString().trim() : "");
            updateValues.put("barcode", barcode != null ? barcode.getText().toString().trim() : "");
            updateValues.put("supplier", supplier != null ? supplier.getText().toString().trim() : "");
            updateValues.put("location", location != null ? location.getText().toString().trim() : "");
            updateValues.put("min_stock", minStock != null ? minStock.getText().toString().trim() : "");
            String unidadeDigitada = unit != null ? unit.getText().toString().trim() : "";
            updateValues.put("unit", unidadeDigitada.isEmpty() ? "un" : unidadeDigitada);

            if (newPhotoPath != null) {
                updateValues.put("photo", newPhotoPath);
            } else if (removePhoto) {
                updateValues.putNull("photo");
            }

            final android.content.Context app = getApplicationContext();
            final String uuid = productUuid;
            final String fotoAntiga = originalPhotoPath != null
                    && (removePhoto || (newPhotoPath != null && !newPhotoPath.equals(originalPhotoPath)))
                    ? originalPhotoPath : null;
            final Salvo salvo = new Salvo();
            salvo.nome = updateValues.getAsString("name");
            salvo.minimo = updateValues.getAsString("min_stock");
            salvo.minimoAntes = originalMinStock;
            SALVAR.iniciar("Salvando…", () -> {
                SQLiteDatabase db = MainActivity.banco(app);
                synchronized (MainActivity.DB_LOCK) {
                    db.beginTransaction();
                    try {
                        // Atualização endereçada pelo identificador estável: renomear o
                        // produto deixa de desligá-lo do próprio histórico, e produtos
                        // homônimos deixam de ser alterados juntos.
                        if (!new ProductRepository(db).update(uuid, updateValues)) {
                            salvo.recusa = "Este produto não está mais na lista.";
                            return salvo;
                        }
                        MovementRepository.Result adjustment = new MovementRepository(db)
                                .setAbsolute(uuid, MovementRepository.EDICAO, targetAmount, adjustmentNote);
                        if (!adjustment.success) {
                            salvo.recusa = adjustment.message != null ? adjustment.message
                                    : "Não foi possível salvar a quantidade. Tente de novo.";
                            return salvo;
                        }
                        db.setTransactionSuccessful();
                    } finally {
                        db.endTransaction();
                    }
                    // A foto antiga só some do aparelho se nenhum produto a usa mais.
                    if (fotoAntiga != null) {
                        try {
                            PhotoFiles.deleteIfUnreferenced(db, PhotoPathHelper.getImagesFolder(app), fotoAntiga);
                        } catch (RuntimeException e) {
                            // O produto já está salvo: sobrar um arquivo não é erro para a pessoa.
                            Log.w(TAG, "foto antiga não removida", e);
                        }
                    }
                }
                return salvo;
            }, feito -> {
                if (feito == null || feito.recusa != null) {
                    return;
                }
                Analytics.track(app, "product.updated");
                AvisoEstoque.minimoDefinido(app, feito.minimoAntes, feito.minimo);
                if (MainActivity.instance != null) {
                    // Busca e filtro ficam; a lista rola até o produto editado.
                    MainActivity.instance.showProductAfterSave(feito.nome, false);
                }
                Carga.fora(() -> LowStockScheduler.checkAndScheduleNotifications(app));
            });
    }

    private void salvou(Salvo feito) {
        if (feito == null || feito.recusa != null) {
            Feedback.show(this, feito == null ? "Não foi possível salvar o produto. Tente de novo." : feito.recusa);
            return;
        }
        // A confirmação aparece na lista, ao voltar (MainActivity).
        setResult(RESULT_OK);
        finish();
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
            String nameText = name.getText().toString().trim();
            nameOk = FormValidation.check(nameLayout, nameText.isEmpty() || nameText.equals("null"),
                    "Informe o nome do produto.");
            // Só ao trocar o nome: quem já tem dois iguais precisa conseguir editá-los.
            if (nameOk && !nameText.equals(productName)) {
                nameOk = FormValidation.check(nameLayout,
                        new ProductRepository(MainActivity.banco(this)).nameTakenByOther(nameText, productUuid),
                        "Já existe um produto com este nome.");
            }
        } catch (Exception e) {
            Log.e(TAG, "Error validating product name", e);
            nameOk = FormValidation.check(nameLayout, true, "Não foi possível validar o nome.");
        }

        boolean amountOk;
        try {
            String amountText = amount.getText().toString();
            amountOk = FormValidation.check(amountLayout,
                    amountText == null || amountText.isEmpty() || amountText.equals("null"),
                    "Informe a quantidade.");
            // Sem isso, um valor negativo só era rejeitado depois que o
            // usuário já tinha respondido ao diálogo de motivo do ajuste —
            // uma volta perdida para um erro que dá para pegar aqui.
            if (amountOk) {
                amountOk = FormValidation.check(amountLayout,
                        Quantities.parse(amountText.replace(" ", "").trim()) < 0d,
                        "A quantidade não pode ser negativa.");
            }
        } catch (Exception e) {
            Log.e(TAG, "Error validating product amount", e);
            amountOk = FormValidation.check(amountLayout, true, "Não foi possível validar a quantidade.");
        }

        try {
            String unidadeDigitada = unit.getText().toString();
            if (!Unidades.valida(unidadeDigitada)) {
                amountOk = FormValidation.check(unitLayout, true, "Escolha uma unidade da lista (un, kg, g, L, ml, caixa, pacote…).") && amountOk;
            } else {
                FormValidation.check(unitLayout, false, null);
            }
        } catch (Exception ignored) {
        }
        try {
            String unidade = unit.getText().toString();
            double qtd = CurrencyHelper.parseCurrency(amount.getText().toString().trim(), 0);
            if (amountOk && Unidades.inteira(unidade) && Unidades.fracionada(qtd)) {
                amountOk = FormValidation.check(amountLayout, true, Unidades.mensagemFracao(unidade));
            }
        } catch (Exception ignored) {
        }

        boolean valueOk;
        try {
            // Valor é opcional (ver AddActivity).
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

    public void editTakeCameraPhoto(View v) {
        foto.tirar();
    }

    public void editTakeGalleryPhoto(View v) {
        foto.daGaleria();
    }

    public void scanBarcode(View v) {
        foto.lerCodigo();
    }

    private void displayPhoto(String photoPath) {
        if (PhotoPathHelper.isContentUri(photoPath)) {
            ImageLoadHelper.loadFormPhotoFromUri(this, Uri.parse(photoPath), photo);
        } else {
            ImageLoadHelper.loadFormPhoto(this, photoPath, photo);
        }
        showRemovePhotoButton(true);
        abrirAoTocar(photoPath);
    }

    /** Foto em tela cheia, dentro do app (zoom por pinça e toque duplo). */
    private void abrirAoTocar(String photoPath) {
        photo.setOnClickListener(v -> PhotoViewer.show(this, photoPath, currentTitle()));
    }

    /** Nome do produto para o título do visualizador (o digitado, se já mudou). */
    private String currentTitle() {
        CharSequence typed = name == null ? null : name.getText();
        return typed != null && typed.length() > 0 ? typed.toString() : productName;
    }
}
