package br.com.gameloop.estoquesimples;

import br.com.gameloop.estoquesimples.analytics.Analytics;

import br.com.gameloop.estoquesimples.data.LocalDb;
import br.com.gameloop.estoquesimples.data.MovementRepository;

import android.database.Cursor;
import android.os.Bundle;
import android.util.Log;
import android.util.TypedValue;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.ContextCompat;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Atividade Premium: Análise Avançada de Estoque
 * 
 * Fornece análises preditivas e insights sobre movimentação de estoque:
 * - Previsão de esgotamento de estoque
 * - Taxa de rotatividade de produtos
 * - Recomendações de reabastecimento
 * - Produtos de movimento rápido/lento
 */
public class AnalyticsActivity extends BaseActivity {

    private static final String TAG = "AnalyticsActivity";
    
    private PremiumManager premiumManager;
    private LinearLayout contentLayout;
    private LinearLayout lockedLayout;
    
    // Analytics data structures
    private Map<String, ProductAnalytics> productAnalyticsMap;
    
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_analytics);
        
        if (getSupportActionBar() != null) {
            getSupportActionBar().setDisplayHomeAsUpEnabled(true);
            getSupportActionBar().setTitle("Análise de Estoque");
            // "Relatórios" (aba principal) e esta tela mostram números de
            // formas diferentes; o subtítulo existe só para deixar claro qual
            // é qual na hora de escolher entre as duas.
            getSupportActionBar().setSubtitle("Gráficos e tendências");
        }
        
        // Inicializar PremiumManager
        premiumManager = PremiumManager.getInstance(this);
        
        // Inicializar views
        contentLayout = findViewById(R.id.analyticsContentLayout);
        lockedLayout = findViewById(R.id.analyticsLockedLayout);
        
        // Verificar acesso premium
        boolean liberado = premiumManager.hasPremiumAccess();
        Analytics.track(this, "analysis.viewed", Analytics.props("locked", !liberado));
        if (liberado) {
            showContent();
        } else {
            showLockedScreen();
        }
    }
    
    /**
     * Mostra a tela bloqueada com mensagem de premium
     */
    private void showLockedScreen() {
        contentLayout.setVisibility(View.GONE);
        lockedLayout.setVisibility(View.VISIBLE);

        findViewById(R.id.btnGoProFromAnalytics).setOnClickListener(v ->
                SubscriptionActivity.open(this, "analysis"));
        findViewById(R.id.btnPreviewUnlock).setOnClickListener(v ->
                SubscriptionActivity.open(this, "analysis_preview"));
        showPreview();
    }

    /** Números da prévia, calculados no aparelho (funciona sem internet). */
    static final class Preview {
        int stalledCount;
        double stalledValue;
        int runningOutCount;
        final List<String[]> sample = new ArrayList<>();
        /** Dinheiro parado só impressiona a partir de um valor: abaixo dele, o bloco some. */
        boolean showStalled() {
            return stalledCount >= 2 && stalledValue >= 100;
        }
        boolean hasNumbers() {
            return showStalled() || runningOutCount > 0;
        }
    }

    /**
     * Quem ainda não tem a Análise vê primeiro os números do próprio estoque:
     * quanto está parado e o que vai acabar logo, com só o primeiro item
     * legível. Mostrar o problema da pessoa vende mais que descrever o
     * recurso (a tela genérica levou 58 pessoas ao paywall em 30 dias e
     * nenhuma assinou, 02/12/2026). Qualquer falha esconde a prévia e deixa
     * a explicação de sempre.
     */
    private void showPreview() {
        View card = findViewById(R.id.analyticsPreview);
        new Thread(() -> {
            Preview preview = null;
            try {
                if (ensureDatabaseAvailable()) {
                    productAnalyticsMap = new HashMap<>();
                    collectProductData();
                    collectHistoryData();
                    calculateAnalytics();
                    preview = buildPreview(productAnalyticsMap.values(), System.currentTimeMillis());
                }
            } catch (Exception e) {
                Log.w(TAG, "prévia da análise indisponível", e);
            }
            final Preview result = preview;
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) {
                    return;
                }
                boolean show = result != null && result.hasNumbers();
                Analytics.track(this, "analysis.preview_viewed", Analytics.props(
                        "surface", "android",
                        "hasNumbers", show,
                        "stalled", result != null ? result.stalledCount : 0,
                        "runningOut", result != null ? result.runningOutCount : 0));
                if (!show) {
                    card.setVisibility(View.GONE);
                    return;
                }
                renderPreview(result);
                card.setVisibility(View.VISIBLE);
            });
        }, "analise-previa").start();
    }

    private static final long DAY_MS = 24L * 60 * 60 * 1000;

    /**
     * Parado: saldo positivo, nenhuma saída nos últimos 60 dias e o produto
     * com movimentação há mais de 60 (sem isso, estoque recém-cadastrado
     * pareceria parado). O valor é o cadastrado no produto, que pode ser
     * custo ou venda: o app não sabe qual, e o rótulo diz isso. Acaba logo: no ritmo dos últimos 90 dias, zera em até 15 dias.
     */
    private static Preview buildPreview(Iterable<ProductAnalytics> products, long now) {
        Preview preview = new Preview();
        long oldest = now;
        for (ProductAnalytics product : products) {
            for (StockMovement movement : product.movements) {
                oldest = Math.min(oldest, movement.timestamp);
            }
        }
        boolean longEnough = now - oldest > 30 * DAY_MS;
        List<ProductAnalytics> soon = new ArrayList<>();
        for (ProductAnalytics product : products) {
            if (product.currentStock <= 0) {
                continue;
            }
            boolean recentOutflow = false;
            for (StockMovement movement : product.movements) {
                if (movement.timestamp > now - 60 * DAY_MS
                        && MovementRepository.signedQuantity(movement.type, movement.quantity) < 0) {
                    recentOutflow = true;
                    break;
                }
            }
            // Por produto: só é "parado há 60 dias" o que existe há mais de 60
            // dias. Produto recém-cadastrado numa conta antiga não entra.
            long first = now;
            for (StockMovement movement : product.movements) {
                first = Math.min(first, movement.timestamp);
            }
            boolean oldEnough = now - first > 60 * DAY_MS;
            if (longEnough && oldEnough && !recentOutflow) {
                preview.stalledCount++;
                preview.stalledValue += product.currentStock * Math.max(0, product.unitValue);
            }
            if (product.avgDailyConsumption > 0 && product.daysUntilStockOut > 0
                    && product.daysUntilStockOut <= 15) {
                soon.add(product);
            }
        }
        soon.sort((a, b) -> Double.compare(a.daysUntilStockOut, b.daysUntilStockOut));
        preview.runningOutCount = soon.size();
        for (int i = 0; i < Math.min(3, soon.size()); i++) {
            ProductAnalytics product = soon.get(i);
            long dias = Math.max(1, Math.round(product.daysUntilStockOut));
            preview.sample.add(new String[]{product.productName,
                    "acaba em ~" + dias + (dias == 1 ? " dia" : " dias")});
        }
        return preview;
    }

    private void renderPreview(Preview preview) {
        View stalledTile = findViewById(R.id.previewStalledTile);
        if (preview.showStalled()) {
            ((TextView) findViewById(R.id.previewStalledValue))
                    .setText(CurrencyHelper.formatCurrency(this, preview.stalledValue));
            ((TextView) findViewById(R.id.previewStalledLabel)).setText(
                    "parados em " + preview.stalledCount
                            + (preview.stalledCount == 1 ? " produto" : " produtos")
                            + " sem saída há 60 dias (pelo valor cadastrado)");
            stalledTile.setVisibility(View.VISIBLE);
        } else {
            stalledTile.setVisibility(View.GONE);
        }
        View soonTile = findViewById(R.id.previewRunningOutTile);
        if (preview.runningOutCount > 0) {
            ((TextView) findViewById(R.id.previewRunningOutValue))
                    .setText(String.valueOf(preview.runningOutCount));
            ((TextView) findViewById(R.id.previewRunningOutLabel)).setText(
                    (preview.runningOutCount == 1 ? "produto deve acabar" : "produtos devem acabar")
                            + " nos próximos 15 dias");
            soonTile.setVisibility(View.VISIBLE);
        } else {
            soonTile.setVisibility(View.GONE);
        }
        LinearLayout list = findViewById(R.id.previewList);
        list.removeAllViews();
        float density = getResources().getDisplayMetrics().density;
        for (int i = 0; i < preview.sample.size(); i++) {
            String[] item = preview.sample.get(i);
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setBackgroundResource(R.drawable.bg_surface_muted);
            int pad = (int) (12 * density);
            row.setPadding(pad, pad, pad, pad);
            LinearLayout.LayoutParams rowParams = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            rowParams.topMargin = i == 0 ? 0 : (int) (6 * density);
            TextView name = new TextView(this);
            name.setText(item[0]);
            name.setSingleLine(true);
            name.setEllipsize(android.text.TextUtils.TruncateAt.END);
            name.setTextAppearance(R.style.TextAppearance_Estoque_Body);
            name.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
            TextView days = new TextView(this);
            days.setText(item[1]);
            days.setTextColor(ContextCompat.getColor(this, R.color.color_warning));
            days.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            days.setTypeface(days.getTypeface(), android.graphics.Typeface.BOLD);
            days.setPadding((int) (10 * density), 0, 0, 0);
            row.addView(name);
            row.addView(days);
            if (i > 0) {
                // Só o primeiro fica legível: o resto é da análise completa.
                obscure(name);
                row.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            }
            list.addView(row, rowParams);
        }
    }

    /** Esmaece o nome: desfoque no Android 12+, máscara de pontos antes disso. */
    private static void obscure(TextView view) {
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
            view.setRenderEffect(android.graphics.RenderEffect.createBlurEffect(14f, 14f,
                    android.graphics.Shader.TileMode.CLAMP));
        } else {
            CharSequence text = view.getText();
            StringBuilder masked = new StringBuilder();
            for (int i = 0; i < text.length(); i++) {
                masked.append(Character.isWhitespace(text.charAt(i)) ? ' ' : '•');
            }
            view.setText(masked);
            view.setAlpha(0.55f);
        }
    }
    
    /**
     * Mostra o conteúdo da análise (usuário premium)
     */
    private void showContent() {
        contentLayout.setVisibility(View.VISIBLE);
        lockedLayout.setVisibility(View.GONE);
        
        // Gerar análises
        generateAnalytics();
    }
    
    /**
     * Gera as análises de estoque
     */
    private void generateAnalytics() {
        try {
            // Verificar se o banco de dados está disponível
            if (!ensureDatabaseAvailable()) {
                Toast.makeText(this, "Erro: Banco de dados não disponível", Toast.LENGTH_SHORT).show();
                return;
            }
            
            // Coletar dados dos produtos
            productAnalyticsMap = new HashMap<>();
            collectProductData();
            
            // Coletar histórico de movimentações
            collectHistoryData();
            
            // Calcular análises
            calculateAnalytics();
            
            // Exibir resultados
            displayAnalytics();
            
        } catch (Exception e) {
            Log.e(TAG, "Error generating analytics", e);
            Toast.makeText(this, "Erro ao gerar análises: " + e.getMessage(), Toast.LENGTH_SHORT).show();
        }
    }
    
    /**
     * Coleta dados básicos dos produtos
     */
    private void collectProductData() {
        Cursor cursor = null;
        try {
            cursor = MainActivity.stock.rawQuery(
                "SELECT uuid, name, amount, value, min_stock, unit FROM Estoque WHERE "
                    + LocalDb.ACTIVE_PRODUCTS, null);
            
            if (cursor.moveToFirst()) {
                do {
                    String uuid = cursor.getString(0);
                    String name = cursor.getString(1);
                    double amount = CurrencyHelper.parseCurrency(cursor.getString(2), 0);
                    double value = CurrencyHelper.parseCurrency(cursor.getString(3), 0.0);
                    double minStock = CurrencyHelper.parseCurrency(cursor.getString(4), 0);
                    String unit = cursor.getString(5);
                    
                    ProductAnalytics analytics = new ProductAnalytics(name);
                    analytics.currentStock = amount;
                    analytics.unitValue = value;
                    analytics.minStock = minStock;
                    analytics.unit = unit != null && !unit.isEmpty() && !unit.equals("null") ? unit : "un";
                    
                    // A chave é o uuid: indexar por nome fazia um produto
                    // renomeado aparecer sem nenhuma movimentação, e a previsão
                    // de reposição dele saía como "sem dados".
                    productAnalyticsMap.put(uuid, analytics);
                } while (cursor.moveToNext());
            }
        } finally {
            if (cursor != null) cursor.close();
        }
    }
    
    /**
     * Coleta dados do histórico de movimentações
     */
    private void collectHistoryData() {
        Cursor cursor = null;
        try {
            // Buscar movimentações dos últimos 90 dias
            long ninetyDaysAgo = System.currentTimeMillis() - (90L * 24 * 60 * 60 * 1000);
            
            cursor = MainActivity.stock.rawQuery(
                "SELECT product_uuid, change_type, quantity, timestamp FROM EstoqueHistorico "
                    // Empréstimo volta: contá-lo como consumo adiantaria a reposição.
                    + "WHERE timestamp > ? AND deleted_at IS NULL AND loan_to IS NULL "
                    + "ORDER BY timestamp DESC",
                new String[]{String.valueOf(ninetyDaysAgo)});
            
            if (cursor.moveToFirst()) {
                do {
                    String productUuid = cursor.getString(0);
                    String changeType = cursor.getString(1);
                    double quantity = cursor.getDouble(2);
                    long timestamp = cursor.getLong(3);
                    
                    ProductAnalytics analytics = productAnalyticsMap.get(productUuid);
                    if (analytics != null) {
                        analytics.movements.add(new StockMovement(changeType, quantity, timestamp));

                        // O efeito no saldo decide o lado: um ajuste para menos
                        // é consumo tanto quanto uma saída, e a previsão de
                        // reposição ficava otimista por ignorá-lo.
                        double effect = MovementRepository.signedQuantity(changeType, quantity);
                        if (effect < 0) {
                            analytics.totalOutflow += -effect;
                        } else {
                            analytics.totalInflow += effect;
                        }
                    }
                } while (cursor.moveToNext());
            }
        } finally {
            if (cursor != null) cursor.close();
        }
    }
    
    /**
     * Calcula as análises para cada produto
     */
    private void calculateAnalytics() {
        long currentTime = System.currentTimeMillis();
        
        for (ProductAnalytics analytics : productAnalyticsMap.values()) {
            // Calcular apenas se houver movimentações
            if (!analytics.movements.isEmpty()) {
                // Pegar timestamp da movimentação mais antiga
                long oldestTimestamp = analytics.movements.get(analytics.movements.size() - 1).timestamp;
                long daysWithData = (currentTime - oldestTimestamp) / (24 * 60 * 60 * 1000);
                daysWithData = Math.max(1, daysWithData); // Mínimo 1 dia
                
                // Calcular consumo médio diário (baseado em saídas)
                if (analytics.totalOutflow > 0) {
                    analytics.avgDailyConsumption = analytics.totalOutflow / (double) daysWithData;
                    
                    // Calcular dias até esgotamento
                    if (analytics.avgDailyConsumption > 0) {
                        analytics.daysUntilStockOut = analytics.currentStock / analytics.avgDailyConsumption;
                    }
                }
                
                // Calcular taxa de rotatividade (turnover)
                if (analytics.currentStock > 0) {
                    analytics.turnoverRate = analytics.totalOutflow / analytics.currentStock;
                }
                
                // Determinar velocidade de movimento
                if (analytics.avgDailyConsumption >= 5) {
                    analytics.movementSpeed = "Rápido";
                } else if (analytics.avgDailyConsumption >= 1) {
                    analytics.movementSpeed = "Médio";
                } else if (analytics.avgDailyConsumption > 0) {
                    analytics.movementSpeed = "Lento";
                } else {
                    analytics.movementSpeed = "Parado";
                }
                
                // Recomendar reabastecimento
                if (analytics.daysUntilStockOut > 0 && analytics.daysUntilStockOut <= 7) {
                    analytics.needsRestocking = true;
                    analytics.restockingPriority = "URGENTE";
                } else if (analytics.daysUntilStockOut > 7 && analytics.daysUntilStockOut <= 15) {
                    analytics.needsRestocking = true;
                    analytics.restockingPriority = "BREVE";
                } else if (analytics.currentStock <= analytics.minStock && analytics.minStock > 0) {
                    analytics.needsRestocking = true;
                    analytics.restockingPriority = "ATENÇÃO";
                }
            }
        }
    }
    
    /**
     * Exibe as análises na interface
     */
    private void displayAnalytics() {
        LinearLayout container = findViewById(R.id.analyticsCardsContainer);
        container.removeAllViews();
        
        // Separar produtos por prioridade
        List<ProductAnalytics> urgentProducts = new ArrayList<>();
        List<ProductAnalytics> soonProducts = new ArrayList<>();
        List<ProductAnalytics> fastMovingProducts = new ArrayList<>();
        List<ProductAnalytics> slowMovingProducts = new ArrayList<>();
        
        for (ProductAnalytics analytics : productAnalyticsMap.values()) {
            if ("URGENTE".equals(analytics.restockingPriority)) {
                urgentProducts.add(analytics);
            } else if ("BREVE".equals(analytics.restockingPriority)) {
                soonProducts.add(analytics);
            }
            
            if ("Rápido".equals(analytics.movementSpeed)) {
                fastMovingProducts.add(analytics);
            } else if ("Lento".equals(analytics.movementSpeed) || "Parado".equals(analytics.movementSpeed)) {
                slowMovingProducts.add(analytics);
            }
        }
        
        // Mostrar resumo geral
        addSummaryCard(container, urgentProducts.size(), soonProducts.size(), 
                       fastMovingProducts.size(), slowMovingProducts.size());
        
        // Mostrar produtos que precisam reabastecimento urgente
        if (!urgentProducts.isEmpty()) {
            addHeaderCard(container, getString(R.string.analytics_urgent_restock), R.color.color_error);
            for (ProductAnalytics analytics : urgentProducts) {
                addProductCard(container, analytics);
            }
        }

        if (!soonProducts.isEmpty()) {
            addHeaderCard(container, getString(R.string.analytics_soon_restock), R.color.color_warning);
            for (ProductAnalytics analytics : soonProducts) {
                addProductCard(container, analytics);
            }
        }

        if (!fastMovingProducts.isEmpty()) {
            addHeaderCard(container, getString(R.string.analytics_fast_moving), R.color.color_success);
            for (ProductAnalytics analytics : fastMovingProducts) {
                addProductCard(container, analytics);
            }
        }

        if (!slowMovingProducts.isEmpty()) {
            addHeaderCard(container, getString(R.string.analytics_slow_moving), R.color.color_accent);
            for (ProductAnalytics analytics : slowMovingProducts) {
                addProductCard(container, analytics);
            }
        }
        
        // Se não houver dados suficientes
        if (productAnalyticsMap.isEmpty() || 
            (urgentProducts.isEmpty() && soonProducts.isEmpty() && 
             fastMovingProducts.isEmpty() && slowMovingProducts.isEmpty())) {
            addNoDataCard(container);
        }
    }
    
    /**
     * Adiciona card com resumo geral
     */
    private void addSummaryCard(LinearLayout container, int urgent, int soon, int fast, int slow) {
        TextView summaryView = new TextView(this);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        params.setMargins(0, 0, 0, dp(16));
        summaryView.setLayoutParams(params);
        int pad = dp(18);
        summaryView.setPadding(pad, pad, pad, pad);
        summaryView.setBackgroundResource(R.drawable.bg_surface);
        summaryView.setTextAppearance(R.style.TextAppearance_Estoque_Body);
        summaryView.setTextColor(ContextCompat.getColor(this, R.color.color_text));

        String summary = getString(R.string.analytics_summary_title) + "\n\n" +
                "Produtos analisados: " + productAnalyticsMap.size() + "\n" +
                "Reabastecimento urgente: " + urgent + "\n" +
                "Reabastecer em breve: " + soon + "\n" +
                "Movimento rápido: " + fast + "\n" +
                "Movimento lento: " + slow;

        summaryView.setText(summary);
        container.addView(summaryView);
    }

    private void addHeaderCard(LinearLayout container, String title, int colorRes) {
        TextView headerView = new TextView(this);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        params.setMargins(0, dp(16), 0, dp(8));
        headerView.setLayoutParams(params);
        headerView.setTextAppearance(R.style.TextAppearance_Estoque_Section);
        headerView.setTextColor(ContextCompat.getColor(this, colorRes));
        headerView.setText(title);
        container.addView(headerView);
    }

    private void addProductCard(LinearLayout container, ProductAnalytics analytics) {
        TextView cardView = new TextView(this);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        params.setMargins(0, 0, 0, dp(10));
        cardView.setLayoutParams(params);
        int pad = dp(16);
        cardView.setPadding(pad, pad, pad, pad);
        cardView.setBackgroundResource(R.drawable.bg_surface);
        cardView.setTextAppearance(R.style.TextAppearance_Estoque_Supporting);
        cardView.setTextColor(ContextCompat.getColor(this, R.color.color_text));

        StringBuilder text = new StringBuilder();
        text.append(analytics.productName).append("\n\n");
        text.append("Estoque atual: ").append(CurrencyHelper.formatQuantity(analytics.currentStock))
            .append(" ").append(analytics.unit).append("\n");

        if (analytics.avgDailyConsumption > 0) {
            text.append("Consumo médio: ").append(String.format("%.1f", analytics.avgDailyConsumption))
                .append(" ").append(analytics.unit).append("/dia\n");
        }

        if (analytics.daysUntilStockOut > 0) {
            text.append("Dias até esgotar: ").append(String.format("%.0f", analytics.daysUntilStockOut))
                .append(" dias\n");

            long stockOutTimestamp = System.currentTimeMillis() +
                (long)(analytics.daysUntilStockOut * 24 * 60 * 60 * 1000);
            SimpleDateFormat sdf = new SimpleDateFormat("dd/MM/yyyy", Locale.getDefault());
            text.append("Previsão de esgotamento: ").append(sdf.format(new Date(stockOutTimestamp)))
                .append("\n");
        }

        text.append("Velocidade: ").append(analytics.movementSpeed).append("\n");

        if (analytics.turnoverRate > 0) {
            text.append("Taxa de rotatividade: ").append(String.format("%.2fx", analytics.turnoverRate)).append("\n");
        }

        if (analytics.needsRestocking) {
            text.append("\n").append(getString(R.string.analytics_recommendation));
        }

        cardView.setText(text.toString());
        container.addView(cardView);
    }

    private void addNoDataCard(LinearLayout container) {
        TextView noDataView = new TextView(this);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        params.setMargins(0, dp(16), 0, dp(16));
        noDataView.setLayoutParams(params);
        int pad = dp(18);
        noDataView.setPadding(pad, pad, pad, pad);
        noDataView.setBackgroundResource(R.drawable.bg_surface_muted);
        noDataView.setTextAppearance(R.style.TextAppearance_Estoque_Supporting);
        noDataView.setTextColor(ContextCompat.getColor(this, R.color.color_text_muted));
        noDataView.setGravity(android.view.Gravity.CENTER);

        noDataView.setText(getString(R.string.analytics_insufficient_title) + "\n\n" +
                getString(R.string.analytics_no_data));

        container.addView(noDataView);
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }
    
    /**
     * Garante que o banco de dados está disponível
     */
    private boolean ensureDatabaseAvailable() {
        try {
            if (MainActivity.stock != null && MainActivity.stock.isOpen()) {
                return true;
            }
            
            if (MainActivity.instance != null) {
                MainActivity.instance.openOrCreateDB();
                return MainActivity.stock != null && MainActivity.stock.isOpen();
            }
            
            MainActivity.stock = LocalDb.open(this);
            return MainActivity.stock != null && MainActivity.stock.isOpen();
        } catch (Exception e) {
            Log.e(TAG, "Error ensuring database availability", e);
            return false;
        }
    }
    
    
    
    @Override
    protected void onResume() {
        super.onResume();
        // Verificar novamente o acesso premium ao retornar
        if (premiumManager.hasPremiumAccess() && lockedLayout.getVisibility() == View.VISIBLE) {
            showContent();
        }
    }
    
    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        getMenuInflater().inflate(R.menu.section_menu, menu);
        SyncIndicator.bind(this, menu);
        AppMenu.prepare(this, menu);
        // Já estamos nela.
        MenuItem self = menu.findItem(R.id.menu_analytics);
        if (self != null) self.setVisible(false);
        return true;
    }
    
    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == android.R.id.home) {
            onBackPressed();
            return true;
        }
        return AppMenu.handle(this, item) || super.onOptionsItemSelected(item);
    }
    
    /**
     * Classe interna para armazenar dados de análise de um produto
     */
    private static class ProductAnalytics {
        String productName;
        double currentStock = 0;
        double unitValue = 0;
        double minStock = 0;
        String unit = "un";
        
        List<StockMovement> movements = new ArrayList<>();
        double totalOutflow = 0;
        double totalInflow = 0;
        
        double avgDailyConsumption = 0;
        double daysUntilStockOut = 0;
        double turnoverRate = 0;
        String movementSpeed = "Sem dados";
        
        boolean needsRestocking = false;
        String restockingPriority = "";
        
        ProductAnalytics(String name) {
            this.productName = name;
        }
    }
    
    /**
     * Classe interna para representar uma movimentação de estoque
     */
    private static class StockMovement {
        String type;
        double quantity;
        long timestamp;
        
        StockMovement(String type, double quantity, long timestamp) {
            this.type = type;
            this.quantity = quantity;
            this.timestamp = timestamp;
        }
    }
}

