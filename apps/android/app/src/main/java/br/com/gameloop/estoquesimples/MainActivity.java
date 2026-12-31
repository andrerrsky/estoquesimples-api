package br.com.gameloop.estoquesimples;

import br.com.gameloop.estoquesimples.branding.BrandStore;
import br.com.gameloop.estoquesimples.push.PushRegistrar;
import br.com.gameloop.estoquesimples.push.PushEvents;
import br.com.gameloop.estoquesimples.analytics.AnalyticsScheduler;
import br.com.gameloop.estoquesimples.analytics.Analytics;
import br.com.gameloop.estoquesimples.data.LocalDb;
import br.com.gameloop.estoquesimples.data.Lote;
import br.com.gameloop.estoquesimples.data.MovementRepository;
import br.com.gameloop.estoquesimples.data.ProductRepository;
import br.com.gameloop.estoquesimples.data.SyncMeta;
import br.com.gameloop.estoquesimples.billing.LegacyProBilling;
import br.com.gameloop.estoquesimples.sync.EntitlementManager;
import br.com.gameloop.estoquesimples.sync.SyncBootstrap;

import android.content.ContentValues;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.view.inputmethod.InputMethodManager;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import androidx.appcompat.app.AlertDialog;
import android.os.Bundle;
import android.os.Looper;
import android.util.Log;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.TextView;
import android.widget.Toast;

import com.google.android.material.bottomnavigation.BottomNavigationView;
import com.journeyapps.barcodescanner.ScanContract;
import com.journeyapps.barcodescanner.ScanOptions;
import androidx.annotation.NonNull;
import androidx.appcompat.widget.SearchView;
import android.view.Menu;
import android.view.MenuItem;

import java.util.ArrayList;

public class MainActivity extends BaseActivity {

    public static MainActivity instance;

    public static volatile SQLiteDatabase stock;

    /** Serializa acesso ao SQLite (UI + migração de fotos em background). */
    public static final Object DB_LOCK = new Object();

    public ListView listView;
    public CustomListView listAdapter;
    public SearchView searchView;
    private ActivityResultLauncher<ScanOptions> barcodeSearchLauncher;

    public ArrayList<String> names;
    public ArrayList<String> descriptions;
    public ArrayList<String> amounts;
    public ArrayList<String> values;
    public ArrayList<String> photos;
    public ArrayList<String> categories;
    public ArrayList<String> skus;
    public ArrayList<String> barcodes;
    public ArrayList<String> suppliers;
    public ArrayList<String> locations;
    public ArrayList<String> minStocks;
    public ArrayList<String> units;

    // Listas filtradas para a busca
    public ArrayList<String> filteredNames;
    public ArrayList<String> filteredDescriptions;
    public ArrayList<String> filteredAmounts;
    public ArrayList<String> filteredValues;
    public ArrayList<String> filteredPhotos;
    public ArrayList<String> filteredCategories;
    public ArrayList<String> filteredSkus;
    public ArrayList<String> filteredBarcodes;
    public ArrayList<String> filteredSuppliers;
    public ArrayList<String> filteredLocations;
    public ArrayList<String> filteredMinStocks;
    public ArrayList<String> filteredUnits;

    public BottomNavigationView bottomNavigationView;

    public SharedPreferences prefs;
    public SharedPreferences.Editor prefsEditor;

    // Premium management
    private PremiumManager premiumManager;

    /** Pedido de refresh ao voltar de Add/Edit/Import (evita atualizar Activity pausada). */
    private boolean pendingListRefresh;
    private boolean pendingClearSearch;

    private final ActivityResultLauncher<Intent> addProductLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                if (result.getResultCode() == RESULT_OK) {
                    anotarAdicionados(result.getData());
                    pendingClearSearch = true;
                    // O produto novo não pode nascer escondido atrás do filtro.
                    lowStockOnly = false;
                }
                pendingListRefresh = true;
            });

    private final ActivityResultLauncher<Intent> editProductLauncher =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                if (result.getResultCode() == RESULT_OK) {
                    // A busca fica: quem editou "queijo" quer ver o queijo editado.
                    pendingMessage = "Produto atualizado.";
                }
                pendingListRefresh = true;
            });

    private final ActivityResultLauncher<String> notificationPermission =
            registerForActivityResult(new ActivityResultContracts.RequestPermission(),
                    granted -> AvisoEstoque.respondeu(this, granted, "sistema"));

    // Sem isso o leitor abria e o próprio scanner mostrava um erro em inglês
    // ("the Android camera encountered a problem") quando a câmera era negada.
    private final ActivityResultLauncher<String> cameraPermissionForSearch =
            registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {
                if (granted) {
                    View button = findViewById(R.id.scanSearchButton);
                    if (button != null) button.performClick();
                } else {
                    Feedback.showPermissionDenied(this,
                            "Sem acesso à câmera. Permita nas configurações do app para ler códigos.");
                }
            });

    /** Confirmação a mostrar quando a tela voltar ao primeiro plano. */
    private String pendingMessage;
    // Um booleano, não texto livre: a MainActivity é exportada (launcher) e um
    // extra de texto viraria um jeito de qualquer app escrever na nossa tela.
    public static final String EXTRA_PRODUCT_ADDED = "br.com.gameloop.estoquesimples.PRODUCT_ADDED";
    /** Quantos produtos o cadastro gravou antes de voltar (o rápido grava vários). */
    static final String EXTRA_PRODUCTS_ADDED = "br.com.gameloop.estoquesimples.PRODUCTS_ADDED";
    /** Marcado pela notificação de estoque baixo, para medir quem a toca. */
    public static final String EXTRA_FROM_LOW_STOCK_NOTIFICATION =
            "br.com.gameloop.estoquesimples.FROM_LOW_STOCK_NOTIFICATION";
    private final android.os.Handler analyticsHandler = new android.os.Handler(Looper.getMainLooper());
    private Runnable pendingSearchEvent;

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && intent.getBooleanExtra(EXTRA_PRODUCT_ADDED, false)) {
            anotarAdicionados(intent);
            pendingClearSearch = true;
            lowStockOnly = false;
            pendingListRefresh = true;
            acabouDeCadastrar = true;
        }
        if (intent != null && intent.getBooleanExtra(EXTRA_FROM_LOW_STOCK_NOTIFICATION, false)) {
            Analytics.track(this, "notification.opened", Analytics.props("kind", "low_stock"));
        }
        handlePushIntent(intent);
    }

    /**
     * Toque numa notificação de campanha: reporta a abertura e leva à tela
     * (ou ao link) que a campanha pediu.
     */
    private void handlePushIntent(Intent intent) {
        if (intent == null) {
            return;
        }
        // Resposta do suporte: abre direto a conversa.
        String ticketId = intent.getStringExtra(EstoqueFirebaseMessagingService.EXTRA_TICKET_ID);
        if (ticketId != null && !ticketId.isEmpty()) {
            intent.removeExtra(EstoqueFirebaseMessagingService.EXTRA_TICKET_ID);
            Analytics.track(this, "notification.opened", Analytics.props("kind", "support"));
            startActivity(SupportTicketActivity.intent(this, ticketId));
            return;
        }
        String campaignId = intent.getStringExtra(EstoqueFirebaseMessagingService.EXTRA_CAMPAIGN_ID);
        if (campaignId == null || campaignId.isEmpty()) {
            return;
        }
        intent.removeExtra(EstoqueFirebaseMessagingService.EXTRA_CAMPAIGN_ID);
        PushEvents.report(this, campaignId, PushEvents.OPENED);

        String url = intent.getStringExtra(EstoqueFirebaseMessagingService.EXTRA_URL);
        String screen = intent.getStringExtra(EstoqueFirebaseMessagingService.EXTRA_SCREEN);
        try {
            // Post do blog: abre dentro do app (o link leva ao mesmo post no site).
            if ("blog".equals(screen)) {
                String slug = url == null ? null : android.net.Uri.parse(url).getLastPathSegment();
                if (slug != null && !slug.isEmpty() && !"blog".equals(slug)) {
                    br.com.gameloop.estoquesimples.blog.BlogPostActivity.open(this, slug);
                } else {
                    br.com.gameloop.estoquesimples.blog.BlogActivity.open(this);
                }
                return;
            }
            if (url != null && (url.startsWith("https://") || url.startsWith("http://"))) {
                startActivity(new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url)));
                return;
            }
            Class<?> target = pushScreenTarget(screen);
            if (target != null) {
                startActivity(new Intent(this, target));
            }
        } catch (Exception e) {
            Log.w("MainActivity", "não foi possível abrir o destino da notificação", e);
        }
    }

    private static Class<?> pushScreenTarget(String screen) {
        if (screen == null) {
            return null;
        }
        switch (screen) {
            case "history":
                return HistoryActivity.class;
            case "reports":
                return ReportsActivity.class;
            case "analysis":
                return AnalyticsActivity.class;
            case "account":
                return AccountActivity.class;
            case "subscription":
                return SubscriptionActivity.class;
            case "team":
                return TeamActivity.class;
            case "import":
                return ImportActivity.class;
            case "support":
                return SupportActivity.class;
            default:
                return null;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // A abertura do app é da SplashActivity, que confere a versão antes de
        // chegar aqui; esta tela não instala mais a splash do sistema.
        super.onCreate(savedInstanceState);

        // Notificação, atalho da tela inicial e link externo abrem esta tela
        // direto, sem passar pela abertura — e passariam por cima de um
        // bloqueio de versão. Aqui a porta é fechada também por dentro.
        if (new br.com.gameloop.estoquesimples.sync.RemoteConfig(this).isUpdateBlocking()) {
            Intent paraAbertura = new Intent(this, SplashActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TASK | Intent.FLAG_ACTIVITY_NEW_TASK);
            // O destino não se perde: quem veio de uma notificação chega nele
            // assim que atualizar, em vez de cair na tela inicial.
            Intent origem = getIntent();
            if (origem != null) {
                if (origem.getExtras() != null) {
                    paraAbertura.putExtras(origem.getExtras());
                }
                if (origem.getData() != null) {
                    paraAbertura.setData(origem.getData());
                }
            }
            startActivity(paraAbertura);
            finish();
            return;
        }

        setContentView(R.layout.activity_main);

        CurrencyHelper.warmUp(this);

        applyEmptyState(null);

        // Com o teclado aberto a barra inferior subia junto e comia a lista.
        View mainRoot = findViewById(R.id.mainRoot);
        if (mainRoot != null) {
            mainRoot.getViewTreeObserver().addOnGlobalLayoutListener(() -> {
                androidx.core.view.WindowInsetsCompat insets = androidx.core.view.ViewCompat.getRootWindowInsets(mainRoot);
                boolean keyboard = insets != null && insets.isVisible(androidx.core.view.WindowInsetsCompat.Type.ime());
                if (bottomNavigationView != null) {
                    int wanted = keyboard ? View.GONE : View.VISIBLE;
                    if (bottomNavigationView.getVisibility() != wanted) {
                        bottomNavigationView.setVisibility(wanted);
                    }
                }
            });
        }

        TextView chipAll = findViewById(R.id.chipAll);
        TextView chipLowStock = findViewById(R.id.chipLowStock);
        if (chipAll != null && chipLowStock != null) {
            chipAll.setOnClickListener(v -> setLowStockOnly(false));
            chipLowStock.setOnClickListener(v -> setLowStockOnly(true));
        }

        View emptyActionClear = findViewById(R.id.emptyActionClear);
        if (emptyActionClear != null) {
            emptyActionClear.setOnClickListener(v -> {
                if (lowStockOnly) {
                    setLowStockOnly(false);
                    return;
                }
                if (searchView != null) {
                    searchView.setQuery("", false);
                    releaseSearchFocus();
                }
            });
        }

        View emptyActionAdd = findViewById(R.id.emptyActionAdd);
        if (emptyActionAdd != null) {
            emptyActionAdd.setOnClickListener(v -> CadastroRapido.abrir(
                    cargaDoNovo, this, 0, "vazio", addProductLauncher::launch));
        }

        View emptyActionImport = findViewById(R.id.emptyActionImport);
        if (emptyActionImport != null) {
            emptyActionImport.setOnClickListener(v -> {
                Analytics.track(this, "import.opened", Analytics.props("origin", "vazio"));
                showImportActivity();
            });
        }

        instance = this;

        // Voltar com uma busca ou filtro ativo limpa a busca/filtro; só um
        // segundo Voltar, com a lista inteira à vista, sai do app.
        getOnBackPressedDispatcher().addCallback(this, new androidx.activity.OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                boolean searching = searchView != null && searchView.getQuery().length() > 0;
                if (searching) {
                    // Só a busca: o filtro escolhido continua.
                    searchView.setQuery("", false);
                    releaseSearchFocus();
                    filterList("");
                    return;
                }
                if (lowStockOnly) {
                    setLowStockOnly(false);
                    return;
                }
                long now = android.os.SystemClock.elapsedRealtime();
                if (now - lastBackPress > 2500) {
                    // Sair sem querer no meio do trabalho custa caro; um segundo
                    // toque em seguida confirma.
                    lastBackPress = now;
                    Feedback.make(MainActivity.this, "Toque Voltar de novo para sair",
                            com.google.android.material.snackbar.Snackbar.LENGTH_SHORT).show();
                    return;
                }
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
        if (getIntent() != null && getIntent().getBooleanExtra(EXTRA_PRODUCT_ADDED, false)) {
            anotarAdicionados(getIntent());
            acabouDeCadastrar = true;
        }

        // Eventos de uso: abertura do app, envio periódico da fila e a origem
        // desta abertura (toque na notificação de estoque baixo).
        Analytics.appOpened(this);
        AnalyticsScheduler.schedulePeriodic(this);
        // Token do FCM: registra (ou renova o vínculo com a conta) a cada abertura.
        PushRegistrar.register(this);
        // Origem da instalação (Install Referrer): uma consulta por instalação.
        br.com.gameloop.estoquesimples.analytics.InstallAttribution.fetchOnce(this);
        handlePushIntent(getIntent());
        if (getIntent() != null && getIntent().getBooleanExtra(EXTRA_FROM_LOW_STOCK_NOTIFICATION, false)) {
            Analytics.track(this, "notification.opened", Analytics.props("kind", "low_stock"));
        }

        // Configurar Picasso com otimizações de memória para evitar crashes com imagens grandes
        ImageLoadHelper.configurePicasso(this);

        // Inicializar gerenciadores
        premiumManager = PremiumManager.getInstance(this);

        // Inicializar SharedPreferences ANTES de usar
        prefs = getApplicationContext().getSharedPreferences("EstoqueSimplesPrefs", 0);
        
        // Só monta a lista vazia: a leitura do banco acontece uma vez, fora da
        // thread da tela, quando o onResume pede.
        estadoGuardado = savedInstanceState;
        cargaDosAvisos = new Carga(this);
        cargaDoNovo = new Carga(this);
        prepareList();
        migrateProductPhotosAsync();
        
        // Reconhecer compra PRO antiga, se houver
        startLegacyProRecognition();
        
        // Iniciar verificação de estoque baixo e agendamento de notificações
        agendarAvisoDeEstoque();

        // Decide em segundo plano se este aparelho sincroniza. Enquanto a
        // resposta não chega, o app opera exatamente como sempre operou.
        SyncBootstrap.start(this);

        // SearchView setup:
        searchView = (SearchView) findViewById(R.id.searchView);
        if (searchView != null) {
            searchView.setIconifiedByDefault(false);
            searchView.setIconified(false);
            searchView.clearFocus();
            // O clearFocus() acima roda antes do layout: o próprio setIconified(false)
            // pede foco no EditText interno, e a janela reatribui esse foco assim que
            // aparece na tela, abrindo o teclado sozinho. Repetir clearFocus() em
            // post() garante que ele rode depois dessa disputa, já com a Activity
            // visível — e esconde o teclado caso ele já tenha chegado a aparecer.
            searchView.post(() -> {
                searchView.clearFocus();
                InputMethodManager imm =
                        (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
                if (imm != null) {
                    imm.hideSoftInputFromWindow(searchView.getWindowToken(), 0);
                }
            });
            flattenSearchViewPadding(searchView);
            View closeButton = searchView.findViewById(androidx.appcompat.R.id.search_close_btn);
            if (closeButton != null) {
                // O "X" padrão limpa e abre o teclado; aqui limpar é terminar a busca.
                closeButton.setOnClickListener(v -> {
                    searchView.setQuery("", false);
                    releaseSearchFocus();
                });
            }
            searchView.setOnQueryTextListener(new SearchView.OnQueryTextListener() {
                @Override
                public boolean onQueryTextSubmit(String query) {
                    filterList(query);
                    return true;
                }

                @Override
                public boolean onQueryTextChange(String newText) {
                    stickyNames.clear();
                    if (listAdapter != null) {
                        listAdapter.collapseAll();
                    }
                    filterList(newText);
                    trackSearchDebounced(newText);
                    return true;
                }
            });
        } else {
            Log.e("MainActivity", "searchView is null");
        }

        // Buscar produto escaneando o código de barras cadastrado nele.
        barcodeSearchLauncher = registerForActivityResult(
                new ScanContract(),
                result -> {
                    if (result.getContents() != null && searchView != null) {
                        Analytics.track(this, "barcode.scanned", Analytics.props("context", "search"));
                        searchView.setQuery(result.getContents(), true);
                    }
                }
        );

        Button scanSearchButton = findViewById(R.id.scanSearchButton);
        if (scanSearchButton != null) {
            scanSearchButton.setOnClickListener(v -> {
                if (androidx.core.content.ContextCompat.checkSelfPermission(this, android.Manifest.permission.CAMERA)
                        != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                    cameraPermissionForSearch.launch(android.Manifest.permission.CAMERA);
                    return;
                }
                ScanOptions options = new ScanOptions();
                options.setDesiredBarcodeFormats(ScanOptions.ALL_CODE_TYPES);
                options.setPrompt("Escaneie o código de barras do produto");
                options.setBeepEnabled(true);
                options.setBarcodeImageEnabled(false);
                options.setOrientationLocked(false);
        options.setCaptureActivity(ScannerActivity.class);
                barcodeSearchLauncher.launch(options);
            });
        }

        // Bottom Menu:
        bottomNavigationView = (BottomNavigationView) findViewById(R.id.bottomNavigation);
        if (bottomNavigationView != null) {
            bottomNavigationView.setBackgroundColor(BrandStore.color(this, R.color.colorActionBar));
            
            bottomNavigationView.setOnItemSelectedListener(new BottomNavigationView.OnItemSelectedListener() {
                @Override
                public boolean onNavigationItemSelected(@NonNull MenuItem item) {
                    int itemId = item.getItemId();
                    
                    if (itemId == R.id.navigation_home) {
                        return true;
                    } else if (itemId == R.id.navigation_new) {
                        showAddActivity();
                        return true;
                    } else if (itemId == R.id.navigation_history) {
                        showHistoryActivity();
                        return true;
                    } else if (itemId == R.id.navigation_reports) {
                        showReportsActivity();
                        return true;
                    } else if (itemId == R.id.navigation_import) {
                        showImportActivity();
                        return true;
                    }
                    return false;
                }
            });
        } else {
            Log.e("MainActivity", "bottomNavigationView is null");
        }

        if(!prefs.getBoolean("welcomeMsgAlreadyDisplayed", false)) {
            showWelcomeMessage();
            prefsEditor = prefs.edit();
            prefsEditor.putBoolean("welcomeMsgAlreadyDisplayed", true);
            prefsEditor.apply();
        }

        EM_MASSA.acompanhar(this, this::terminouEmMassa);
    }

    /**
     * Abre o banco local.
     *
     * A criação de tabelas e a evolução do schema saíram daqui e passaram a
     * viver em {@link LocalDb}. Antes, cada tela repetia os CREATE e os ALTER
     * por conta própria, e o schema real de um aparelho dependia de qual tela
     * o usuário tinha aberto. Agora existe uma versão de schema explícita e um
     * caminho de migração único.
     */
    public void openOrCreateDB() {
        try {
            banco(this);
        } catch (RuntimeException e) {
            Log.e("MainActivity", "Error initializing database", e);
            Toast.makeText(this, "Não foi possível abrir seus dados. Feche o app e abra de novo.",
                    Toast.LENGTH_LONG).show();
        }
    }

    /**
     * A conexão do processo, aberta se ainda não estiver. Lança se não abrir:
     * quem lê trata a falha como falha, e não como "nenhum produto". Abrir pode
     * migrar o banco inteiro; chame fora da thread da tela sempre que der.
     */
    static SQLiteDatabase banco(Context context) {
        SQLiteDatabase db = LocalDb.open(context);
        stock = db;
        return db;
    }

    /** Consulta o banco e o WorkManager: fora da thread da tela. */
    private void agendarAvisoDeEstoque() {
        final Context app = getApplicationContext();
        Carga.fora(() -> LowStockScheduler.checkAndScheduleNotifications(app));
    }

    /**
     * Migra fotos legadas (caminhos públicos ou content://) para a pasta privada do app.
     * Executado em background para não bloquear a UI.
     */
    private void migrateProductPhotosAsync() {
        new Thread(() -> {
            try {
                int migrated;
                final SQLiteDatabase db = banco(getApplicationContext());
                // Resolve a pasta (IPC lento em alguns aparelhos) antes de
                // segurar o DB_LOCK: a tela inicial espera por ele em
                // lista e dava ANR (Play, v42 a v55).
                PhotoPathHelper.getImagesFolder(getApplicationContext());
                synchronized (DB_LOCK) {
                    migrated = PhotoPathHelper.migrateAllPhotosInDatabase(getApplicationContext(), db);
                }
                if (migrated > 0) {
                    Log.i("MainActivity", "Migrated " + migrated + " product photos to app storage");
                    runOnUiThread(() -> {
                        if (Tela.viva(this) && listAdapter != null) {
                            updateList();
                        }
                    });
                }
            } catch (Exception e) {
                Log.e("MainActivity", "Error migrating product photos", e);
            }
        }).start();
    }


    public void prepareList() {

        names = new ArrayList<>();
        descriptions = new ArrayList<>();
        amounts = new ArrayList<>();
        values = new ArrayList<>();
        photos = new ArrayList<>();
        categories = new ArrayList<>();
        skus = new ArrayList<>();
        barcodes = new ArrayList<>();
        suppliers = new ArrayList<>();
        locations = new ArrayList<>();
        minStocks = new ArrayList<>();
        units = new ArrayList<>();

        filteredNames = new ArrayList<>();
        filteredDescriptions = new ArrayList<>();
        filteredAmounts = new ArrayList<>();
        filteredValues = new ArrayList<>();
        filteredPhotos = new ArrayList<>();
        filteredCategories = new ArrayList<>();
        filteredSkus = new ArrayList<>();
        filteredBarcodes = new ArrayList<>();
        filteredSuppliers = new ArrayList<>();
        filteredLocations = new ArrayList<>();
        filteredMinStocks = new ArrayList<>();
        filteredUnits = new ArrayList<>();

        listAdapter = new CustomListView(this, filteredNames, filteredAmounts, filteredValues, filteredPhotos, filteredCategories, filteredSkus, filteredLocations, filteredMinStocks, filteredUnits, filteredSuppliers, filteredBarcodes, filteredDescriptions);

        listView = (ListView) findViewById(R.id.listView);
        listView.setEmptyView(findViewById(R.id.empty_list_item));
        listView.setAdapter(listAdapter);
        // A área inteira (lista e "nenhum produto") dá lugar ao indicador: até
        // a primeira leitura terminar, a lista vazia não quer dizer nada.
        cargaDaLista = new Carga(this, findViewById(R.id.listaArea));

    }

    private static final long ENTITLEMENT_REFRESH_MS = 60_000L;
    private static volatile long lastEntitlementRefresh = 0L;
    private static final java.util.concurrent.ExecutorService ENTITLEMENT_EXECUTOR =
            java.util.concurrent.Executors.newSingleThreadExecutor();

    /** Subtítulo com a empresa e conferência de direitos, com a sessão já aberta. */
    private void applySession(br.com.gameloop.estoquesimples.sync.SessionManager sessao) {
        if (getSupportActionBar() != null) {
            getSupportActionBar().setSubtitle(sessao.isSignedIn() ? sessao.workspaceName() : null);
        }
        refreshEntitlementSoon(sessao);
    }

    /**
     * Confere direitos e identidade visual ao voltar para a tela inicial (no
     * máximo uma vez por minuto). Assim uma marca trocada pela web aparece no
     * app em segundos, sem esperar a próxima sincronização (15 min) nem sair
     * da conta. Sem conta ou sem rede, não faz nada.
     */
    private void refreshEntitlementSoon(br.com.gameloop.estoquesimples.sync.SessionManager sessao) {
        long now = System.currentTimeMillis();
        if (now - lastEntitlementRefresh < ENTITLEMENT_REFRESH_MS) {
            return;
        }
        final android.content.Context app = getApplicationContext();
        if (!sessao.isSignedIn()) {
            return;
        }
        lastEntitlementRefresh = now;
        ENTITLEMENT_EXECUTOR.execute(() -> {
            try {
                new br.com.gameloop.estoquesimples.sync.EntitlementManager(app).refresh();
            } catch (Exception e) {
                // Sem rede ou sessão expirada: vale o retrato guardado; a sincronização tenta de novo.
                Log.w("MainActivity", "direitos não atualizados ao voltar: " + e.getClass().getSimpleName());
            }
        });
    }

    /**
     * Ao voltar de outra tela (cadastro, edição, importação) a lista recebe o
     * foco da janela: o teclado que tenha sobrado de lá é recolhido, a menos
     * que a pessoa esteja de fato digitando uma busca.
     */
    @Override
    protected void onPause() {
        br.com.gameloop.estoquesimples.sync.SyncStatus.removeListener(syncListener);
        super.onPause();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (!hasFocus) {
            return;
        }
        boolean buscando = searchView != null && searchView.hasFocus()
                && searchView.getQuery() != null && searchView.getQuery().length() > 0;
        if (!buscando) {
            androidx.core.view.WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView())
                    .hide(androidx.core.view.WindowInsetsCompat.Type.ime());
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Logotipo da empresa (se a marca estiver ativa e o arquivo já tiver sido baixado).
        br.com.gameloop.estoquesimples.branding.BrandApplier.applyLogo(this);
        // Nome da empresa embaixo do título: quem tem mais de uma vê em qual está.
        // A sessão ainda pode estar sendo aberta em outra thread (Keystore
        // lento): esperar por ela aqui dava ANR. Se não estiver pronta, abre
        // fora da thread principal e volta para cá.
        br.com.gameloop.estoquesimples.sync.SessionManager pronta =
                br.com.gameloop.estoquesimples.sync.SessionManager.peek();
        if (pronta != null) {
            applySession(pronta);
        } else {
            final android.content.Context app = getApplicationContext();
            ENTITLEMENT_EXECUTOR.execute(() -> {
                br.com.gameloop.estoquesimples.sync.SessionManager sessao =
                        br.com.gameloop.estoquesimples.sync.SessionManager.get(app);
                runOnUiThread(() -> {
                    if (!isFinishing() && !isDestroyed()) {
                        applySession(sessao);
                    }
                });
            });
        }
        if (bottomNavigationView != null) {
            bottomNavigationView.setSelectedItemId(R.id.navigation_home);
        }

        if (searchView != null) {
            // Garante que a barra de busca continue expandida após trocas de foco/IME.
            searchView.setIconified(false);
            if (pendingClearSearch) {
                searchView.setQuery("", false);
                pendingClearSearch = false;
            }
            // setIconified(false) acima pede foco no EditText interno por conta
            // própria — mesmo quando não há busca para limpar. Sem isso, voltar de
            // qualquer tela reabre o teclado sozinho. clearFocus() em post() roda
            // depois dessa disputa, já com a Activity em primeiro plano.
            searchView.post(() -> {
                searchView.clearFocus();
                InputMethodManager imm =
                        (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
                if (imm != null) {
                    imm.hideSoftInputFromWindow(searchView.getWindowToken(), 0);
                }
            });
        }

        // Sempre recarrega ao voltar (cadastro/edição/importação) e em todo resume.
        if (listAdapter != null || pendingListRefresh) {
            pendingListRefresh = false;
            updateList();
        }

        atualizarAvisos();
        updateUpdateBanner();
        updateInviteBanner();

        br.com.gameloop.estoquesimples.sync.SyncStatus.addListener(syncListener);
        // A lista e os avisos já estão sendo lidos acima; só falta o resumo.
        retomando = true;
        onSyncChanged(br.com.gameloop.estoquesimples.sync.SyncStatus.current());
        retomando = false;
        invalidateOptionsMenu();

        if (pendingMessage != null) {
            String message = pendingMessage;
            pendingMessage = null;
            Feedback.show(this, message);
        }

        // Um pedido por vez: o aviso de estoque baixo tem prioridade sobre a
        // avaliação na Play (uma vez, só para quem já usa; ver ReviewPrompt).
        // Depois da lista na tela: um convite por cima do "Carregando…" seria
        // respondido sem pensar.
        convitePendente = true;
        if (carregou) {
            talvezConvidar();
        }
    }

    private boolean convitePendente;

    private void talvezConvidar() {
        if (!convitePendente
                || !getLifecycle().getCurrentState().isAtLeast(androidx.lifecycle.Lifecycle.State.STARTED)) {
            return;
        }
        convitePendente = false;
        if (!AvisoEstoque.talvezConvidar(this, notificationPermission)) {
            ReviewPrompt.maybeAsk(this);
        }
    }

    /** O que os avisos do topo precisam do banco e da sessão. */
    private static final class Avisos {
        String bloqueio;
        long conflitos;
        int produtos;
        int avisoDeLogin;
        boolean logado;
    }

    private Carga cargaDosAvisos;
    /** O "Novo" pode esperar a sessão abrir; um segundo toque troca o primeiro. */
    private Carga cargaDoNovo;

    /**
     * Pinta os avisos de uma vez, com o banco lido e a sessão já aberta fora da
     * thread da tela. Abrir a sessão (Keystore) aqui dava ANR em aparelho lento.
     */
    private void atualizarAvisos() {
        final Context app = getApplicationContext();
        cargaDosAvisos.pedir(() -> {
            boolean logado = br.com.gameloop.estoquesimples.sync.SessionManager.get(app).isSignedIn();
            SQLiteDatabase db = banco(app);
            SyncMeta meta = new SyncMeta(db);
            Avisos a = new Avisos();
            a.logado = logado;
            a.bloqueio = meta.get(SyncMeta.BLOQUEIO_PLANO);
            a.conflitos = meta.getLong(SyncMeta.CONFLITOS_PENDENTES, 0L);
            a.produtos = contarProdutosAtivos(db);
            a.avisoDeLogin = SyncBootstrap.signInNotice(app);
            return a;
        }, a -> {
            if (a.logado != br.com.gameloop.estoquesimples.sync.SessionManager.get(this).isSignedIn()) {
                // A sessão terminou (ou começou) durante a leitura. Com metade de
                // cada resposta, o aviso dizia "só neste aparelho" a quem tem conta.
                atualizarAvisos();
                return;
            }
            updateConflictsBanner(a);
            updatePlanBanner(a);
            updateCloudBanner(a);
            updatePromoCard();
        });
    }

    /**
     * Mostra o aviso de conflitos de sincronização pendentes, se houver.
     *
     * A contagem vem de {@link SyncMeta#CONFLITOS_PENDENTES}, atualizada pela
     * própria {@link ConflictsActivity} sempre que a lista é carregada ou um
     * conflito é resolvido — nenhuma chamada de rede extra acontece aqui. Sem
     * este aviso na tela inicial, um conflito só aparecia para quem lembrasse
     * de abrir "Conta e sincronização" por conta própria.
     */
    /**
     * Aviso de que o plano travou a sincronização (teto de produtos do plano
     * gratuito, ou equipe sem assinatura). O texto vem do servidor e fica em
     * SyncMeta até a próxima sincronização bem-sucedida.
     */
    private void updatePlanBanner(Avisos avisos) {
        View banner = findViewById(R.id.planBanner);
        if (banner == null) {
            return;
        }
        String bloqueio = avisos.bloqueio;
        View fechar = findViewById(R.id.planBannerClose);
        if (fechar != null) {
            fechar.setVisibility(View.GONE);
        }
        if (bloqueio == null || bloqueio.isEmpty()) {
            avisarTetoProximo(banner, fechar, avisos.produtos);
            return;
        }
        TextView texto = findViewById(R.id.planBannerText);
        if (texto != null) {
            texto.setText("Sincronização pausada: " + bloqueio);
        }
        banner.setVisibility(View.VISIBLE);
        boolean proprietario = "proprietario".equals(
                br.com.gameloop.estoquesimples.sync.SessionManager.get(this).role());
        banner.setOnClickListener(v -> {
            if (proprietario) {
                SubscriptionActivity.open(this, "product_limit");
            } else {
                startActivity(new Intent(this, AccountActivity.class));
            }
        });
    }

    /** O aviso de teto próximo já foi medido neste processo, neste degrau. */
    private static int tetoMedidoNoDegrau;

    /**
     * Antes de a nuvem parar: "Você usa 27 dos 30 produtos do plano grátis".
     * Só para o proprietário, que é quem pode assinar, e só com o teto real da
     * empresa em mãos (ver {@link TetoDoPlano}).
     */
    private void avisarTetoProximo(View banner, View fechar, int usados) {
        br.com.gameloop.estoquesimples.sync.SessionManager sessao =
                br.com.gameloop.estoquesimples.sync.SessionManager.get(this);
        br.com.gameloop.estoquesimples.sync.EntitlementManager direitos =
                new br.com.gameloop.estoquesimples.sync.EntitlementManager(this);
        int limite = direitos.productLimit();
        if (!sessao.isSignedIn() || sessao.workspaceId() == null
                || !"proprietario".equals(sessao.role())
                || !direitos.hasSnapshot() || direitos.isPaid() || limite <= 0) {
            banner.setVisibility(View.GONE);
            return;
        }
        int degrau = TetoDoPlano.degrau(usados, limite);
        android.content.SharedPreferences prefs = getSharedPreferences("teto_do_plano", MODE_PRIVATE);
        // Por empresa: fechar o aviso de uma não pode calar o da outra.
        String chave = "fechado_" + sessao.workspaceId();
        if (!TetoDoPlano.deveAvisar(degrau, prefs.getInt(chave, 0))) {
            banner.setVisibility(View.GONE);
            return;
        }
        TextView texto = findViewById(R.id.planBannerText);
        if (texto != null) {
            texto.setText(TetoDoPlano.texto(usados, limite));
        }
        banner.setVisibility(View.VISIBLE);
        if (tetoMedidoNoDegrau != degrau) {
            tetoMedidoNoDegrau = degrau;
            Analytics.track(this, "plan_limit.near_viewed",
                    Analytics.props("used", usados, "limit", limite, "step", degrau));
        }
        banner.setOnClickListener(v -> {
            Analytics.track(this, "plan_limit.near_clicked",
                    Analytics.props("used", usados, "limit", limite, "step", degrau));
            SubscriptionActivity.open(this, "near_limit");
        });
        if (fechar != null) {
            fechar.setVisibility(View.VISIBLE);
            fechar.setOnClickListener(v -> {
                prefs.edit().putInt(chave, degrau).apply();
                banner.setVisibility(View.GONE);
                Analytics.track(this, "plan_limit.near_dismissed",
                        Analytics.props("used", usados, "limit", limite, "step", degrau));
            });
        }
    }

    /** De quanto em quanto tempo a tela inicial pergunta ao servidor por convites. */
    private static final long CONVITES_INTERVALO_MS = 10 * 60 * 1000L;
    private static volatile long convitesConsultadosEm;
    private static volatile String convitesDaConta;
    private static volatile br.com.gameloop.estoquesimples.sync.TeamClient.MyInvites convitesAbertos;

    /** Um convite acabou de ser aceito: a próxima volta à tela pergunta de novo. */
    static void esquecerConvites() {
        convitesConsultadosEm = 0L;
        convitesAbertos = null;
    }

    /**
     * "Você foi convidado para a equipe de X", para quem criou conta sem abrir
     * o convite e está olhando para um estoque vazio que não é o da empresa.
     * Tudo fora da thread principal, inclusive abrir a sessão (Keystore lento).
     */
    private void updateInviteBanner() {
        final android.content.Context app = getApplicationContext();
        ENTITLEMENT_EXECUTOR.execute(() -> {
            try {
                br.com.gameloop.estoquesimples.sync.SessionManager sessao =
                        br.com.gameloop.estoquesimples.sync.SessionManager.get(app);
                String conta = sessao.isSignedIn() ? sessao.userEmail() : null;
                if (conta == null || !conta.equals(convitesDaConta)) {
                    esquecerConvites();
                    convitesDaConta = conta;
                }
                long agora = System.currentTimeMillis();
                if (conta != null && Math.abs(agora - convitesConsultadosEm) > CONVITES_INTERVALO_MS) {
                    convitesConsultadosEm = agora;
                    convitesAbertos = new br.com.gameloop.estoquesimples.sync.TeamClient(app).myInvites();
                }
            } catch (Exception e) {
                // Sem rede ou sessão vencida: o aviso é uma ajuda, não uma pendência.
                android.util.Log.w("MainActivity", "convites da conta não consultados", e);
            }
            final br.com.gameloop.estoquesimples.sync.TeamClient.MyInvites meus = convitesAbertos;
            runOnUiThread(() -> {
                if (!isFinishing() && !isDestroyed()) {
                    mostrarConvites(meus);
                }
            });
        });
    }

    private void mostrarConvites(br.com.gameloop.estoquesimples.sync.TeamClient.MyInvites meus) {
        View banner = findViewById(R.id.inviteBanner);
        if (banner == null) {
            return;
        }
        if (meus == null || meus.isEmpty()) {
            banner.setVisibility(View.GONE);
            return;
        }
        boolean falta = meus.convites.isEmpty();
        ((TextView) findViewById(R.id.inviteBannerText)).setText(falta
                ? "Há um convite de equipe para o seu e-mail. Confirme o e-mail para ver."
                : "Você foi convidado para a equipe de " + meus.convites.get(0).empresa + ".");
        ((TextView) findViewById(R.id.inviteBannerAction)).setText(falta ? "Confirmar" : "Ver convite");
        banner.setOnClickListener(v -> startActivity(new Intent(this, AccountActivity.class)
                .putExtra(AccountActivity.EXTRA_MY_INVITES, true)));
        banner.setVisibility(View.VISIBLE);
    }

    /** O evento de exibição do cartão sai uma vez por processo, não a cada volta à tela. */
    private static boolean promoViewTracked;

    /**
     * Cartão discreto da oferta de Black Friday da Google Play.
     *
     * Só aparece na vigência (horário de Brasília), para quem não assina e
     * pode comprar (sem conta ou proprietário), quando a Play devolve a oferta
     * {@code bf2026} para esta conta Google e se não foi fechado (volta uma
     * vez em 01/12). A consulta à Play roda em segundo plano com cache curto
     * ({@link br.com.gameloop.estoquesimples.billing.PromoAvailability}); a
     * tela nunca espera por ela. Com o aviso de plano na tela, o cartão fica
     * de fora: aquele aviso já leva à mesma tela de assinatura.
     */
    private void updatePromoCard() {
        View card = findViewById(R.id.promoCard);
        if (card == null) {
            return;
        }
        long now = System.currentTimeMillis();
        br.com.gameloop.estoquesimples.sync.SessionManager sessao =
                br.com.gameloop.estoquesimples.sync.SessionManager.get(this);
        boolean podeComprar = !sessao.isSignedIn() || "proprietario".equals(sessao.role());
        boolean assinante = new br.com.gameloop.estoquesimples.sync.EntitlementManager(this).isPaid();
        long fechadoEm = br.com.gameloop.estoquesimples.billing.PromoAvailability.dismissedAt(this);
        View planBanner = findViewById(R.id.planBanner);
        boolean avisoDePlano = planBanner != null && planBanner.getVisibility() == View.VISIBLE;

        // Primeiro o que não depende da Play: fora disso, nem abre conexão.
        // Com o convite de conta na tela, a oferta espera: dois pedidos na
        // mesma tela anulam os dois, e sem conta a compra pela Play nem fica
        // ligada a um cadastro que dê para recuperar depois.
        if (avisoDePlano || conviteDeContaNaTela
                || !br.com.gameloop.estoquesimples.billing.PromoRules.shouldShowCard(
                now, true, assinante, podeComprar, fechadoEm)) {
            card.setVisibility(View.GONE);
            return;
        }
        if (!br.com.gameloop.estoquesimples.billing.PromoAvailability.isFresh(this, now)) {
            card.setVisibility(View.GONE);
            br.com.gameloop.estoquesimples.billing.PromoAvailability.refresh(this, () -> {
                if (!isFinishing() && !isDestroyed()) {
                    updatePromoCard();
                }
            });
            return;
        }
        String subtitulo = br.com.gameloop.estoquesimples.billing.PromoAvailability.cachedSubtitle(this);
        if (subtitulo == null) {
            card.setVisibility(View.GONE);
            return;
        }
        TextView texto = findViewById(R.id.promoCardSubtitle);
        if (texto != null) {
            texto.setText(subtitulo);
        }
        card.setVisibility(View.VISIBLE);
        card.setOnClickListener(v -> {
            Analytics.track(this, "promo.banner_clicked", promoProps());
            SubscriptionActivity.openWithOffer(this, "promo_card",
                    br.com.gameloop.estoquesimples.billing.PromoRules.TAG_BF2026);
        });
        View fechar = findViewById(R.id.promoCardClose);
        if (fechar != null) {
            fechar.setOnClickListener(v -> {
                br.com.gameloop.estoquesimples.billing.PromoAvailability.dismiss(this,
                        System.currentTimeMillis());
                Analytics.track(this, "promo.banner_dismissed", promoProps());
                card.setVisibility(View.GONE);
            });
        }
        if (!promoViewTracked) {
            promoViewTracked = true;
            Analytics.track(this, "promo.banner_viewed", promoProps());
        }
    }

    private static java.util.Map<String, Object> promoProps() {
        return Analytics.props("surface", "android_cartao",
                "campaign", br.com.gameloop.estoquesimples.billing.PromoRules.CAMPAIGN_BF2026);
    }

    /**
     * A pessoa chegou a esta tela salvando um produto (não apenas voltando).
     *
     * É o gatilho do convite a criar conta no primeiro produto
     * ({@link AccountPrompt}); vale uma vez e é consumido na exibição.
     */
    private boolean acabouDeCadastrar;
    /** Quantos produtos vieram da última ida ao cadastro (o rápido traz vários). */
    private int adicionadosAgora = 1;

    private void anotarAdicionados(Intent dados) {
        adicionadosAgora = Math.max(1, dados == null ? 1 : dados.getIntExtra(EXTRA_PRODUCTS_ADDED, 1));
        pendingMessage = adicionadosAgora == 1
                ? "Produto adicionado." : adicionadosAgora + " produtos adicionados.";
    }
    /** Convite de conta na tela: a oferta da Play espera a próxima volta. */
    private boolean conviteDeContaNaTela;

    /** Produtos a partir dos quais vale avisar que nada está salvo fora daqui. */
    private static final int CLOUD_BANNER_MIN_PRODUTOS = 5;
    private static final String CLOUD_BANNER_PREFS = "cloud_banner";
    private static final String CLOUD_BANNER_FECHADO_EM = "fechado_em";
    /** Quantas vezes o aviso foi fechado: a régua de silêncio cresce com ela (CloudBannerSchedule). */
    private static final String CLOUD_BANNER_FECHAMENTOS = "fechamentos";
    /** O convite do primeiro produto é uma vez por aparelho, nunca uma régua. */
    private static final String CLOUD_BANNER_CONVITE_FEITO = "convite_primeiro_produto";
    /** O evento de exibição sai uma vez por processo, não a cada volta à tela. */
    private static boolean cloudBannerViewTracked;

    /**
     * Aviso de que o estoque está só neste aparelho.
     *
     * Quem usa o app sem conta não vê a nuvem em lugar nenhum: o ícone da
     * barra some e a oferta de criar conta só existe dentro do menu. Como
     * 9 em cada 10 instalações nunca viram conta, o aviso aparece na própria
     * lista, mas só depois de a pessoa ter um estoque de verdade
     * ({@link #CLOUD_BANNER_MIN_PRODUTOS} produtos) — antes disso não há o
     * que perder e o aviso seria só barulho. Fechável; volta em 3, 7, 15 e
     * depois a cada 30 dias, conforme a pessoa vai fechando
     * ({@link CloudBannerSchedule}).
     */
    private void updateCloudBanner(Avisos avisos) {
        View banner = findViewById(R.id.cloudBanner);
        conviteDeContaNaTela = false;
        boolean cadastrouAgora = acabouDeCadastrar;
        acabouDeCadastrar = false;
        if (banner == null) {
            return;
        }
        if (br.com.gameloop.estoquesimples.sync.SessionManager.get(this).isSignedIn()) {
            banner.setVisibility(View.GONE);
            return;
        }
        TextView ctaTexto = findViewById(R.id.cloudBannerCta);
        if (avisos.avisoDeLogin != SyncBootstrap.NOTICE_NONE) {
            mostrarSessaoEncerrada(banner, ctaTexto, avisos.avisoDeLogin == SyncBootstrap.NOTICE_PENDING);
            return;
        }
        if (ctaTexto != null) {
            ctaTexto.setText("Salvar na nuvem");
        }
        android.content.SharedPreferences prefs =
                getSharedPreferences(CLOUD_BANNER_PREFS, MODE_PRIVATE);
        long fechadoEm = prefs.getLong(CLOUD_BANNER_FECHADO_EM, 0L);
        int fechamentos = prefs.getInt(CLOUD_BANNER_FECHAMENTOS, 0);
        if (!CloudBannerSchedule.podeMostrar(System.currentTimeMillis(), fechadoEm, fechamentos)) {
            banner.setVisibility(View.GONE);
            return;
        }
        int produtos = avisos.produtos;

        /*
         * Convite no primeiro produto: a pessoa acabou de criar algo que não
         * quer perder, e é aí que a conta significa alguma coisa. Experimento
         * em parte da base, uma vez por aparelho, desligável pelo servidor
         * (ver AccountPrompt).
         */
        boolean convite = AccountPrompt.deveConvidar(
                // Quem usou o cadastro rápido volta com vários de uma vez, e
                // continua sendo a primeira vez que cadastra.
                produtos - (adicionadosAgora - 1),
                cadastrouAgora,
                false,
                prefs.getBoolean(CLOUD_BANNER_CONVITE_FEITO, false),
                new br.com.gameloop.estoquesimples.sync.RemoteConfig(this).accountPromptEnabled(),
                AccountPrompt.noExperimento(
                        br.com.gameloop.estoquesimples.sync.SessionManager.get(this).deviceId(),
                        new br.com.gameloop.estoquesimples.sync.RemoteConfig(this).accountPromptPercent()));

        if (!convite && produtos < CLOUD_BANNER_MIN_PRODUTOS) {
            banner.setVisibility(View.GONE);
            return;
        }

        String superficie = convite ? "primeiro_produto" : "lista";
        TextView texto = findViewById(R.id.cloudBannerText);
        if (texto != null) {
            texto.setText(convite
                    ? "Seu estoque está só neste aparelho"
                    : "Seus " + produtos + " produtos estão só neste aparelho");
        }
        TextView subtitulo = findViewById(R.id.cloudBannerSubtitle);
        if (subtitulo != null) {
            subtitulo.setText(convite
                    ? "Se o celular quebrar ou for roubado, ele não vai junto. Com uma conta grátis, ele volta."
                    : "Se o celular quebrar ou sumir, o estoque vai junto. Com uma conta grátis, tudo fica salvo na nuvem.");
        }
        banner.setVisibility(View.VISIBLE);
        if (convite) {
            conviteDeContaNaTela = true;
            prefs.edit().putBoolean(CLOUD_BANNER_CONVITE_FEITO, true).apply();
        }
        View.OnClickListener abrirConta = v -> {
            Analytics.track(this, "signup.prompt_clicked", Analytics.props("surface", superficie));
            startActivity(AccountActivity.criarConta(this, superficie));
        };
        banner.setOnClickListener(abrirConta);
        View cta = findViewById(R.id.cloudBannerCta);
        if (cta != null) {
            cta.setOnClickListener(abrirConta);
        }
        View fechar = findViewById(R.id.cloudBannerClose);
        if (fechar != null) {
            fechar.setOnClickListener(v -> {
                // Quem fechou numa versão antiga não tem contagem: esse
                // fechamento conta como o segundo.
                int total = Math.max(prefs.getInt(CLOUD_BANNER_FECHAMENTOS, 0),
                        prefs.getLong(CLOUD_BANNER_FECHADO_EM, 0L) > 0 ? 1 : 0) + 1;
                prefs.edit()
                        .putLong(CLOUD_BANNER_FECHADO_EM, System.currentTimeMillis())
                        .putInt(CLOUD_BANNER_FECHAMENTOS, total)
                        .apply();
                banner.setVisibility(View.GONE);
                Analytics.track(this, "signup.prompt_dismissed",
                        Analytics.props("surface", superficie, "dismissals", total));
            });
        }
        // O convite do primeiro produto sai uma vez por aparelho, então tem
        // evento próprio sempre; o aviso da lista, uma vez por processo.
        if (convite || !cloudBannerViewTracked) {
            cloudBannerViewTracked = true;
            Analytics.track(this, "signup.prompt_viewed",
                    Analytics.props("surface", superficie, "products", produtos));
        }
    }

    /**
     * A sessão terminou sem a pessoa sair (refresh recusado, sessão vencida).
     *
     * O app continua anotando na fila o que se lança, mas nada sobe até ela
     * entrar de novo; o aviso de "crie uma conta" seria falso para quem já tem.
     * Fechar esconde só até a próxima volta à tela: é pendência real.
     */
    private void mostrarSessaoEncerrada(View banner, TextView cta, boolean saiuPeloMenu) {
        TextView texto = findViewById(R.id.cloudBannerText);
        if (texto != null) {
            texto.setText(saiuPeloMenu ? "Há lançamentos esperando a nuvem" : "Sua sessão terminou");
        }
        TextView subtitulo = findViewById(R.id.cloudBannerSubtitle);
        if (subtitulo != null) {
            subtitulo.setText(saiuPeloMenu
                    ? "Eles estão guardados neste aparelho e sobem quando você entrar na sua conta."
                    : "Entre de novo na sua conta para enviar à nuvem o que você lançou neste aparelho.");
        }
        if (cta != null) {
            cta.setText(saiuPeloMenu ? "Entrar" : "Entrar de novo");
        }
        View.OnClickListener entrar = v -> {
            Analytics.track(this, "sync.reauth_prompt_clicked", Analytics.props("surface", "lista"));
            startActivity(new Intent(this, AccountActivity.class));
        };
        banner.setOnClickListener(entrar);
        if (cta != null) {
            cta.setOnClickListener(entrar);
        }
        View fechar = findViewById(R.id.cloudBannerClose);
        if (fechar != null) {
            fechar.setOnClickListener(v -> banner.setVisibility(View.GONE));
        }
        if (banner.getVisibility() != View.VISIBLE) {
            Analytics.track(this, "sync.reauth_prompt_viewed", Analytics.props("surface", "lista"));
        }
        banner.setVisibility(View.VISIBLE);
    }

    /** O aviso de versão nova já foi medido neste processo. */
    private static boolean updateBannerViewTracked;

    /**
     * Aviso de que saiu versão nova na Play Store.
     *
     * Até aqui o app só sabia <b>bloquear</b> versões proibidas: quem estava
     * numa versão velha, mas permitida, abria o app e nunca ficava sabendo
     * que havia novidade — foi exatamente o que aconteceu no lançamento da
     * 40. Este aviso é o meio-termo: aparece, explica, deixa atualizar num
     * toque e some quando a pessoa fecha, voltando só no próximo lançamento.
     *
     * Quem decide se há versão nova é o servidor ({@code latestVersionCode}
     * em {@code /v1/config}): a loja não conta para o app, e inventar a
     * comparação aqui faria o aviso aparecer antes de a versão estar no ar.
     */
    private void updateUpdateBanner() {
        View banner = findViewById(R.id.updateBanner);
        if (banner == null) {
            return;
        }
        br.com.gameloop.estoquesimples.sync.RemoteConfig config =
                new br.com.gameloop.estoquesimples.sync.RemoteConfig(this);
        if (!config.hasNewerVersion() || config.updateNoticeDismissed()) {
            banner.setVisibility(View.GONE);
            return;
        }

        TextView texto = findViewById(R.id.updateBannerText);
        if (texto != null) {
            texto.setText("Toque para ver o que mudou na versão " + config.latestVersionCode() + ".");
        }
        banner.setVisibility(View.VISIBLE);

        // O corpo do aviso leva às novidades, não à loja: ir direto para a
        // Play pede uma decisão antes de dizer o que a pessoa ganha.
        banner.setOnClickListener(v -> {
            Analytics.track(this, "update.notice_clicked", Analytics.props("target", "whatsnew"));
            WhatsNewActivity.open(this, "aviso");
        });

        View atualizar = findViewById(R.id.updateBannerAction);
        if (atualizar != null) {
            atualizar.setOnClickListener(v -> {
                Analytics.track(this, "update.notice_clicked", Analytics.props("target", "loja"));
                abrirLoja(config.updateUrl());
            });
        }

        View fechar = findViewById(R.id.updateBannerClose);
        if (fechar != null) {
            fechar.setOnClickListener(v -> {
                config.dismissUpdateNotice();
                banner.setVisibility(View.GONE);
                Analytics.track(this, "update.notice_dismissed",
                        Analytics.props("latest", config.latestVersionCode()));
            });
        }

        if (!updateBannerViewTracked) {
            updateBannerViewTracked = true;
            Analytics.track(this, "update.notice_viewed", Analytics.props(
                    "installed", BuildConfig.VERSION_CODE,
                    "latest", config.latestVersionCode()));
        }
    }

    /** Abre a página do app na loja; sem loja instalada, o navegador resolve. */
    private void abrirLoja(String url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url)));
        } catch (Exception e) {
            Toast.makeText(this, "Não foi possível abrir a loja.", Toast.LENGTH_SHORT).show();
        }
    }

    /** O mesmo, para as telas que não têm a lista à mão. */
    static int produtosAtivos(Context context) {
        return contarProdutosAtivos(LocalDb.open(context));
    }

    /** Conta os produtos que a lista mostra (os não apagados). */
    private static int contarProdutosAtivos(SQLiteDatabase db) {
        Cursor cursor = null;
        try {
            // Sem DB_LOCK: é só leitura, e esperar uma gravação longa travava a tela.
            cursor = db.rawQuery(
                    "SELECT COUNT(*) FROM Estoque WHERE " + LocalDb.ACTIVE_PRODUCTS, null);
            return cursor != null && cursor.moveToFirst() ? cursor.getInt(0) : 0;
        } catch (Exception e) {
            Log.w("MainActivity", "contagem de produtos falhou: " + e.getClass().getSimpleName());
            return 0;
        } finally {
            if (cursor != null) {
                cursor.close();
            }
        }
    }

    private void updateConflictsBanner(Avisos avisos) {
        View banner = findViewById(R.id.conflictsBanner);
        if (banner == null) {
            return;
        }
        long pendentes = avisos.conflitos;
        if (pendentes <= 0) {
            banner.setVisibility(View.GONE);
            return;
        }
        TextView texto = findViewById(R.id.conflictsBannerText);
        if (texto != null) {
            texto.setText(pendentes == 1
                    ? "1 conflito de sincronização precisa da sua decisão"
                    : pendentes + " conflitos de sincronização precisam da sua decisão");
        }
        banner.setVisibility(View.VISIBLE);
        banner.setOnClickListener(v -> startActivity(new Intent(this, ConflictsActivity.class)));
    }


    @Override
    protected void onDestroy() {
        EM_MASSA.largar(this);
        super.onDestroy();
        if (instance == this) {
            instance = null;
        }
    }

    /**
     * Marca que a listagem precisa ser recarregada ao voltar para a Main.
     * Preferível a chamar {@link #updateList()} com a Activity pausada.
     */
    /**
     * Recarrega a lista depois de uma importação ou restauração.
     *
     * Antes a tela de importação chamava {@link #prepareList()}, que troca as
     * listas por listas vazias e só recarrega no próximo onResume. Quem
     * voltava para a Início enquanto a importação rodava via "Nenhum produto
     * cadastrado" até sair e entrar de novo no app.
     */
    public void refreshAfterImport() {
        markListDirty(true);
        if (getLifecycle().getCurrentState().isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) {
            pendingListRefresh = false;
            if (searchView != null && pendingClearSearch) {
                searchView.setQuery("", false);
            }
            pendingClearSearch = false;
            updateList();
        }
    }

    public void markListDirty(boolean clearSearch) {
        pendingListRefresh = true;
        if (clearSearch) {
            pendingClearSearch = true;
        }
    }

    private long lastBackPress;

    /** Produto a mostrar (rolado e expandido) na próxima atualização da lista. */
    private String pendingShowName;

    /**
     * Depois de salvar um produto a lista voltava numa posição qualquer e o
     * produto salvo não aparecia — "cadê o que acabei de cadastrar?". Agora
     * a lista rola até ele e o mostra expandido.
     */
    public void showProductAfterSave(String name, boolean isNew) {
        pendingShowName = name;
        pendingListRefresh = true;
        if (isNew) {
            acabouDeCadastrar = true;
            // Produto novo pode não bater com a busca nem estar com estoque baixo.
            pendingClearSearch = true;
            lowStockOnly = false;
        }
    }

    private void revealPendingProduct() {
        if (pendingShowName == null || listView == null || listAdapter == null) {
            return;
        }
        final String name = pendingShowName;
        pendingShowName = null;
        int index = filteredNames.indexOf(name);
        if (index < 0) {
            return;
        }
        listAdapter.expand(name);
        final int position = index;
        listView.post(() -> listView.setSelectionFromTop(position, 0));
    }

    /**
     * Tira o foco (e o teclado) da busca e devolve o foco à raiz. Chamado ao
     * fechar os diálogos de Entrada/Saída e ao limpar a busca pelo "X".
     */
    public void releaseSearchFocus() {
        View root = findViewById(R.id.mainRoot);
        Runnable release = () -> {
            if (searchView != null) {
                searchView.clearFocus();
            }
            if (root != null) {
                root.requestFocus();
            }
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) {
                imm.hideSoftInputFromWindow(getWindow().getDecorView().getWindowToken(), 0);
            }
        };
        release.run();
        if (root != null) {
            // De novo depois que a janela recuperar o foco: é aí que o sistema
            // tentava reapontar o teclado para a busca.
            root.post(release);
        }
    }

    /** Filtro "Estoque baixo" da tela inicial. */
    private boolean lowStockOnly = false;

    /**
     * Produtos que continuam à vista mesmo sem casar com o filtro, porque a
     * pessoa acabou de agir neles (limpo ao trocar filtro ou busca).
     */
    private final java.util.Set<String> stickyNames = new java.util.HashSet<>();

    /** Mostra um produto específico: limpa filtro, busca pelo nome e o expande. */
    public void searchFor(String name) {
        lowStockOnly = false;
        pendingShowName = name;
        pendingListRefresh = true;
        if (searchView != null) {
            searchView.setQuery(name, false);
        }
    }

    public void keepVisible(String name) {
        if (lowStockOnly && name != null) {
            stickyNames.add(name);
        }
    }

    private static boolean isLowStock(String amountStr, String minStockStr) {
        double amount = CurrencyHelper.parseCurrency(amountStr, 0);
        if (amount <= 0) {
            // Saldo zero é "sem estoque" mesmo sem mínimo cadastrado.
            return true;
        }
        if (minStockStr == null || minStockStr.isEmpty() || minStockStr.equals("null")) {
            return false;
        }
        double min = CurrencyHelper.parseCurrency(minStockStr, 0);
        return min > 0 && amount <= min;
    }

    /** {todos, estoque baixo} que casam com a busca, numa passada só. */
    private int[] countMatching() {
        String q = fold(searchView != null ? searchView.getQuery().toString() : "");
        int all = 0;
        int low = 0;
        for (int i = 0; i < names.size(); i++) {
            if (!matchesQuery(i, q)) continue;
            all++;
            if (isLowStockAt(i)) low++;
        }
        return new int[]{all, low};
    }

    /**
     * Chips "Todos" / "Estoque baixo (n)" acima da lista. Os relatórios já
     * sabiam quantos produtos estavam abaixo do mínimo, mas a Início — onde o
     * dono do negócio passa o dia — não dava nenhum atalho para chegar neles.
     */
    private void updateFilterChips() {
        View filterBar = findViewById(R.id.filterBar);
        TextView chipAll = findViewById(R.id.chipAll);
        TextView chipLow = findViewById(R.id.chipLowStock);
        if (filterBar == null || chipAll == null || chipLow == null) {
            return;
        }
        // Contagens relativas ao que está sendo buscado.
        int[] counts = countMatching();
        int all = counts[0];
        int low = counts[1];
        // A barra fica fixa enquanto houver produtos: sumir e voltar
        // conforme a busca parecia um defeito.
        if (!carregou) {
            // Lista ainda não lida: o filtro guardado não pode se perder aqui.
            return;
        }
        if (names.isEmpty()) {
            filterBar.setVisibility(View.GONE);
            lowStockOnly = false;
            return;
        }
        filterBar.setVisibility(View.VISIBLE);
        chipAll.setText((searchView != null && searchView.getQuery().length() > 0 ? "Busca: " : "Todos (") 
                + (searchView != null && searchView.getQuery().length() > 0 ? all + " " + (all == 1 ? "resultado" : "resultados") : all + ")"));
        chipLow.setText("Estoque baixo (" + low + ")");
        chipAll.setSelected(!lowStockOnly);
        chipLow.setSelected(lowStockOnly);
    }

    /**
     * Uma busca conta uma vez, meio segundo depois da última tecla, com o
     * tamanho do resultado; por tecla inflaria o número sem dizer nada.
     */
    private void trackSearchDebounced(String query) {
        if (pendingSearchEvent != null) {
            analyticsHandler.removeCallbacks(pendingSearchEvent);
            pendingSearchEvent = null;
        }
        final String termo = query == null ? "" : query.trim();
        if (termo.length() < 2) {
            return;
        }
        pendingSearchEvent = () -> {
            pendingSearchEvent = null;
            int resultados = listAdapter != null ? listAdapter.getCount() : 0;
            Analytics.track(this, "search.performed",
                    Analytics.props("results", resultados, "length", termo.length()));
        };
        analyticsHandler.postDelayed(pendingSearchEvent, 500);
    }

    private void setLowStockOnly(boolean enabled) {
        if (lowStockOnly == enabled) {
            return;
        }
        lowStockOnly = enabled;
        if (enabled) {
            Analytics.track(this, "low_stock.filter_used");
        }
        stickyNames.clear();
        updateFilterChips();
        filterList(searchView != null ? searchView.getQuery().toString() : "");
    }

    public void updateList() {
        if (isFinishing()) {
            return;
        }
        if (Looper.myLooper() != Looper.getMainLooper()) {
            runOnUiThread(this::updateList);
            return;
        }
        if (listView == null) {
            return;
        }

        final Context app = getApplicationContext();
        cargaDaLista.pedir(() -> lerLista(app), this::publicar);
    }

    private Carga cargaDaLista;
    /** A lista já foi lida ao menos uma vez nesta tela. */
    private boolean carregou;
    /** Filtro, cartões abertos e rolagem de antes de girar, até a lista chegar. */
    private Bundle estadoGuardado;

    /** Uma leitura do banco pronta para ir à tela. */
    private static final class Lista {
        final ArrayList<String> names = new ArrayList<>();
        final ArrayList<String> descriptions = new ArrayList<>();
        final ArrayList<String> amounts = new ArrayList<>();
        final ArrayList<String> values = new ArrayList<>();
        final ArrayList<String> photos = new ArrayList<>();
        final ArrayList<String> categories = new ArrayList<>();
        final ArrayList<String> skus = new ArrayList<>();
        final ArrayList<String> barcodes = new ArrayList<>();
        final ArrayList<String> suppliers = new ArrayList<>();
        final ArrayList<String> locations = new ArrayList<>();
        final ArrayList<String> minStocks = new ArrayList<>();
        final ArrayList<String> units = new ArrayList<>();
        final ArrayList<String> searchKeys = new ArrayList<>();
        final ArrayList<Boolean> lowStockFlags = new ArrayList<>();
    }

    /**
     * Lê, ordena e indexa fora da thread da tela. Sem DB_LOCK: no modo WAL a
     * leitura enxerga o último estado gravado e não precisa esperar ninguém.
     */
    private static Lista lerLista(Context app) {
        Lista l = new Lista();
        try (Cursor c = banco(app).rawQuery(
                "SELECT name, description, amount, value, photo, category, sku, barcode, supplier, location, min_stock, unit "
                        + "FROM Estoque WHERE " + LocalDb.ACTIVE_PRODUCTS, null)) {
            while (c.moveToNext()) {
                l.names.add(c.getString(0));
                l.descriptions.add(c.getString(1));
                l.amounts.add(c.getString(2));
                l.values.add(c.getString(3));
                l.photos.add(c.getString(4));
                l.categories.add(c.getString(5));
                l.skus.add(c.getString(6));
                l.barcodes.add(c.getString(7));
                l.suppliers.add(c.getString(8));
                l.locations.add(c.getString(9));
                l.minStocks.add(c.getString(10));
                l.units.add(c.getString(11));
            }
        }
        // Ordem alfabética com regras do português (acentos e cedilha no lugar
        // certo): COLLATE NOCASE do SQLite só entende ASCII e jogava "Açúcar"
        // depois de "Amaciante".
        sortByName(l.names, l.descriptions, l.amounts, l.values, l.photos, l.categories,
                l.skus, l.barcodes, l.suppliers, l.locations, l.minStocks, l.units);
        indexar(l);
        return l;
    }

    private void publicar(Lista l) {
        names = l.names;
        descriptions = l.descriptions;
        amounts = l.amounts;
        values = l.values;
        photos = l.photos;
        categories = l.categories;
        skus = l.skus;
        barcodes = l.barcodes;
        suppliers = l.suppliers;
        locations = l.locations;
        minStocks = l.minStocks;
        units = l.units;
        searchKeys = l.searchKeys;
        lowStockFlags = l.lowStockFlags;
        carregou = true;

        Bundle antes = estadoGuardado;
        estadoGuardado = null;
        if (antes != null) {
            lowStockOnly = lowStockOnly || antes.getBoolean(ESTADO_FILTRO, false);
            java.util.List<String> fixos = antes.getStringArrayList(ESTADO_FIXOS);
            if (fixos != null) stickyNames.addAll(fixos);
            listAdapter.setExpandedNames(antes.getStringArrayList(ESTADO_ABERTOS));
        }
        listAdapter.refreshSettings();
        filterList(searchView != null ? searchView.getQuery().toString() : "");
        android.os.Parcelable rolagem = antes == null ? null
                : androidx.core.os.BundleCompat.getParcelable(antes, ESTADO_ROLAGEM, android.os.Parcelable.class);
        if (rolagem != null) {
            listView.onRestoreInstanceState(rolagem);
        }
        revealPendingProduct();
        talvezConvidar();
    }

    private static final String ESTADO_FILTRO = "inicio_estoque_baixo";
    private static final String ESTADO_FIXOS = "inicio_fixos";
    private static final String ESTADO_ABERTOS = "inicio_abertos";
    private static final String ESTADO_ROLAGEM = "inicio_rolagem";

    @Override
    protected void onSaveInstanceState(@NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        if (listAdapter == null) {
            return;
        }
        if (!carregou) {
            // Girou de novo antes de a lista chegar: passa adiante o que havia.
            if (estadoGuardado != null) {
                outState.putBoolean(ESTADO_FILTRO, estadoGuardado.getBoolean(ESTADO_FILTRO, false));
                outState.putStringArrayList(ESTADO_FIXOS, estadoGuardado.getStringArrayList(ESTADO_FIXOS));
                outState.putStringArrayList(ESTADO_ABERTOS, estadoGuardado.getStringArrayList(ESTADO_ABERTOS));
                outState.putParcelable(ESTADO_ROLAGEM, androidx.core.os.BundleCompat.getParcelable(
                        estadoGuardado, ESTADO_ROLAGEM, android.os.Parcelable.class));
            }
            return;
        }
        outState.putBoolean(ESTADO_FILTRO, lowStockOnly);
        outState.putStringArrayList(ESTADO_FIXOS, new ArrayList<>(stickyNames));
        outState.putStringArrayList(ESTADO_ABERTOS, listAdapter.getExpandedNames());
        outState.putParcelable(ESTADO_ROLAGEM, listView.onSaveInstanceState());
    }

    /**
     * Atualiza o adapter sem trocá-lo. Recriar o adapter a cada movimentação
     * (setAdapter) fazia a ListView perder o foco para o campo de busca, que
     * abria o teclado sozinho depois de cada Entrada/Saída, e jogava fora o
     * estado expandido dos cards. As listas filtradas são as mesmas
     * instâncias que o adapter recebeu no prepareList().
     */
    private void refreshAdapterInPlace() {
        if (listAdapter == null) {
            listAdapter = new CustomListView(this, filteredNames, filteredAmounts, filteredValues, filteredPhotos, filteredCategories, filteredSkus, filteredLocations, filteredMinStocks, filteredUnits, filteredSuppliers, filteredBarcodes, filteredDescriptions);
            listView.setAdapter(listAdapter);
            return;
        }
        listAdapter.notifyDataSetChanged();
    }

    /**
     * O estado vazio tem duas situações bem diferentes: nenhum produto
     * cadastrado (onboarding) e busca sem resultado. Mostrar "Cadastre seu
     * primeiro produto" para quem tem 40 produtos e digitou errado fazia
     * parecer que o cadastro tinha sumido.
     */
    private void applyEmptyState(String query) {
        TextView title = findViewById(R.id.emptyTitle);
        TextView message = findViewById(R.id.emptyMessage);
        View actionAdd = findViewById(R.id.emptyActionAdd);
        View actionImport = findViewById(R.id.emptyActionImport);
        View actionClear = findViewById(R.id.emptyActionClear);
        if (title == null || message == null) {
            return;
        }
        boolean searching = query != null && !query.trim().isEmpty();
        int hiddenByChip = lowStockOnly ? countMatching()[0] : 0;
        TextView clearLabel = findViewById(R.id.emptyActionClearLabel);
        if (lowStockOnly && hiddenByChip > 0) {
            // O chip "Estoque baixo" escondeu o que a busca achou: dizer isso,
            // em vez de "nada corresponde" com o chip mostrando "Todos (1)".
            title.setText("Nenhum com estoque baixo");
            message.setText(hiddenByChip == 1
                    ? "1 produto corresponde à busca, mas não está com estoque baixo."
                    : hiddenByChip + " produtos correspondem à busca, mas nenhum está com estoque baixo.");
            if (clearLabel != null) clearLabel.setText("Ver todos");
            searching = true;
        } else if (lowStockOnly && !searching) {
            title.setText("Nenhum produto com estoque baixo");
            message.setText("Tudo acima do mínimo por aqui.");
            if (clearLabel != null) clearLabel.setText("Ver todos");
            searching = true;
        } else if (searching) {
            title.setText("Nenhum produto encontrado");
            message.setText("Nada corresponde a \u201c" + query.trim() + "\u201d. Tente outra palavra, "
                    + "ou busque por SKU, código de barras ou categoria.");
            if (clearLabel != null) clearLabel.setText("Limpar busca");
        } else {
            title.setText("Nenhum produto cadastrado");
            message.setText("Cadastre seu primeiro produto para começar a controlar o "
                    + "estoque. Se a lista já está numa planilha, traga tudo de uma vez.");
        }
        if (actionAdd != null) actionAdd.setVisibility(searching ? View.GONE : View.VISIBLE);
        if (actionImport != null) actionImport.setVisibility(searching ? View.GONE : View.VISIBLE);
        if (actionClear != null) actionClear.setVisibility(searching ? View.VISIBLE : View.GONE);
    }

    public void filterList(String query) {
        if (listView == null) {
            return;
        }
        
        clearFilteredArrays();
        
        if ((query == null || query.trim().isEmpty()) && !lowStockOnly) {
            // Se a busca está vazia, mostrar todos os itens
            copyToFilteredLists();
        } else {
            // Filtrar itens baseado na busca e no chip de estoque baixo
            String searchQuery = fold(query);
            
            for (int i = 0; i < names.size(); i++) {
                if (lowStockOnly && !isLowStockAt(i)
                        && !stickyNames.contains(names.get(i))) {
                    continue;
                }
                if (matchesQuery(i, searchQuery)) {
                    
                    filteredNames.add(names.get(i));
                    filteredDescriptions.add(descriptions.get(i));
                    filteredAmounts.add(amounts.get(i));
                    filteredValues.add(values.get(i));
                    filteredPhotos.add(photos.get(i));
                    filteredCategories.add(categories.get(i));
                    filteredSkus.add(skus.get(i));
                    filteredBarcodes.add(barcodes.get(i));
                    filteredSuppliers.add(suppliers.get(i));
                    filteredLocations.add(locations.get(i));
                    filteredMinStocks.add(minStocks.get(i));
                    filteredUnits.add(units.get(i));
                }
            }
        }
        
        refreshAdapterInPlace();
        applyEmptyState(query);
        updateFilterChips();
    }

    /**
     * Texto sem acento e em minúsculas para comparar: "oleo" precisa achar
     * "Óleo de Soja" — metade de uma mercearia tem acento e o teclado do
     * celular muitas vezes não os digita.
     */
    static String fold(String text) {
        if (text == null) return "";
        String trimmed = text.trim();
        // Texto só com ASCII (código de barras, SKU, a maioria das buscas)
        // não tem acento a remover: pula a normalização.
        boolean ascii = true;
        for (int i = 0; i < trimmed.length(); i++) {
            if (trimmed.charAt(i) > 0x7F) {
                ascii = false;
                break;
            }
        }
        if (ascii) return trimmed.toLowerCase(java.util.Locale.ROOT);
        String base = java.text.Normalizer.normalize(trimmed, java.text.Normalizer.Form.NFD);
        // Padrão compilado uma vez: o replaceAll compilava a expressão a cada
        // chamada, e a busca chamava isso milhares de vezes por tecla (ANR na
        // versão 29 em quem tem muitos produtos).
        return COMBINING_MARKS.matcher(base).replaceAll("").toLowerCase(java.util.Locale.ROOT);
    }

    private static final java.util.regex.Pattern COMBINING_MARKS =
            java.util.regex.Pattern.compile("\\p{M}+");

    /**
     * Texto de busca já dobrado de cada produto (nome, categoria, SKU, código
     * de barras, localização e descrição) e se está com estoque baixo,
     * calculados uma vez quando a lista carrega. Antes isso era refeito para
     * cada produto a cada tecla, três vezes (lista e os dois chips): com
     * alguns milhares de produtos a busca travava a tela (ANR na versão 29).
     */
    private ArrayList<String> searchKeys = new ArrayList<>();
    private ArrayList<Boolean> lowStockFlags = new ArrayList<>();

    private static void indexar(Lista l) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < l.names.size(); i++) {
            sb.setLength(0);
            // Separador de linha: a busca nunca contém, então um termo não
            // casa "atravessando" dois campos.
            sb.append(fold(l.names.get(i))).append('\n')
                    .append(fold(l.categories.get(i))).append('\n')
                    .append(fold(l.skus.get(i))).append('\n')
                    .append(fold(l.barcodes.get(i))).append('\n')
                    .append(fold(l.locations.get(i))).append('\n')
                    .append(fold(l.descriptions.get(i)));
            l.searchKeys.add(sb.toString());
            l.lowStockFlags.add(isLowStock(l.amounts.get(i), l.minStocks.get(i)));
        }
    }

    private boolean isLowStockAt(int i) {
        if (i < lowStockFlags.size() && lowStockFlags.size() == names.size()) {
            return lowStockFlags.get(i);
        }
        return isLowStock(amounts.get(i), minStocks.get(i));
    }

    private boolean matchesQuery(int i, String foldedQuery) {
        if (foldedQuery.isEmpty()) return true;
        if (i < searchKeys.size() && searchKeys.size() == names.size()) {
            return searchKeys.get(i).contains(foldedQuery);
        }
        return fold(names.get(i)).contains(foldedQuery)
                || fold(categories.get(i)).contains(foldedQuery)
                || fold(skus.get(i)).contains(foldedQuery)
                || fold(barcodes.get(i)).contains(foldedQuery)
                || fold(locations.get(i)).contains(foldedQuery)
                || fold(descriptions.get(i)).contains(foldedQuery);
    }

    public void copyToFilteredLists() {
        clearFilteredArrays();
        filteredNames.addAll(names);
        filteredDescriptions.addAll(descriptions);
        filteredAmounts.addAll(amounts);
        filteredValues.addAll(values);
        filteredPhotos.addAll(photos);
        filteredCategories.addAll(categories);
        filteredSkus.addAll(skus);
        filteredBarcodes.addAll(barcodes);
        filteredSuppliers.addAll(suppliers);
        filteredLocations.addAll(locations);
        filteredMinStocks.addAll(minStocks);
        filteredUnits.addAll(units);
    }

    public void clearFilteredArrays() {
        filteredNames.clear();
        filteredDescriptions.clear();
        filteredAmounts.clear();
        filteredValues.clear();
        filteredPhotos.clear();
        filteredCategories.clear();
        filteredSkus.clear();
        filteredBarcodes.clear();
        filteredSuppliers.clear();
        filteredLocations.clear();
        filteredMinStocks.clear();
        filteredUnits.clear();
    }

    @SafeVarargs
    private static void sortByName(ArrayList<String> names, ArrayList<String>... columns) {
        java.text.Collator collator = java.text.Collator.getInstance(new java.util.Locale("pt", "BR"));
        collator.setStrength(java.text.Collator.PRIMARY);
        // A chave é calculada uma vez por nome; comparar os textos refazia a
        // conta das regras do português a cada comparação.
        Integer[] order = new Integer[names.size()];
        java.text.CollationKey[] chaves = new java.text.CollationKey[order.length];
        for (int i = 0; i < order.length; i++) {
            order[i] = i;
            chaves[i] = collator.getCollationKey(names.get(i) == null ? "" : names.get(i));
        }
        java.util.Arrays.sort(order, (a, b) -> chaves[a].compareTo(chaves[b]));
        ArrayList<ArrayList<String>> all = new ArrayList<>();
        all.add(names);
        java.util.Collections.addAll(all, columns);
        for (ArrayList<String> col : all) {
            ArrayList<String> copy = new ArrayList<>(col);
            for (int i = 0; i < order.length; i++) col.set(i, copy.get(order[i]));
        }
    }

    public void deleteProduct(String productName) {

        final String finalProductName = productName;

        AlertDialog deleteDialog = new AlertDialog.Builder(this)
                .setTitle("Excluir produto?")
                .setMessage("\u201c" + productName + "\u201d sai da lista e dos relatórios atuais. "
                        + "As movimentações já registradas continuam no histórico.")
                .setIcon(R.drawable.ic_delete)
                .setPositiveButton("Excluir", new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int whichButton) {
                        try {
                            // Exclusão suave por identificador estável.
                            //
                            // Apagar a linha deixava o histórico órfão de forma
                            // definitiva, e apagar por nome removia junto todos
                            // os produtos homônimos. Marcando como excluído, o
                            // produto some das listas, os relatórios históricos
                            // continuam corretos e nada é perdido.
                            boolean rowsDeleted;
                            final String deletedUuid;
                            synchronized (DB_LOCK) {
                                ProductRepository products = new ProductRepository(banco(MainActivity.this));
                                deletedUuid = products.findUuidByName(finalProductName);
                                rowsDeleted = deletedUuid != null && products.softDelete(deletedUuid);
                            }

                            if (rowsDeleted) {
                                Analytics.track(MainActivity.this, "product.deleted");
                                updateList();
                                // Única ação destrutiva sem volta: como a exclusão é
                                // suave, restaurar é seguro e viaja pelo sync.
                                com.google.android.material.snackbar.Snackbar undo = Feedback.make(
                                        MainActivity.this, "Produto excluído.",
                                        com.google.android.material.snackbar.Snackbar.LENGTH_LONG);
                                if (undo != null) {
                                    undo.setDuration(CustomListView.UNDO_DURATION_MS);
                                    undo.setAction("Desfazer", v -> {
                                        boolean restored;
                                        synchronized (DB_LOCK) {
                                            restored = new ProductRepository(stock).restore(deletedUuid);
                                        }
                                        updateList();
                                        Feedback.show(MainActivity.this, restored
                                                ? "Produto restaurado." : "Não foi possível restaurar.");
                                    });
                                    undo.show();
                                }
                                
                                // Verificar e atualizar agendamento de notificações de estoque baixo
                                agendarAvisoDeEstoque();
                            } else {
                                Toast.makeText(MainActivity.this, "Este produto não está mais na lista.", Toast.LENGTH_SHORT).show();
                                Log.w("MainActivity", "No rows deleted for product: " + finalProductName);
                            }
                        } catch (Exception e) {
                            Toast.makeText(MainActivity.this, "Não foi possível excluir o produto. Tente de novo.", Toast.LENGTH_SHORT).show();
                            Log.e("MainActivity", "Error deleting product", e);
                        }
                    }})
                .setNegativeButton("Cancelar", null).create();
        deleteDialog.show();
        android.widget.Button excluir = deleteDialog.getButton(AlertDialog.BUTTON_POSITIVE);
        if (excluir != null) {
            // Mesma cor do "Excluir" do card: ação destrutiva não pode parecer igual ao Cancelar.
            excluir.setTextColor(ContextCompat.getColor(this, R.color.color_error));
        }

    }

    public boolean productAlreadyExists(String productName) {
        if (productName == null || productName.trim().isEmpty()) {
            return false;
        }

        try {
            return new ProductRepository(banco(this)).existsByName(productName);
        } catch (Exception e) {
            Log.e("MainActivity", "Error checking if product exists", e);
            return false;
        }
    }

    public void showAddActivity() {
        CadastroRapido.abrir(cargaDoNovo, this, carregou ? names.size() : -1, "novo",
                addProductLauncher::launch);

    }

    public void showEditActivity(String productName) {
        showEditActivity(productName, false);
    }

    public void showEditActivity(String productName, boolean fixQuantity) {

        Intent intent = new Intent(this, EditActivity.class);
        intent.putExtra("productName", productName);
        intent.putExtra("fixQuantity", fixQuantity);
        editProductLauncher.launch(intent);

    }

    public void showReportsActivity() {

        Intent intent = new Intent(this, ReportsActivity.class);
        startActivity(intent);
        overridePendingTransition(0, 0);

    }

    public void showImportActivity() {

        Intent intent = new Intent(this, ImportActivity.class);
        startActivity(intent);
        overridePendingTransition(0, 0);

    }

    public void showHistoryActivity() {
        Intent intent = new Intent(this, HistoryActivity.class);
        startActivity(intent);
        overridePendingTransition(0, 0);
    }

    public void showSettingsActivity() {
        Intent intent = new Intent(this, SettingsActivity.class);
        startActivity(intent);
    }

    public void showAnalyticsActivity() {
        Intent intent = new Intent(this, AnalyticsActivity.class);
        startActivity(intent);
    }

    public void showWelcomeMessage() {
        // Acolhedora e curta. O que foi cadastrado antes de entrar na conta é
        // mesclado na primeira sincronização (LocalMerge); "Já tenho conta"
        // leva direto ao login de quem já usa na web ou em outro celular.
        new com.google.android.material.dialog.MaterialAlertDialogBuilder(MainActivity.this)
                .setTitle("Boas-vindas ao Estoque Simples!")
                .setMessage("Cadastre e gerencie seus produtos, acompanhe os relatórios e convide "
                        + "sua equipe. O controle completo do seu estoque está aqui.\n\n"
                        + "Ficou com alguma dúvida? Acesse o suporte e fale com a gente. "
                        + "Respondemos o mais rápido possível!")
                .setPositiveButton("Vamos começar", (dialog, which) -> dialog.dismiss())
                .setNeutralButton("Já tenho conta", (dialog, which) ->
                        startActivity(new Intent(MainActivity.this, AccountActivity.class)))
                .show();
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        getMenuInflater().inflate(R.menu.options_menu, menu);
        // onResume chama invalidateOptionsMenu(): entrar ou sair da conta
        // mostra ou esconde o ícone na volta.
        SyncIndicator.bind(this, menu);
        AppMenu.prepare(this, menu);
        return true;
    }

    // -------------------------------------------------------------------------
    // Retorno da sincronização
    // -------------------------------------------------------------------------

    /** Última rodada terminada que esta tela já tratou (evita repetir o resumo). */
    private long syncHandledAt;
    private boolean retomando;

    private final br.com.gameloop.estoquesimples.sync.SyncStatus.Listener syncListener =
            this::onSyncChanged;

    private void onSyncChanged(br.com.gameloop.estoquesimples.sync.SyncStatus.Snapshot snapshot) {
        if (isFinishing() || isDestroyed()) {
            return;
        }
        if (snapshot.running) {
            // A rodada automática (após uma gravação, ao voltar ao app, a cada
            // 15 min) só gira o ícone da barra. A pílula fica para quando a
            // pessoa pediu: aí ela quer ver o resultado.
            if (snapshot.requestedByUser) {
                showSyncPill(true, null, false);
            }
            return;
        }
        if (snapshot.finishedAt == 0L || snapshot.finishedAt <= syncHandledAt) {
            hideSyncPill(false);
            return;
        }
        syncHandledAt = snapshot.finishedAt;
        // O que chegou da nuvem (produtos, fotos) aparece sem precisar sair da tela.
        if (!retomando && (snapshot.recebidas > 0 || snapshot.enviadas > 0)) {
            updateList();
            atualizarAvisos();
        }
        android.view.View pill = findViewById(R.id.syncPill);
        boolean pillVisivel = pill != null && pill.getVisibility() == android.view.View.VISIBLE;
        if (pillVisivel || snapshot.requestedByUser) {
            // Fecho da pílula: um check e uma palavra, e ela some sozinha.
            showSyncPill(false, snapshot.erro != null ? "Não deu para sincronizar"
                    : snapshot.recebidas > 0 ? (snapshot.recebidas == 1 ? "1 novidade recebida"
                    : snapshot.recebidas + " novidades recebidas") : "Tudo sincronizado", snapshot.erro != null);
            hideSyncPill(true);
        }
        // Detalhe só quando há algo a explicar: erro num pedido da pessoa ou o
        // aviso da primeira sincronização (o que aconteceu com o que havia aqui).
        if (snapshot.aviso != null || (snapshot.erro != null && snapshot.requestedByUser)) {
            Feedback.show(this, br.com.gameloop.estoquesimples.sync.SyncStatus.summary(snapshot));
        }
    }

    private final Runnable esconderPilula = () -> hideSyncPill(false);

    /** @param running girando ("Sincronizando…") ou fechando com {@code texto}. */
    private void showSyncPill(boolean running, String texto, boolean erro) {
        android.view.View pill = findViewById(R.id.syncPill);
        if (pill == null) {
            return;
        }
        pill.removeCallbacks(esconderPilula);
        findViewById(R.id.syncPillSpinner).setVisibility(running ? android.view.View.VISIBLE : android.view.View.GONE);
        android.widget.ImageView done = findViewById(R.id.syncPillDone);
        done.setVisibility(running ? android.view.View.GONE : android.view.View.VISIBLE);
        done.setImageResource(erro ? R.drawable.ic_warning_small : R.drawable.ic_check);
        done.setColorFilter(androidx.core.content.ContextCompat.getColor(this,
                erro ? R.color.color_warning : R.color.color_success));
        ((android.widget.TextView) findViewById(R.id.syncPillText))
                .setText(running ? "Sincronizando com a nuvem…" : texto);
        if (pill.getVisibility() != android.view.View.VISIBLE) {
            pill.setAlpha(0f);
            pill.setTranslationY(-12f * getResources().getDisplayMetrics().density);
            pill.setVisibility(android.view.View.VISIBLE);
            pill.animate().alpha(1f).translationY(0f).setDuration(220).start();
        }
    }

    /** @param depois espera um instante (para ler o fecho) antes de sumir. */
    private void hideSyncPill(boolean depois) {
        android.view.View pill = findViewById(R.id.syncPill);
        if (pill == null || pill.getVisibility() != android.view.View.VISIBLE) {
            return;
        }
        pill.removeCallbacks(esconderPilula);
        if (depois) {
            pill.postDelayed(esconderPilula, 1800);
            return;
        }
        pill.animate().alpha(0f).translationY(-12f * getResources().getDisplayMetrics().density)
                .setDuration(200)
                .withEndAction(() -> pill.setVisibility(android.view.View.GONE))
                .start();
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        int itemId = item.getItemId();
        
        if (itemId == R.id.menu_bulk_edit) {
            showBulkEditDialog();
            return true;
        } else if (itemId == R.id.menu_switch_workspace) {
            startActivity(new Intent(this, AccountActivity.class)
                    .putExtra(AccountActivity.EXTRA_SWITCH_WORKSPACE, true));
            return true;
        } else if (itemId == R.id.menu_analytics) {
            showAnalyticsActivity();
            return true;
        } else if (itemId == R.id.menu_about) {
            showAboutActivity();
            return true;
        } else if (itemId == R.id.menu_account) {
            startActivity(new Intent(this, AccountActivity.class));
            return true;
        } else if (itemId == R.id.menu_subscription) {
            SubscriptionActivity.open(this, "menu");
            return true;
        } else if (itemId == R.id.menu_settings) {
            showSettingsActivity();
            return true;
        } else if (itemId == R.id.menu_blog) {
            br.com.gameloop.estoquesimples.blog.BlogActivity.open(this);
            return true;
        } else if (itemId == R.id.menu_support) {
            // Mesmo destino do AppMenu: a ajuda primeiro, o suporte a um toque.
            HelpActivity.open(this);
            return true;
        }
        // O que esta tela não trata vai para o AppMenu, como nas demais. Sem
        // esta linha, todo item do menu que só existe lá morria em silêncio
        // aqui na tela inicial — era o caso de "Lista de reposição" e, agora,
        // de "Conferência de estoque": o menu fechava e nada acontecia.
        return AppMenu.handle(this, item) || super.onOptionsItemSelected(item);
    }

    public void showAboutActivity() {
        Intent intent = new Intent(this, AboutActivity.class);
        startActivity(intent);
    }

    @Override
    protected void onStart() {
        super.onStart();
    }
    
    /**
     * Consulta a Play Store por uma compra única antiga, sem oferecer venda.
     */
    private void startLegacyProRecognition() {
        if (premiumManager != null && premiumManager.isPro()) {
            return;
        }
        LegacyProBilling.runQuery(this, false, (result, message) -> { });
    }
    
    /**
     * Mostra dialog para edição em massa (FREE FEATURE)
     */
    private void showBulkEditDialog() {
        if (names.isEmpty()) {
            Toast.makeText(this, "Nenhum produto cadastrado para editar.", Toast.LENGTH_SHORT).show();
            return;
        }
        
        // Com dezenas de produtos, marcar 15 itens numa lista de checkboxes sem
        // busca era penoso: filtro por nome/categoria e "marcar todos os visíveis".
        final java.util.Set<String> selected = new java.util.LinkedHashSet<>();
        final java.util.List<String> visible = new ArrayList<>(names);

        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (getResources().getDisplayMetrics().density * 16);
        container.setPadding(pad, pad / 2, pad, 0);
        com.google.android.material.textfield.TextInputLayout filterLayout =
                FormValidation.addField(container, "Filtrar por nome ou categoria", android.text.InputType.TYPE_CLASS_TEXT);
        final TextView selectAll = new TextView(this);
        selectAll.setText("Marcar todos os visíveis");
        selectAll.setTextColor(BrandStore.color(this, R.color.color_accent));
        selectAll.setTypeface(null, android.graphics.Typeface.BOLD);
        selectAll.setPadding(0, pad / 2, 0, pad / 2);
        selectAll.setMinHeight((int) (getResources().getDisplayMetrics().density * 48));
        selectAll.setGravity(android.view.Gravity.CENTER_VERTICAL);
        container.addView(selectAll);
        final ListView list = new ListView(this);
        list.setChoiceMode(ListView.CHOICE_MODE_MULTIPLE);
        list.setLayoutParams(new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                (int) (getResources().getDisplayMetrics().density * 320)));
        final android.widget.ArrayAdapter<String> listAdapterBulk = new android.widget.ArrayAdapter<>(
                this, android.R.layout.simple_list_item_multiple_choice, visible);
        list.setAdapter(listAdapterBulk);
        container.addView(list);

        final AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle(R.string.bulk_edit_title)
                .setView(container)
                .setPositiveButton("Continuar", null)
                .setNegativeButton("Cancelar", null)
                .create();

        Runnable syncChecks = () -> {
            for (int i = 0; i < visible.size(); i++) {
                list.setItemChecked(i, selected.contains(visible.get(i)));
            }
            dialog.setTitle(selected.isEmpty()
                    ? getString(R.string.bulk_edit_title)
                    : getString(R.string.bulk_edit_title) + " · " + Texto.plural(selected.size(), "marcado", "marcados"));
        };
        list.setOnItemClickListener((parent, view, position, id) -> {
            String name = visible.get(position);
            if (!selected.remove(name)) {
                selected.add(name);
            }
            syncChecks.run();
        });
        selectAll.setOnClickListener(v -> {
            selected.addAll(visible);
            syncChecks.run();
        });
        if (filterLayout.getEditText() != null) {
            filterLayout.getEditText().addTextChangedListener(new android.text.TextWatcher() {
                @Override
                public void beforeTextChanged(CharSequence cs, int a, int b, int c) {
                }

                @Override
                public void onTextChanged(CharSequence cs, int a, int b, int c) {
                    String q = fold(cs.toString());
                    visible.clear();
                    for (int i = 0; i < names.size(); i++) {
                        if (q.isEmpty() || fold(names.get(i)).contains(q) || fold(categories.get(i)).contains(q)) {
                            visible.add(names.get(i));
                        }
                    }
                    listAdapterBulk.notifyDataSetChanged();
                    syncChecks.run();
                }

                @Override
                public void afterTextChanged(android.text.Editable e) {
                }
            });
        }
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            if (selected.isEmpty()) {
                // Dentro do diálogo: a snackbar ficava atrás do escurecimento.
                FormValidation.check(filterLayout, true, "Marque pelo menos um produto.");
                return;
            }
            dialog.dismiss();
            showBulkEditOptionsDialog(new ArrayList<>(selected));
        });
    }
    
    /**
     * Mostra opções de edição em massa
     */
    private void showBulkEditOptionsDialog(final java.util.List<String> selectedProducts) {
        final String[] options = {"Ajustar quantidade (+/-)", "Definir categoria", "Definir fornecedor",
                "Excluir produtos"};
        
        AlertDialog.Builder builder = new AlertDialog.Builder(this);
        builder.setTitle("Escolha a operação");
        builder.setItems(options, (dialog, which) -> {
            switch (which) {
                case 0:
                    // Ajustar quantidade
                    showBulkAdjustQuantityDialog(selectedProducts);
                    break;
                case 1:
                    // Definir categoria
                    showBulkSetCategoryDialog(selectedProducts);
                    break;
                case 2:
                    // Definir fornecedor
                    showBulkSetSupplierDialog(selectedProducts);
                    break;
                case 3:
                    confirmBulkDelete(selectedProducts);
                    break;
            }
        });
        builder.show();
    }
    
    /**
     * Exclusão em massa: quem quer recomeçar o estoque não precisa excluir um a
     * um. É a mesma exclusão suave de um produto (o histórico fica, viaja pela
     * sincronização) e o "Desfazer" devolve todos.
     */
    private void confirmBulkDelete(final java.util.List<String> selectedProducts) {
        int total = selectedProducts.size();
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Excluir " + Texto.plural(total, "produto", "produtos") + "?")
                .setMessage((total == names.size() ? "Todos os produtos saem" : "Os produtos marcados saem")
                        + " da lista e dos relatórios atuais. As movimentações já registradas "
                        + "continuam no histórico, e dá para desfazer logo em seguida.")
                .setIcon(R.drawable.ic_delete)
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Excluir", (d, which) -> performBulkDelete(selectedProducts))
                .create();
        dialog.show();
        android.widget.Button excluir = dialog.getButton(AlertDialog.BUTTON_POSITIVE);
        if (excluir != null) {
            excluir.setTextColor(ContextCompat.getColor(this, R.color.color_error));
        }
    }

    private void performBulkDelete(java.util.List<String> selectedProducts) {
        final Context app = getApplicationContext();
        EM_MASSA.iniciar("Excluindo " + Texto.plural(selectedProducts.size(), "produto", "produtos") + "…", () -> {
            SQLiteDatabase db = banco(app);
            ProductRepository products = new ProductRepository(db);
            EmMassa fim = new EmMassa("delete", selectedProducts.size());
            synchronized (DB_LOCK) {
                fim.feitos = Lote.aplicar(db, selectedProducts, name -> {
                    String uuid = products.findUuidByName(name);
                    return uuid != null && products.softDelete(uuid) ? uuid : null;
                });
            }
            return fim;
        }, null);
    }

    /** O fim de uma alteração em massa, para a tela que estiver aberta. */
    private static final class EmMassa {
        final String tipo;
        final int pedidos;
        /** Um por item que deu certo: o que o "Desfazer" precisa. */
        java.util.List<String> feitos = new ArrayList<>();
        /** "+10", no ajuste de quantidade. */
        String ajuste;
        String mostrar;
        String nomes;
        int zerados;

        EmMassa(String tipo, int pedidos) {
            this.tipo = tipo;
            this.pedidos = pedidos;
        }
    }

    private static final Operacao<EmMassa> EM_MASSA = new Operacao<>();

    /** Lista, avisos e o "Desfazer" depois de uma alteração em massa. */
    private void terminouEmMassa(EmMassa fim) {
        updateList();
        if (fim == null) {
            Feedback.show(this, "Não foi possível fazer a alteração. Nada foi mudado.");
            return;
        }
        int feitos = fim.feitos.size();
        switch (fim.tipo) {
            case "delete":
                Analytics.track(this, "bulk_delete.applied", Analytics.props("count", feitos));
                agendarAvisoDeEstoque();
                avisarEmMassa(deQuantos(fim, "produto excluído.", "produtos excluídos."),
                        () -> desfazerExclusao(fim.feitos), feitos);
                break;
            case "restore":
                agendarAvisoDeEstoque();
                Feedback.show(this, deQuantos(fim, "produto voltou", "produtos voltaram") + " para o estoque.");
                break;
            case "quantity":
                Analytics.track(this, "bulk_edit.applied", Analytics.props("kind", "quantity", "count", feitos));
                agendarAvisoDeEstoque();
                // Mostra o primeiro produto alterado; antes a lista ficava onde estava.
                pendingShowName = fim.mostrar;
                String texto = fim.ajuste + " em " + (feitos == fim.pedidos
                        ? fim.nomes + "." : deQuantos(fim, "produto.", "produtos."));
                if (fim.zerados > 0) {
                    texto += fim.zerados == 1
                            ? " 1 tinha menos que isso e ficou com zero."
                            : " " + fim.zerados + " tinham menos que isso e ficaram com zero.";
                }
                // Um erro de digitação (+50 em vez de +5) mexia em vários saldos de
                // uma vez e reverter era um por um no Histórico.
                avisarEmMassa(texto, () -> desfazerAjuste(fim.feitos), feitos);
                break;
            case "undo":
                agendarAvisoDeEstoque();
                Feedback.show(this, "Ajuste desfeito em " + deQuantos(fim, "produto.", "produtos."));
                break;
            default:
                Analytics.track(this, "bulk_edit.applied", Analytics.props("kind", fim.tipo, "count", feitos));
                Feedback.show(this, feitos == fim.pedidos
                        ? getString(R.string.bulk_edit_success, Texto.plural(feitos, "produto", "produtos")) + "."
                        : deQuantos(fim, "produto editado.", "produtos editados."));
        }
    }

    /** "5 produtos excluídos." ou "4 de 5 produtos excluídos.", se algum falhou. */
    private static String deQuantos(EmMassa fim, String um, String varios) {
        int feitos = fim.feitos.size();
        return feitos == fim.pedidos
                ? Texto.plural(feitos, um, varios)
                : feitos + " de " + fim.pedidos + " " + varios;
    }

    private void avisarEmMassa(String texto, Runnable desfazer, int feitos) {
        com.google.android.material.snackbar.Snackbar aviso = Feedback.make(this, texto,
                CustomListView.UNDO_DURATION_MS);
        if (aviso == null) {
            return;
        }
        TextView linhas = aviso.getView().findViewById(com.google.android.material.R.id.snackbar_text);
        if (linhas != null) {
            linhas.setMaxLines(5);
        }
        if (feitos > 0) {
            aviso.setAction("Desfazer", v -> desfazer.run());
        }
        aviso.show();
    }

    private void desfazerExclusao(java.util.List<String> uuids) {
        final Context app = getApplicationContext();
        EM_MASSA.iniciar("Desfazendo…", () -> {
            SQLiteDatabase db = banco(app);
            ProductRepository repo = new ProductRepository(db);
            EmMassa fim = new EmMassa("restore", uuids.size());
            synchronized (DB_LOCK) {
                fim.feitos = Lote.aplicar(db, uuids, uuid -> repo.restore(uuid) ? uuid : null);
            }
            return fim;
        }, null);
    }

    private void desfazerAjuste(java.util.List<String> movimentos) {
        final Context app = getApplicationContext();
        EM_MASSA.iniciar("Desfazendo…", () -> {
            SQLiteDatabase db = banco(app);
            MovementRepository repo = new MovementRepository(db);
            java.util.List<String> reais = new ArrayList<>(movimentos);
            // Quem já estava em zero não mudou e não tem o que desfazer.
            reais.removeAll(java.util.Collections.singleton(""));
            EmMassa fim = new EmMassa("undo", reais.size());
            synchronized (DB_LOCK) {
                fim.feitos = Lote.aplicar(db, reais,
                        uuid -> repo.cancel(uuid, "Ajuste em massa desfeito").success ? uuid : null);
            }
            return fim;
        }, null);
    }

    /**
     * Campo único dos diálogos de edição em massa, no mesmo padrão dos outros
     * diálogos do app (borda, legenda de erro, sem colar nas bordas).
     */
    private static class BulkField {
        final LinearLayout container;
        final com.google.android.material.textfield.TextInputLayout layout;

        BulkField(Context context, String hint, int inputType) {
            container = new LinearLayout(context);
            container.setOrientation(LinearLayout.VERTICAL);
            int padding = (int) (context.getResources().getDisplayMetrics().density * 16);
            container.setPadding(padding, padding / 2, padding, 0);
            layout = FormValidation.addField(container, hint, inputType);
        }

        String text() {
            return layout.getEditText() == null ? "" : layout.getEditText().getText().toString().trim();
        }
    }

    /** "Açúcar Refinado 1kg, Água Mineral 500ml e mais 3" — para a pessoa ver em quem vai mexer. */
    private static String listarNomes(java.util.List<String> nomes) {
        StringBuilder sb = new StringBuilder();
        int mostrados = Math.min(4, nomes.size());
        for (int i = 0; i < mostrados; i++) {
            if (i > 0) sb.append(", ");
            sb.append(nomes.get(i));
        }
        if (nomes.size() > mostrados) {
            sb.append(" e mais ").append(nomes.size() - mostrados);
        }
        return sb.toString();
    }

    private void showBulkInputDialog(String title, String message, String hint, int inputType,
                                     String requiredMessage, java.util.function.Function<String, String> invalido,
                                     java.util.function.Consumer<String> onApply) {
        BulkField field = new BulkField(this, hint, inputType);
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle(title)
                .setMessage(message)
                .setView(field.container)
                .setPositiveButton("Aplicar", null)
                .setNegativeButton("Cancelar", null)
                .show();
        FormularioEmDialogo.proteger(dialog);
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            if (!FormValidation.required(field.layout, requiredMessage)) {
                return;
            }
            // O erro aparece no campo, com o diálogo aberto: fechar e avisar por
            // baixo obrigava a marcar os produtos de novo.
            String erro = invalido.apply(field.text());
            if (!FormValidation.check(field.layout, erro != null, erro)) {
                return;
            }
            dialog.dismiss();
            onApply.accept(field.text());
        });
    }

    /**
     * Ajusta quantidade em massa
     */
    private void showBulkAdjustQuantityDialog(final java.util.List<String> selectedProducts) {
        showBulkInputDialog("Ajustar quantidade",
                "Some ou subtraia a mesma quantidade em: " + listarNomes(selectedProducts)
                        + ". +10 adiciona, -5 remove. Dá para desfazer logo em seguida.",
                "Quantidade (+10 ou -5)",
                android.text.InputType.TYPE_CLASS_NUMBER | android.text.InputType.TYPE_NUMBER_FLAG_SIGNED
                        | android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL,
                "Informe a quantidade.",
                value -> {
                    double lido = CurrencyHelper.parseCurrency(value, Double.NaN);
                    return Double.isNaN(lido) || lido == 0 ? "Digite um número diferente de zero, como +10 ou -5." : null;
                },
                value -> performBulkQuantityAdjustment(selectedProducts, CurrencyHelper.parseCurrency(value, 0)));
    }
    
    /**
     * Define categoria em massa
     */
    private void showBulkSetCategoryDialog(final java.util.List<String> selectedProducts) {
        showBulkInputDialog("Definir categoria",
                "A categoria abaixo substitui a atual em: " + listarNomes(selectedProducts) + ".",
                "Categoria",
                android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_FLAG_CAP_SENTENCES,
                "Informe a categoria.", value -> null,
                category -> performBulkFieldUpdate(selectedProducts, "category", category));
    }
    
    /**
     * Define fornecedor em massa
     */
    private void showBulkSetSupplierDialog(final java.util.List<String> selectedProducts) {
        showBulkInputDialog("Definir fornecedor",
                "O fornecedor abaixo substitui o atual em: " + listarNomes(selectedProducts) + ".",
                "Fornecedor",
                android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_FLAG_CAP_WORDS,
                "Informe o fornecedor.", value -> null,
                supplier -> performBulkFieldUpdate(selectedProducts, "supplier", supplier));
    }
    
    /**
     * Executa ajuste de quantidade em massa
     */
    private void performBulkQuantityAdjustment(java.util.List<String> products, double adjustment) {
        final Context app = getApplicationContext();
        final String ajuste = (adjustment > 0 ? "+" : "") + CurrencyHelper.formatQuantity(adjustment);
        // Mesma nota em todas: o Histórico usa para oferecer "Estornar todos".
        final String loteNota = "Ajuste em massa " + new java.text.SimpleDateFormat("dd/MM HH:mm", java.util.Locale.getDefault()).format(new java.util.Date())
                + " (" + ajuste + ")";
        EM_MASSA.iniciar("Ajustando " + Texto.plural(products.size(), "produto", "produtos") + "…", () -> {
            SQLiteDatabase db = banco(app);
            ProductRepository repository = new ProductRepository(db);
            MovementRepository movements = new MovementRepository(db);
            // Conjunto: se o lote recomeçar item a item, ninguém conta duas vezes.
            java.util.Set<String> zerados = new java.util.HashSet<>();
            EmMassa fim = new EmMassa("quantity", products.size());
            fim.ajuste = ajuste;
            fim.nomes = listarNomes(products);
            fim.mostrar = products.isEmpty() ? null : products.get(0);
            synchronized (DB_LOCK) {
                fim.feitos = Lote.aplicar(db, products, name -> {
                    String uuid = repository.findUuidByName(name);
                    if (uuid == null) {
                        return null;
                    }
                    // O ajuste em massa passa pelo repositório de movimentações
                    // para que a mudança de saldo também vire um evento. Alterar a
                    // quantidade sem registrar o motivo é o que hoje impede
                    // reconstruir o estoque a partir do histórico.
                    double alvo = repository.currentAmount(uuid) + adjustment;
                    MovementRepository.Result result = movements.setAbsolute(
                            uuid, MovementRepository.AJUSTE, Math.max(0, alvo), loteNota);
                    if (!result.success) {
                        return null;
                    }
                    if (alvo < 0) {
                        zerados.add(uuid);
                    }
                    return result.movementUuid == null ? "" : result.movementUuid;
                });
            }
            fim.zerados = zerados.size();
            return fim;
        }, null);
    }

    /** Categoria ou fornecedor em massa. */
    private void performBulkFieldUpdate(java.util.List<String> products, String coluna, String valor) {
        final Context app = getApplicationContext();
        EM_MASSA.iniciar("Alterando " + Texto.plural(products.size(), "produto", "produtos") + "…", () -> {
            SQLiteDatabase db = banco(app);
            ProductRepository repository = new ProductRepository(db);
            EmMassa fim = new EmMassa(coluna, products.size());
            synchronized (DB_LOCK) {
                fim.feitos = Lote.aplicar(db, products, name -> {
                    String uuid = repository.findUuidByName(name);
                    if (uuid == null) return null;
                    ContentValues values = new ContentValues();
                    values.put(coluna, valor);
                    return repository.update(uuid, values) ? uuid : null;
                });
            }
            return fim;
        }, null);
    }

    private void flattenSearchViewPadding(SearchView searchView) {
        View frame = searchView.findViewById(androidx.appcompat.R.id.search_edit_frame);
        if (frame != null && frame.getLayoutParams() instanceof LinearLayout.LayoutParams) {
            LinearLayout.LayoutParams lp = (LinearLayout.LayoutParams) frame.getLayoutParams();
            lp.setMarginStart(0);
            lp.setMarginEnd(0);
            lp.leftMargin = 0;
            lp.rightMargin = 0;
            frame.setLayoutParams(lp);
        }

        View plate = searchView.findViewById(androidx.appcompat.R.id.search_plate);
        if (plate != null) {
            plate.setBackground(null);
            plate.setPadding(0, 0, 0, 0);
        }

        View mag = searchView.findViewById(androidx.appcompat.R.id.search_mag_icon);
        if (mag != null) {
            mag.setPadding(0, 0, 0, 0);
            if (mag.getLayoutParams() instanceof LinearLayout.LayoutParams) {
                LinearLayout.LayoutParams lp = (LinearLayout.LayoutParams) mag.getLayoutParams();
                lp.setMarginStart(0);
                lp.leftMargin = 0;
                mag.setLayoutParams(lp);
            }
        }
    }

}
