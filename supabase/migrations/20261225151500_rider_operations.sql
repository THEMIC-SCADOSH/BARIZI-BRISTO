BEGIN;

CREATE TABLE IF NOT EXISTS public.barizi_rider_profiles (
    rider_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    transport_mode text NOT NULL DEFAULT 'other'
        CHECK (transport_mode IN ('motorbike', 'bicycle', 'car', 'walking', 'other')),
    payment_mode text NOT NULL DEFAULT 'monthly'
        CHECK (payment_mode IN ('monthly', 'per_delivery')),
    monthly_salary numeric(10, 2) NOT NULL DEFAULT 0 CHECK (monthly_salary >= 0),
    per_delivery_rate numeric(10, 2) NOT NULL DEFAULT 0 CHECK (per_delivery_rate >= 0),
    incentive_rate numeric(10, 2) NOT NULL DEFAULT 0 CHECK (incentive_rate >= 0),
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS public.barizi_rider_locations (
    rider_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    latitude numeric(9, 6) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude numeric(9, 6) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    accuracy_meters numeric(10, 2) CHECK (accuracy_meters IS NULL OR accuracy_meters >= 0),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.barizi_rider_conduct (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    rider_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    admin_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    category text NOT NULL
        CHECK (category IN ('route_deviation', 'late_delivery', 'customer_conduct', 'safety', 'other')),
    severity text NOT NULL DEFAULT 'warning'
        CHECK (severity IN ('note', 'warning', 'serious')),
    note text NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 1000),
    route_issue boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS barizi_rider_conduct_rider_created_at_idx
    ON public.barizi_rider_conduct (rider_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.barizi_rider_earnings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    rider_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
    earning_type text NOT NULL
        CHECK (earning_type IN ('delivery', 'incentive', 'adjustment')),
    amount numeric(10, 2) NOT NULL CHECK (amount >= 0),
    note text,
    period_start date,
    period_end date,
    created_at timestamptz NOT NULL DEFAULT now(),
    created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    UNIQUE (order_id)
);

CREATE INDEX IF NOT EXISTS barizi_rider_earnings_rider_created_at_idx
    ON public.barizi_rider_earnings (rider_id, created_at DESC);

ALTER TABLE public.barizi_rider_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.barizi_rider_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.barizi_rider_conduct ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.barizi_rider_earnings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.barizi_rider_profiles,
    public.barizi_rider_locations,
    public.barizi_rider_conduct,
    public.barizi_rider_earnings
FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.barizi_rider_profiles,
    public.barizi_rider_locations,
    public.barizi_rider_conduct,
    public.barizi_rider_earnings
TO authenticated;

DROP POLICY IF EXISTS "Riders read own Barizi compensation" ON public.barizi_rider_profiles;
CREATE POLICY "Riders read own Barizi compensation"
ON public.barizi_rider_profiles FOR SELECT TO authenticated
USING (
    rider_id = (SELECT auth.uid())
    AND (auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'rider'
);

DROP POLICY IF EXISTS "Admins read all Barizi rider profiles" ON public.barizi_rider_profiles;
CREATE POLICY "Admins read all Barizi rider profiles"
ON public.barizi_rider_profiles FOR SELECT TO authenticated
USING ((auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'admin');

DROP POLICY IF EXISTS "Riders read own Barizi location" ON public.barizi_rider_locations;
CREATE POLICY "Riders read own Barizi location"
ON public.barizi_rider_locations FOR SELECT TO authenticated
USING (
    rider_id = (SELECT auth.uid())
    AND (auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'rider'
);

DROP POLICY IF EXISTS "Admins read all Barizi rider locations" ON public.barizi_rider_locations;
CREATE POLICY "Admins read all Barizi rider locations"
ON public.barizi_rider_locations FOR SELECT TO authenticated
USING ((auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'admin');

DROP POLICY IF EXISTS "Riders insert own Barizi location" ON public.barizi_rider_locations;
CREATE POLICY "Riders insert own Barizi location"
ON public.barizi_rider_locations FOR INSERT TO authenticated
WITH CHECK (
    rider_id = (SELECT auth.uid())
    AND (auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'rider'
);

DROP POLICY IF EXISTS "Riders update own Barizi location" ON public.barizi_rider_locations;
CREATE POLICY "Riders update own Barizi location"
ON public.barizi_rider_locations FOR UPDATE TO authenticated
USING (
    rider_id = (SELECT auth.uid())
    AND (auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'rider'
)
WITH CHECK (
    rider_id = (SELECT auth.uid())
    AND (auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'rider'
);

DROP POLICY IF EXISTS "Riders read own Barizi conduct" ON public.barizi_rider_conduct;
CREATE POLICY "Riders read own Barizi conduct"
ON public.barizi_rider_conduct FOR SELECT TO authenticated
USING (
    rider_id = (SELECT auth.uid())
    AND (auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'rider'
);

DROP POLICY IF EXISTS "Admins read all Barizi rider conduct" ON public.barizi_rider_conduct;
CREATE POLICY "Admins read all Barizi rider conduct"
ON public.barizi_rider_conduct FOR SELECT TO authenticated
USING ((auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'admin');

DROP POLICY IF EXISTS "Riders read own Barizi earnings" ON public.barizi_rider_earnings;
CREATE POLICY "Riders read own Barizi earnings"
ON public.barizi_rider_earnings FOR SELECT TO authenticated
USING (
    rider_id = (SELECT auth.uid())
    AND (auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'rider'
);

DROP POLICY IF EXISTS "Admins read all Barizi rider earnings" ON public.barizi_rider_earnings;
CREATE POLICY "Admins read all Barizi rider earnings"
ON public.barizi_rider_earnings FOR SELECT TO authenticated
USING ((auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'admin');

CREATE OR REPLACE FUNCTION public.rider_share_location(
    p_latitude numeric,
    p_longitude numeric,
    p_accuracy_meters numeric DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
BEGIN
    IF v_user_id IS NULL
       OR coalesce(auth.jwt() -> 'app_metadata' ->> 'barizi_role', '') <> 'rider' THEN
        RAISE EXCEPTION 'Only an authenticated rider can share a location.';
    END IF;
    IF p_latitude IS NULL OR p_latitude NOT BETWEEN -90 AND 90
       OR p_longitude IS NULL OR p_longitude NOT BETWEEN -180 AND 180
       OR p_accuracy_meters IS NOT NULL AND p_accuracy_meters < 0 THEN
        RAISE EXCEPTION 'A valid latitude, longitude and accuracy are required.';
    END IF;

    INSERT INTO public.barizi_rider_locations (
        rider_id, latitude, longitude, accuracy_meters, updated_at
    )
    VALUES (
        v_user_id, p_latitude, p_longitude, p_accuracy_meters, pg_catalog.now()
    )
    ON CONFLICT (rider_id) DO UPDATE SET
        latitude = EXCLUDED.latitude,
        longitude = EXCLUDED.longitude,
        accuracy_meters = EXCLUDED.accuracy_meters,
        updated_at = EXCLUDED.updated_at;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.rider_share_location(numeric, numeric, numeric)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rider_share_location(numeric, numeric, numeric)
    TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_rider_compensation(
    p_rider_id uuid,
    p_transport_mode text,
    p_payment_mode text,
    p_monthly_salary numeric,
    p_per_delivery_rate numeric,
    p_incentive_rate numeric
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_admin_id uuid := auth.uid();
BEGIN
    IF v_admin_id IS NULL
       OR coalesce(auth.jwt() -> 'app_metadata' ->> 'barizi_role', '') <> 'admin' THEN
        RAISE EXCEPTION 'Only an administrator can set rider compensation.';
    END IF;
    IF p_rider_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM auth.users
        WHERE id = p_rider_id
          AND raw_app_meta_data ->> 'barizi_role' = 'rider'
    ) THEN
        RAISE EXCEPTION 'The selected account is not an active rider.';
    END IF;
    IF p_transport_mode IS NULL OR p_transport_mode NOT IN ('motorbike', 'bicycle', 'car', 'walking', 'other')
       OR p_payment_mode IS NULL OR p_payment_mode NOT IN ('monthly', 'per_delivery')
       OR p_monthly_salary IS NULL OR p_monthly_salary < 0
       OR p_per_delivery_rate IS NULL OR p_per_delivery_rate < 0
       OR p_incentive_rate IS NULL OR p_incentive_rate < 0 THEN
        RAISE EXCEPTION 'Select valid transport and compensation values.';
    END IF;

    INSERT INTO public.barizi_rider_profiles (
        rider_id, transport_mode, payment_mode, monthly_salary,
        per_delivery_rate, incentive_rate, updated_at, updated_by
    )
    VALUES (
        p_rider_id, p_transport_mode, p_payment_mode, p_monthly_salary,
        p_per_delivery_rate, p_incentive_rate, pg_catalog.now(), v_admin_id
    )
    ON CONFLICT (rider_id) DO UPDATE SET
        transport_mode = EXCLUDED.transport_mode,
        payment_mode = EXCLUDED.payment_mode,
        monthly_salary = EXCLUDED.monthly_salary,
        per_delivery_rate = EXCLUDED.per_delivery_rate,
        incentive_rate = EXCLUDED.incentive_rate,
        updated_at = EXCLUDED.updated_at,
        updated_by = EXCLUDED.updated_by;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.admin_set_rider_compensation(uuid, text, text, numeric, numeric, numeric)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_rider_compensation(uuid, text, text, numeric, numeric, numeric)
    TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_record_rider_conduct(
    p_rider_id uuid,
    p_category text,
    p_severity text,
    p_note text,
    p_route_issue boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_admin_id uuid := auth.uid();
    v_conduct_id uuid;
BEGIN
    IF v_admin_id IS NULL
       OR coalesce(auth.jwt() -> 'app_metadata' ->> 'barizi_role', '') <> 'admin' THEN
        RAISE EXCEPTION 'Only an administrator can record rider conduct.';
    END IF;
    IF p_rider_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM auth.users
        WHERE id = p_rider_id
          AND raw_app_meta_data ->> 'barizi_role' = 'rider'
    ) THEN
        RAISE EXCEPTION 'The selected account is not an active rider.';
    END IF;
    IF p_category IS NULL OR p_category NOT IN ('route_deviation', 'late_delivery', 'customer_conduct', 'safety', 'other')
       OR p_severity IS NULL OR p_severity NOT IN ('note', 'warning', 'serious')
       OR char_length(btrim(coalesce(p_note, ''))) < 1
       OR char_length(btrim(coalesce(p_note, ''))) > 1000 THEN
        RAISE EXCEPTION 'Select a valid conduct category and enter a concise note.';
    END IF;

    INSERT INTO public.barizi_rider_conduct (
        rider_id, admin_id, category, severity, note, route_issue
    )
    VALUES (
        p_rider_id, v_admin_id, p_category, p_severity,
        btrim(p_note), coalesce(p_route_issue, false)
    )
    RETURNING id INTO v_conduct_id;
    RETURN v_conduct_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.admin_record_rider_conduct(uuid, text, text, text, boolean)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_record_rider_conduct(uuid, text, text, text, boolean)
    TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_record_rider_incentive(
    p_rider_id uuid,
    p_amount numeric,
    p_note text,
    p_period_start date DEFAULT NULL,
    p_period_end date DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_admin_id uuid := auth.uid();
    v_earning_id uuid;
BEGIN
    IF v_admin_id IS NULL
       OR coalesce(auth.jwt() -> 'app_metadata' ->> 'barizi_role', '') <> 'admin' THEN
        RAISE EXCEPTION 'Only an administrator can record rider incentives.';
    END IF;
    IF p_rider_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM auth.users
        WHERE id = p_rider_id
          AND raw_app_meta_data ->> 'barizi_role' = 'rider'
    ) THEN
        RAISE EXCEPTION 'The selected account is not an active rider.';
    END IF;
    IF p_amount IS NULL OR p_amount <= 0
       OR char_length(btrim(coalesce(p_note, ''))) > 300
       OR p_period_start IS NOT NULL AND p_period_end IS NOT NULL
          AND p_period_end < p_period_start THEN
        RAISE EXCEPTION 'Enter a positive incentive amount and valid period.';
    END IF;

    INSERT INTO public.barizi_rider_earnings (
        rider_id, earning_type, amount, note,
        period_start, period_end, created_by
    )
    VALUES (
        p_rider_id, 'incentive', p_amount, nullif(btrim(coalesce(p_note, '')), ''),
        p_period_start, p_period_end, v_admin_id
    )
    RETURNING id INTO v_earning_id;
    RETURN v_earning_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.admin_record_rider_incentive(uuid, numeric, text, date, date)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_record_rider_incentive(uuid, numeric, text, date, date)
    TO authenticated;

CREATE OR REPLACE FUNCTION public.record_barizi_rider_delivery_earning()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_rate numeric(10, 2);
BEGIN
    IF NEW.status NOT IN ('delivered', 'done')
       OR OLD.status IS NOT DISTINCT FROM NEW.status
       OR NEW.assigned_rider_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT per_delivery_rate INTO v_rate
    FROM public.barizi_rider_profiles
    WHERE rider_id = NEW.assigned_rider_id
      AND payment_mode = 'per_delivery';

    IF v_rate IS NOT NULL AND v_rate > 0 THEN
        INSERT INTO public.barizi_rider_earnings (
            rider_id, order_id, earning_type, amount, note
        )
        VALUES (
            NEW.assigned_rider_id, NEW.id, 'delivery', v_rate,
            'Automatic per-delivery earning'
        )
        ON CONFLICT (order_id) DO NOTHING;
    END IF;
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS record_barizi_rider_delivery_earning
    ON public.orders;
CREATE TRIGGER record_barizi_rider_delivery_earning
AFTER UPDATE OF status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.record_barizi_rider_delivery_earning();

COMMIT;
