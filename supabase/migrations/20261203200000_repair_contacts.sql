ALTER TABLE public.repairs
ADD COLUMN IF NOT EXISTS contacts JSONB;

NOTIFY pgrst, 'reload schema';
