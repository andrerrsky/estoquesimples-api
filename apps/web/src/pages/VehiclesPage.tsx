import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';

import { api } from '../api/client';
import type { Vehicle, VehicleDetail } from '../api/types';
import { FeatureOff } from '../components/FeatureOffer';
import { Icon } from '../components/Icon';
import { Badge, CancelButton, Card, ConfirmDialog, Drawer, Empty, Field, Meter, Modal, Notice, PageHeader, QueryState, useToast } from '../components/ui';
import { track } from '../lib/analytics';
import { newId } from '../lib/device';
import { focusFirstError, splitServerError } from '../lib/form-errors';
import { fmtDateTime, fmtStock, numberInput, parseKg, plural } from '../lib/format';
import { inventoryKeys, useInvalidateInventory } from '../lib/inventory';
import { fmtKg, overBy, useVehicles } from '../lib/vehicles';
import { useCurrentWorkspace } from '../workspace/WorkspaceProvider';

import '../styles/pages-stock.css';

/** Caminhões e a carga de hoje de cada um. */
export function VehiclesPage() {
  const { workspaceId, base, tracksVehicles, vehiclesEnabled, can } = useCurrentWorkspace();
  const invalidate = useInvalidateInventory(workspaceId);
  const toast = useToast();
  const list = useVehicles(workspaceId, base, tracksVehicles);
  const [form, setForm] = useState<{ vehicle: Vehicle | null } | null>(null);
  const [opened, setOpened] = useState<Vehicle | null>(null);
  const [closing, setClosing] = useState<Vehicle | null>(null);
  const [deleting, setDeleting] = useState<Vehicle | null>(null);

  const total = list.data?.items.length;
  const viewed = useRef(false);
  useEffect(() => {
    if (total === undefined || viewed.current) return;
    viewed.current = true;
    track('vehicles.viewed', { vehicles: total });
  }, [total]);

  if (!tracksVehicles) {
    return (
      <FeatureOff title="Caminhões" icon="truck">
        Ligue em Opções para cadastrar seus caminhões, escolher um na saída e saber quando a carga passa do peso.
      </FeatureOff>
    );
  }

  const items = list.data?.items ?? [];
  const canEdit = vehiclesEnabled && can('movimentacoes.saida');
  const canDelete = can('produtos.excluir');
  const newButton = canEdit && (
    <button type="button" className="btn btn--primary" onClick={() => setForm({ vehicle: null })}>
      <Icon name="plus" size={16} /> Novo caminhão
    </button>
  );

  return (
    <div className="page">
      <PageHeader title="Caminhões" subtitle="Quanto cada um aguenta e o que já está na carga de hoje" actions={items.length > 0 ? newButton : undefined} />

      {!vehiclesEnabled && (
        <Notice tone="info" action={<Link to="/app/plano?origem=caminhoes" className="btn btn--secondary btn--sm">Ver o plano</Link>}>
          O controle de caminhões faz parte do plano Equipe. O que você já cadastrou continua guardado.
        </Notice>
      )}

      {list.isLoading || (list.error && !list.data) ? (
        <Card>
          <QueryState loading={list.isLoading} error={list.error} onRetry={() => void list.refetch()} />
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <Empty icon="truck" title="Cadastre seu primeiro caminhão" actions={newButton || undefined}>
            Informe quantos quilos ele aguenta. Ao dar saída, escolha o caminhão: o sistema soma a carga e avisa se passar do peso.
          </Empty>
        </Card>
      ) : (
        <ul className="vehicle-grid">
          {items.map((vehicle) => {
            const over = overBy(vehicle.maxWeightKg, vehicle.load.weightKg);
            return (
              <li key={vehicle.id} className={`card vehicle-card ${over > 0 ? 'vehicle-card--over' : ''}`}>
                <div className="vehicle-card__head">
                  <span className="vehicle-card__icon" aria-hidden="true"><Icon name="truck" size={20} /></span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <h2 className="vehicle-card__name">{vehicle.name}</h2>
                    <div className="caption">
                      {[vehicle.plate, vehicle.maxWeightKg !== null ? `aguenta ${fmtKg(vehicle.maxWeightKg)}` : 'sem limite informado'].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  {canEdit && (
                    <button type="button" className="icon-btn" aria-label={`Editar ${vehicle.name}`} onClick={() => setForm({ vehicle })}>
                      <Icon name="edit" size={17} />
                    </button>
                  )}
                  {canDelete && (
                    <button type="button" className="icon-btn" aria-label={`Excluir ${vehicle.name}`} onClick={() => setDeleting(vehicle)}>
                      <Icon name="trash" size={17} />
                    </button>
                  )}
                </div>

                <div>
                  <div className="vehicle-card__load">
                    <strong>{fmtKg(vehicle.load.weightKg)}</strong>
                    {vehicle.maxWeightKg !== null && <span className="muted">de {fmtKg(vehicle.maxWeightKg)}</span>}
                    {over > 0 && <Badge tone="error">Passou {fmtKg(over)}</Badge>}
                  </div>
                  {vehicle.maxWeightKg !== null && <Meter value={vehicle.load.weightKg} max={vehicle.maxWeightKg} label={`Carga de ${vehicle.name}`} />}
                  <p className="caption" style={{ marginTop: 8 }}>
                    {vehicle.load.items === 0 ? 'Nada na carga de hoje.' : `${plural(vehicle.load.items, 'saída', 'saídas')} na carga de hoje`}
                    {vehicle.load.itemsWithoutWeight > 0 && ` · ${plural(vehicle.load.itemsWithoutWeight, 'sem peso informado', 'sem peso informado')}`}
                  </p>
                </div>

                {vehicle.load.items > 0 && (
                  <div className="row row--wrap" style={{ gap: 8 }}>
                    <button type="button" className="btn btn--secondary btn--sm" onClick={() => setOpened(vehicle)}>Ver carga</button>
                    {canEdit && <button type="button" className="btn btn--ghost btn--sm" onClick={() => setClosing(vehicle)}>Começar nova carga</button>}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {items.length > 0 && (
        <p className="caption">A carga soma as saídas de hoje e recomeça a cada dia. Se o caminhão faz mais de uma viagem, use “Começar nova carga” quando ele sair.</p>
      )}

      <VehicleForm state={form} base={base} onClose={() => setForm(null)} onSaved={invalidate} />
      <LoadDrawer vehicle={opened} onClose={() => setOpened(null)} />
      <ConfirmDialog
        open={closing !== null}
        onClose={() => setClosing(null)}
        title="Começar nova carga?"
        description={closing ? <>As próximas saídas de <strong>{closing.name}</strong> contam do zero. As {fmtKg(closing.load.weightKg)} que já saíram continuam no histórico.</> : undefined}
        confirmLabel="Começar nova carga"
        onConfirm={async () => {
          if (!closing) return;
          await api.post(`${base}/vehicles/${closing.id}/new-load`);
          track('vehicle.load_started');
          invalidate();
          toast.success(`${closing.name} com a carga zerada.`);
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="Excluir caminhão?"
        description={deleting ? <><strong>{deleting.name}</strong> sai da lista. As saídas feitas com ele continuam no histórico.</> : undefined}
        confirmLabel="Excluir"
        danger
        onConfirm={async () => {
          if (!deleting) return;
          await api.delete(`${base}/vehicles/${deleting.id}`);
          invalidate();
          toast.success('Caminhão excluído.');
        }}
      />
    </div>
  );
}

function VehicleForm({ state, base, onClose, onSaved }: { state: { vehicle: Vehicle | null } | null; base: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const vehicle = state?.vehicle ?? null;
  const [name, setName] = useState('');
  const [plate, setPlate] = useState('');
  const [max, setMax] = useState('');
  const [note, setNote] = useState('');
  const [id, setId] = useState(newId);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ name?: string; maxWeightKg?: string; plate?: string; note?: string }>({});

  useEffect(() => {
    if (!state) return;
    setErrors({});
    setName(state.vehicle?.name ?? '');
    setPlate(state.vehicle?.plate ?? '');
    setMax(state.vehicle?.maxWeightKg != null ? numberInput(state.vehicle.maxWeightKg) : '');
    setNote(state.vehicle?.note ?? '');
    setId(newId());
    setError(null);
  }, [state]);

  const save = useMutation({
    mutationFn: (maxWeightKg: number | null) => {
      const body = { name: name.trim(), plate: plate.trim() || null, maxWeightKg, note: note.trim() || null };
      return vehicle ? api.patch<VehicleDetail>(`${base}/vehicles/${vehicle.id}`, body) : api.post<VehicleDetail>(`${base}/vehicles`, { id, ...body });
    },
    onSuccess: (saved) => {
      onSaved();
      if (!vehicle) track('vehicle.created', { has_limit: saved.maxWeightKg !== null });
      toast.success(vehicle ? 'Caminhão atualizado.' : `${saved.name} cadastrado.`);
      onClose();
    },
    onError: (caught) => {
      const refused = splitServerError(caught, ['name', 'maxWeightKg', 'plate', 'note'] as const);
      setErrors(refused.fields);
      setError(refused.message);
      if (!refused.message) focusFirstError();
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const weight = parseKg(max);
    const found = {
      ...(name.trim() ? {} : { name: 'Informe o nome do caminhão.' }),
      ...(weight !== null && (Number.isNaN(weight) || weight <= 0) ? { maxWeightKg: 'Informe um peso maior que zero. Exemplo: 8000' } : {}),
    };
    setErrors(found);
    setError(null);
    if (Object.keys(found).length > 0) return focusFirstError();
    save.mutate(weight);
  };

  return (
    <Modal open={state !== null} onClose={onClose} busy={save.isPending} title={vehicle ? 'Editar caminhão' : 'Novo caminhão'}>
      <form className="stack" onSubmit={submit}>
        {error && <Notice tone="error">{error}</Notice>}
        <Field label="Nome" error={errors.name}>
          <input className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={200} autoFocus placeholder="Ex.: Mercedes azul" />
        </Field>
        <div className="form-grid">
          <Field label="Peso máximo (kg)" error={errors.maxWeightKg} optional hint="Quanto ele aguenta de carga.">
            <input className="input num" value={max} onChange={(event) => setMax(event.target.value)} inputMode="decimal" placeholder="Ex.: 8000" />
          </Field>
          <Field label="Placa" optional>
            <input className="input" value={plate} onChange={(event) => setPlate(event.target.value.toUpperCase())} maxLength={20} placeholder="ABC1D23" autoCapitalize="characters" />
          </Field>
        </div>
        <Field label="Observação" optional>
          <input className="input" value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} placeholder="Ex.: motorista, rota" />
        </Field>
        <div className="row row--end">
          <CancelButton disabled={save.isPending} />
          <button type="submit" className="btn btn--primary" disabled={save.isPending}>{save.isPending ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** O que está em cima do caminhão agora, saída por saída. */
function LoadDrawer({ vehicle, onClose }: { vehicle: Vehicle | null; onClose: () => void }) {
  const { workspaceId, base } = useCurrentWorkspace();
  const detail = useQuery({
    queryKey: [...inventoryKeys.vehicles(workspaceId), vehicle?.id],
    queryFn: () => api.get<VehicleDetail>(`${base}/vehicles/${vehicle?.id}`),
    enabled: vehicle !== null,
  });
  const items = detail.data?.loadItems ?? [];
  return (
    <Drawer
      open={vehicle !== null}
      onClose={onClose}
      title={vehicle ? `Carga de ${vehicle.name}` : ''}
      subtitle={detail.data ? `${fmtKg(detail.data.load.weightKg)}${detail.data.maxWeightKg !== null ? ` de ${fmtKg(detail.data.maxWeightKg)}` : ''}` : undefined}
      footer={vehicle ? <Link to={`/app/historico?caminhao=${vehicle.id}`} className="btn btn--secondary" onClick={onClose}>Ver todas as saídas</Link> : undefined}
    >
      {detail.isLoading || (detail.error && !detail.data) ? (
        <QueryState loading={detail.isLoading} error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <div className="list" style={{ margin: '0 calc(var(--card-padding) * -1)' }}>
          {items.map((item) => (
            <div key={item.id} className="list__item">
              <div className="list__main">
                <div className="list__title">{item.productName}</div>
                <div className="list__sub">
                  {fmtDateTime(item.occurredAt)}
                  {item.customerName && ` · ${item.customerName}`}
                </div>
              </div>
              <div className="list__meta">
                <strong className="nowrap">{item.weightKg === null ? 'Sem peso' : fmtKg(item.weightKg)}</strong>
                <div className="caption nowrap">{fmtStock(item.quantity, item.unit)}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </Drawer>
  );
}
