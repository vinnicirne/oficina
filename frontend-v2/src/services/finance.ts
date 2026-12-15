import { supabase } from './supabase';
import type { Repair, Transaction } from '../ledger';

async function list<T>(table: string, fields: string, unit: string) {
  const all: T[] = [];
  for (;;) {
    let query = supabase.from(table).select(fields, { count: 'exact' }).eq('businessUnit', unit);
    if (table === 'repairs') query = query.in('paymentMethod', ['Pix', 'Cartao', 'Dinheiro']);
    const { data, error, count } = await query.order('id').range(all.length, all.length + 499);
    if (error) throw error;
    all.push(...(data as unknown as T[]));
    if (!data.length || all.length >= (count ?? Infinity) || (count == null && data.length < 500))
      return all;
  }
}
export async function loadFinance(unit: string) {
  const [transactions, repairs, clients] = await Promise.all([
    list<Transaction>(
      'transactions',
      'id,clientId,repairId,type,description,status,amount,dueDate,paidDate',
      unit,
    ),
    list<Repair>('repairs', 'id,clientId,paymentMethod,updatedAt,materiais', unit),
    list<{ id: string; firstName: string; lastName: string }>('clients', 'id,firstName,lastName', unit),
  ]);
  return { transactions, repairs, clients };
}

export async function settle(id: string, unit: string, paid: boolean) {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from('transactions')
    .update({
      status: paid ? 'PAID' : 'PENDING',
      paidDate: paid ? now : null,
      updatedAt: now,
    })
    .eq('businessUnit', unit)
    .eq('id', id)
    .eq('status', paid ? 'PENDING' : 'PAID')
    .select('id')
    .single();
  if (error) throw error;
}
