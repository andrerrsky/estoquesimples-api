package br.com.gameloop.estoquesimples;

import android.app.Activity;
import android.text.InputType;
import android.widget.ArrayAdapter;
import android.widget.AutoCompleteTextView;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.google.android.material.textfield.TextInputLayout;

import java.util.ArrayList;
import java.util.List;

import br.com.gameloop.estoquesimples.branding.BrandStore;
import br.com.gameloop.estoquesimples.data.Customer;
import br.com.gameloop.estoquesimples.data.CustomerRepository;

/**
 * Campo "Cliente (opcional)" no diálogo de saída.
 *
 * <p>Busca enquanto digita (sem acento e sem caixa) entre os clientes
 * cadastrados. Um nome que não está na lista não vira cliente sozinho — o
 * link abaixo do campo oferece cadastrar com o que foi digitado, e o campo já
 * volta preenchido.
 */
final class ClienteNaSaida {

    /** Devolvido por {@link #escolhido()} quando o campo tem erro. */
    static final String[] INVALIDO = new String[0];

    private final Activity activity;
    private final TextInputLayout layout;
    private final AutoCompleteTextView campo;
    private final List<Customer> clientes;
    private String uuidEscolhido;
    private TextView linkNovo;
    private final Palavras palavras;

    private ClienteNaSaida(Activity activity, TextInputLayout layout, AutoCompleteTextView campo,
                           List<Customer> clientes) {
        this.activity = activity;
        this.layout = layout;
        this.campo = campo;
        this.clientes = clientes;
        this.palavras = Palavras.de(activity);
    }

    /** Monta o campo, ou devolve {@code null} se a empresa não tem clientes. */
    static ClienteNaSaida montar(Activity activity, LinearLayout container) {
        List<Customer> clientes;
        try {
            synchronized (MainActivity.DB_LOCK) {
                if (MainActivity.stock == null) {
                    return null;
                }
                clientes = new CustomerRepository(MainActivity.stock).basicList();
            }
        } catch (RuntimeException e) {
            return null;
        }
        if (clientes.isEmpty()) {
            return null;
        }

        TextInputLayout layout = new TextInputLayout(activity);
        layout.setHint(Palavras.de(activity).Um + " (opcional)");
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = CustomerUi.dp(activity, 8);
        layout.setLayoutParams(lp);
        layout.setEndIconMode(TextInputLayout.END_ICON_CLEAR_TEXT);

        AutoCompleteTextView campo = new AutoCompleteTextView(layout.getContext());
        campo.setLayoutParams(new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        campo.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        campo.setThreshold(1);
        campo.setSingleLine(true);
        int p = CustomerUi.dp(activity, 16);
        campo.setPadding(p, p, p, p);
        layout.addView(campo);
        container.addView(layout);

        ClienteNaSaida c = new ClienteNaSaida(activity, layout, campo, clientes);
        c.ligarAdapter();

        TextView novo = new TextView(activity);
        novo.setText("+ Cadastrar " + c.palavras.um);
        novo.setTextColor(BrandStore.color(activity, R.color.color_accent));
        novo.setTypeface(null, android.graphics.Typeface.BOLD);
        // Área de toque confortável, com 8 dp de respiro do campo.
        novo.setPadding(0, CustomerUi.dp(activity, 8), 0, CustomerUi.dp(activity, 8));
        novo.setOnClickListener(v -> c.cadastrar());
        container.addView(novo);
        c.linkNovo = novo;
        return c;
    }

    private void ligarAdapter() {
        List<String> nomes = new ArrayList<>();
        for (Customer cl : clientes) {
            nomes.add(cl.name);
        }
        campo.setAdapter(new SemAcentoAdapter(activity, nomes));
        campo.setOnItemClickListener((parent, view, pos, id) -> {
            String nome = (String) parent.getItemAtPosition(pos);
            Customer achado = porNome(nome);
            uuidEscolhido = achado == null ? null : achado.uuid;
            layout.setError(null);
        });
        campo.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void afterTextChanged(android.text.Editable s) {
                layout.setError(null);
                Customer achado = porNome(s.toString());
                uuidEscolhido = achado == null ? null : achado.uuid;
                atualizarLink(s.toString().trim(), achado != null);
            }
        });
    }

    /** Empréstimo não tem cliente: a compra dele ficaria inflada. */
    void mostrar(boolean visivel) {
        layout.setVisibility(visivel ? android.view.View.VISIBLE : android.view.View.GONE);
        linkNovo.setVisibility(layout.getVisibility());
    }

    /** "+ Cadastrar “Carla”" quando o nome digitado ainda não existe. */
    private void atualizarLink(String texto, boolean existe) {
        if (linkNovo == null) {
            return;
        }
        linkNovo.setText(texto.isEmpty() || existe
                ? "+ Cadastrar " + palavras.um
                : "+ Cadastrar \u201c" + texto + "\u201d");
    }

    private void cadastrar() {
        CustomerUi.showForm(activity, null, campo.getText().toString(), "movement", (uuid, nome) -> {
            clientes.add(Customer.draft(uuid, nome, null, null, null, null));
            ligarAdapter();
            campo.setText(nome);
            campo.dismissDropDown();
            uuidEscolhido = uuid;
            layout.setError(null);
        });
    }

    private Customer porNome(String nome) {
        String alvo = CustomerRepository.fold(nome == null ? "" : nome.trim());
        if (alvo.isEmpty()) {
            return null;
        }
        for (Customer c : clientes) {
            if (CustomerRepository.fold(c.name).equals(alvo)) {
                return c;
            }
        }
        return null;
    }

    /**
     * @return {uuid, nome} do cliente escolhido; {@code null} se o campo está
     * vazio; {@link #INVALIDO} se tem um nome que não está cadastrado (o erro
     * já fica no campo).
     */
    String[] escolhido() {
        String texto = campo.getText().toString().trim();
        if (texto.isEmpty()) {
            return null;
        }
        Customer achado = uuidEscolhido != null ? porUuid(uuidEscolhido) : porNome(texto);
        if (achado == null) {
            layout.setError(palavras.Um + " não cadastrado. Cadastre ou deixe vazio.");
            campo.requestFocus();
            return INVALIDO;
        }
        return new String[]{achado.uuid, achado.name};
    }

    /** O nome escolhido, para acompanhar a assinatura no uso interno; vazio se nenhum. */
    String nomeEscolhido() {
        Customer achado = uuidEscolhido != null ? porUuid(uuidEscolhido)
                : porNome(campo.getText().toString());
        return achado == null ? "" : achado.name;
    }

    /** Quem assina precisa dizer o nome: o rótulo deixa de dizer "opcional". */
    void obrigatorio(boolean sim) {
        layout.setHint(sim ? palavras.Um : palavras.Um + " (opcional)");
        if (!sim) layout.setError(null);
    }

    void erro(String mensagem) {
        layout.setError(mensagem);
        campo.requestFocus();
    }

    private Customer porUuid(String uuid) {
        for (Customer c : clientes) {
            if (c.uuid.equals(uuid)) {
                return c;
            }
        }
        return null;
    }

    /** Sugestões que ignoram acento e caixa e acham o termo em qualquer parte do nome. */
    static final class SemAcentoAdapter extends ArrayAdapter<String> {
        private final List<String> todos;

        SemAcentoAdapter(Activity activity, List<String> nomes) {
            super(activity, android.R.layout.simple_dropdown_item_1line, new ArrayList<>(nomes));
            this.todos = new ArrayList<>(nomes);
        }

        @Override
        public android.widget.Filter getFilter() {
            return new android.widget.Filter() {
                @Override
                protected FilterResults performFiltering(CharSequence constraint) {
                    List<String> achados = new ArrayList<>();
                    String termo = CustomerRepository.fold(constraint == null ? "" : constraint.toString().trim());
                    for (String nome : todos) {
                        if (termo.isEmpty() || CustomerRepository.fold(nome).contains(termo)) {
                            achados.add(nome);
                        }
                    }
                    FilterResults r = new FilterResults();
                    r.values = achados;
                    r.count = achados.size();
                    return r;
                }

                @Override
                @SuppressWarnings("unchecked")
                protected void publishResults(CharSequence constraint, FilterResults results) {
                    clear();
                    if (results.values != null) {
                        addAll((List<String>) results.values);
                    }
                    notifyDataSetChanged();
                }

                @Override
                public CharSequence convertResultToString(Object resultValue) {
                    return (String) resultValue;
                }
            };
        }
    }
}
