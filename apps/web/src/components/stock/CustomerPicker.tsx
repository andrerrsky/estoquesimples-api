import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import type { Customer } from '../../api/types';
import { useCurrentWorkspace } from '../../workspace/WorkspaceProvider';
import { fold } from '../../lib/format';
import { Icon } from '../Icon';
import '../../styles/suggest-input.css';
import '../../styles/pages-stock.css';

interface Option {
  key: string;
  label: string;
  sub?: string;
  /** Cadastrar o nome digitado em vez de escolher um existente. */
  create?: boolean;
  customer?: Customer;
}

/**
 * Cliente da saída: busca na carteira (sem acento e sem caixa) e, se o nome
 * não existe, oferece "Cadastrar “nome”" ali mesmo — para a venda não esperar
 * ninguém ir até a tela de Clientes.
 *
 * Com cliente escolhido, o campo vira uma etiqueta com o nome e um "x"; assim
 * fica claro que a saída vai ser registrada para ele.
 */
export function CustomerPicker({
  customers,
  value,
  onChange,
  onCreate,
  creating,
}: {
  customers: Customer[];
  value: Customer | null;
  onChange: (customer: Customer | null) => void;
  onCreate: (name: string) => void;
  creating?: boolean;
}) {
  const { words } = useCurrentWorkspace();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const options = useMemo<Option[]>(() => {
    const query = fold(text.trim());
    const found = customers
      .filter((customer) => !query || fold(customer.name).includes(query) || (customer.phone ?? '').includes(text.trim()))
      .slice(0, 30)
      .map((customer) => ({ key: customer.id, label: customer.name, sub: customer.phone ?? undefined, customer }));
    const exact = customers.some((customer) => fold(customer.name) === query);
    return text.trim() && !exact ? [...found, { key: 'novo', label: `Cadastrar “${text.trim()}”`, create: true }] : found;
  }, [customers, text]);

  const choose = (option: Option) => {
    setOpen(false);
    setActive(-1);
    if (option.create) {
      onCreate(text.trim());
    } else if (option.customer) {
      onChange(option.customer);
    }
    setText('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActive((index) => Math.min(index + 1, options.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter' && open && options.length > 0) {
      // Enter dentro do campo escolhe a opção ativa (ou a primeira) e não
      // envia o formulário da saída por engano.
      event.preventDefault();
      const option = options[active >= 0 ? active : 0];
      if (option) choose(option);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
    }
  };

  if (value) {
    return (
      <div className="customer-pick">
        <Icon name="user" size={16} />
        <span className="customer-pick__name truncate">{value.name}</span>
        <button type="button" className="icon-btn" aria-label={`Tirar o ${words.one} desta saída`} onClick={() => onChange(null)}>
          <Icon name="x" size={16} />
        </button>
      </div>
    );
  }

  const visible = open && options.length > 0;
  return (
    <div className="suggest">
      <input
        ref={inputRef}
        className="input suggest__input"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKeyDown}
        maxLength={200}
        placeholder={creating ? 'Cadastrando…' : `Buscar ou cadastrar ${words.one}`}
        disabled={creating}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={visible}
        aria-controls={listId}
        aria-activedescendant={visible && active >= 0 ? `${listId}-${active}` : undefined}
      />
      <button
        type="button"
        className="suggest__toggle"
        tabIndex={-1}
        aria-label={`Ver ${words.many}`}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          event.preventDefault();
          setOpen((current) => !current);
          inputRef.current?.focus();
        }}
      >
        <Icon name="chevronDown" size={18} />
      </button>
      {visible && (
        <ul className="suggest__list" id={listId} role="listbox">
          {options.map((option, index) => (
            <li
              key={option.key}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              className={`suggest__option${index === active ? ' is-active' : ''}${option.create ? ' suggest__option--create' : ''}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                event.preventDefault();
                choose(option);
              }}
            >
              {option.create && <Icon name="plus" size={15} style={{ verticalAlign: -2, marginRight: 6 }} />}
              {option.label}
              {option.sub && <span className="caption" style={{ marginLeft: 8 }}>{option.sub}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
