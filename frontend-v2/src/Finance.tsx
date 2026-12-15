import { useEffect, useMemo, useRef, useState } from 'react';
import { day, displayDate, ledger, money, timestamp, totals, type Entry } from './ledger';
import { loadFinance, settle } from './services/finance';
import { supabase } from './services/supabase';
import './finance.css';

type Data = Awaited<ReturnType<typeof loadFinance>>;
const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
const label = (r: Entry) =>
  r.paid
    ? r.expense
      ? 'Pago'
      : 'Recebido'
    : r.status !== 'PENDING'
      ? r.status
      : r.overdue
        ? 'Em atraso'
        : 'Em aberto';
const pageSize = 20;

export default function Finance({ unit }: { unit: string }) {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [month, setMonth] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [expense, setExpense] = useState(false);
  const [formError, setFormError] = useState('');
  const [paid, setPaid] = useState(false);
  const [notice, setNotice] = useState('');
  const modal = useRef<HTMLDialogElement>(null);
  const draftId = useRef('');
  const today = day();

  async function refresh() {
    setBusy(true);
    setError('');
    try {
      setData(await loadFinance(unit));
    } catch {
      setError('Não foi possível atualizar o financeiro. Tente novamente antes de lançar valores.');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, [unit]);
  const names = useMemo(
    () => new Map(data?.clients.map((c) => [c.id, [c.firstName, c.lastName].filter(Boolean).join(' ')])),
    [data],
  );
  const entries = useMemo(
    () => (data ? ledger(data.transactions, data.repairs, today) : []),
    [data, today],
  );
  const rows = entries.filter(
    (r) =>
      (!month || r.date.startsWith(month)) &&
      (!kind || r.expense === (kind === 'expense')) &&
      (!status || (status === 'late' ? r.overdue : r.status === status)) &&
      normalize([r.description, names.get(r.clientId || ''), r.repairId].join(' ')).includes(
        normalize(search.trim()),
      ),
  );
  const sum = totals(rows);
  const index = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const reset = () => {
    setKind('');
    setMonth('');
    setSearch('');
    setStatus('');
    setPage(0);
  };
  async function change(r: Entry) {
    if (
      !confirm(
        (r.paid ? 'Reabrir' : r.expense ? 'Confirmar pagamento de' : 'Confirmar recebimento de') +
          ' ' +
          money(r.cents) +
          ' — ' +
          r.description +
          '?',
      )
    )
      return;
    setBusy(true);
    setNotice('');
    try {
      await settle(r.id, unit, !r.paid);
    } catch {
      setError('Não foi possível alterar o lançamento. Atualize a lista para conferir a situação.');
      setBusy(false);
      return;
    }
    setNotice(r.paid ? 'Lançamento reaberto.' : 'Baixa registrada.');
    await refresh();
  }
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const get = (key: string) => String(values.get(key) || '').trim();
    const amount = get('amount').replace(',', '.');
    if (!get('description') || !/^\d{1,10}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) {
      setFormError('Informe a descrição e um valor positivo, como 150,90.');
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      const { error } = await supabase
        .from('transactions')
        .insert({
          id: draftId.current,
          businessUnit: unit,
          type: expense ? 'EXPENSE' : 'INCOME',
          clientId: expense ? null : get('client'),
          description: get('description'),
          amount: Number(amount),
          status: paid ? 'PAID' : 'PENDING',
          dueDate: timestamp(get('due')),
          paidDate: paid ? timestamp(get('payment')) : null,
        })
        .select('id')
        .single();
      if (error) throw error;
    } catch (err) {
      setFormError(
        expense && err instanceof Object && 'code' in err && err.code === '23502'
          ? 'O banco precisa da atualização do financeiro para aceitar despesas sem cliente.'
          : 'Não foi possível confirmar a gravação. Atualize a lista antes de repetir.',
      );
      setBusy(false);
      return;
    }
    modal.current?.close();
    reset();
    setNotice('Lançamento salvo.');
    await refresh();
  }

  return (
    <section className="fin">
      <div className="fin-top">
        <div>
          <h3>Fluxo de caixa</h3>
          <small>{unit === 'OFICINA' ? 'Oficina' : 'Elevadores'} · Valores em reais</small>
        </div>
        <button
          className="fin-primary"
          disabled={busy || !!error}
          onClick={() => {
            setFormError('');
            setExpense(false);
            setPaid(false);
            setNotice('');
            draftId.current = crypto.randomUUID();
            modal.current?.querySelector('form')?.reset();
            modal.current?.showModal();
          }}
        >
          ＋ Novo lançamento
        </button>
      </div>
      {error ? (
        <p role="alert">
          {error} <button onClick={refresh}>Atualizar</button>
        </p>
      ) : !data ? (
        <p role="status">Carregando financeiro…</p>
      ) : (
        <>
          {notice && <p role="status">{notice}</p>}
          <div className="fin-cards">
            {(
              [
                ['Saldo realizado', sum.balance],
                ['Recebido', sum.income],
                ['Pago', sum.expenses],
                ['A receber', sum.receivable],
                ['A pagar', sum.payable],
              ] as const
            ).map(([title, value]) => (
              <div key={title}>
                <span>{title}</span>
                <strong>{money(value)}</strong>
              </div>
            ))}
          </div>
          <div className="fin-panel">
            <div className="fin-top">
              <h3>
                Lançamentos <small>({rows.length})</small>
              </h3>
              <button disabled={busy} onClick={refresh}>
                ↻ Atualizar
              </button>
            </div>
            <div className="fin-filters" onChange={() => setPage(0)}>
              <input
                type="search"
                aria-label="Pesquisar lançamentos"
                placeholder="Buscar cliente, descrição ou OS"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <input
                type="month"
                aria-label="Mês de referência"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
              />
              <select aria-label="Tipo" value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="">Todos os tipos</option>
                <option value="income">Receitas</option>
                <option value="expense">Despesas</option>
              </select>
              <select aria-label="Situação" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">Todas as situações</option>
                <option value="PENDING">Em aberto</option>
                <option value="late">Em atraso</option>
                <option value="PAID">Liquidados</option>
              </select>
              <button onClick={reset}>Limpar</button>
            </div>
            <small>
              Os totais acompanham os filtros. O mês considera a baixa ou, nas contas em aberto, o
              vencimento.
            </small>
            <div className="fin-row fin-head">
              <span>Data</span>
              <span>Descrição / Cliente</span>
              <span>Situação</span>
              <span>Valor</span>
              <span>Ação</span>
            </div>
            {!rows.length && <p className="fin-empty">Nenhum lançamento encontrado.</p>}
            {rows.slice(index * pageSize, (index + 1) * pageSize).map((r) => (
              <div key={r.id} className="fin-row">
                <div>
                  {displayDate(r.date)}
                  <small>
                    {r.paid ? (r.type === 'DIRECT' ? 'Atualização da OS' : 'Baixa') : 'Vencimento'}
                  </small>
                </div>
                <div>
                  <b>{r.description || 'Sem descrição'}</b>
                  <small>{names.get(r.clientId || '') || (r.expense ? 'Despesa' : 'Receita')}</small>
                </div>
                <span className={'fin-pill ' + (r.paid ? 'ok' : r.overdue ? 'late' : '')}>
                  {label(r)}
                </span>
                <strong className={r.expense ? 'out' : 'in'}>
                  {r.expense ? '− ' : '+ '}
                  {money(r.cents)}
                </strong>
                {r.type === 'DIRECT' ? (
                  <small>Via OS</small>
                ) : (
                  ['PENDING', 'PAID'].includes(r.status) && (
                    <button disabled={busy} onClick={() => change(r)}>
                      {r.paid ? 'Reabrir' : r.expense ? 'Pagar' : 'Receber'}
                    </button>
                  )
                )}
              </div>
            ))}
            {rows.length > pageSize && (
              <div className="fin-top">
                <button disabled={!index} onClick={() => setPage(index - 1)}>
                  Anterior
                </button>
                Página {index + 1} de {Math.ceil(rows.length / pageSize)}
                <button
                  disabled={(index + 1) * pageSize >= rows.length}
                  onClick={() => setPage(index + 1)}
                >
                  Próxima
                </button>
              </div>
            )}
          </div>
        </>
      )}
      <dialog
        ref={modal}
        aria-label="Novo lançamento"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <form onSubmit={save}>
          <h3>Novo lançamento</h3>
          <label>
            Tipo de lançamento
            <select
              value={expense ? 'expense' : 'income'}
              onChange={(e) => setExpense(e.target.value === 'expense')}
            >
              <option value="income">Receita</option>
              <option value="expense">Despesa</option>
            </select>
          </label>
          {!expense && (
            <label>
              Cliente
              <select required name="client">
                <option value="">Selecione um cliente</option>
                {Array.from(names)
                  .sort((a, b) => a[1].localeCompare(b[1]))
                  .map(([id, name]) => (
                    <option value={id} key={id}>
                      {name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <label>
            Descrição
            <input
              required
              name="description"
              maxLength={200}
              placeholder={expense ? 'Ex. Aluguel da oficina' : 'Ex. Serviço avulso'}
            />
          </label>
          <label>
            Valor (R$)
            <input required name="amount" inputMode="decimal" placeholder="0,00" />
          </label>
          <label>
            Vencimento
            <input required type="date" name="due" defaultValue={today} />
          </label>
          <label className="fin-check">
            <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
            {expense ? 'Já pago' : 'Já recebido'}
          </label>
          {paid && (
            <label>
              Data da baixa
              <input required type="date" name="payment" max={today} defaultValue={today} />
            </label>
          )}
          {formError && <p role="alert">{formError}</p>}
          <div className="fin-top">
            <button type="button" disabled={busy} onClick={() => modal.current?.close()}>
              Cancelar
            </button>
            <button disabled={busy} className="fin-primary">
              Salvar lançamento
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
