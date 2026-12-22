package br.com.gameloop.estoquesimples.data;

import android.database.Cursor;

/** Produto do estoque, como lido do banco local. */
public final class Product {

    public String uuid;
    public long id;
    public String name;
    public String description;
    public String amount;
    public String value;
    /** Preço de custo; nulo ou vazio = não informado. */
    public String cost;
    /** Quilos de uma unidade, para a carga do caminhão; nulo ou vazio = não informado. */
    public String unitWeightKg;
    public String photo;
    /** SHA-256 da imagem na nuvem que {@link #photo} representa; nulo = ainda não enviada. */
    public String photoHash;
    /** Hash que a nuvem tinha quando a foto local foi trocada (ponto de partida do envio). */
    public String photoBaseHash;
    public String category;
    public String sku;
    public String barcode;
    public String supplier;
    public String location;
    public String minStock;
    public String unit;
    public long updatedAt;
    public Long deletedAt;
    public long rev;

    public static Product from(Cursor cursor) {
        Product product = new Product();
        product.id = getLong(cursor, "id");
        product.uuid = getString(cursor, "uuid");
        product.name = getString(cursor, "name");
        product.description = getString(cursor, "description");
        product.amount = getString(cursor, "amount");
        product.value = getString(cursor, "value");
        product.cost = getString(cursor, "cost");
        product.unitWeightKg = getString(cursor, "unit_weight_kg");
        product.photo = getString(cursor, "photo");
        product.photoHash = getString(cursor, "photo_hash");
        product.photoBaseHash = getString(cursor, "photo_base_hash");
        product.category = getString(cursor, "category");
        product.sku = getString(cursor, "sku");
        product.barcode = getString(cursor, "barcode");
        product.supplier = getString(cursor, "supplier");
        product.location = getString(cursor, "location");
        product.minStock = getString(cursor, "min_stock");
        product.unit = getString(cursor, "unit");
        product.updatedAt = getLong(cursor, "updated_at");
        product.rev = getLong(cursor, "rev");

        int deletedIndex = cursor.getColumnIndex("deleted_at");
        product.deletedAt = deletedIndex >= 0 && !cursor.isNull(deletedIndex)
                ? cursor.getLong(deletedIndex)
                : null;

        return product;
    }

    /** Custo como número, ou {@code null} quando não foi informado. */
    public Double costAsNumber() {
        return costOf(cost);
    }

    /** Peso por unidade como número, ou {@code null} quando não foi informado. */
    public Double unitWeightAsNumber() {
        return costOf(unitWeightKg);
    }

    /** Custo guardado (texto do banco) como número; vazio = não informado. */
    public static Double costOf(String stored) {
        if (stored == null || stored.trim().isEmpty()) {
            return null;
        }
        return Quantities.parse(stored, 0d);
    }

    public boolean isDeleted() {
        return deletedAt != null;
    }

    public double amountAsNumber() {
        return Quantities.parse(amount);
    }

    /**
     * Leitura tolerante a coluna ausente: um aparelho que ainda não migrou
     * pode não ter todas as colunas, e a tela precisa continuar funcionando.
     */
    private static String getString(Cursor cursor, String column) {
        int index = cursor.getColumnIndex(column);
        return index >= 0 && !cursor.isNull(index) ? cursor.getString(index) : null;
    }

    private static long getLong(Cursor cursor, String column) {
        int index = cursor.getColumnIndex(column);
        return index >= 0 && !cursor.isNull(index) ? cursor.getLong(index) : 0L;
    }
}
