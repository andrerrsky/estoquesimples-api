package br.com.gameloop.estoquesimples;

import android.app.Activity;
import android.view.View;
import android.widget.TextView;

import com.google.android.material.textfield.TextInputLayout;

import br.com.gameloop.estoquesimples.data.Product;
import br.com.gameloop.estoquesimples.data.Quantities;
import br.com.gameloop.estoquesimples.data.VehicleLoad;
import br.com.gameloop.estoquesimples.sync.CompanyOptions;

/**
 * Campo "Peso por unidade" do cadastro e da edição. Só aparece para quem
 * controla caminhões, e some quando a própria unidade já é peso (kg, g).
 */
final class WeightField {

    private WeightField() {
    }

    static void bind(Activity activity, TextInputLayout layout, TextView unidade) {
        if (layout == null || unidade == null || !CompanyOptions.canUseVehicles(activity)) {
            return;
        }
        Runnable pintar = () -> layout.setVisibility(
                VehicleLoad.soldByWeight(unidade.getText().toString()) ? View.GONE : View.VISIBLE);
        unidade.addTextChangedListener(new CampoMudou(pintar));
        pintar.run();
    }

    static String forEdit(String stored) {
        Double peso = Product.costOf(stored);
        return peso == null ? "" : VehicleLoad.editable(peso);
    }

    /** Fora da tela, fora da gravação: salvar não pode apagar o peso de quem desligou o controle. */
    static void put(android.content.ContentValues values, TextInputLayout layout) {
        if (layout == null || layout.getVisibility() != View.VISIBLE || layout.getEditText() == null) {
            return;
        }
        double peso = CurrencyHelper.parseCurrency(layout.getEditText().getText().toString().trim(), 0);
        if (peso > 0) {
            values.put("unit_weight_kg", Quantities.forStorage(peso));
        } else {
            values.putNull("unit_weight_kg");
        }
    }
}
