BEGIN;
-- Despesas gerais não têm cliente. Mantém o vínculo obrigatório nas receitas.
ALTER TABLE public.transactions ALTER COLUMN "clientId" DROP NOT NULL;
ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_client_or_expense;
ALTER TABLE public.transactions ADD CONSTRAINT transactions_client_or_expense
  CHECK ("clientId" IS NOT NULL OR type = 'EXPENSE');
CREATE INDEX IF NOT EXISTS transactions_unit_id ON public.transactions ("businessUnit", id);
NOTIFY pgrst, 'reload schema';
COMMIT;
