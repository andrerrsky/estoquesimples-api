import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { ApiError, api } from '../api/client';
import type { CustomerDetail, Movement, Page } from '../api/types';
import { Icon } from '../components/Icon';
import { PeriodPicker } from '../components/PeriodPicker';
import {
  Card,
  Chips,
  ConfirmDialog,
  Empty,
  Field,
  Meter,
  Modal,
  Notice,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Tile,
  useToast,
  CancelButton,
} from '../components/ui';
import { maskDocument, maskPhone, useCustomers, whatsappLink, type CustomerSort } from '../lib/customers';
import { track } from '../lib/analytics';
import { newId } from '../lib/device';
import { checkEmail, focusFirstError, splitServerError } from '../lib/form-errors';
import { fmtDate, fmtDateTime, fmtInteger, fmtMoney, fmtQuantity, plural } from '../lib/format';
import { inventoryKeys, useDebounced, useInvalidateInventory } from '../lib/inventory';
import { periodBounds, periodKey, periodParams, periodText, usePeriodParam } from '../lib/period';
import { useCurrentWorkspace } from '../workspace/WorkspaceProvider';
import '../styles/pages-stock.css';

/**
 * Clientes da empresa. É opcional: quem não cadastra ninguém continua
 * usando o estoque como sempre, e o campo de cliente nem aparece na saída.
 * A ficha (`/app/clientes/:id`) tem endereço próprio para dar para abrir a
 * partir do histórico e do relatório.
 */
export function CustomersPage() {
  const { customerId } = useParams();
  return customerId ? <CustomerRecord customerId={customerId} /> : <CustomerList />;
}

const CUSTOMER_FIELDS = ['name', 'phone', 'email', 'document', 'note'] as const;
type CustomerField = (typeof CUSTOMER_FIELDS)[number];

/** Limite do plano gratuito (null = sem limite). */
function useCustomerLimit() {
  const { entitlement } = useCurrentWorkspace();
  const limit = entitlement?.limits.customers ?? null;
  const used = entitlement?.usage.customers ?? 0;
  return { limit, used, atLimit: limit !== null && used >= limit };
}

function CustomerList() {
  const { workspaceId, base, can, currency, words, internalUse } = useCurrentWorkspace();
  const navigate = useNavigate();
  // Busca e ordem na URL: abrir uma ficha e voltar devolve a lista como estava.
  const [params, setParams] = useSearchParams();
  const urlSort = params.get('ordem');
  const sort: CustomerSort = urlSort === 'value' || urlSort === 'recent' ? urlSort : 'name';
  const [search, setSearch] = useState(params.get('q') ?? '');
  const setParam = (key: string, value: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  const setSort = (value: CustomerSort) => setParam('ordem', value === 'name' ? '' : value);
  const [creating, setCreating] = useState(false);
  const q = useDebounced(search.trim());
  useEffect(() => {
    if (q !== (params.get('q') ?? '')) setParam('q', q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  const query = useCustomers(workspaceId, base, { sort, q });
  const { limit, used, atLimit } = useCustomerLimit();
  const canCreate = can('movimentacoes.saida');
  const sorts: Array<{ key: CustomerSort; label: string }> = [
    { key: 'name', label: 'Nome' },
    { key: 'value', label: words.sortMost },
    { key: 'recent', label: words.sortRecent },
  ];

  const items = query.data?.items ?? [];
  const firstLoad = query.data !== undefined && !q;
  // Sem cliente nenhum e sem busca: a tela vira o convite.
  const none = firstLoad && items.length === 0;

  const viewed = useRef(false);
  useEffect(() => {
    if (!firstLoad || viewed.current) return;
    viewed.current = true;
    track('customers.viewed', { customers: query.data?.total ?? 0 });
  }, [firstLoad, query.data?.total]);

  const newButton = canCreate && (
    atLimit ? (
      <Link to="/app/plano?origem=clientes_limite" className="btn btn--primary">
        <Icon name="plus" size={16} /> Novo {words.one}
      </Link>
    ) : (
      <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>
        <Icon name="plus" size={16} /> Novo {words.one}
      </button>
    )
  );

  return (
    <div className="page">
      <PageHeader title={words.Many} subtitle={words.subtitle} actions={!none ? newButton : undefined} />

      {limit !== null && !none && (
        atLimit ? (
          <Notice
            tone="warning"
            title={`${fmtInteger(used)} de ${fmtInteger(limit)} ${words.many} do plano gratuito`}
            action={<Link to="/app/plano?origem=clientes_limite" className="btn btn--primary btn--sm">Ver plano Equipe</Link>}
          >
            Para cadastrar mais, assine o Equipe: {words.many} sem limite.
          </Notice>
        ) : (
          <div className="customer-limit caption">
            <span>{fmtInteger(used)} de {fmtInteger(limit)} {words.many} no plano gratuito</span>
            <Meter value={used} max={limit} label="Uso do plano gratuito" />
          </div>
        )
      )}

      {none ? (
        <Card>
          <Empty icon="users" title={words.emptyTitle} actions={newButton || undefined}>
            {words.emptyText}
            <br />
            É opcional: sem {words.many}, a saída continua igual.
          </Empty>
        </Card>
      ) : (
        <>
          <div className="toolbar">
            <SearchInput value={search} onChange={setSearch} placeholder="Buscar por nome, telefone ou e-mail" />
          </div>
          <Chips label="Ordenar" value={sort} onChange={setSort} items={sorts} />

          <Card flush className={query.isPlaceholderData ? 'is-stale' : ''}>
            {query.isLoading || (query.error && !query.data) ? (
              <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} />
            ) : items.length === 0 ? (
              <Empty icon="search" title={`Nenhum ${words.one} encontrado`}>Confira a busca.</Empty>
            ) : (
              <>
                <div className="table-wrap hide-mobile">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>{words.One}</th>
                        <th>Telefone</th>
                        <th className="num">{words.Exits}</th>
                        <th className="num">Valor</th>
                        <th>Última {words.exit}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((customer) => (
                        <tr key={customer.id} className="clickable" onClick={() => navigate(`/app/clientes/${customer.id}`)}>
                          <td>
                            <Link to={`/app/clientes/${customer.id}`} className="strong" onClick={(event) => event.stopPropagation()}>
                              {customer.name}
                            </Link>
                            {customer.email && <div className="caption truncate">{customer.email}</div>}
                          </td>
                          <td className="nowrap">{customer.phone ?? <span className="muted">—</span>}</td>
                          <td className="num">{fmtInteger(customer.purchases)}</td>
                          <td className="num nowrap">{fmtMoney(customer.value, currency)}</td>
                          <td className="nowrap">{customer.lastPurchaseAt ? fmtDate(customer.lastPurchaseAt) : <span className="muted">{words.notYet}</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <ul className="list show-mobile">
                  {items.map((customer) => (
                    <li key={customer.id}>
                      <Link to={`/app/clientes/${customer.id}`} className="list__item">
                        <div className="list__main">
                          <div className="list__title truncate">{customer.name}</div>
                          <div className="list__sub">
                            {customer.purchases > 0
                              ? `${plural(customer.purchases, words.exit, words.exits)} · última em ${fmtDate(customer.lastPurchaseAt)}`
                              : words.notYet}
                          </div>
                        </div>
                        <div className="list__meta strong">{fmtMoney(customer.value, currency)}</div>
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
        </>
      )}

      <CustomerForm open={creating} onClose={() => setCreating(false)} onSaved={(customer) => navigate(`/app/clientes/${customer.id}`)} />
    </div>
  );
}

/**
 * Cadastro e edição. O id nasce aqui (como no app) para que repetir o envio
 * depois de uma falha de rede não crie o mesmo cliente duas vezes.
 */
export function CustomerForm({
  open,
  onClose,
  onSaved,
  customer,
  initialName,
  from = 'list',
}: {
  open: boolean;
  onClose: () => void;
  onSaved?: (customer: CustomerDetail) => void;
  customer?: CustomerDetail;
  initialName?: string;
  from?: 'list' | 'sale';
}) {
  const { workspaceId, base, words } = useCurrentWorkspace();
  const invalidate = useInvalidateInventory(workspaceId);
  const toast = useToast();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [document, setDocument] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Partial<Record<CustomerField, string>>>({});
  const [limitHit, setLimitHit] = useState(false);
  const [id, setId] = useState(newId);

  useEffect(() => {
    if (!open) return;
    setName(customer?.name ?? initialName ?? '');
    setPhone(customer?.phone ?? '');
    setEmail(customer?.email ?? '');
    setDocument(customer?.document ?? '');
    setNote(customer?.note ?? '');
    setError(null);
    setErrors({});
    setLimitHit(false);
    setId(newId());
    // Só ao abrir: a ficha se atualiza sozinha e não pode apagar o que está sendo digitado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, customer?.id, initialName]);

  const save = useMutation({
    mutationFn: () => {
      // Campo vazio vira null: apaga o dado na edição em vez de guardar "".
      const body = { name: name.trim(), phone: phone.trim() || null, email: email.trim() || null, document: document.trim() || null, note: note.trim() || null };
      return customer
        ? api.patch<CustomerDetail>(`${base}/customers/${customer.id}`, body)
        : api.post<CustomerDetail>(`${base}/customers`, { id, ...body });
    },
    onSuccess: (saved) => {
      invalidate();
      if (customer) {
        track('customer.updated');
        toast.success(`Dados do ${words.one} salvos.`);
      } else {
        track('customer.created', { from });
        toast.success(`${saved.name} cadastrado.`);
      }
      onSaved?.(saved);
      onClose();
    },
    onError: (caught) => {
      if (caught instanceof ApiError && caught.code === 'PLAN_LIMIT_REACHED') {
        setLimitHit(true);
        return;
      }
      const refused = splitServerError(caught, CUSTOMER_FIELDS);
      setErrors(refused.fields);
      setError(refused.message);
      if (!refused.message) focusFirstError();
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Partial<Record<CustomerField, string>> = {};
    if (!name.trim()) found.name = `Informe o nome do ${words.one}.`;
    const wrongEmail = checkEmail(email);
    if (wrongEmail) found.email = wrongEmail;
    setErrors(found);
    setError(null);
    if (Object.keys(found).length > 0) {
      focusFirstError();
      return;
    }
    save.mutate();
  };

  return (
    <Modal open={open} onClose={onClose} busy={save.isPending} guard={!limitHit} title={customer ? `Editar ${words.one}` : `Novo ${words.one}`} description={customer ? undefined : 'Só o nome é obrigatório.'}>
      {limitHit ? (
        <div className="stack">
          <Notice tone="warning" title="Limite do plano gratuito">
            O gratuito guarda até 5 {words.many}. No Equipe, não há limite.
          </Notice>
          <div className="row row--end">
            <button type="button" className="btn btn--ghost" onClick={onClose}>Agora não</button>
            <Link to="/app/plano?origem=clientes_limite" className="btn btn--primary" onClick={onClose}>Ver o plano Equipe</Link>
          </div>
        </div>
      ) : (
        <form className="stack" onSubmit={submit} noValidate>
          <Field label="Nome" error={errors.name}>
            <input className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={200} autoFocus required />
          </Field>
          <div className="grid grid--2">
            <Field label="Telefone" error={errors.phone} optional>
              <input className="input" type="tel" inputMode="tel" value={phone} onChange={(event) => setPhone(maskPhone(event.target.value))} placeholder="(11) 91234-5678" maxLength={40} />
            </Field>
            <Field label="E-mail" error={errors.email} check={checkEmail} optional>
              <input className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={200} />
            </Field>
          </div>
          <Field label={words.document} error={errors.document} optional>
            <input className="input" inputMode="numeric" value={document} onChange={(event) => setDocument(maskDocument(event.target.value))} maxLength={40} />
          </Field>
          <Field label="Observação" error={errors.note} optional hint={words.noteHint}>
            <textarea className="input" rows={3} value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} />
          </Field>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="row row--end">
            <CancelButton disabled={save.isPending} />
            <button type="submit" className="btn btn--primary" disabled={save.isPending}>
              {save.isPending ? 'Salvando…' : customer ? 'Salvar' : 'Cadastrar'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

const HISTORY_PAGE_SIZE = 15;

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function CustomerRecord({ customerId }: { customerId: string }) {
  const { workspaceId, base, can, currency, words, internalUse } = useCurrentWorkspace();
  const invalidate = useInvalidateInventory(workspaceId);
  const toast = useToast();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [page, setPage] = useState(1);
  const [period, setPeriod] = usePeriodParam('all');
  const key = periodKey(period);

  // Trocar o período volta a lista de compras para a primeira página.
  useEffect(() => setPage(1), [key]);

  const detail = useQuery({
    queryKey: [...inventoryKeys.customers(workspaceId), 'detail', customerId, key],
    queryFn: () => api.get<CustomerDetail>(`${base}/customers/${customerId}`, periodParams(period)),
    placeholderData: keepPreviousData,
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2,
  });
  const bounds = periodBounds(period);
  const history = useQuery({
    queryKey: [...inventoryKeys.movements(workspaceId), 'customer', customerId, key, page],
    queryFn: () => api.get<Page<Movement>>(`${base}/movements`, { customerId, page, pageSize: HISTORY_PAGE_SIZE, from: bounds.from, to: bounds.to }),
    placeholderData: keepPreviousData,
    enabled: can('movimentacoes.ver'),
  });

  const customer = detail.data;
  const crumbs = [{ label: words.Many, to: '/app/clientes' }, { label: customer?.name ?? words.One }];

  if (!customer) {
    const notFound = detail.error instanceof ApiError && detail.error.status === 404;
    return (
      <div className="page">
        <PageHeader title={words.One} crumbs={crumbs} />
        <Card flush>
          {notFound ? (
            <Empty icon="users" title={`${words.One} não encontrado`} actions={<Link to="/app/clientes" className="btn btn--secondary">Ver {words.many}</Link>}>
              Ele pode ter sido excluído. As {words.sales} continuam no histórico.
            </Empty>
          ) : (
            <QueryState loading={detail.isLoading} error={detail.error} onRetry={() => void detail.refetch()} />
          )}
        </Card>
      </div>
    );
  }

  const text = periodText(period);
  const never = customer.lifetimePurchases === 0;
  const ticket = customer.purchases > 0 ? customer.value / customer.purchases : 0;
  const whatsapp = whatsappLink(customer.phone);
  const topMax = Math.max(1, ...customer.topProducts.map((product) => product.value || product.units));
  const contact = [customer.phone, customer.email, customer.document].filter(Boolean).join(' · ');
  // O Histórico abre no mesmo recorte de datas da ficha.
  const historyLink = `/app/historico?cliente=${customer.id}${customer.range.from ? `&de=${customer.range.from}&ate=${customer.range.to}` : ''}`;
  const nothingHere = never ? `Nenhuma ${words.exit} ainda.` : `Nenhuma ${words.exit} ${text}.`;

  const remove = async () => {
    await api.delete(`${base}/customers/${customer.id}`);
    track('customer.deleted');
    invalidate();
    toast.success(`${customer.name} excluído. As ${words.sales} continuam no histórico.`);
    navigate('/app/clientes');
  };

  return (
    <div className="page">
      <PageHeader
        title={customer.name}
        subtitle={contact || undefined}
        crumbs={crumbs}
        actions={
          <>
            {whatsapp && (
              <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="btn btn--secondary">
                <Icon name="phone" size={16} /> WhatsApp
              </a>
            )}
            {can('movimentacoes.saida') && (
              <button type="button" className="btn btn--secondary" onClick={() => setEditing(true)}>
                <Icon name="edit" size={16} /> Editar
              </button>
            )}
            {can('produtos.excluir') && (
              <button type="button" className="btn btn--ghost" onClick={() => setDeleting(true)} aria-label={`Excluir ${words.one}`}>
                <Icon name="trash" size={16} />
              </button>
            )}
          </>
        }
      />

      {!never && <PeriodPicker value={period} onChange={setPeriod} label={`Período das ${words.exits}`} />}

      <div className="grid grid--tiles" style={{ opacity: detail.isPlaceholderData ? 0.6 : 1 }}>
        <Tile label={words.Exits} value={fmtInteger(customer.purchases)} foot={customer.purchases > 0 ? `${fmtQuantity(customer.units)} ${customer.units === 1 ? 'unidade' : 'unidades'}` : capitalize(text)} />
        <Tile label={words.valueLabel} value={fmtMoney(customer.value, currency)} foot={`Preço da hora da ${words.sale}`} />
        <Tile label={words.average} value={customer.purchases > 0 ? fmtMoney(ticket, currency) : '—'} foot={`Por ${words.exit}`} />
        <Tile
          label={`Última ${words.exit}`}
          value={customer.lastPurchaseAt ? fmtDate(customer.lastPurchaseAt) : '—'}
          foot={customer.firstPurchaseAt ? !internalUse ? `Cliente desde ${fmtDate(customer.firstPurchaseAt)}` : `Primeira em ${fmtDate(customer.firstPurchaseAt)}` : customer.createdAt ? `Cadastro em ${fmtDate(customer.createdAt)}` : undefined}
        />
      </div>

      {customer.note && (
        <Card title="Observação">
          <p style={{ whiteSpace: 'pre-wrap' }}>{customer.note}</p>
        </Card>
      )}

      {!never && (
        <Card title={words.topProducts} subtitle={capitalize(text)}>
          {customer.topProducts.length === 0 ? (
            <p className="muted">{nothingHere}</p>
          ) : (
            <div className="hbars">
              {customer.topProducts.map((product) => (
                <div key={product.productId ?? product.productName} className="hbar">
                  <div className="row row--between" style={{ gap: 8 }}>
                    <span className="truncate">{product.productName}</span>
                    <span className="caption nowrap">
                      {fmtQuantity(product.units)} {product.unit || 'un'} · {fmtMoney(product.value, currency)}
                    </span>
                  </div>
                  <div className="hbar__track">
                    <div className="hbar__fill" style={{ width: `${Math.max(4, Math.round(((product.value || product.units) / topMax) * 100))}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {can('movimentacoes.ver') && (
        <Card
          flush
          title={words.Exits}
          subtitle={never ? undefined : capitalize(text)}
          actions={history.data && history.data.total > 0 ? <Link to={historyLink} className="btn btn--ghost btn--sm">Ver no Histórico</Link> : undefined}
        >
          {history.isLoading || (history.error && !history.data) ? (
            <QueryState loading={history.isLoading} error={history.error} onRetry={() => void history.refetch()} />
          ) : (history.data?.items.length ?? 0) === 0 ? (
            never ? (
              <Empty icon="history" title={`Nenhuma ${words.exit} ainda`} actions={<Link to="/app/estoque" className="btn btn--secondary btn--sm">Ir para o estoque</Link>}>
                Na saída do produto, escolha {customer.name} em “{words.One}”.
              </Empty>
            ) : (
              <Empty icon="history" title={nothingHere} />
            )
          ) : (
            <>
              <ul className="list" style={{ opacity: history.isPlaceholderData ? 0.6 : 1 }}>
                {history.data!.items.map((movement) => {
                  const reversal = movement.reversesMovementId !== null;
                  const units = Math.abs(movement.quantity);
                  const value = movement.unitValue !== null && movement.unitValue !== undefined ? units * movement.unitValue : null;
                  return (
                    <li key={movement.id} className="list__item">
                      <div className="list__main">
                        <div className={`list__title truncate ${movement.reversedBy ? 'muted' : ''}`} style={movement.reversedBy ? { textDecoration: 'line-through' } : undefined}>
                          {reversal ? 'Estorno: ' : ''}{movement.productName}
                        </div>
                        <div className="list__sub">
                          {fmtDateTime(movement.occurredAt)}
                          {movement.createdByName ? ` · ${movement.createdByName}` : ''}
                          {movement.reversedBy ? ' · estornada' : ''}
                          {movement.note ? ` · ${movement.note}` : ''}
                        </div>
                      </div>
                      <div className="list__meta" style={{ textAlign: 'right' }}>
                        <div className="strong nowrap">{fmtQuantity(units)} {movement.unit || 'un'}</div>
                        {value !== null && <div className="caption nowrap">{fmtMoney(value, currency)}</div>}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <Pagination page={page} pageSize={HISTORY_PAGE_SIZE} total={history.data!.total} onPage={setPage} />
            </>
          )}
        </Card>
      )}

      <CustomerForm open={editing} onClose={() => setEditing(false)} customer={customer} />
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title={`Excluir ${customer.name}?`}
        description={`Ele sai da lista. As ${words.sales} continuam no histórico e nos relatórios, com o nome.`}
        confirmLabel={`Excluir ${words.one}`}
        danger
        onConfirm={remove}
      />
    </div>
  );
}
