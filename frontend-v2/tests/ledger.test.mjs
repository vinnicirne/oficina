import test from 'node:test';
import assert from 'node:assert/strict';
import { day, ledger, totals, timestamp } from '../src/ledger.ts';

const today = '2026-12-15';
const charge = {
  id: 'c',
  repairId: 'r',
  type: 'CREDIT_CHARGE',
  amount: '20.10',
  status: 'PENDING',
  dueDate: timestamp(today),
};
const repair = {
  id: 'r',
  paymentMethod: 'Pix',
  updatedAt: timestamp(today),
  materiais: [{ total: '15.80' }, { total: 4.3 }],
};

test('não duplica uma OS com transação nem cria receita à vista para crédito interno', () => {
  const rows = ledger(
    [charge],
    [repair, { ...repair, id: 'a', paymentMethod: 'CreditoInterno - 2x' }],
    today,
  );
  assert.equal(rows.length, 1);
  assert.equal(totals(rows).receivable, 2010);
  assert.equal(rows[0].overdue, false);
});

test('separa caixa realizado, títulos em aberto e despesas em centavos', () => {
  const rows = ledger(
    [
      { ...charge, repairId: 'other', dueDate: timestamp('2026-12-14') },
      { ...charge, id: 'e', type: 'EXPENSE', amount: 0.1 },
      { ...charge, id: 'e2', type: 'EXPENSE', status: 'PAID', amount: 4.75, paidDate: timestamp(today) },
    ],
    [repair],
    today,
  );
  assert.deepEqual(totals(rows), {
    income: 2010,
    expenses: 475,
    balance: 1535,
    payable: 10,
    receivable: 2010,
  });
  assert.deepEqual(
    rows.filter((r) => r.overdue).map((r) => r.id),
    ['c'],
  );
});

test('considera a data local da baixa, sem inventar datas para pagamentos antigos', () => {
  assert.equal(day('2026-12-16T01:00:00Z'), today);
  assert.equal(ledger([{ ...charge, status: 'PAID' }], [], today)[0].date, '');
});
