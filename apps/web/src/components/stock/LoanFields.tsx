import { useCustomers } from '../../lib/customers';
import { mergeNames, useBorrowers } from '../../lib/loans';
import { useCurrentWorkspace } from '../../workspace/WorkspaceProvider';
import { SuggestInput } from '../SuggestInput';
import { Field } from '../ui';

export interface LoanInput {
  enabled: boolean;
  to: string;
  dueOn: string;
}

export const EMPTY_LOAN: LoanInput = { enabled: false, to: '', dueOn: '' };

/**
 * "Vai ser devolvido" na saída. Um toque só: desmarcado, a saída é a de
 * sempre; marcado, pergunta quem está levando e, se quiser, até quando.
 */
export function LoanFields({ value, onChange, today, error }: { value: LoanInput; onChange: (loan: LoanInput) => void; today: string; error?: string | undefined }) {
  const { workspaceId, base, internalUse, words } = useCurrentWorkspace();
  const borrowers = useBorrowers(workspaceId, base, value.enabled);
  // No uso interno, quem leva a ferramenta é o mesmo funcionário já cadastrado.
  const staff = useCustomers(workspaceId, base, { enabled: value.enabled && internalUse });
  const names = mergeNames(borrowers.data?.items ?? [], internalUse ? (staff.data?.items ?? []).map((item) => item.name) : []);

  return (
    <div className={`option-box ${value.enabled ? 'option-box--on' : ''}`}>
      <label className="checkbox option-box__toggle">
        <input type="checkbox" checked={value.enabled} onChange={(event) => onChange({ ...value, enabled: event.target.checked })} />
        <span>
          <strong>Vai ser devolvido</strong>
          <span className="option-box__hint">{words.loanHint}</span>
        </span>
      </label>
      {value.enabled && (
        <div className="form-grid">
          <Field label="Quem está levando" error={error}>
            <SuggestInput value={value.to} onChange={(to) => onChange({ ...value, to })} options={names} maxLength={200} placeholder="Nome da pessoa" invalid={!!error} />
          </Field>
          <Field label="Devolver até" optional>
            <input className="input" type="date" value={value.dueOn} min={today} onChange={(event) => onChange({ ...value, dueOn: event.target.value })} />
          </Field>
        </div>
      )}
    </div>
  );
}
