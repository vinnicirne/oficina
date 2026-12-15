const formatter = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' });
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const money = (cents: number) => currency.format(cents / 100);
export const day = (value: string | Date = new Date()) =>
  value ? formatter.format(new Date(value)).split('/').reverse().join('-') : '';
export const displayDate = (value: string) =>
  value ? value.split('-').reverse().join('/') : 'Sem data';
export const timestamp = (date: string) => date + 'T12:00:00-03:00';

export interface Transaction {
  id: string;
  type: string;
  amount: number;
  description: string;
  clientId?: string;
  repairId?: string;
  dueDate?: string;
  paidDate?: string;
  status: string;
}
export interface Repair {
  id: string;
  clientId: string;
  paymentMethod: string;
  updatedAt: string;
  materiais: { total: number }[];
}
export function ledger(transactions: Transaction[], repairs: Repair[], today: string) {
  const linked = new Set(transactions.filter((t) => t.type !== 'EXPENSE').map((t) => t.repairId));
  const direct = repairs
    .filter((r) => ['Pix', 'Cartao', 'Dinheiro'].includes(r.paymentMethod) && !linked.has(r.id))
    .map((r) => ({
      id: 'os-' + r.id,
      repairId: r.id,
      clientId: r.clientId,
      type: 'DIRECT',
      description:
        'OS #' + r.id.slice(-6) + ' · ' + (r.paymentMethod === 'Cartao' ? 'Cartão' : r.paymentMethod),
      amount: (r.materiais || []).reduce((sum, item) => sum + Number(item.total || 0), 0),
      status: 'PAID',
      paidDate: r.updatedAt,
    }));
  return transactions
    .concat(direct)
    .map((t) => {
      const paid = t.status === 'PAID';
      const due = t.dueDate ? day(t.dueDate) : '';
      const date = paid ? (t.paidDate ? day(t.paidDate) : '') : due;
      const overdue = t.status === 'PENDING' && !!due && due < today;
      return {
        ...t,
        paid,
        date,
        overdue,
        expense: t.type === 'EXPENSE',
        cents: Math.round(Number(t.amount) * 100),
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}
export type Entry = ReturnType<typeof ledger>[number];
export function totals(rows: Entry[]) {
  let income = 0,
    expenses = 0,
    payable = 0,
    receivable = 0;
  for (const row of rows) {
    if (row.paid) {
      if (row.expense) expenses += row.cents;
      else income += row.cents;
    } else if (row.status === 'PENDING') {
      if (row.expense) payable += row.cents;
      else receivable += row.cents;
    }
  }
  return { income, expenses, payable, receivable, balance: income - expenses };
}
