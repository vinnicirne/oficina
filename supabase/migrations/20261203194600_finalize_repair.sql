BEGIN;

ALTER TABLE public.repairs ADD COLUMN IF NOT EXISTS "paymentMethod" TEXT;

CREATE OR REPLACE FUNCTION public.finalize_repair(repair_id TEXT, payment_method TEXT, installments INTEGER)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  repair public.repairs%ROWTYPE;
  customer public.clients%ROWTYPE;
  total_cents BIGINT;
  due_day INTEGER;
  first_month DATE := date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  IF payment_method IS NULL OR payment_method NOT IN ('Pix', 'Cartao', 'Dinheiro', 'CreditoInterno') THEN
    RAISE EXCEPTION 'Selecione uma forma de pagamento válida.';
  END IF;

  SELECT * INTO repair FROM public.repairs WHERE id = repair_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ordem de serviço não encontrada.';
  END IF;

  IF repair."paymentMethod" IS NOT NULL OR repair.status = 'PAGO' OR EXISTS (
    SELECT 1 FROM public.transactions WHERE "repairId" = repair.id AND type = 'CREDIT_CHARGE'
  ) THEN
    RAISE EXCEPTION 'Esta ordem já tem um pagamento ou lançamento de crédito registrado.';
  END IF;

  IF repair.status IS NULL OR repair.status NOT IN ('EM_EXECUCAO', 'FINALIZADO', 'CONCLUIDO') THEN
    RAISE EXCEPTION 'A ordem precisa estar em execução ou finalizada para registrar o pagamento.';
  END IF;

  IF payment_method = 'CreditoInterno' THEN
    IF installments IS NULL OR installments NOT BETWEEN 1 AND 12 THEN
      RAISE EXCEPTION 'Selecione de 1 a 12 parcelas.';
    END IF;

    SELECT * INTO customer FROM public.clients WHERE id = repair."clientId" FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cliente da ordem de serviço não encontrado.';
    END IF;

    SELECT round(coalesce(sum((item->>'total')::numeric), 0) * 100)::bigint
    INTO total_cents
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(repair.materiais) = 'array' THEN repair.materiais ELSE '[]'::jsonb END
    ) AS item;

    IF total_cents <= 0 THEN
      RAISE EXCEPTION 'O total da ordem deve ser positivo para usar crédito interno.';
    END IF;
    IF coalesce(customer."limiteCredito", 0) < total_cents / 100.0 THEN
      RAISE EXCEPTION 'Limite de crédito insuficiente para o valor total da OS.';
    END IF;

    due_day := CASE
      WHEN customer."diaVencimento"::text ~ '^(0?[1-9]|[12][0-9]|3[01])$'
      THEN customer."diaVencimento"::integer
      ELSE 10
    END;

    UPDATE public.clients
    SET "limiteCredito" = customer."limiteCredito" - total_cents / 100.0, "updatedAt" = now()
    WHERE id = customer.id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Não foi possível atualizar o limite de crédito.';
    END IF;

    INSERT INTO public.transactions
      (id, "clientId", "repairId", type, amount, description, status, "dueDate", "businessUnit")
    SELECT
      gen_random_uuid()::text,
      customer.id,
      repair.id,
      'CREDIT_CHARGE',
      (total_cents / installments + CASE WHEN installment <= total_cents % installments THEN 1 ELSE 0 END) / 100.0,
      format('OS #%s - Parcela %s/%s', right(repair.id, 6), installment, installments),
      'PENDING',
      (due_month + (least(due_day, extract(day FROM due_month + interval '1 month - 1 day')::integer) - 1))::timestamp
        AT TIME ZONE 'America/Sao_Paulo',
      repair."businessUnit"
    FROM generate_series(1, installments) AS installment
    CROSS JOIN LATERAL (SELECT (first_month + make_interval(months => installment))::date AS due_month) AS dates;
  END IF;

  UPDATE public.repairs
  SET status = 'CONCLUIDO',
      "paymentMethod" = CASE
        WHEN payment_method = 'CreditoInterno' THEN format('CreditoInterno - %sx', installments)
        ELSE payment_method
      END,
      "updatedAt" = now()
  WHERE id = repair.id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Não foi possível finalizar a ordem de serviço.';
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.finalize_repair(TEXT, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_repair(TEXT, TEXT, INTEGER) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
