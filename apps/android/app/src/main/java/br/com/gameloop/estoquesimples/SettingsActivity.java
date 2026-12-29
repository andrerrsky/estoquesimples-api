package br.com.gameloop.estoquesimples;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.util.Log;
import android.view.MenuItem;
import android.view.View;
import android.widget.ArrayAdapter;

import androidx.appcompat.widget.SwitchCompat;

import com.google.android.material.textfield.MaterialAutoCompleteTextView;

import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.sync.CompanyOptions;
import br.com.gameloop.estoquesimples.sync.EntitlementManager;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Tela de configurações do aplicativo.
 * Permite:
 *  - exibir/ocultar as imagens dos produtos na listagem principal;
 *  - definir a moeda padrão usada automaticamente nas telas de criação/edição.
 *
 * Todas as preferências são salvas em SharedPreferences (sem qualquer impacto
 * no banco de dados dos usuários).
 */
public class SettingsActivity extends BaseActivity {

    private static final String TAG = "SettingsActivity";
    private static final String PREFS_NAME = "EstoqueSimplesPrefs";
    private static final String KEY_SHOW_PRODUCT_IMAGES = "show_product_images";
    public static final String KEY_LOW_STOCK_ALERTS = "low_stock_alerts";

    private SwitchCompat switchShowImages;
    private CompanyOptions opcoes;
    /** Verdadeiro enquanto a tela só reflete o estado, sem escolha da pessoa. */
    private boolean pintando;
    private MaterialAutoCompleteTextView spinnerDefaultCurrency;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_settings);

        if (getSupportActionBar() != null) {
            getSupportActionBar().setTitle(R.string.settings_title);
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
        }

        SharedPreferences prefs = getApplicationContext().getSharedPreferences(PREFS_NAME, MODE_PRIVATE);

        switchShowImages = findViewById(R.id.switchShowImages);
        spinnerDefaultCurrency = findViewById(R.id.spinnerDefaultCurrency);

        setupShowImagesSwitch(prefs);
        setupCompanyOptions();
        setupCurrencySpinner();
    }

    /**
     * Controles opcionais (lote, empréstimo, caminhões, assinatura): opção da
     * <b>empresa</b>, não do aparelho — quem liga aqui vê os campos também na
     * web, e vice-versa. Por isso os interruptores refletem o que vier da
     * nuvem assim que ela responder, e sem conta vale só a escolha local (o
     * app funciona inteiro sem conta).
     */
    private void setupCompanyOptions() {
        opcoes = new CompanyOptions(this);
        ligarOpcao(CompanyOptions.Option.BATCHES, R.id.switchBatchTracking);
        ligarOpcao(CompanyOptions.Option.LOANS, R.id.switchLoans);
        ligarOpcao(CompanyOptions.Option.VEHICLES, R.id.switchVehicles);
        ligarOpcao(CompanyOptions.Option.SIGNATURES, R.id.switchSignatures);
        ligarOpcao(CompanyOptions.Option.INTERNAL_USE, R.id.switchInternalUse);
        findViewById(R.id.internalUseCard).setOnClickListener(
                v -> findViewById(R.id.switchInternalUse).performClick());
        prepararOferta(R.id.signaturesCard, R.id.signaturesPlanTag, R.id.switchSignatures, "signatures");
        prepararOferta(R.id.loansCard, R.id.loansPlanTag, R.id.switchLoans, "loans");
        prepararOferta(R.id.vehiclesCard, R.id.vehiclesPlanTag, R.id.switchVehicles, "vehicles");
        pintarOpcoes();
        executor.execute(() -> {
            opcoes.refresh();
            runOnUiThread(this::pintarOpcoes);
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Voltando da assinatura, o que estava com selo passa a poder ligar.
        if (opcoes != null) pintarOpcoes();
    }

    private void ligarOpcao(CompanyOptions.Option opcao, int id) {
        SwitchCompat chave = findViewById(id);
        chave.setOnCheckedChangeListener((view, ligado) -> {
            if (pintando) return;
            // Grava já: as telas precisam respeitar a escolha mesmo sem
            // internet. A nuvem é avisada em seguida, se der.
            opcoes.choose(opcao, ligado);
            Analytics.track(this, opcao.event, Analytics.props("enabled", ligado));
            pintarOpcoes();
            executor.execute(() -> {
                boolean aceita = opcoes.push();
                runOnUiThread(() -> {
                    pintarOpcoes();
                    if (!aceita && !isFinishing()) {
                        Feedback.show(this, "Você não tem permissão para mudar as opções da empresa.");
                    }
                });
            });
        });
    }

    /** Sem o plano, o cartão inteiro leva à assinatura; ligado de antes, ainda dá para desligar. */
    private void prepararOferta(int cartao, int selo, int chave, String origem) {
        View.OnClickListener abrir = v -> {
            if (findViewById(selo).getVisibility() == View.VISIBLE) {
                SubscriptionActivity.open(this, origem);
            } else {
                findViewById(chave).performClick();
            }
        };
        findViewById(cartao).setOnClickListener(abrir);
        findViewById(selo).setOnClickListener(abrir);
    }

    private void pintarOpcoes() {
        if (isFinishing()) return;
        EntitlementManager plano = new EntitlementManager(this);
        pintando = true;
        pintarOpcao(CompanyOptions.Option.BATCHES, R.id.switchBatchTracking, 0, true);
        pintarOpcao(CompanyOptions.Option.LOANS, R.id.switchLoans, R.id.loansPlanTag, plano.loansEnabled());
        pintarOpcao(CompanyOptions.Option.VEHICLES, R.id.switchVehicles, R.id.vehiclesPlanTag,
                plano.vehiclesEnabled());
        pintarOpcao(CompanyOptions.Option.SIGNATURES, R.id.switchSignatures, R.id.signaturesPlanTag,
                plano.signaturesEnabled());
        pintarOpcao(CompanyOptions.Option.INTERNAL_USE, R.id.switchInternalUse, 0, true);
        pintando = false;
    }

    private void pintarOpcao(CompanyOptions.Option opcao, int idChave, int idSelo, boolean noPlano) {
        boolean ligada = opcoes.enabled(opcao);
        SwitchCompat chave = findViewById(idChave);
        chave.setChecked(ligada);
        chave.setVisibility(noPlano || ligada ? View.VISIBLE : View.GONE);
        if (idSelo != 0) {
            findViewById(idSelo).setVisibility(noPlano ? View.GONE : View.VISIBLE);
        }
    }

    @Override
    protected void onDestroy() {
        executor.shutdown();
        super.onDestroy();
    }

    private void setupShowImagesSwitch(final SharedPreferences prefs) {
        if (switchShowImages == null) {
            Log.e(TAG, "switchShowImages is null");
            return;
        }
        boolean showImages = prefs.getBoolean(KEY_SHOW_PRODUCT_IMAGES, true);
        switchShowImages.setChecked(showImages);
        switchShowImages.setOnCheckedChangeListener((buttonView, isChecked) ->
                prefs.edit().putBoolean(KEY_SHOW_PRODUCT_IMAGES, isChecked).apply());

        setupLowStockAlerts(prefs);
    }

    private void setupCurrencySpinner() {
        if (spinnerDefaultCurrency == null) {
            Log.e(TAG, "spinnerDefaultCurrency is null");
            return;
        }
        ArrayAdapter<String> adapter = new ArrayAdapter<>(this,
                android.R.layout.simple_list_item_1, CurrencyHelper.AVAILABLE_CURRENCIES);
        spinnerDefaultCurrency.setAdapter(adapter);
        spinnerDefaultCurrency.setText(CurrencyHelper.getCurrencySymbol(this), false);

        spinnerDefaultCurrency.setOnItemClickListener((parent, view, position, id) -> {
            Object item = parent.getItemAtPosition(position);
            if (item != null) {
                CurrencyHelper.setCurrencySymbol(SettingsActivity.this, item.toString());
            }
        });
        spinnerDefaultCurrency.setOnDismissListener(() -> {
            String saved = CurrencyHelper.getCurrencySymbol(SettingsActivity.this);
            if (!saved.contentEquals(spinnerDefaultCurrency.getText())) {
                spinnerDefaultCurrency.setText(saved, false);
            }
        });
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == android.R.id.home) {
            onBackPressed();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    /**
     * Indica se as imagens dos produtos devem ser exibidas na listagem.
     * Default: true (mantém o comportamento anterior para usuários existentes).
     */
    private androidx.appcompat.widget.SwitchCompat switchLowStockAlerts;
    private final androidx.activity.result.ActivityResultLauncher<String> notificationPermission =
            registerForActivityResult(new androidx.activity.result.contract.ActivityResultContracts.RequestPermission(),
                    granted -> {
                        if (!granted && switchLowStockAlerts != null) {
                            // Sem permissão o aviso não chega: o interruptor
                            // não pode ficar ligado fingindo que sim.
                            switchLowStockAlerts.setChecked(false);
                            android.widget.Toast.makeText(this,
                                    "Permita as notificações do Estoque Simples nas configurações do aparelho para receber os avisos.",
                                    android.widget.Toast.LENGTH_LONG).show();
                        }
                    });

    /**
     * Interruptor dos avisos de estoque baixo. No Android 13+ a notificação
     * exige permissão em tempo de execução, que o app nunca pedia — o aviso
     * simplesmente nunca aparecia. Ligar aqui pede a permissão na hora.
     */
    private void setupLowStockAlerts(SharedPreferences prefs) {
        switchLowStockAlerts = findViewById(R.id.switchLowStockAlerts);
        if (switchLowStockAlerts == null) {
            return;
        }
        boolean enabled = prefs.getBoolean(KEY_LOW_STOCK_ALERTS, true)
                && new NotificationHelper(this).hasNotificationPermission();
        switchLowStockAlerts.setChecked(enabled);
        switchLowStockAlerts.setOnCheckedChangeListener((buttonView, isChecked) -> {
            prefs.edit().putBoolean(KEY_LOW_STOCK_ALERTS, isChecked).apply();
            if (isChecked) {
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU
                        && !new NotificationHelper(this).hasNotificationPermission()) {
                    notificationPermission.launch(android.Manifest.permission.POST_NOTIFICATIONS);
                }
                LowStockScheduler.checkAndScheduleNotifications(this);
            } else {
                LowStockScheduler.cancelNotifications(this);
            }
        });
    }

    public static boolean isLowStockAlertsEnabled(Context context) {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getBoolean(KEY_LOW_STOCK_ALERTS, true);
    }

    public static boolean isShowProductImages(Context context) {
        SharedPreferences prefs = context.getApplicationContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(KEY_SHOW_PRODUCT_IMAGES, true);
    }
}
