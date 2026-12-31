import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';

import { ApiError, api, errorMessage } from '../../api/client';
import type { Customer, Product } from '../../api/types';
import { track } from '../../lib/analytics';
import { newId } from '../../lib/device';
import { focusFirstError, splitServerError } from '../../lib/form-errors';
import { fmtDayMonth, fmtStock, parseKg, parseNumber } from '../../lib/format';
import { useCustomers } from '../../lib/customers';
import { useInvalidateInventory } from '../../lib/inventory';
import { overBy, unitWeightKg, useVehicles } from '../../lib/vehicles';
import { isSigned, type Strokes } from '../../lib/signature';
import { fractionMessage, hasFraction, isWholeUnit } from '../../lib/units';
import { useCurrentWorkspace } from '../../workspace/WorkspaceProvider';
import { useBorrowers } from '../../lib/loans';
import { SuggestInput } from '../SuggestInput';
import { CancelButton, Field, Modal, Notice, useToast } from '../ui';
import { batchError, BatchFields, batchPayload, EMPTY_BATCH, type BatchInput } from './BatchFields';
import { CustomerPicker } from './CustomerPicker';
import { EMPTY_LOAN, LoanFields, type LoanInput } from './LoanFields';
import { SignaturePad } from './Signature';
import { EMPTY_VEHICLE, exitWeight, VehicleFields, type VehicleInput } from './VehicleFields';

import '../../styles/pages-stock.css';

/**
 * Entrada ou saída de estoque. Depois de registrar, o aviso traz "Desfazer"
 * por 15 segundos — que grava o estorno, como no app, em vez de apagar.
 */
export function MovementDialog({ product, type, onClose }: { product: Product | null; type: 'entrada' | 'saida'; onClose: () => void }) {
  const { workspaceId, base, tracksBatches, tracksLoans, tracksVehicles, tracksSignatures, signaturesEnabled, loansEnabled, vehiclesEnabled, internalUse, words } = useCurrentWorkspace();
  const toast = useToast();
  const invalidate = useInvalidateInventory(workspaceId);
  const [quantity, setQuantity] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState('');
  const [batch, setBatch] = useState<BatchInput>(EMPTY_BATCH);
  const [error, setError] = useState<string | null>(null);
  const [quantityError, setQuantityError] = useState<string | undefined>(undefined);
  const [weightError, setWeightError] = useState<string | undefined>(undefined);
  const [movementId, setMovementId] = useState(newId);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [customerLimit, setCustomerLimit] = useState(false);
  const open = product !== null;
  // Clientes só interessam na saída. Regra do dono: se a empresa não tem
  // nenhum cliente cadastrado, o campo não aparece — quem não usa clientes
  // não ganha um passo a mais na venda. A lista fica em cache (30 s), então
  // abrir várias saídas seguidas não refaz a consulta.
  const customers = useCustomers(workspaceId, base, { enabled: open && type === 'saida' });
  const customerItems = customers.data?.items ?? [];
  const today = new Date().toLocaleDateString('en-CA');
  // Controles opcionais (Opções + plano). Desligados, a saída é a de sempre.
  const showLoan = type === 'saida' && tracksLoans && loansEnabled;
  const showVehicle = type === 'saida' && tracksVehicles && vehiclesEnabled;
  const [loan, setLoan] = useState<LoanInput>(EMPTY_LOAN);
  const [loanError, setLoanError] = useState<string | undefined>(undefined);
  const [vehicle, setVehicle] = useState<VehicleInput>(EMPTY_VEHICLE);
  const vehicles = useVehicles(workspaceId, base, open && showVehicle);
  const lending = showLoan && loan.enabled;
  const showSignature = type === 'saida' && tracksSignatures && signaturesEnabled;
  const [takenBy, setTakenBy] = useState('');
  const [strokes, setStrokes] = useState<Strokes>([]);
  // O nome é opcional até alguém assinar; o rótulo do campo acompanha a regra.
  const signing = strokes.length > 0;
  // No uso interno, com funcionários cadastrados, quem retira é o próprio
  // "Funcionário": um campo só, e o nome vai junto com a assinatura.
  const staffIsTaker = internalUse && showSignature && customerItems.length > 0;
  const takers = useBorrowers(workspaceId, base, open && showSignature && !lending && !staffIsTaker);
  // No empréstimo o nome já é "Quem está levando": não se pergunta duas vezes.
  const person = lending ? loan.to.trim() : staffIsTaker ? (customer?.name ?? '') : showSignature ? takenBy.trim() : '';
  const signed = showSignature && isSigned(strokes);
  const chosenVehicle = showVehicle ? (vehicles.data?.items.find((item) => item.id === vehicle.vehicleId) ?? null) : null;
  const typed = parseNumber(quantity);
  const weight = product && chosenVehicle ? exitWeight(product, typed, vehicle.weight) : null;
  const countsToday = !date || date === today;
  const overweight = chosenVehicle !== null && countsToday && overBy(chosenVehicle.maxWeightKg, chosenVehicle.load.weightKg + (weight ?? 0)) > 0;
  // Emprestar não é vender: sem cliente, para a compra dele não ficar inflada.
  const showCustomer = type === 'saida' && customerItems.length > 0 && !lending;

  useEffect(() => {
    if (!open) return;
    setQuantity('');
    setNote('');
    setDate('');
    setBatch(EMPTY_BATCH);
    setError(null);
    setQuantityError(undefined);
    setWeightError(undefined);
    setMovementId(newId());
    setCustomer(null);
    setCustomerLimit(false);
    setLoan(EMPTY_LOAN);
    setLoanError(undefined);
    setVehicle(EMPTY_VEHICLE);
    setTakenBy('');
    setStrokes([]);
  }, [open, type, product?.id]);


  // "Cadastrar “nome”" no seletor: cria só com o nome e já escolhe. Os outros
  // dados ficam para a ficha do cliente, sem travar a venda.
  // O id fica preso ao nome: tentar de novo depois de uma falha não cadastra em dobro.
  const customerDraft = useRef<{ name: string; id: string } | null>(null);
  const createCustomer = useMutation({
    mutationFn: (name: string) => {
      if (customerDraft.current?.name !== name) customerDraft.current = { name, id: newId() };
      return api.post<Customer>(`${base}/customers`, { id: customerDraft.current.id, name });
    },
    onSuccess: (created) => {
      setCustomer(created);
      setLoanError(undefined);
      setCustomerLimit(false);
      track('customer.created', { from: 'sale' });
      void customers.refetch();
    },
    onError: (caught) => {
      if (caught instanceof ApiError && caught.code === 'PLAN_LIMIT_REACHED') setCustomerLimit(true);
      else setError(errorMessage(caught));
    },
  });

  const undo = useMutation({
    mutationFn: (id: string) => api.post<{ product: Product }>(`${base}/movements/${id}/cancel`, { note: 'Desfeita logo após o registro' }),
    onSuccess: (result) => {
      invalidate();
      toast.push(`Desfeito. Estoque de volta a ${fmtStock(result.product.quantity, result.product.unit)}.`);
    },
    onError: (caught) => toast.error(caught),
  });

  const save = useMutation({
    mutationFn: (amount: number) =>
      api.post<{ movementId: string; product: Product }>(`${base}/movements`, {
        id: movementId,
        productId: product?.id,
        type,
        quantity: amount,
        ...(note.trim() ? { note: note.trim() } : {}),
        // Dia escolhido entra ao meio-dia, como no app; hoje é "agora".
        ...(date && date !== today ? { occurredAt: new Date(`${date}T12:00:00`).toISOString() } : {}),
        // Lote só na entrada: a saída é decidida pela validade (FEFO), e a
        // API ignora o que vier aqui numa saída.
        ...(type === 'entrada' && tracksBatches ? batchPayload(batch) : {}),
        ...(showCustomer && customer ? { customerId: customer.id } : {}),
        ...(lending ? { loanTo: loan.to.trim(), ...(loan.dueOn ? { loanDueOn: loan.dueOn } : {}) } : {}),
        ...(!lending && person ? { takenBy: person } : {}),
        ...(signed ? { signature: strokes } : {}),
        ...(chosenVehicle ? { vehicleId: chosenVehicle.id, ...(weight !== null ? { weightKg: Math.round(weight * 10_000) / 10_000 } : {}) } : {}),
      }),
    onSuccess: (result, amount) => {
      invalidate();
      track('movement.created', { type });
      if (showCustomer && customer) track('customer.selected_on_sale');
      if (lending) track('loan.created', { has_due: loan.dueOn !== '' });
      if (showSignature && person) track('withdrawal.identified', { signed, loan: lending });
      if (chosenVehicle) track('vehicle.selected_on_sale', { overweight });
      const when = date && date !== today ? ` em ${fmtDayMonth(date)}` : '';
      const forWhom = person ? ` para ${person}` : showCustomer && customer ? ` para ${customer.name}` : '';
      const what = lending ? 'Empréstimo' : type === 'entrada' ? 'Entrada' : 'Saída';
      toast.push(`${what} de ${fmtStock(amount, result.product.unit)}${forWhom}${when} ${lending ? 'registrado' : 'registrada'}. Estoque agora: ${fmtStock(result.product.quantity, result.product.unit)}.`, {
        action: { label: 'Desfazer', onClick: () => undo.mutate(result.movementId) },
      });
      onClose();
    },
    onError: (caught) => {
      const refused = splitServerError(caught, ['quantity', 'weightKg', 'loanTo', 'takenBy'] as const);
      setQuantityError(refused.fields.quantity);
      setWeightError(refused.fields.weightKg);
      setLoanError(refused.fields.loanTo ?? refused.fields.takenBy);
      setError(refused.message);
      if (!refused.message) focusFirstError();
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!product) return;
    const amount = parseNumber(quantity);
    // Cada tentativa começa limpa: um aviso já resolvido não fica ao lado do novo.
    setError(null);
    setLoanError(undefined);
    setQuantityError(undefined);
    setWeightError(undefined);
    // Todos de uma vez: a pessoa corrige tudo antes de tentar de novo.
    const wrongAmount =
      amount === null || Number.isNaN(amount) || amount <= 0
        ? 'Informe uma quantidade maior que zero.'
        : isWholeUnit(product.unit) && hasFraction(amount)
          ? fractionMessage(product.unit)
          : type === 'saida' && amount > product.quantity
            ? `Só há ${fmtStock(product.quantity, product.unit)} em estoque.`
            : undefined;
    const wrongPerson = lending && !person ? 'Informe quem está levando.' : signed && !person ? 'Informe quem está retirando.' : undefined;
    const typedWeight = chosenVehicle && unitWeightKg(product) === null && vehicle.weight.trim() !== '' ? parseKg(vehicle.weight) : 1;
    const wrongWeight = typedWeight === null || Number.isNaN(typedWeight) || typedWeight <= 0 ? 'Use só números. Exemplo: 120 ou 7,5' : undefined;
    const wrongBatch = type === 'entrada' && tracksBatches && batchError(batch) !== undefined;
    if (wrongAmount || wrongPerson || wrongWeight || wrongBatch) {
      setQuantityError(wrongAmount);
      setLoanError(wrongPerson);
      setWeightError(wrongWeight);
      focusFirstError();
      return;
    }
    if (showSignature && strokes.length > 0 && !signed) return setError('A assinatura ficou curta demais. Assine de novo ou toque em Limpar.');
    save.mutate(amount as number);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={save.isPending}
      dirty={strokes.length > 0 || customer !== null}
      title={type === 'entrada' ? 'Entrada de estoque' : 'Saída de estoque'}
      description={product ? <><strong>{product.name}</strong> · em estoque: {fmtStock(product.quantity, product.unit)}</> : undefined}
    >
      <form className="stack" onSubmit={submit} noValidate>
        {error && <Notice tone="error">{error}</Notice>}
        <Field label="Quantidade" error={quantityError}>
          <input className="input num" value={quantity} onChange={(event) => setQuantity(event.target.value)} inputMode="decimal" autoFocus placeholder="0" style={{ fontSize: 20, fontWeight: 700 }} />
        </Field>
        {showLoan && (
          <LoanFields
            value={loan}
            onChange={(next) => {
              setLoan(next);
              setLoanError(undefined);
            }}
            today={today}
            error={loanError}
          />
        )}
        {showSignature && !lending && !staffIsTaker && (
          <Field label="Quem está retirando" error={loanError} optional={!signing}>
            <SuggestInput
              value={takenBy}
              onChange={(next) => {
                setTakenBy(next);
                setLoanError(undefined);
              }}
              options={takers.data?.items ?? []}
              maxLength={200}
              placeholder="Nome da pessoa"
              invalid={!!loanError}
            />
          </Field>
        )}
        {showVehicle && product && vehicles.data && (
          <VehicleFields vehicles={vehicles.data.items} product={product} amount={typed} value={vehicle} onChange={setVehicle} weightError={weightError} countsToday={countsToday} onLeave={onClose} />
        )}
        <Field label="Observação" optional>
          <input className="input" value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} placeholder={lending ? 'Ex.: obra da Rua 7' : type === 'saida' ? words.exitNote : 'Ex.: compra do fornecedor'} />
        </Field>
        {/* Sem a lista, o campo sumiria e a saída iria sem o dado: avisa e deixa buscar de novo. */}
        {type === 'saida' && !lending && customers.isError && !customers.data && <ListFailed what={words.many} onRetry={() => void customers.refetch()} />}
        {showVehicle && vehicles.isError && !vehicles.data && <ListFailed what="caminhões" onRetry={() => void vehicles.refetch()} />}
        {showCustomer && (
          <Field label={words.One} optional={!(staffIsTaker && signing)} error={staffIsTaker ? loanError : undefined}>
            <CustomerPicker
              customers={customerItems}
              value={customer}
              onChange={(next) => {
                setCustomer(next);
                setLoanError(undefined);
              }}
              onCreate={(name) => createCustomer.mutate(name)}
              creating={createCustomer.isPending}
            />
          </Field>
        )}
        {customerLimit && (
          <Notice tone="warning" action={<Link to="/app/plano?origem=clientes_limite" className="btn btn--secondary btn--sm" onClick={onClose}>Ver o plano Equipe</Link>}>
            O plano gratuito guarda até 5 {words.many}. Escolha um já cadastrado ou registre a saída sem {words.one}.
          </Notice>
        )}
        {type === 'entrada' && tracksBatches && <BatchFields value={batch} onChange={setBatch} error={batchError(batch)} />}
        <Field label="Data" hint="Em branco registra agora. Escolha um dia para lançar depois do fato." optional>
          <input className="input" type="date" value={date} max={today} onChange={(event) => setDate(event.target.value)} />
        </Field>
        {showSignature && (
          <div className="field">
            <span className="field__label">Assinatura <span className="field__optional">(opcional)</span></span>
            <SignaturePad
              value={strokes}
              onChange={(next) => {
                setStrokes(next);
                if (next.length === 0) setLoanError(undefined);
              }}
            />
          </div>
        )}
        <div className="row row--end">
          <CancelButton disabled={save.isPending} />
          <button type="submit" className="btn btn--primary" disabled={save.isPending}>
            {save.isPending ? 'Registrando…' : type === 'entrada' ? 'Registrar entrada' : overweight ? 'Registrar mesmo assim' : lending ? 'Registrar empréstimo' : 'Registrar saída'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ListFailed({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <Notice tone="warning" action={<button type="button" className="btn btn--secondary btn--sm" onClick={onRetry}>Tentar de novo</button>}>
      Não foi possível carregar os {what}. Tente de novo para escolher um, ou registre sem essa informação.
    </Notice>
  );
}
