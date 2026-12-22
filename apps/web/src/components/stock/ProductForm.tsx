import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';

import { api, ApiError, errorMessage, uploadBinary } from '../../api/client';
import type { CreatedProduct, Facets, Product, ProductList, UploadedImage } from '../../api/types';
import { productSavedEvents } from '../../lib/activation';
import { markFirstProduct } from '../../lib/attribution';
import { track } from '../../lib/analytics';
import { newId } from '../../lib/device';
import { gaEvent } from '../../lib/ga';
import { fmtQuantity, fold, numberInput, parseNumber } from '../../lib/format';
import { IMAGE_ACCEPT, ImageError, prepareImage, type PreparedImage } from '../../lib/image';
import { inventoryKeys, useDebounced, useInvalidateInventory } from '../../lib/inventory';
import { ProductImage } from '../../lib/product-image';
import { costInput, marginHint } from '../../lib/profit';
import { fractionMessage, hasFraction, isValidUnit, isWholeUnit, UNIT_ERROR } from '../../lib/units';
import { soldByWeight } from '../../lib/vehicles';
import { useCurrentWorkspace } from '../../workspace/WorkspaceProvider';
import { BarcodeScanner } from '../BarcodeScanner';
import { Icon } from '../Icon';
import { SuggestInput } from '../SuggestInput';
import { ConfirmDialog, Drawer, Field, Notice, revealIfHidden, useToast } from '../ui';
import { BatchFields, batchPayload, EMPTY_BATCH, type BatchInput } from './BatchFields';

interface FormState {
  name: string;
  sku: string;
  barcode: string;
  category: string;
  description: string;
  quantity: string;
  unit: string;
  unitValue: string;
  unitCost: string;
  unitWeightKg: string;
  minStock: string;
  supplier: string;
  location: string;
}

const EMPTY: FormState = { name: '', sku: '', barcode: '', category: '', description: '', quantity: '', unit: 'un', unitValue: '', unitCost: '', unitWeightKg: '', minStock: '', supplier: '', location: '' };

function fromProduct(product: Product): FormState {
  return {
    name: product.name,
    sku: product.sku ?? '',
    barcode: product.barcode ?? '',
    category: product.category ?? '',
    description: product.description ?? '',
    quantity: numberInput(product.quantity) || '0',
    unit: product.unit ?? 'un',
    unitValue: numberInput(product.unitValue),
    unitCost: costInput(product.unitCost),
    unitWeightKg: product.unitWeightKg ? numberInput(product.unitWeightKg) : '',
    minStock: numberInput(product.minStock),
    supplier: product.supplier ?? '',
    location: product.location ?? '',
  };
}

type Errors = Partial<Record<keyof FormState, string>>;

/** O que a pessoa fez com a foto neste formulário. */
type PhotoChange = { kind: 'keep' } | { kind: 'new'; prepared: PreparedImage } | { kind: 'remove' };

/**
 * Cadastro e edição de produto, num painel lateral. As regras são as do app:
 * nome obrigatório e único, quantidade não negativa, unidade da lista e sem
 * fração para itens contados por unidade. Mudar a quantidade na edição vira
 * um ajuste no histórico, e a pessoa é avisada antes de salvar.
 */
export function ProductForm({ open, product, onClose, onSaved }: { open: boolean; product: Product | null; onClose: () => void; onSaved?: (product: Product) => void }) {
  const { workspaceId, base, currency, can, tracksBatches, tracksVehicles, vehiclesEnabled } = useCurrentWorkspace();
  const toast = useToast();
  const invalidate = useInvalidateInventory(workspaceId);
  const listId = useId();
  const editing = product !== null;

  const [form, setForm] = useState<FormState>(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [draftId, setDraftId] = useState(newId);
  const [confirmQuantity, setConfirmQuantity] = useState(false);
  const [adjustNote, setAdjustNote] = useState('');
  const [scanning, setScanning] = useState(false);
  const [photo, setPhoto] = useState<PhotoChange>({ kind: 'keep' });
  const [preparing, setPreparing] = useState(false);
  const [batch, setBatch] = useState<BatchInput>(EMPTY_BATCH);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  /** Imagem já enviada nesta sessão: se salvar o produto falhar, o reenvio não repete o upload. */
  const uploaded = useRef<{ blob: Blob; hash: string } | null>(null);

  const dropPhoto = (next: PhotoChange) => {
    setPhoto((current) => {
      if (current.kind === 'new') URL.revokeObjectURL(current.prepared.previewUrl);
      return next;
    });
  };

  useEffect(() => {
    if (!open) return;
    dropPhoto({ kind: 'keep' });
    setPhotoError(null);
    setProgress(null);
    uploaded.current = null;
    setForm(product ? fromProduct(product) : EMPTY);
    setErrors({});
    setServerError(null);
    setAdjustNote('');
    setDraftId(newId());
  }, [open, product]);

  const facets = useQuery({ queryKey: inventoryKeys.facets(workspaceId), queryFn: () => api.get<Facets>(`${base}/products/facets`), enabled: open, staleTime: 5_000, refetchOnMount: 'always' });

  // Aviso de nome parecido, como no app: evita cadastrar duas vezes o mesmo item.
  const nameQuery = useDebounced(form.name.trim(), 400);
  const similar = useQuery({
    queryKey: [...inventoryKeys.products(workspaceId), 'similar', nameQuery],
    queryFn: () => api.get<ProductList>(`${base}/products`, { q: nameQuery.slice(0, 40), pageSize: 6 }),
    enabled: open && !editing && fold(nameQuery).replace(/[^a-z0-9]/g, '').length >= 4,
    staleTime: 30_000,
  });
  const similarName = useMemo(() => {
    const strip = (value: string) => fold(value).replace(/[^a-z0-9]/g, '');
    const mine = strip(nameQuery);
    if (mine.length < 4) return null;
    return similar.data?.items.find((item) => {
      const other = strip(item.name);
      return other === mine || other.includes(mine) || mine.includes(other) || other.slice(0, 8) === mine.slice(0, 8);
    })?.name ?? null;
  }, [similar.data, nameQuery]);

  // Peso só para quem controla caminhão; produto vendido por kg já diz o seu.
  const asksWeight = tracksVehicles && vehiclesEnabled && !soldByWeight(form.unit);

  const set = (field: keyof FormState) => (value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };

  const validate = (): { ok: boolean; quantity: number; unitValue: number; unitCost: number | null; unitWeightKg: number | null; minStock: number } => {
    const next: Errors = {};
    const quantity = parseNumber(form.quantity);
    const unitValue = parseNumber(form.unitValue) ?? 0;
    // Vazio = custo não informado (null), que é diferente de custo zero.
    const unitCost = parseNumber(form.unitCost);
    const unitWeightKg = parseNumber(form.unitWeightKg);
    const minStock = parseNumber(form.minStock) ?? 0;
    if (form.name.trim() === '') next.name = 'Informe o nome do produto.';
    if (quantity === null) next.quantity = 'Informe a quantidade.';
    else if (Number.isNaN(quantity)) next.quantity = 'Quantidade inválida.';
    else if (quantity < 0) next.quantity = 'A quantidade não pode ser negativa.';
    else if (isWholeUnit(form.unit) && hasFraction(quantity)) next.quantity = fractionMessage(form.unit);
    if (!isValidUnit(form.unit)) next.unit = UNIT_ERROR;
    if (Number.isNaN(unitValue) || unitValue < 0) next.unitValue = 'Valor inválido.';
    if (unitCost !== null && (Number.isNaN(unitCost) || unitCost < 0)) next.unitCost = 'Custo inválido.';
    if (asksWeight && unitWeightKg !== null && (Number.isNaN(unitWeightKg) || unitWeightKg < 0)) next.unitWeightKg = 'Peso inválido.';
    if (Number.isNaN(minStock) || minStock < 0) next.minStock = 'Quantidade inválida.';
    setErrors(next);
    return { ok: Object.keys(next).length === 0, quantity: quantity ?? 0, unitValue, unitCost, unitWeightKg: unitWeightKg || null, minStock };
  };

  const choosePhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoError(null);
    setPreparing(true);
    try {
      const prepared = await prepareImage(file);
      uploaded.current = null;
      dropPhoto({ kind: 'new', prepared });
    } catch (caught) {
      setPhotoError(caught instanceof ImageError ? caught.message : 'Não foi possível preparar a imagem.');
    } finally {
      setPreparing(false);
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void choosePhoto(event.dataTransfer.files[0]);
  };

  const save = useMutation({
    mutationFn: async (values: { quantity: number; unitValue: number; unitCost: number | null; unitWeightKg: number | null; minStock: number }) => {
      // A foto sobe primeiro; só então o produto aponta para ela. Se o envio
      // falhar, nada do produto é gravado e o formulário continua como estava.
      let photoHash: string | null | undefined;
      if (photo.kind === 'new') {
        if (uploaded.current?.blob !== photo.prepared.blob) {
          setProgress(0);
          const sent = await uploadBinary<UploadedImage>(`${base}/images`, photo.prepared.blob, setProgress);
          uploaded.current = { blob: photo.prepared.blob, hash: sent.hash };
        }
        photoHash = uploaded.current.hash;
      } else if (photo.kind === 'remove') {
        photoHash = null;
      }
      const fields = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        unitValue: values.unitValue,
        unitCost: values.unitCost,
        // Fora da tela, fora do envio: salvar não pode apagar o peso de quem desligou o controle.
        ...(asksWeight ? { unitWeightKg: values.unitWeightKg } : {}),
        minStock: values.minStock,
        unit: form.unit.trim() || 'un',
        category: form.category.trim() || null,
        supplier: form.supplier.trim() || null,
        location: form.location.trim() || null,
        sku: form.sku.trim() || null,
        barcode: form.barcode.trim() || null,
      };
      if (!product) {
        // `id` gerado aqui: se a resposta se perder, repetir não duplica.
        return api.post<CreatedProduct>(`${base}/products`, {
          id: draftId,
          ...fields,
          ...(photoHash ? { photoHash } : {}),
          quantity: values.quantity,
          // O estoque inicial é uma entrada como as outras: pode ter lote.
          ...(tracksBatches && values.quantity > 0 ? batchPayload(batch) : {}),
        });
      }
      const changes: Record<string, unknown> = {};
      const original: Record<string, string | number | null> = {};
      for (const [key, value] of Object.entries(fields)) {
        const before = product[key as keyof Product] as string | number | null;
        if ((before ?? null) !== (value ?? null)) {
          changes[key] = value;
          original[key] = before ?? null;
        }
      }
      if (photoHash !== undefined && photoHash !== product.photoHash) {
        changes['photoHash'] = photoHash;
        original['photoHash'] = product.photoHash ?? null;
      }
      const quantityChanged = values.quantity !== product.quantity;
      return api.patch<Product>(`${base}/products/${product.id}`, {
        rev: product.rev,
        changes,
        base: original,
        ...(quantityChanged ? { quantity: { target: values.quantity, ...(adjustNote.trim() ? { note: adjustNote.trim() } : {}) } } : {}),
      });
    },
    onSuccess: (saved) => {
      invalidate();
      const events = productSavedEvents(!product, saved as Partial<CreatedProduct>);
      track(events.track);
      if (events.ga) {
        gaEvent(events.ga);
        markFirstProduct();
      }
      toast.success(product ? 'Produto atualizado.' : 'Produto cadastrado.');
      onSaved?.(saved);
      onClose();
    },
    onSettled: () => setProgress(null),
    onError: (error) => {
      // Falha do envio da foto: o aviso fica junto da foto, onde a pessoa vai olhar.
      if (error instanceof ApiError && /^(IMAGE_|IMAGES_|PLAN_LIMIT|PAYLOAD_TOO_LARGE)/.test(error.code)) {
        setPhotoError(errorMessage(error));
        window.setTimeout(() => revealIfHidden(document.querySelector('.drawer .field__error')), 0);
        return;
      }
      if (error instanceof ApiError && error.code === 'DUPLICATE_NAME') {
        setErrors((current) => ({ ...current, name: 'Já existe um produto com este nome.' }));
        return;
      }
      if (error instanceof ApiError && error.code === 'SYNC_CONFLICT') {
        invalidate();
        setServerError(`${error.message} Feche e abra o produto de novo para ver a versão atual.`);
        return;
      }
      setServerError(errorMessage(error));
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setServerError(null);
    const result = validate();
    if (!result.ok) {
      // Campo com erro fora da vista (a quantidade fica no meio do formulário): vai até ele.
      window.setTimeout(() => {
        const first = document.querySelector('.drawer [aria-invalid="true"], .drawer .field__error');
        revealIfHidden(first);
        if (first instanceof HTMLInputElement) first.focus({ preventScroll: true });
      }, 0);
      return;
    }
    if (product && result.quantity !== product.quantity) {
      setConfirmQuantity(true);
      return;
    }
    save.mutate(result);
  };

  // Prévia da margem enquanto a pessoa digita; só com os dois preços válidos.
  const margin = useMemo(() => {
    const sale = parseNumber(form.unitValue);
    const cost = parseNumber(form.unitCost);
    if (sale === null || cost === null || Number.isNaN(sale) || Number.isNaN(cost) || cost < 0) return null;
    return marginHint(sale, cost, currency);
  }, [form.unitValue, form.unitCost, currency]);

  const units = [...new Set([...(facets.data?.defaultUnits ?? []), ...(facets.data?.units.map((item) => item.value) ?? [])])];

  return (
    <>
      <Drawer
        open={open}
        onClose={onClose}
        title={editing ? 'Editar produto' : 'Novo produto'}
        subtitle={editing ? product.name : 'Campos com * são obrigatórios'}
        footer={
          <>
            <button type="button" className="btn btn--ghost" onClick={onClose}>Cancelar</button>
            <button type="submit" form={`${listId}-form`} className="btn btn--primary" disabled={save.isPending || preparing}>
              {save.isPending ? (progress !== null ? 'Enviando foto…' : 'Salvando…') : 'Salvar'}
            </button>
          </>
        }
      >
        <form id={`${listId}-form`} className="stack" onSubmit={submit} noValidate>
          {serverError && <Notice tone="error">{serverError}</Notice>}

          <div className="form-section">Foto</div>
          <div
            className={`photo-field ${dragging ? 'photo-field--drag' : ''}`}
            onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
          >
            <div className="photo-field__preview">
              {photo.kind === 'new' ? (
                <img src={photo.prepared.previewUrl} alt="Prévia da nova foto" />
              ) : photo.kind === 'keep' && product?.photoHash ? (
                <ProductImage workspaceId={workspaceId} hash={product.photoHash} name={product.name} size={112} zoomable />
              ) : (
                <span className="photo-field__empty"><Icon name="box" size={30} /></span>
              )}
              {preparing && <span className="photo-field__busy"><span className="spinner" /></span>}
            </div>
            <div className="photo-field__side">
              <div className="row row--wrap" style={{ gap: 8 }}>
                <label className="btn btn--secondary btn--sm photo-field__pick">
                  <input
                    type="file"
                    className="sr-only"
                    accept={IMAGE_ACCEPT}
                    disabled={preparing || save.isPending}
                    onChange={(event) => { void choosePhoto(event.target.files?.[0]); event.target.value = ''; }}
                  />
                  <Icon name="upload" size={15} />
                  {photo.kind === 'new' || (photo.kind === 'keep' && product?.photoHash) ? 'Trocar foto' : 'Escolher foto'}
                </label>
                {(photo.kind === 'new' || (photo.kind === 'keep' && product?.photoHash)) && (
                  <button type="button" className="btn btn--ghost btn--sm" disabled={save.isPending} onClick={() => dropPhoto(product?.photoHash && photo.kind === 'new' ? { kind: 'keep' } : product?.photoHash ? { kind: 'remove' } : { kind: 'keep' })}>
                    {photo.kind === 'new' && product?.photoHash ? 'Desfazer troca' : 'Remover'}
                  </button>
                )}
                {photo.kind === 'remove' && (
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => dropPhoto({ kind: 'keep' })}>Manter a foto atual</button>
                )}
              </div>
              {photo.kind === 'remove' ? (
                <p className="field__hint">A foto será removida ao salvar.</p>
              ) : photo.kind === 'new' ? (
                <p className="field__hint">Pronta para enviar: {Math.round(photo.prepared.blob.size / 1024)} KB, {photo.prepared.width}×{photo.prepared.height}.</p>
              ) : (
                <p className="field__hint">JPEG, PNG ou WebP. Também dá para arrastar a imagem para cá. Ela é reduzida antes do envio.</p>
              )}
              {progress !== null && (
                <div className="photo-field__progress" role="progressbar" aria-label="Enviando a foto" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
                  <span style={{ width: `${Math.round(progress * 100)}%` }} />
                </div>
              )}
              {photoError && <p className="field__error" role="alert">{photoError}</p>}
            </div>
          </div>

          <div className="form-section">Informações básicas</div>
          <Field label="Nome do produto *" error={errors.name} hint={similarName ? `Parecido com “${similarName}”, já cadastrado. Se for o mesmo, registre uma entrada nele.` : undefined}>
            <input className="input" value={form.name} onChange={(event) => set('name')(event.target.value)} maxLength={200} autoFocus aria-invalid={errors.name ? true : undefined} />
          </Field>
          <div className="form-grid">
            <Field label="SKU / código">
              <input className="input" value={form.sku} onChange={(event) => set('sku')(event.target.value)} maxLength={80} />
            </Field>
            <Field label="Código de barras">
              <div className="input-group input-group--suffix">
                <input className="input" value={form.barcode} onChange={(event) => set('barcode')(event.target.value)} maxLength={80} inputMode="numeric" />
                <button type="button" className="icon-btn input-group__action" aria-label="Ler o código de barras com a câmera" onClick={() => setScanning(true)}>
                  <Icon name="barcode" />
                </button>
              </div>
            </Field>
            <Field label="Categoria" full>
              <SuggestInput value={form.category} onChange={set('category')} maxLength={120} options={facets.data?.categories.map((item) => item.value) ?? []} />
            </Field>
            <Field label="Descrição" full>
              <textarea className="textarea" value={form.description} onChange={(event) => set('description')(event.target.value)} maxLength={2000} rows={2} />
            </Field>
          </div>

          <div className="form-section">Estoque e valores</div>
          <div className="form-grid">
            <Field label={editing ? 'Quantidade em estoque *' : 'Quantidade inicial *'} error={errors.quantity} hint={editing ? (can('movimentacoes.ajuste') ? 'Alterar aqui registra um ajuste no histórico.' : 'Seu papel não permite ajustar a quantidade.') : undefined}>
              <input className="input num" disabled={editing && !can('movimentacoes.ajuste')} value={form.quantity} onChange={(event) => set('quantity')(event.target.value)} inputMode="decimal" placeholder="0" aria-invalid={errors.quantity ? true : undefined} />
            </Field>
            <Field label="Unidade" error={errors.unit}>
              <SuggestInput value={form.unit} onChange={set('unit')} maxLength={30} options={units} invalid={!!errors.unit} />
            </Field>
            <Field label="Valor unitário" error={errors.unitValue}>
              <div className="input-affix">
                <span className="input-affix__label">{currency}</span>
                <input className="input num" value={form.unitValue} onChange={(event) => set('unitValue')(event.target.value)} inputMode="decimal" placeholder="0,00" />
              </div>
            </Field>
            <Field label="Preço de custo" optional error={errors.unitCost} hint={margin ?? 'Quanto você paga por unidade. Usado para calcular margem e lucro.'}>
              <div className="input-affix">
                <span className="input-affix__label">{currency}</span>
                <input className="input num" value={form.unitCost} onChange={(event) => set('unitCost')(event.target.value)} inputMode="decimal" placeholder="0,00" aria-invalid={errors.unitCost ? true : undefined} />
              </div>
            </Field>
            {asksWeight && (
              <Field label="Peso por unidade (kg)" optional error={errors.unitWeightKg} hint="Usado para somar a carga do caminhão.">
                <input className="input num" value={form.unitWeightKg} onChange={(event) => set('unitWeightKg')(event.target.value)} inputMode="decimal" placeholder="0" aria-invalid={errors.unitWeightKg ? true : undefined} />
              </Field>
            )}
            <Field label="Estoque mínimo" error={errors.minStock} hint="Avisa quando o estoque chegar a este número.">
              <input className="input num" value={form.minStock} onChange={(event) => set('minStock')(event.target.value)} inputMode="decimal" placeholder="0" />
            </Field>
          </div>

          {!product && tracksBatches && (
            <>
              <div className="form-section">Lote e validade</div>
              <BatchFields value={batch} onChange={setBatch} />
            </>
          )}

          <div className="form-section">Informações adicionais</div>
          <div className="form-grid">
            <Field label="Fornecedor">
              <SuggestInput value={form.supplier} onChange={set('supplier')} maxLength={120} options={facets.data?.suppliers.map((item) => item.value) ?? []} />
            </Field>
            <Field label="Localização no estoque">
              <SuggestInput value={form.location} onChange={set('location')} maxLength={120} options={facets.data?.locations.map((item) => item.value) ?? []} />
            </Field>
          </div>
        </form>
      </Drawer>

      <ConfirmDialog
        open={confirmQuantity}
        onClose={() => setConfirmQuantity(false)}
        title="Quantidade alterada"
        description={product ? `De ${fmtQuantity(product.quantity)} para ${fmtQuantity(parseNumber(form.quantity) ?? 0)}. Isso fica registrado no histórico como um ajuste. Nada foi salvo ainda.` : undefined}
        confirmLabel="Salvar"
        onConfirm={async () => {
          const result = validate();
          if (result.ok) await save.mutateAsync(result).catch(() => undefined);
        }}
      >
        <Field label="Motivo do ajuste" optional>
          <input className="input" value={adjustNote} onChange={(event) => setAdjustNote(event.target.value)} maxLength={200} placeholder="Ex.: contagem de inventário" />
        </Field>
      </ConfirmDialog>

      <BarcodeScanner open={scanning} onClose={() => setScanning(false)} onDetected={set('barcode')} />
    </>
  );
}
