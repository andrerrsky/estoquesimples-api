import { useMutation } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { api } from '../api/client';
import { PlanTag } from '../components/FeatureOffer';
import { Card, Notice, PageHeader, useToast } from '../components/ui';
import { track } from '../lib/analytics';
import { useCurrentWorkspace } from '../workspace/WorkspaceProvider';

import '../styles/pages-stock.css';

/** Chave em `settings` da empresa → evento e nome usado nos avisos. */
const CONTROLS = {
  trackBatches: { event: 'options.batches', label: 'Controle de lote e validade' },
  trackLoans: { event: 'options.loans', label: 'Controle de empréstimos' },
  trackSignatures: { event: 'options.signatures', label: 'Registro de quem retira' },
  trackVehicles: { event: 'options.vehicles', label: 'Controle de caminhões' },
  internalUse: { event: 'options.internal_use', label: 'Uso interno' },
} as const;
type Control = keyof typeof CONTROLS;

/**
 * Opções da empresa.
 *
 * Existe porque nem todo negócio precisa das mesmas perguntas: lote e
 * validade são o dia a dia de uma mercearia e seriam três campos vazios numa
 * loja de ferragens. O que é da empresa (vale na web e no app, para todo
 * mundo da equipe) fica aqui; o que é de cada pessoa continua em Minha conta.
 */
export function OptionsPage() {
  const { workspaceId, workspace, loansEnabled, signaturesEnabled, vehiclesEnabled, refresh, can } = useCurrentWorkspace();
  const toast = useToast();
  /** Valor marcado enquanto a gravação não volta. */
  const [pending, setPending] = useState<Partial<Record<Control, boolean>>>({});
  const pode = can('workspace.configurar');

  const save = useMutation({
    mutationFn: ({ control, value }: { control: Control; value: boolean }) =>
      api.patch(`/v1/workspaces/${workspaceId}`, {
        // A API junta com o que já existe: mandar só o que mudou não desfaz uma
        // opção trocada em outra aba.
        settings: { [control]: value },
      }),
    onSuccess: async (_result, { control, value }) => {
      await refresh();
      track(CONTROLS[control].event, { enabled: value });
      toast.push(`${CONTROLS[control].label} ${value ? 'ligado' : 'desligado'}.`);
    },
    onError: (caught) => toast.error(caught),
    onSettled: () => setPending({}),
  });

  const control = (key: Control) => ({
    checked: pending[key] ?? workspace.settings?.[key] === true,
    busy: !pode || save.isPending,
    onChange: (value: boolean) => {
      setPending({ [key]: value });
      save.mutate({ control: key, value });
    },
  });

  return (
    <div className="page">
      <PageHeader title="Opções" subtitle={`O que esta empresa usa no dia a dia · ${workspace.name}`} />

      {!pode && <Notice tone="info">Seu papel não permite mudar as opções da empresa.</Notice>}

      <OptionCard
        title="Uso interno"
        subtitle="Para almoxarifado, obra e manutenção"
        label="Trocar “cliente” por “funcionário” e “compra” por “retirada”"
        {...control('internalUse')}
      >
        <p className="muted">
          Para quem entrega material à própria equipe, em vez de vender. Cadastre os funcionários, escolha quem está
          retirando na saída e veja o que cada um levou. Quem já está cadastrado como cliente passa a aparecer como
          funcionário, com o mesmo histórico.
        </p>
      </OptionCard>

      <OptionCard
        title="Lote e validade"
        subtitle="Para quem trabalha com produto que vence"
        label="Perguntar lote, fabricação e validade nas entradas"
        {...control('trackBatches')}
      >
        <p className="muted">
          Ligado, cada entrada de estoque pode registrar o lote e a validade da mercadoria, e a tela
          <strong> Validades</strong> mostra o que vence primeiro. O que sai do estoque continua saindo sem escolher
          lote: a conta usa a regra da prateleira, o que vence antes sai antes.
        </p>
      </OptionCard>

      <OptionCard
        title="Empréstimo e devolução"
        subtitle="Para ferramentas e equipamentos que saem e voltam"
        label="Permitir marcar uma saída como “Vai ser devolvido”"
        planOnly
        allowed={loansEnabled}
        origin="opcoes_emprestimos"
        {...control('trackLoans')}
      >
        <p className="muted">
          Na saída, informe quem está levando e, se quiser, até quando. A tela <strong>Empréstimos</strong> mostra o que
          falta devolver e o que atrasou, e a baixa é feita em um toque. Empréstimo não conta como venda nos relatórios.
        </p>
      </OptionCard>

      <OptionCard
        title="Assinatura na retirada"
        subtitle="Para saber quem levou cada item, inclusive o que é de consumo"
        label="Pedir o nome e a assinatura de quem retira"
        planOnly
        allowed={signaturesEnabled}
        origin="opcoes_assinatura"
        {...control('trackSignatures')}
      >
        <p className="muted">
          Na saída, informe quem está retirando e a pessoa assina na tela, com o dedo ou o mouse. O <strong>Histórico</strong> mostra
          o nome e a assinatura de cada retirada. Os dois são opcionais em cada saída. No app Android, a partir da
          versão 59.
        </p>
      </OptionCard>

      <OptionCard
        title="Caminhões"
        subtitle="Para quem entrega e precisa respeitar o peso"
        label="Escolher o caminhão na saída e somar o peso da carga"
        planOnly
        allowed={vehiclesEnabled}
        origin="opcoes_caminhoes"
        {...control('trackVehicles')}
      >
        <p className="muted">
          Cadastre cada caminhão com o peso que ele aguenta. A cada saída, o sistema soma a carga e avisa se passar do
          limite. O peso vem do cadastro do produto, então você não faz conta.
        </p>
      </OptionCard>

      <p className="caption">Pode ligar e desligar quando quiser. Nada do que já foi registrado se perde.</p>
    </div>
  );
}

function OptionCard({
  title,
  subtitle,
  label,
  checked,
  busy,
  onChange,
  planOnly = false,
  allowed = true,
  origin,
  children,
}: {
  title: string;
  subtitle: string;
  label: string;
  checked: boolean;
  busy: boolean;
  onChange: (value: boolean) => void;
  /** Recurso do plano Equipe: sem ele, dá para conhecer e desligar, não ligar. */
  planOnly?: boolean;
  allowed?: boolean;
  origin?: string;
  children: ReactNode;
}) {
  const locked = planOnly && !allowed;
  return (
    <Card title={title} subtitle={subtitle} actions={locked ? <PlanTag /> : undefined}>
      <label className="checkbox option-check">
        <input type="checkbox" checked={checked} disabled={busy || (locked && !checked)} onChange={(event) => onChange(event.target.checked)} />
        <span>{label}</span>
      </label>
      <div style={{ marginTop: 12 }}>{children}</div>
      {locked && (
        <Link to={`/app/plano?origem=${origin}`} className="btn btn--secondary btn--sm" style={{ marginTop: 12 }}>
          Conhecer o plano Equipe
        </Link>
      )}
    </Card>
  );
}
