package br.com.gameloop.estoquesimples;

import android.content.Context;
import android.content.SharedPreferences;

import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.text.NumberFormat;
import java.util.Locale;

/**
 * Centralized utility for monetary value formatting, parsing, and currency
 * preference management. Uses a cached ThreadLocal NumberFormat to avoid
 * repeated DecimalFormat creation (which causes GC pressure and ANRs).
 */
public final class CurrencyHelper {

    private static final String PREFS_NAME = "EstoqueSimplesPrefs";
    private static final String KEY_CURRENCY_SYMBOL = "currency_symbol";
    // O app é todo em português do Brasil; numa instalação nova o usuário via
    // "$ 8.99" (símbolo e formato americanos) até descobrir a opção em
    // Configurações. Real, com vírgula, é o padrão certo para esse público.
    private static final String DEFAULT_CURRENCY = "R$";

    public static final String[] AVAILABLE_CURRENCIES = {"$", "R$", "€", "£", "¥"};

    private static volatile String cachedSymbol = null;
    private static volatile Locale cachedLocale = null;
    /**
     * Um par por thread: dinheiro e quantidade. Criar um DecimalFormat por número
     * era o que mais pesava nas listas e no PDF com milhares de linhas.
     */
    private static final ThreadLocal<DecimalFormat[]> FORMATTERS = new ThreadLocal<>();
    private static final ThreadLocal<DecimalFormat> QUANTITY_STORAGE = ThreadLocal.withInitial(
            () -> new DecimalFormat("0.####", DecimalFormatSymbols.getInstance(Locale.US)));
    private static volatile long formatVersion = 0;
    private static final ThreadLocal<Long> threadFormatVersion = new ThreadLocal<Long>() {
        @Override
        protected Long initialValue() {
            return -1L;
        }
    };

    private CurrencyHelper() {}

    /**
     * Pre-warm the formatter on the current thread to reduce first-use
     * latency and GC pressure during ad callbacks.
     */
    public static void warmUp(Context context) {
        getCurrencySymbol(context);
        getFormatter();
    }

    public static String getCurrencySymbol(Context context) {
        if (cachedSymbol == null) {
            SharedPreferences prefs = context.getApplicationContext()
                    .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String symbol = prefs.getString(KEY_CURRENCY_SYMBOL, DEFAULT_CURRENCY);
            // O formato antes do símbolo: outra thread que veja o símbolo já
            // encontra o formato certo, e quem formatou cedo demais refaz o seu.
            cachedLocale = localeForSymbol(symbol);
            formatVersion++;
            cachedSymbol = symbol;
        }
        return cachedSymbol;
    }

    public static void setCurrencySymbol(Context context, String symbol) {
        SharedPreferences prefs = context.getApplicationContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString(KEY_CURRENCY_SYMBOL, symbol).apply();
        cachedSymbol = symbol;
        cachedLocale = localeForSymbol(symbol);
        formatVersion++;
    }

    public static Locale getLocale(Context context) {
        getCurrencySymbol(context);
        return cachedLocale;
    }

    /**
     * Formats a double value as a currency string with thousands separators.
     * Example (pt-BR): "R$ 42.592,88" / (en-US): "$42,592.88"
     */
    public static String formatCurrency(Context context, double value) {
        String symbol = getCurrencySymbol(context);
        DecimalFormat fmt = getFormatter();
        return symbol + " " + fmt.format(value);
    }

    /**
     * Formats a double value with thousands separators but without currency symbol.
     */
    public static String formatNumber(double value) {
        return getFormatter().format(value);
    }

    /**
     * Formats a quantity for display, omitting decimals when the value is a
     * whole number (e.g. "18" instead of "18.0") and keeping up to four
     * decimals when they actually exist (e.g. "18.5" or "10.125"). Uses the
     * current locale's grouping/decimal separators.
     *
     * Four casas, não duas: unidades como kg/litro guardam fração real, e
     * arredondar aqui para duas casas truncava o valor de volta ao salvar
     * (a tela de edição relia neste mesmo formato para reexibir e regravar).
     */
    public static String formatQuantity(double value) {
        return formatters()[1].format(value);
    }

    /**
     * Convenience overload that parses a stored quantity string (which may be
     * a legacy value like "18.0") and formats it without trailing ".0".
     */
    public static String formatQuantity(String storedValue) {
        return formatQuantity(parseCurrency(storedValue, 0));
    }

    /**
     * Normalizes a quantity to a clean numeric string suitable for database
     * storage, avoiding artifacts like "20.0" produced by String.valueOf on
     * a double. Stores with dot as decimal separator and no grouping.
     *
     * Quatro casas decimais, não duas: o campo de quantidade na tela Editar
     * relia neste mesmo formato tanto para reexibir quanto para regravar um
     * valor não tocado pelo usuário — com só duas casas, um produto com
     * 10,125 (kg/litro fracionário) virava 10,13 a cada vez que a tela era
     * salva, mesmo sem mudança real.
     */
    public static String quantityForStorage(double value) {
        return QUANTITY_STORAGE.get().format(value);
    }

    /**
     * Robustly parses a monetary string into a double, handling all legacy
     * formats stored in the database: raw numbers, comma decimals, currency
     * prefixes ($, R$, €, £, ¥), and mixed formats.
     */
    public static double parseCurrency(String input, double defaultVal) {
        if (input == null || input.isEmpty() || input.equalsIgnoreCase("null")) {
            return defaultVal;
        }
        try {
            String cleaned = input.trim();
            // Strip known currency symbols and whitespace
            cleaned = cleaned.replace("R$", "")
                    .replace("$", "")
                    .replace("€", "")
                    .replace("£", "")
                    .replace("¥", "")
                    .replace("\u00A0", "") // non-breaking space
                    .trim();

            if (cleaned.isEmpty()) {
                return defaultVal;
            }

            // Determine which character is the decimal separator.
            // Heuristic: if both ',' and '.' are present, the last one is the decimal sep.
            int lastComma = cleaned.lastIndexOf(',');
            int lastDot = cleaned.lastIndexOf('.');

            if (lastComma > lastDot) {
                // Comma is decimal separator (e.g., "1.234,56" or "1234,56")
                cleaned = cleaned.replace(".", "").replace(",", ".");
            } else if (lastDot > lastComma) {
                // Dot is decimal separator (e.g., "1,234.56" or "1234.56")
                cleaned = cleaned.replace(",", "");
            } else {
                // Only one or none present — if comma exists, treat as decimal
                if (lastComma >= 0) {
                    cleaned = cleaned.replace(",", ".");
                }
            }

            return Double.parseDouble(cleaned);
        } catch (NumberFormatException e) {
            return defaultVal;
        }
    }

    /**
     * Strips all currency symbols and normalizes a raw input string to a
     * clean numeric string suitable for database storage ("1234.56").
     */
    public static String sanitizeForStorage(String input) {
        double val = parseCurrency(input, 0.0);
        if (val == 0.0 && input != null && !input.trim().isEmpty()) {
            String trimmed = input.trim()
                    .replace("R$", "").replace("$", "")
                    .replace("€", "").replace("£", "").replace("¥", "")
                    .replace(",", ".").trim();
            if (!trimmed.isEmpty()) {
                return trimmed;
            }
        }
        // Store with dot as decimal separator, no thousands separator
        DecimalFormat storageFmt = new DecimalFormat("0.##");
        storageFmt.setDecimalFormatSymbols(DecimalFormatSymbols.getInstance(Locale.US));
        return storageFmt.format(val);
    }

    private static DecimalFormat getFormatter() {
        return formatters()[0];
    }

    private static DecimalFormat[] formatters() {
        long currentVersion = formatVersion;
        DecimalFormat[] par = FORMATTERS.get();
        if (par == null || threadFormatVersion.get() != currentVersion) {
            Locale locale = cachedLocale != null ? cachedLocale : localeForSymbol(DEFAULT_CURRENCY);
            DecimalFormatSymbols symbols = DecimalFormatSymbols.getInstance(locale);
            par = new DecimalFormat[]{
                    new DecimalFormat("#,##0.00", symbols), new DecimalFormat("#,##0.####", symbols)};
            FORMATTERS.set(par);
            threadFormatVersion.set(currentVersion);
        }
        return par;
    }

    private static Locale localeForSymbol(String symbol) {
        if (symbol == null) return Locale.US;
        switch (symbol) {
            case "R$":
                return new Locale("pt", "BR");
            case "€":
                return Locale.GERMANY;
            case "£":
                return Locale.UK;
            case "¥":
                return Locale.JAPAN;
            case "$":
            default:
                return Locale.US;
        }
    }
}
