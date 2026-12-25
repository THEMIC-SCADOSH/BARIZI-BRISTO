BEGIN;

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS theme text NOT NULL DEFAULT 'system'
    CHECK (theme IN ('system', 'light', 'dark'));

GRANT UPDATE (theme) ON TABLE public.profiles TO authenticated;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'profiles'
          AND policyname = 'Barizi users update own theme'
    ) THEN
        CREATE POLICY "Barizi users update own theme"
        ON public.profiles FOR UPDATE TO authenticated
        USING (id = (SELECT auth.uid()))
        WITH CHECK (id = (SELECT auth.uid()));
    END IF;
END $$;

COMMIT;
