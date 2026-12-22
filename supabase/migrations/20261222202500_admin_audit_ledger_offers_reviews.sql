BEGIN;

-- ============================================================================
-- 1. Preserve financial audit records if an order is ever deleted
-- ============================================================================
ALTER TABLE public.barizi_mpesa_payments
    DROP CONSTRAINT IF EXISTS barizi_mpesa_payments_order_id_fkey,
    ADD CONSTRAINT barizi_mpesa_payments_order_id_fkey
        FOREIGN KEY (order_id)
        REFERENCES public.orders(id)
        ON DELETE RESTRICT;

-- Enforce Daraja AccountReference 12-character max length on order_number
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'orders_order_number_max_len'
    ) THEN
        ALTER TABLE public.orders
            ADD CONSTRAINT orders_order_number_max_len
            CHECK (order_number IS NULL OR char_length(order_number) <= 12);
    END IF;
END $$;

-- ============================================================================
-- 2. Mirror trusted role & email onto profiles (read-only for clients)
-- ============================================================================
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS barizi_role text NOT NULL DEFAULT 'customer',
    ADD COLUMN IF NOT EXISTS barizi_pending_role text,
    ADD COLUMN IF NOT EXISTS email text;

-- Backfill from auth.users so existing accounts are immediately accurate
UPDATE public.profiles p
SET
    barizi_role = coalesce(nullif(u.raw_app_meta_data ->> 'barizi_role', ''), 'customer'),
    barizi_pending_role = nullif(u.raw_app_meta_data ->> 'barizi_pending_role', ''),
    email = u.email
FROM auth.users u
WHERE u.id = p.id;

-- Keep profiles synced whenever auth.users app_metadata or email changes
CREATE OR REPLACE FUNCTION public.sync_barizi_profile_from_auth()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
    UPDATE public.profiles
    SET
        barizi_role = coalesce(nullif(NEW.raw_app_meta_data ->> 'barizi_role', ''), 'customer'),
        barizi_pending_role = nullif(NEW.raw_app_meta_data ->> 'barizi_pending_role', ''),
        email = NEW.email
    WHERE id = NEW.id;
    RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.sync_barizi_profile_from_auth()
    FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS barizi_sync_profile_role ON auth.users;
CREATE TRIGGER barizi_sync_profile_role
AFTER UPDATE OF raw_app_meta_data, email ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.sync_barizi_profile_from_auth();

-- Safe rider listing RPC for gate/admin (avoids scanning Auth Admin API every 15s)
CREATE OR REPLACE FUNCTION public.barizi_list_active_riders()
RETURNS TABLE(id uuid, name text, email text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_role text := coalesce(nullif(auth.jwt() -> 'app_metadata' ->> 'barizi_role', ''), 'customer');
BEGIN
    IF auth.uid() IS NULL OR v_role NOT IN ('admin', 'gate') THEN
        RAISE EXCEPTION 'Only gate staff or an administrator can view rider accounts.';
    END IF;
    RETURN QUERY
    SELECT
        u.id,
        coalesce(nullif(btrim(p.display_name), ''), u.raw_user_meta_data ->> 'display_name', u.email, 'Rider')::text AS name,
        coalesce(u.email, '')::text AS email
    FROM auth.users u
    LEFT JOIN public.profiles p ON p.id = u.id
    WHERE u.raw_app_meta_data ->> 'barizi_role' = 'rider'
    ORDER BY name ASC;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.barizi_list_active_riders() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.barizi_list_active_riders() TO authenticated;

-- ============================================================================
-- 3. Staff attribution, execution timestamps & offer columns on public.orders
-- ============================================================================
ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS prepared_by_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS prepared_by_name text,
    ADD COLUMN IF NOT EXISTS preparing_started_at timestamptz,
    ADD COLUMN IF NOT EXISTS packed_by_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS packed_by_name text,
    ADD COLUMN IF NOT EXISTS packed_at timestamptz,
    ADD COLUMN IF NOT EXISTS dispatched_by_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS dispatched_by_name text,
    ADD COLUMN IF NOT EXISTS dispatched_at timestamptz,
    ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
    ADD COLUMN IF NOT EXISTS completed_at timestamptz,
    ADD COLUMN IF NOT EXISTS cancelled_by_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS cancelled_by_name text,
    ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
    ADD COLUMN IF NOT EXISTS cancel_reason text,
    ADD COLUMN IF NOT EXISTS refund_processed_by_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS refund_processed_by_name text,
    ADD COLUMN IF NOT EXISTS refund_processed_at timestamptz,
    ADD COLUMN IF NOT EXISTS subtotal_amount numeric(10, 2),
    ADD COLUMN IF NOT EXISTS discount_amount numeric(10, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    ADD COLUMN IF NOT EXISTS applied_offer_id uuid;

CREATE INDEX IF NOT EXISTS orders_customer_id_created_at_idx
    ON public.orders (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_prepared_by_id_idx
    ON public.orders (prepared_by_id);
CREATE INDEX IF NOT EXISTS orders_packed_by_id_idx
    ON public.orders (packed_by_id);
CREATE INDEX IF NOT EXISTS orders_assigned_rider_id_idx
    ON public.orders (assigned_rider_id);

-- ============================================================================
-- 4. Allow non-order notifications (offers, low-rating review alerts)
-- ============================================================================
ALTER TABLE public.barizi_notifications
    ALTER COLUMN order_id DROP NOT NULL;

ALTER TABLE public.barizi_notifications
    ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'order';

CREATE UNIQUE INDEX IF NOT EXISTS barizi_notifications_non_order_unique_idx
    ON public.barizi_notifications (user_id, event_key)
    WHERE order_id IS NULL;

-- ============================================================================
-- 5. Immutable Admin Audit Log & Order Execution Timeline
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.barizi_audit_log (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    actor_name text NOT NULL,
    actor_role text NOT NULL,
    action text NOT NULL,
    target_type text NOT NULL,
    target_id text,
    details jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS barizi_audit_log_created_at_idx
    ON public.barizi_audit_log (created_at DESC);

ALTER TABLE public.barizi_audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.barizi_audit_log FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.barizi_audit_log TO service_role;
GRANT SELECT ON TABLE public.barizi_audit_log TO authenticated;

DROP POLICY IF EXISTS "Admin reads Barizi audit log" ON public.barizi_audit_log;
CREATE POLICY "Admin reads Barizi audit log"
ON public.barizi_audit_log FOR SELECT TO authenticated
USING ((auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'admin');

CREATE TABLE IF NOT EXISTS public.barizi_order_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
    order_number text NOT NULL,
    action text NOT NULL,
    from_status text,
    to_status text,
    actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    actor_name text NOT NULL,
    actor_role text NOT NULL,
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS barizi_order_events_order_id_idx
    ON public.barizi_order_events (order_id, created_at ASC);
CREATE INDEX IF NOT EXISTS barizi_order_events_order_number_idx
    ON public.barizi_order_events (order_number);
CREATE INDEX IF NOT EXISTS barizi_order_events_actor_id_idx
    ON public.barizi_order_events (actor_id, created_at DESC);

ALTER TABLE public.barizi_order_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.barizi_order_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.barizi_order_events TO service_role;
GRANT SELECT ON TABLE public.barizi_order_events TO authenticated;

DROP POLICY IF EXISTS "Admin reads all Barizi order events" ON public.barizi_order_events;
CREATE POLICY "Admin reads all Barizi order events"
ON public.barizi_order_events FOR SELECT TO authenticated
USING ((auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'admin');

DROP POLICY IF EXISTS "Accountant reads financial order events" ON public.barizi_order_events;
CREATE POLICY "Accountant reads financial order events"
ON public.barizi_order_events FOR SELECT TO authenticated
USING (
    (auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'accountant'
    AND action IN ('order_placed', 'payment_received', 'cancel', 'refund_processed')
);

-- Trigger to record payment confirmations in the immutable order event timeline
CREATE OR REPLACE FUNCTION public.log_barizi_order_payment_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
    IF NEW.payment_status IS DISTINCT FROM OLD.payment_status
       AND NEW.payment_status IN ('partial', 'received')
       AND NEW.amount_paid > OLD.amount_paid THEN
        INSERT INTO public.barizi_order_events (
            order_id, order_number, action, from_status, to_status,
            actor_id, actor_name, actor_role, metadata
        )
        VALUES (
            NEW.id,
            coalesce(NEW.order_number, NEW.id::text),
            'payment_received',
            OLD.status,
            NEW.status,
            NULL,
            'Safaricom M-Pesa',
            'system',
            jsonb_build_object(
                'payment_status', NEW.payment_status,
                'amount_added', (NEW.amount_paid - OLD.amount_paid),
                'total_amount_paid', NEW.amount_paid
            )
        );
    END IF;
    RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.log_barizi_order_payment_event()
    FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS barizi_order_payment_event_log ON public.orders;
CREATE TRIGGER barizi_order_payment_event_log
AFTER UPDATE OF payment_status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.log_barizi_order_payment_event();

-- ============================================================================
-- 6. Frequent-Customer Offers & Assignments
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.barizi_offers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 100),
    description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
    code text UNIQUE,
    discount_type text NOT NULL CHECK (discount_type IN ('percentage', 'fixed_kes')),
    discount_value numeric(10, 2) NOT NULL CHECK (discount_value > 0),
    min_order_amount numeric(10, 2) NOT NULL DEFAULT 0 CHECK (min_order_amount >= 0),
    valid_from timestamptz NOT NULL DEFAULT now(),
    valid_until timestamptz,
    is_active boolean NOT NULL DEFAULT true,
    created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT barizi_offers_percentage_cap CHECK (
        discount_type <> 'percentage' OR discount_value <= 100
    )
);

CREATE TABLE IF NOT EXISTS public.barizi_customer_offers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    offer_id uuid NOT NULL REFERENCES public.barizi_offers(id) ON DELETE CASCADE,
    customer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    assigned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    assigned_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz,
    status text NOT NULL DEFAULT 'assigned'
        CHECK (status IN ('assigned', 'redeemed', 'expired', 'revoked')),
    redeemed_order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
    redeemed_at timestamptz,
    note text CHECK (note IS NULL OR char_length(note) <= 300),
    UNIQUE (offer_id, customer_id)
);

CREATE INDEX IF NOT EXISTS barizi_customer_offers_customer_idx
    ON public.barizi_customer_offers (customer_id, status);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'orders_applied_offer_id_fkey'
    ) THEN
        ALTER TABLE public.orders
            ADD CONSTRAINT orders_applied_offer_id_fkey
            FOREIGN KEY (applied_offer_id)
            REFERENCES public.barizi_customer_offers(id)
            ON DELETE SET NULL;
    END IF;
END $$;

ALTER TABLE public.barizi_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.barizi_customer_offers ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.barizi_offers, public.barizi_customer_offers
    FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.barizi_offers, public.barizi_customer_offers
    TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.barizi_offers TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.barizi_customer_offers TO authenticated;

DROP POLICY IF EXISTS "Admin manages Barizi offers" ON public.barizi_offers;
CREATE POLICY "Admin manages Barizi offers"
ON public.barizi_offers FOR ALL TO authenticated
USING ((auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'admin')
WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'admin');

DROP POLICY IF EXISTS "Customers view their assigned offer details" ON public.barizi_offers;
CREATE POLICY "Customers view their assigned offer details"
ON public.barizi_offers FOR SELECT TO authenticated
USING (
    EXISTS (
        SELECT 1 FROM public.barizi_customer_offers co
        WHERE co.offer_id = barizi_offers.id
          AND co.customer_id = (SELECT auth.uid())
    )
);

DROP POLICY IF EXISTS "Admin manages customer offer assignments" ON public.barizi_customer_offers;
CREATE POLICY "Admin manages customer offer assignments"
ON public.barizi_customer_offers FOR ALL TO authenticated
USING ((auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'admin')
WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'admin');

DROP POLICY IF EXISTS "Customers view own assigned offers" ON public.barizi_customer_offers;
CREATE POLICY "Customers view own assigned offers"
ON public.barizi_customer_offers FOR SELECT TO authenticated
USING (customer_id = (SELECT auth.uid()));

-- Admin RPC: create an offer template
CREATE OR REPLACE FUNCTION public.admin_create_barizi_offer(
    p_title text,
    p_description text,
    p_code text,
    p_discount_type text,
    p_discount_value numeric,
    p_min_order_amount numeric DEFAULT 0,
    p_valid_until timestamptz DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text := coalesce(nullif(auth.jwt() -> 'app_metadata' ->> 'barizi_role', ''), 'customer');
    v_actor_name text;
    v_code text := nullif(upper(btrim(coalesce(p_code, ''))), '');
    v_offer_id uuid;
BEGIN
    IF v_user_id IS NULL OR v_role <> 'admin' THEN
        RAISE EXCEPTION 'Only an administrator can create offers.';
    END IF;
    IF p_discount_type NOT IN ('percentage', 'fixed_kes') THEN
        RAISE EXCEPTION 'Choose percentage or fixed KES discount type.';
    END IF;
    IF p_discount_value IS NULL OR p_discount_value <= 0 THEN
        RAISE EXCEPTION 'Enter a discount value greater than zero.';
    END IF;
    IF p_discount_type = 'percentage' AND p_discount_value > 100 THEN
        RAISE EXCEPTION 'Percentage discount cannot exceed 100.';
    END IF;

    INSERT INTO public.barizi_offers (
        title, description, code, discount_type, discount_value,
        min_order_amount, valid_until, created_by
    )
    VALUES (
        btrim(coalesce(p_title, '')),
        btrim(coalesce(p_description, '')),
        v_code,
        p_discount_type,
        p_discount_value,
        greatest(0, coalesce(p_min_order_amount, 0)),
        p_valid_until,
        v_user_id
    )
    RETURNING id INTO v_offer_id;

    SELECT coalesce(nullif(btrim(display_name), ''), 'Administrator')
    INTO v_actor_name FROM public.profiles WHERE id = v_user_id;

    INSERT INTO public.barizi_audit_log (
        actor_id, actor_name, actor_role, action, target_type, target_id, details
    )
    VALUES (
        v_user_id, coalesce(v_actor_name, 'Administrator'), 'admin',
        'offer_created', 'offer', v_offer_id::text,
        jsonb_build_object('title', btrim(p_title), 'discount_type', p_discount_type, 'discount_value', p_discount_value)
    );

    RETURN v_offer_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.admin_create_barizi_offer(text, text, text, text, numeric, numeric, timestamptz)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_barizi_offer(text, text, text, text, numeric, numeric, timestamptz)
    TO authenticated;

-- Admin RPC: assign an offer to one or more frequent customers
CREATE OR REPLACE FUNCTION public.admin_assign_offer_to_customers(
    p_offer_id uuid,
    p_customer_ids uuid[],
    p_expires_at timestamptz DEFAULT NULL,
    p_note text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text := coalesce(nullif(auth.jwt() -> 'app_metadata' ->> 'barizi_role', ''), 'customer');
    v_actor_name text;
    v_offer public.barizi_offers%ROWTYPE;
    v_cid uuid;
    v_count integer := 0;
BEGIN
    IF v_user_id IS NULL OR v_role <> 'admin' THEN
        RAISE EXCEPTION 'Only an administrator can assign offers.';
    END IF;
    SELECT * INTO v_offer FROM public.barizi_offers WHERE id = p_offer_id;
    IF NOT FOUND OR NOT v_offer.is_active THEN
        RAISE EXCEPTION 'Choose an active offer to assign.';
    END IF;
    IF p_customer_ids IS NULL OR array_length(p_customer_ids, 1) IS NULL THEN
        RAISE EXCEPTION 'Choose at least one customer.';
    END IF;

    SELECT coalesce(nullif(btrim(display_name), ''), 'Administrator')
    INTO v_actor_name FROM public.profiles WHERE id = v_user_id;

    FOREACH v_cid IN ARRAY p_customer_ids LOOP
        IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = v_cid) THEN
            CONTINUE;
        END IF;

        INSERT INTO public.barizi_customer_offers (
            offer_id, customer_id, assigned_by, expires_at, status, note
        )
        VALUES (
            p_offer_id, v_cid, v_user_id,
            coalesce(p_expires_at, v_offer.valid_until),
            'assigned',
            nullif(btrim(coalesce(p_note, '')), '')
        )
        ON CONFLICT (offer_id, customer_id) DO UPDATE
        SET
            status = CASE
                WHEN barizi_customer_offers.status = 'redeemed' THEN 'redeemed'
                ELSE 'assigned'
            END,
            assigned_by = CASE
                WHEN barizi_customer_offers.status = 'redeemed' THEN barizi_customer_offers.assigned_by
                ELSE v_user_id
            END,
            assigned_at = CASE
                WHEN barizi_customer_offers.status = 'redeemed' THEN barizi_customer_offers.assigned_at
                ELSE pg_catalog.now()
            END,
            expires_at = CASE
                WHEN barizi_customer_offers.status = 'redeemed' THEN barizi_customer_offers.expires_at
                ELSE coalesce(p_expires_at, v_offer.valid_until)
            END,
            note = CASE
                WHEN barizi_customer_offers.status = 'redeemed' THEN barizi_customer_offers.note
                ELSE nullif(btrim(coalesce(p_note, '')), '')
            END;

        INSERT INTO public.barizi_notifications (
            user_id, order_id, event_key, kind, title, message
        )
        VALUES (
            v_cid,
            NULL,
            'offer:' || p_offer_id::text,
            'offer',
            'Special offer assigned: ' || v_offer.title,
            CASE
                WHEN v_offer.discount_type = 'percentage'
                    THEN 'You received ' || pg_catalog.round(v_offer.discount_value)::text || '% off'
                ELSE 'You received KES ' || pg_catalog.round(v_offer.discount_value)::text || ' off'
            END ||
            CASE
                WHEN v_offer.min_order_amount > 0
                    THEN ' on orders of KES ' || pg_catalog.round(v_offer.min_order_amount)::text || ' or more.'
                ELSE ' on your next Barizi order.'
            END
        )
        ON CONFLICT DO NOTHING;

        v_count := v_count + 1;
    END LOOP;

    INSERT INTO public.barizi_audit_log (
        actor_id, actor_name, actor_role, action, target_type, target_id, details
    )
    VALUES (
        v_user_id, coalesce(v_actor_name, 'Administrator'), 'admin',
        'offer_assigned', 'offer', p_offer_id::text,
        jsonb_build_object('assigned_count', v_count, 'offer_title', v_offer.title)
    );

    RETURN v_count;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.admin_assign_offer_to_customers(uuid, uuid[], timestamptz, text)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_assign_offer_to_customers(uuid, uuid[], timestamptz, text)
    TO authenticated;

-- Admin RPC: revoke a customer offer assignment
CREATE OR REPLACE FUNCTION public.admin_revoke_customer_offer(p_customer_offer_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text := coalesce(nullif(auth.jwt() -> 'app_metadata' ->> 'barizi_role', ''), 'customer');
    v_actor_name text;
BEGIN
    IF v_user_id IS NULL OR v_role <> 'admin' THEN
        RAISE EXCEPTION 'Only an administrator can revoke offers.';
    END IF;
    UPDATE public.barizi_customer_offers
    SET status = 'revoked'
    WHERE id = p_customer_offer_id AND status = 'assigned';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'This offer assignment is not active and cannot be revoked.';
    END IF;
    SELECT coalesce(nullif(btrim(display_name), ''), 'Administrator')
    INTO v_actor_name FROM public.profiles WHERE id = v_user_id;
    INSERT INTO public.barizi_audit_log (
        actor_id, actor_name, actor_role, action, target_type, target_id, details
    )
    VALUES (
        v_user_id, coalesce(v_actor_name, 'Administrator'), 'admin',
        'offer_revoked', 'customer_offer', p_customer_offer_id::text, '{}'::jsonb
    );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.admin_revoke_customer_offer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_revoke_customer_offer(uuid) TO authenticated;

-- ============================================================================
-- 7. Customer Ledger RPC (Admin Only)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_get_customer_ledger(
    p_search text DEFAULT '',
    p_tier text DEFAULT 'all'
)
RETURNS TABLE(
    customer_id uuid,
    display_name text,
    email text,
    last_phone text,
    total_orders bigint,
    paid_orders bigint,
    completed_orders bigint,
    cancelled_orders bigint,
    total_spent numeric,
    avg_order_value numeric,
    first_order_at timestamptz,
    last_order_at timestamptz,
    active_offers_count bigint,
    redeemed_offers_count bigint,
    tier text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_role text := coalesce(nullif(auth.jwt() -> 'app_metadata' ->> 'barizi_role', ''), 'customer');
    v_search text := lower(btrim(coalesce(p_search, '')));
BEGIN
    IF auth.uid() IS NULL OR v_role <> 'admin' THEN
        RAISE EXCEPTION 'Only an administrator can view the customer ledger.';
    END IF;

    RETURN QUERY
    WITH customer_base AS (
        SELECT
            u.id,
            coalesce(nullif(btrim(p.display_name), ''), u.raw_user_meta_data ->> 'display_name', split_part(coalesce(u.email, ''), '@', 1), 'Customer') AS dname,
            coalesce(u.email, '') AS uemail
        FROM auth.users u
        LEFT JOIN public.profiles p ON p.id = u.id
        WHERE coalesce(nullif(u.raw_app_meta_data ->> 'barizi_role', ''), 'customer') = 'customer'
    ),
    order_stats AS (
        SELECT
            o.customer_id,
            count(*)::bigint AS total_orders,
            count(*) FILTER (WHERE o.payment_status IN ('partial', 'received'))::bigint AS paid_orders,
            count(*) FILTER (WHERE o.status IN ('delivered', 'done'))::bigint AS completed_orders,
            count(*) FILTER (WHERE o.status = 'cancelled')::bigint AS cancelled_orders,
            coalesce(sum(o.amount_paid) FILTER (WHERE o.status <> 'cancelled'), 0)::numeric(12, 2) AS total_spent,
            coalesce(avg(o.amount_paid) FILTER (WHERE o.payment_status IN ('partial', 'received') AND o.status <> 'cancelled'), 0)::numeric(12, 2) AS avg_order_value,
            min(o.created_at) AS first_order_at,
            max(o.created_at) AS last_order_at,
            (array_agg(o.phone ORDER BY o.created_at DESC) FILTER (WHERE o.phone IS NOT NULL))[1] AS last_phone
        FROM public.orders o
        WHERE o.customer_id IS NOT NULL
        GROUP BY o.customer_id
    ),
    offer_stats AS (
        SELECT
            co.customer_id,
            count(*) FILTER (
                WHERE co.status = 'assigned'
                  AND (co.expires_at IS NULL OR co.expires_at > pg_catalog.now())
            )::bigint AS active_offers_count,
            count(*) FILTER (WHERE co.status = 'redeemed')::bigint AS redeemed_offers_count
        FROM public.barizi_customer_offers co
        GROUP BY co.customer_id
    ),
    combined AS (
        SELECT
            cb.id AS customer_id,
            cb.dname::text AS display_name,
            cb.uemail::text AS email,
            coalesce(os.last_phone, '')::text AS last_phone,
            coalesce(os.total_orders, 0)::bigint AS total_orders,
            coalesce(os.paid_orders, 0)::bigint AS paid_orders,
            coalesce(os.completed_orders, 0)::bigint AS completed_orders,
            coalesce(os.cancelled_orders, 0)::bigint AS cancelled_orders,
            coalesce(os.total_spent, 0)::numeric(12, 2) AS total_spent,
            coalesce(os.avg_order_value, 0)::numeric(12, 2) AS avg_order_value,
            os.first_order_at,
            os.last_order_at,
            coalesce(ofs.active_offers_count, 0)::bigint AS active_offers_count,
            coalesce(ofs.redeemed_offers_count, 0)::bigint AS redeemed_offers_count,
            CASE
                WHEN coalesce(os.paid_orders, 0) >= 10 OR coalesce(os.total_spent, 0) >= 15000 THEN 'VIP'
                WHEN coalesce(os.paid_orders, 0) >= 5 OR coalesce(os.total_spent, 0) >= 5000 THEN 'Frequent'
                WHEN coalesce(os.paid_orders, 0) >= 2 THEN 'Regular'
                ELSE 'New'
            END::text AS tier
        FROM customer_base cb
        LEFT JOIN order_stats os ON os.customer_id = cb.id
        LEFT JOIN offer_stats ofs ON ofs.customer_id = cb.id
    )
    SELECT *
    FROM combined c
    WHERE (
        v_search = ''
        OR lower(c.display_name) LIKE '%' || v_search || '%'
        OR lower(c.email) LIKE '%' || v_search || '%'
        OR c.last_phone LIKE '%' || v_search || '%'
    )
    AND (
        p_tier IS NULL OR p_tier = 'all'
        OR (p_tier = 'frequent_plus' AND c.tier IN ('Frequent', 'VIP'))
        OR lower(c.tier) = lower(p_tier)
    )
    ORDER BY c.total_spent DESC, c.paid_orders DESC, c.last_order_at DESC NULLS LAST;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.admin_get_customer_ledger(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_customer_ledger(text, text) TO authenticated;

-- ============================================================================
-- 8. Delivery Reviews & Ratings (Admin-only Soft Delete, Order-Code Linked)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.barizi_order_reviews (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id uuid UNIQUE NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
    order_number text NOT NULL,
    customer_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    customer_display_name text NOT NULL,
    rider_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    rider_name text,
    prepared_by_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    prepared_by_name text,
    packed_by_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    packed_by_name text,
    rider_rating smallint NOT NULL CHECK (rider_rating BETWEEN 1 AND 5),
    service_rating smallint NOT NULL CHECK (service_rating BETWEEN 1 AND 5),
    food_rating smallint CHECK (food_rating IS NULL OR food_rating BETWEEN 1 AND 5),
    comment text CHECK (comment IS NULL OR char_length(comment) <= 1000),
    created_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz,
    deleted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    delete_reason text CHECK (delete_reason IS NULL OR char_length(delete_reason) <= 300)
);

CREATE INDEX IF NOT EXISTS barizi_order_reviews_order_number_idx
    ON public.barizi_order_reviews (order_number);
CREATE INDEX IF NOT EXISTS barizi_order_reviews_rider_id_idx
    ON public.barizi_order_reviews (rider_id);
CREATE INDEX IF NOT EXISTS barizi_order_reviews_prepared_by_id_idx
    ON public.barizi_order_reviews (prepared_by_id);
CREATE INDEX IF NOT EXISTS barizi_order_reviews_packed_by_id_idx
    ON public.barizi_order_reviews (packed_by_id);
CREATE INDEX IF NOT EXISTS barizi_order_reviews_active_created_idx
    ON public.barizi_order_reviews (created_at DESC) WHERE deleted_at IS NULL;

ALTER TABLE public.barizi_order_reviews ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.barizi_order_reviews FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.barizi_order_reviews TO service_role;
GRANT SELECT ON TABLE public.barizi_order_reviews TO authenticated;

-- Admin sees all reviews (including deleted for audit trail & full staff links)
DROP POLICY IF EXISTS "Admin reads all Barizi reviews" ON public.barizi_order_reviews;
CREATE POLICY "Admin reads all Barizi reviews"
ON public.barizi_order_reviews FOR SELECT TO authenticated
USING ((auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'admin');

-- Customers see their own active reviews directly
DROP POLICY IF EXISTS "Customers read own Barizi reviews" ON public.barizi_order_reviews;
CREATE POLICY "Customers read own Barizi reviews"
ON public.barizi_order_reviews FOR SELECT TO authenticated
USING (customer_id = (SELECT auth.uid()) AND deleted_at IS NULL);

-- Safe read-only public view for the Customers page (no internal UUIDs, no phone, no deleted rows)
CREATE OR REPLACE VIEW public.barizi_public_reviews AS
SELECT
    r.id,
    r.order_number,
    r.customer_display_name,
    nullif(split_part(coalesce(r.rider_name, ''), ' ', 1), '') AS rider_first_name,
    r.rider_rating,
    r.service_rating,
    r.food_rating,
    r.comment,
    r.created_at
FROM public.barizi_order_reviews r
WHERE r.deleted_at IS NULL;

REVOKE ALL ON public.barizi_public_reviews FROM PUBLIC, anon;
GRANT SELECT ON public.barizi_public_reviews TO authenticated;

-- RPC: Customer submits review after delivery (auto-links order code + rider + kitchen staff)
CREATE OR REPLACE FUNCTION public.submit_barizi_review(
    p_order_id uuid,
    p_rider_rating integer,
    p_service_rating integer,
    p_food_rating integer DEFAULT NULL,
    p_comment text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text := coalesce(nullif(auth.jwt() -> 'app_metadata' ->> 'barizi_role', ''), 'customer');
    v_order public.orders%ROWTYPE;
    v_review_id uuid;
    v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
BEGIN
    IF v_user_id IS NULL OR v_role <> 'customer' THEN
        RAISE EXCEPTION 'Only the ordering customer can submit a delivery review.';
    END IF;
    IF p_rider_rating NOT BETWEEN 1 AND 5 OR p_service_rating NOT BETWEEN 1 AND 5 THEN
        RAISE EXCEPTION 'Rate both the rider and service from 1 to 5 stars.';
    END IF;
    IF p_food_rating IS NOT NULL AND p_food_rating NOT BETWEEN 1 AND 5 THEN
        RAISE EXCEPTION 'Food rating must be between 1 and 5 stars.';
    END IF;
    IF v_comment IS NOT NULL AND char_length(v_comment) > 1000 THEN
        RAISE EXCEPTION 'Keep your review comment under 1000 characters.';
    END IF;

    SELECT * INTO v_order
    FROM public.orders
    WHERE id = p_order_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order not found.';
    END IF;
    IF v_order.customer_id IS DISTINCT FROM v_user_id THEN
        RAISE EXCEPTION 'You can only review your own orders.';
    END IF;
    IF v_order.status NOT IN ('delivered', 'done') THEN
        RAISE EXCEPTION 'You can rate an order only after it has been delivered.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.barizi_order_reviews WHERE order_id = p_order_id) THEN
        RAISE EXCEPTION 'You have already submitted a review for this order.';
    END IF;

    INSERT INTO public.barizi_order_reviews (
        order_id, order_number, customer_id, customer_display_name,
        rider_id, rider_name,
        prepared_by_id, prepared_by_name,
        packed_by_id, packed_by_name,
        rider_rating, service_rating, food_rating, comment
    )
    VALUES (
        v_order.id,
        coalesce(v_order.order_number, v_order.id::text),
        v_user_id,
        coalesce(nullif(btrim(v_order.customer_display_name), ''), 'Customer'),
        v_order.assigned_rider_id,
        v_order.rider_name,
        v_order.prepared_by_id,
        v_order.prepared_by_name,
        v_order.packed_by_id,
        v_order.packed_by_name,
        p_rider_rating::smallint,
        p_service_rating::smallint,
        CASE WHEN p_food_rating IS NULL THEN NULL ELSE p_food_rating::smallint END,
        v_comment
    )
    RETURNING id INTO v_review_id;

    INSERT INTO public.barizi_order_events (
        order_id, order_number, action, from_status, to_status,
        actor_id, actor_name, actor_role, metadata
    )
    VALUES (
        v_order.id,
        coalesce(v_order.order_number, v_order.id::text),
        'review_submitted',
        v_order.status,
        v_order.status,
        v_user_id,
        coalesce(nullif(btrim(v_order.customer_display_name), ''), 'Customer'),
        'customer',
        jsonb_build_object(
            'review_id', v_review_id,
            'rider_rating', p_rider_rating,
            'service_rating', p_service_rating,
            'food_rating', p_food_rating
        )
    );

    -- Alert administrators immediately on low ratings (1-2 stars)
    IF p_rider_rating <= 2 OR p_service_rating <= 2 OR coalesce(p_food_rating, 5) <= 2 THEN
        INSERT INTO public.barizi_notifications (
            user_id, order_id, event_key, kind, title, message
        )
        SELECT
            u.id,
            v_order.id,
            'review:low:' || v_review_id::text,
            'review',
            'Low rating alert · ' || coalesce(v_order.order_number, ''),
            'Order ' || coalesce(v_order.order_number, v_order.id::text)
                || ' received Rider ' || p_rider_rating || '/5, Service ' || p_service_rating || '/5'
                || CASE WHEN p_food_rating IS NOT NULL THEN ', Food ' || p_food_rating || '/5' ELSE '' END
                || '. Review staff audit log.'
        FROM auth.users u
        WHERE u.raw_app_meta_data ->> 'barizi_role' = 'admin'
        ON CONFLICT DO NOTHING;
    END IF;

    RETURN v_review_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.submit_barizi_review(uuid, integer, integer, integer, text)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_barizi_review(uuid, integer, integer, integer, text)
    TO authenticated;

-- RPC: Admin-only soft delete of a review (logged immutably)
CREATE OR REPLACE FUNCTION public.admin_delete_barizi_review(
    p_review_id uuid,
    p_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text := coalesce(nullif(auth.jwt() -> 'app_metadata' ->> 'barizi_role', ''), 'customer');
    v_actor_name text;
    v_review public.barizi_order_reviews%ROWTYPE;
    v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
    IF v_user_id IS NULL OR v_role <> 'admin' THEN
        RAISE EXCEPTION 'Only an administrator can delete customer reviews.';
    END IF;
    SELECT * INTO v_review
    FROM public.barizi_order_reviews
    WHERE id = p_review_id
    FOR UPDATE;
    IF NOT FOUND OR v_review.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'Review not found or already deleted.';
    END IF;

    UPDATE public.barizi_order_reviews
    SET
        deleted_at = pg_catalog.now(),
        deleted_by = v_user_id,
        delete_reason = coalesce(v_reason, 'Removed by administrator')
    WHERE id = p_review_id;

    SELECT coalesce(nullif(btrim(display_name), ''), 'Administrator')
    INTO v_actor_name FROM public.profiles WHERE id = v_user_id;

    INSERT INTO public.barizi_audit_log (
        actor_id, actor_name, actor_role, action, target_type, target_id, details
    )
    VALUES (
        v_user_id, coalesce(v_actor_name, 'Administrator'), 'admin',
        'review_deleted', 'review', p_review_id::text,
        jsonb_build_object('order_number', v_review.order_number, 'reason', coalesce(v_reason, 'Removed by administrator'))
    );

    INSERT INTO public.barizi_order_events (
        order_id, order_number, action, actor_id, actor_name, actor_role, metadata
    )
    VALUES (
        v_review.order_id, v_review.order_number, 'review_deleted',
        v_user_id, coalesce(v_actor_name, 'Administrator'), 'admin',
        jsonb_build_object('review_id', p_review_id, 'reason', coalesce(v_reason, 'Removed by administrator'))
    );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.admin_delete_barizi_review(uuid, text)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_barizi_review(uuid, text)
    TO authenticated;

-- ============================================================================
-- 9. Staff Performance Scorecard RPC (Admin Only — Kitchen & Riders)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_get_staff_performance()
RETURNS TABLE(
    staff_id uuid,
    staff_name text,
    staff_email text,
    staff_role text,
    orders_handled bigint,
    orders_packed bigint,
    orders_cancelled bigint,
    avg_stage_minutes numeric,
    review_count bigint,
    avg_rider_rating numeric,
    avg_service_rating numeric,
    avg_food_rating numeric,
    low_rating_count bigint,
    high_rating_count bigint,
    recent_order_codes text[]
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_role text := coalesce(nullif(auth.jwt() -> 'app_metadata' ->> 'barizi_role', ''), 'customer');
BEGIN
    IF auth.uid() IS NULL OR v_role <> 'admin' THEN
        RAISE EXCEPTION 'Only an administrator can view staff performance audits.';
    END IF;

    RETURN QUERY
    WITH staff AS (
        SELECT
            u.id,
            coalesce(nullif(btrim(p.display_name), ''), u.raw_user_meta_data ->> 'display_name', u.email, 'Staff') AS sname,
            coalesce(u.email, '') AS semail,
            u.raw_app_meta_data ->> 'barizi_role' AS srole
        FROM auth.users u
        LEFT JOIN public.profiles p ON p.id = u.id
        WHERE u.raw_app_meta_data ->> 'barizi_role' IN ('chef', 'rider', 'gate', 'admin')
    ),
    kitchen_metrics AS (
        SELECT
            s.id AS staff_id,
            count(DISTINCT o.id) FILTER (WHERE o.prepared_by_id = s.id)::bigint AS orders_handled,
            count(DISTINCT o.id) FILTER (WHERE o.packed_by_id = s.id)::bigint AS orders_packed,
            count(DISTINCT o.id) FILTER (WHERE o.cancelled_by_id = s.id)::bigint AS orders_cancelled,
            round(avg(extract(epoch FROM (o.packed_at - o.preparing_started_at)) / 60.0)
                FILTER (WHERE o.prepared_by_id = s.id AND o.packed_at IS NOT NULL AND o.preparing_started_at IS NOT NULL), 1)::numeric AS avg_stage_minutes,
            (array_agg(DISTINCT o.order_number ORDER BY o.order_number DESC)
                FILTER (WHERE o.order_number IS NOT NULL AND (o.prepared_by_id = s.id OR o.packed_by_id = s.id)))[1:5] AS recent_codes
        FROM staff s
        LEFT JOIN public.orders o
            ON o.prepared_by_id = s.id OR o.packed_by_id = s.id OR o.cancelled_by_id = s.id
        WHERE s.srole IN ('chef', 'admin')
        GROUP BY s.id
    ),
    kitchen_reviews AS (
        SELECT
            s.id AS staff_id,
            count(DISTINCT r.id)::bigint AS review_count,
            round(avg(r.service_rating), 2)::numeric AS avg_service_rating,
            round(avg(r.food_rating), 2)::numeric AS avg_food_rating,
            count(DISTINCT r.id) FILTER (WHERE r.service_rating <= 2 OR coalesce(r.food_rating, 5) <= 2)::bigint AS low_rating_count,
            count(DISTINCT r.id) FILTER (WHERE r.service_rating >= 4 AND coalesce(r.food_rating, 5) >= 4)::bigint AS high_rating_count
        FROM staff s
        LEFT JOIN public.barizi_order_reviews r
            ON r.deleted_at IS NULL AND (r.prepared_by_id = s.id OR r.packed_by_id = s.id)
        WHERE s.srole IN ('chef', 'admin')
        GROUP BY s.id
    ),
    rider_metrics AS (
        SELECT
            s.id AS staff_id,
            count(DISTINCT o.id) FILTER (WHERE o.assigned_rider_id = s.id AND o.status IN ('delivered', 'done'))::bigint AS orders_handled,
            0::bigint AS orders_packed,
            0::bigint AS orders_cancelled,
            round(avg(extract(epoch FROM (o.arrived_at - o.dispatched_at)) / 60.0)
                FILTER (WHERE o.assigned_rider_id = s.id AND o.arrived_at IS NOT NULL AND o.dispatched_at IS NOT NULL), 1)::numeric AS avg_stage_minutes,
            (array_agg(DISTINCT o.order_number ORDER BY o.order_number DESC)
                FILTER (WHERE o.order_number IS NOT NULL AND o.assigned_rider_id = s.id))[1:5] AS recent_codes
        FROM staff s
        LEFT JOIN public.orders o ON o.assigned_rider_id = s.id
        WHERE s.srole = 'rider'
        GROUP BY s.id
    ),
    rider_reviews AS (
        SELECT
            s.id AS staff_id,
            count(DISTINCT r.id)::bigint AS review_count,
            round(avg(r.rider_rating), 2)::numeric AS avg_rider_rating,
            round(avg(r.service_rating), 2)::numeric AS avg_service_rating,
            count(DISTINCT r.id) FILTER (WHERE r.rider_rating <= 2 OR r.service_rating <= 2)::bigint AS low_rating_count,
            count(DISTINCT r.id) FILTER (WHERE r.rider_rating >= 4 AND r.service_rating >= 4)::bigint AS high_rating_count
        FROM staff s
        LEFT JOIN public.barizi_order_reviews r
            ON r.deleted_at IS NULL AND r.rider_id = s.id
        WHERE s.srole = 'rider'
        GROUP BY s.id
    )
    SELECT
        s.id,
        s.sname::text,
        s.semail::text,
        s.srole::text,
        coalesce(km.orders_handled, rm.orders_handled, 0)::bigint,
        coalesce(km.orders_packed, 0)::bigint,
        coalesce(km.orders_cancelled, 0)::bigint,
        coalesce(km.avg_stage_minutes, rm.avg_stage_minutes),
        coalesce(kr.review_count, rr.review_count, 0)::bigint,
        rr.avg_rider_rating,
        coalesce(kr.avg_service_rating, rr.avg_service_rating),
        kr.avg_food_rating,
        coalesce(kr.low_rating_count, rr.low_rating_count, 0)::bigint,
        coalesce(kr.high_rating_count, rr.high_rating_count, 0)::bigint,
        coalesce(km.recent_codes, rm.recent_codes, ARRAY[]::text[])
    FROM staff s
    LEFT JOIN kitchen_metrics km ON km.staff_id = s.id
    LEFT JOIN kitchen_reviews kr ON kr.staff_id = s.id
    LEFT JOIN rider_metrics rm ON rm.staff_id = s.id
    LEFT JOIN rider_reviews rr ON rr.staff_id = s.id
    WHERE s.srole IN ('chef', 'rider', 'admin')
    ORDER BY s.srole ASC, s.sname ASC;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.admin_get_staff_performance() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_staff_performance() TO authenticated;

-- ============================================================================
-- 10. Upgrade order creation with rate limiting, offer redemption & event log
-- ============================================================================
DROP FUNCTION IF EXISTS public.place_barizi_order_with_notifications(jsonb, text, text, text, boolean, text);

CREATE OR REPLACE FUNCTION public.place_barizi_order_with_notifications(
    p_items jsonb,
    p_phone text,
    p_delivery_address text,
    p_special_request text,
    p_in_app_notifications_enabled boolean,
    p_trusted_device_token text,
    p_customer_offer_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_customer_id uuid := auth.uid();
    v_role text := coalesce(nullif(auth.jwt() -> 'app_metadata' ->> 'barizi_role', ''), 'customer');
    v_order_id uuid;
    v_order_number text;
    v_total numeric(10, 2);
    v_subtotal numeric(10, 2);
    v_discount numeric(10, 2) := 0;
    v_amount_due_now numeric(10, 2);
    v_balance_due numeric(10, 2);
    v_customer_name text;
    v_phone text := pg_catalog.regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
    v_recent_unpaid integer;
    v_co public.barizi_customer_offers%ROWTYPE;
    v_offer public.barizi_offers%ROWTYPE;
    v_ratio numeric;
BEGIN
    IF v_customer_id IS NULL THEN
        RAISE EXCEPTION 'Sign in is required to place an order.';
    END IF;
    IF v_role <> 'customer' THEN
        RAISE EXCEPTION 'Only customer accounts can place orders.';
    END IF;
    IF pg_catalog.left(v_phone, 1) = '0' THEN
        v_phone := '254' || pg_catalog.substr(v_phone, 2);
    END IF;
    IF v_phone !~ '^254[17][0-9]{8}$' THEN
        RAISE EXCEPTION 'Enter a valid Kenyan mobile number.';
    END IF;

    -- Rate limit unpaid orders to deter STK harassment & spam
    SELECT count(*) INTO v_recent_unpaid
    FROM public.orders
    WHERE customer_id = v_customer_id
      AND status = 'awaiting_payment'
      AND created_at > pg_catalog.now() - interval '10 minutes';
    IF v_recent_unpaid >= 5 THEN
        RAISE EXCEPTION 'Too many pending orders created recently. Complete or wait 10 minutes before placing another.';
    END IF;

    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_items) < 1
       OR jsonb_array_length(p_items) > 30 THEN
        RAISE EXCEPTION 'Choose between 1 and 30 menu items.';
    END IF;
    IF length(btrim(coalesce(p_delivery_address, ''))) = 0 THEN
        RAISE EXCEPTION 'A delivery address is required.';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM jsonb_to_recordset(p_items) AS requested(item_id integer, quantity integer)
        LEFT JOIN public.menu_items AS menu ON menu.id = requested.item_id
        WHERE menu.id IS NULL
           OR requested.quantity IS NULL
           OR requested.quantity NOT BETWEEN 1 AND 10
           OR NOT menu.available
    ) THEN
        RAISE EXCEPTION 'One or more selected menu items are unavailable or invalid.';
    END IF;
    IF coalesce((SELECT kitchen_closed FROM public.restaurant_settings WHERE id = true), false)
       AND EXISTS (
           SELECT 1
           FROM jsonb_to_recordset(p_items) AS requested(item_id integer, quantity integer)
           JOIN public.menu_items AS menu ON menu.id = requested.item_id
           WHERE menu.kind = 'wait'
       ) THEN
        RAISE EXCEPTION 'Wait-up dishes are unavailable while the kitchen is closed.';
    END IF;

    SELECT
        pg_catalog.round(sum(menu.price * requested.quantity)),
        pg_catalog.round(sum((CASE WHEN menu.kind = 'wait' THEN menu.price * 0.8 ELSE menu.price END) * requested.quantity))
    INTO v_subtotal, v_amount_due_now
    FROM jsonb_to_recordset(p_items) AS requested(item_id integer, quantity integer)
    JOIN public.menu_items AS menu ON menu.id = requested.item_id;

    -- Validate and apply optional admin-assigned frequent-customer offer
    IF p_customer_offer_id IS NOT NULL THEN
        SELECT * INTO v_co
        FROM public.barizi_customer_offers
        WHERE id = p_customer_offer_id
        FOR UPDATE;
        IF NOT FOUND OR v_co.customer_id IS DISTINCT FROM v_customer_id THEN
            RAISE EXCEPTION 'The selected offer is not assigned to your account.';
        END IF;
        IF v_co.status <> 'assigned' THEN
            RAISE EXCEPTION 'This offer has already been redeemed or is no longer active.';
        END IF;
        IF v_co.expires_at IS NOT NULL AND v_co.expires_at <= pg_catalog.now() THEN
            UPDATE public.barizi_customer_offers SET status = 'expired' WHERE id = v_co.id;
            RAISE EXCEPTION 'This offer has expired.';
        END IF;

        SELECT * INTO v_offer FROM public.barizi_offers WHERE id = v_co.offer_id;
        IF NOT FOUND OR NOT v_offer.is_active
           OR (v_offer.valid_until IS NOT NULL AND v_offer.valid_until <= pg_catalog.now()) THEN
            RAISE EXCEPTION 'This offer is no longer active.';
        END IF;
        IF v_subtotal < v_offer.min_order_amount THEN
            RAISE EXCEPTION 'This offer requires a minimum order of KES %.', pg_catalog.round(v_offer.min_order_amount);
        END IF;

        IF v_offer.discount_type = 'percentage' THEN
            v_discount := pg_catalog.round(v_subtotal * (v_offer.discount_value / 100.0));
        ELSE
            v_discount := pg_catalog.round(least(v_offer.discount_value, v_subtotal));
        END IF;
        -- Keep at least KES 1 payable for STK push confirmation
        IF v_subtotal - v_discount < 1 THEN
            v_discount := greatest(0, v_subtotal - 1);
        END IF;
    END IF;

    v_total := v_subtotal - v_discount;
    IF v_discount > 0 AND v_subtotal > 0 THEN
        v_ratio := v_total / v_subtotal;
        v_amount_due_now := greatest(1, pg_catalog.round(v_amount_due_now * v_ratio));
        IF v_amount_due_now > v_total THEN
            v_amount_due_now := v_total;
        END IF;
    END IF;
    v_balance_due := v_total - v_amount_due_now;

    SELECT coalesce(nullif(btrim(display_name), ''), 'Customer')
    INTO v_customer_name
    FROM public.profiles
    WHERE id = v_customer_id;

    INSERT INTO public.orders (
        customer_id, status, delivery_address, total_amount, subtotal_amount,
        discount_amount, applied_offer_id, phone, special_request,
        amount_due_now, balance_due, payment_status, amount_paid,
        customer_display_name, in_app_notifications_enabled
    )
    VALUES (
        v_customer_id, 'awaiting_payment', btrim(p_delivery_address), v_total, v_subtotal,
        v_discount, p_customer_offer_id, v_phone,
        nullif(btrim(coalesce(p_special_request, '')), ''), v_amount_due_now,
        v_balance_due, 'pending_initial', 0, coalesce(v_customer_name, 'Customer'),
        coalesce(p_in_app_notifications_enabled, false)
    )
    RETURNING id, order_number INTO v_order_id, v_order_number;

    INSERT INTO public.order_items (order_id, item_name, item_kind, quantity, unit_price)
    SELECT v_order_id, menu.name, menu.kind, requested.quantity, menu.price
    FROM jsonb_to_recordset(p_items) AS requested(item_id integer, quantity integer)
    JOIN public.menu_items AS menu ON menu.id = requested.item_id;

    IF p_customer_offer_id IS NOT NULL THEN
        UPDATE public.barizi_customer_offers
        SET status = 'redeemed',
            redeemed_order_id = v_order_id,
            redeemed_at = pg_catalog.now()
        WHERE id = p_customer_offer_id;
    END IF;

    INSERT INTO public.barizi_order_events (
        order_id, order_number, action, from_status, to_status,
        actor_id, actor_name, actor_role, metadata
    )
    VALUES (
        v_order_id,
        coalesce(v_order_number, v_order_id::text),
        'order_placed',
        NULL,
        'awaiting_payment',
        v_customer_id,
        coalesce(v_customer_name, 'Customer'),
        'customer',
        jsonb_build_object('subtotal', v_subtotal, 'discount', v_discount, 'total', v_total, 'offer_id', p_customer_offer_id)
    );

    RETURN v_order_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.place_barizi_order_with_notifications(jsonb, text, text, text, boolean, text, uuid)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_barizi_order_with_notifications(jsonb, text, text, text, boolean, text, uuid)
    TO authenticated;

-- ============================================================================
-- 11. Upgrade barizi_transition_order with full attribution & audit trail
-- ============================================================================
DROP FUNCTION IF EXISTS public.barizi_transition_order(uuid, text, uuid, text);

CREATE OR REPLACE FUNCTION public.barizi_transition_order(
    p_order_id uuid,
    p_action text,
    p_rider_id uuid DEFAULT NULL,
    p_refund_reference text DEFAULT NULL,
    p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text := coalesce(nullif(auth.jwt() -> 'app_metadata' ->> 'barizi_role', ''), 'customer');
    v_actor_name text;
    v_order public.orders%ROWTYPE;
    v_rider_name text;
    v_old_status text;
    v_new_status text;
    v_meta jsonb := '{}'::jsonb;
    v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Sign in is required.';
    END IF;
    SELECT * INTO v_order
    FROM public.orders
    WHERE id = p_order_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order not found.';
    END IF;

    SELECT coalesce(nullif(btrim(p.display_name), ''), u.raw_user_meta_data ->> 'display_name', u.email, 'Staff')
    INTO v_actor_name
    FROM auth.users u
    LEFT JOIN public.profiles p ON p.id = u.id
    WHERE u.id = v_user_id;
    v_actor_name := coalesce(v_actor_name, 'Staff');
    v_old_status := v_order.status;
    v_new_status := v_order.status;

    IF p_action = 'start_preparing' THEN
        IF v_role NOT IN ('chef', 'admin')
           OR v_order.status <> 'placed'
           OR v_order.payment_status NOT IN ('partial', 'received')
           OR v_order.amount_paid <= 0 THEN
            RAISE EXCEPTION 'Only kitchen staff can start a paid order.';
        END IF;
        v_new_status := 'preparing';
        UPDATE public.orders
        SET status = 'preparing',
            prepared_by_id = v_user_id,
            prepared_by_name = v_actor_name,
            preparing_started_at = pg_catalog.now()
        WHERE id = p_order_id;
    ELSIF p_action = 'pack' THEN
        IF v_role NOT IN ('chef', 'admin') OR v_order.status <> 'preparing' THEN
            RAISE EXCEPTION 'Only kitchen staff can pack an order being prepared.';
        END IF;
        v_new_status := 'packed';
        UPDATE public.orders
        SET status = 'packed',
            packed_by_id = v_user_id,
            packed_by_name = v_actor_name,
            packed_at = pg_catalog.now()
        WHERE id = p_order_id;
        IF v_order.preparing_started_at IS NOT NULL THEN
            v_meta := jsonb_build_object(
                'prep_minutes', round(extract(epoch FROM (pg_catalog.now() - v_order.preparing_started_at)) / 60.0, 1)
            );
        END IF;
    ELSIF p_action = 'dispatch' THEN
        IF v_role NOT IN ('gate', 'admin') OR v_order.status <> 'packed'
           OR p_rider_id IS NULL THEN
            RAISE EXCEPTION 'Gate staff must assign a real rider to a packed order.';
        END IF;
        SELECT coalesce(nullif(btrim(p.display_name), ''), u.raw_user_meta_data ->> 'display_name', u.email)
        INTO v_rider_name
        FROM auth.users u
        LEFT JOIN public.profiles p ON p.id = u.id
        WHERE u.id = p_rider_id
          AND u.raw_app_meta_data ->> 'barizi_role' = 'rider';
        IF v_rider_name IS NULL THEN
            RAISE EXCEPTION 'The selected account is not an active rider.';
        END IF;
        v_new_status := 'enroute';
        UPDATE public.orders
        SET status = 'enroute',
            assigned_rider_id = p_rider_id,
            rider_name = v_rider_name,
            dispatched_by_id = v_user_id,
            dispatched_by_name = v_actor_name,
            dispatched_at = pg_catalog.now(),
            progress = 0,
            arrived_at = NULL
        WHERE id = p_order_id;
        v_meta := jsonb_build_object('rider_id', p_rider_id, 'rider_name', v_rider_name);
    ELSIF p_action = 'reassign_rider' THEN
        IF v_role NOT IN ('gate', 'admin')
           OR v_order.status NOT IN ('enroute', 'arrived')
           OR p_rider_id IS NULL THEN
            RAISE EXCEPTION 'Only gate staff or an administrator can reassign an active delivery.';
        END IF;
        SELECT coalesce(nullif(btrim(p.display_name), ''), u.raw_user_meta_data ->> 'display_name', u.email)
        INTO v_rider_name
        FROM auth.users u
        LEFT JOIN public.profiles p ON p.id = u.id
        WHERE u.id = p_rider_id
          AND u.raw_app_meta_data ->> 'barizi_role' = 'rider';
        IF v_rider_name IS NULL THEN
            RAISE EXCEPTION 'The selected account is not an active rider.';
        END IF;
        UPDATE public.orders
        SET assigned_rider_id = p_rider_id,
            rider_name = v_rider_name
        WHERE id = p_order_id;
        v_meta := jsonb_build_object(
            'previous_rider_id', v_order.assigned_rider_id,
            'previous_rider_name', v_order.rider_name,
            'new_rider_id', p_rider_id,
            'new_rider_name', v_rider_name,
            'reason', v_reason
        );
    ELSIF p_action = 'arrive' THEN
        IF v_role <> 'rider' OR v_order.assigned_rider_id IS DISTINCT FROM v_user_id
           OR v_order.status <> 'enroute' THEN
            RAISE EXCEPTION 'Only the assigned rider can mark arrival.';
        END IF;
        v_new_status := 'arrived';
        UPDATE public.orders
        SET status = 'arrived', progress = 100, arrived_at = pg_catalog.now()
        WHERE id = p_order_id;
        IF v_order.dispatched_at IS NOT NULL THEN
            v_meta := jsonb_build_object(
                'delivery_minutes', round(extract(epoch FROM (pg_catalog.now() - v_order.dispatched_at)) / 60.0, 1)
            );
        END IF;
    ELSIF p_action = 'deliver' THEN
        IF v_role <> 'rider' OR v_order.assigned_rider_id IS DISTINCT FROM v_user_id
           OR v_order.status <> 'arrived'
           OR v_order.payment_status <> 'received'
           OR v_order.amount_paid < v_order.total_amount THEN
            RAISE EXCEPTION 'The assigned rider can complete handoff only after the full STK payment is confirmed.';
        END IF;
        v_new_status := 'delivered';
        UPDATE public.orders
        SET status = 'delivered',
            delivered_at = pg_catalog.now()
        WHERE id = p_order_id;
    ELSIF p_action = 'customer_confirm' THEN
        IF v_role <> 'customer' OR v_order.customer_id IS DISTINCT FROM v_user_id
           OR v_order.status <> 'delivered'
           OR v_order.payment_status <> 'received' THEN
            RAISE EXCEPTION 'Only the customer can confirm a fully paid delivered order.';
        END IF;
        v_new_status := 'done';
        UPDATE public.orders
        SET status = 'done',
            completed_at = pg_catalog.now()
        WHERE id = p_order_id;
    ELSIF p_action = 'cancel' THEN
        IF v_role NOT IN ('chef', 'admin')
           OR v_order.status NOT IN ('placed', 'preparing') THEN
            RAISE EXCEPTION 'Only kitchen staff can cancel an order before packing.';
        END IF;
        v_new_status := 'cancelled';
        UPDATE public.orders
        SET status = 'cancelled',
            cancelled_by_id = v_user_id,
            cancelled_by_name = v_actor_name,
            cancelled_at = pg_catalog.now(),
            cancel_reason = coalesce(v_reason, 'Cancelled by kitchen'),
            refund_status = CASE WHEN amount_paid > 0 THEN 'manual_review' ELSE 'not_required' END
        WHERE id = p_order_id;
        v_meta := jsonb_build_object('reason', coalesce(v_reason, 'Cancelled by kitchen'));
    ELSIF p_action = 'refund_processed' THEN
        IF v_role NOT IN ('accountant', 'admin')
           OR v_order.status <> 'cancelled'
           OR v_order.refund_status <> 'manual_review'
           OR nullif(btrim(coalesce(p_refund_reference, '')), '') IS NULL THEN
            RAISE EXCEPTION 'Accounts must enter an external M-Pesa refund reference.';
        END IF;
        UPDATE public.orders
        SET refund_status = 'processed',
            refund_reference = btrim(p_refund_reference),
            refund_processed_by_id = v_user_id,
            refund_processed_by_name = v_actor_name,
            refund_processed_at = pg_catalog.now()
        WHERE id = p_order_id;
        v_meta := jsonb_build_object('refund_reference', btrim(p_refund_reference));
    ELSE
        RAISE EXCEPTION 'Unsupported order transition.';
    END IF;

    INSERT INTO public.barizi_order_events (
        order_id, order_number, action, from_status, to_status,
        actor_id, actor_name, actor_role, metadata
    )
    VALUES (
        v_order.id,
        coalesce(v_order.order_number, v_order.id::text),
        p_action,
        v_old_status,
        v_new_status,
        v_user_id,
        v_actor_name,
        v_role,
        v_meta
    );

    RETURN (
        SELECT jsonb_build_object(
            'id', o.id,
            'order_number', o.order_number,
            'status', o.status,
            'payment_status', o.payment_status,
            'refund_status', o.refund_status,
            'refund_reference', o.refund_reference,
            'phone', o.phone,
            'total_amount', o.total_amount,
            'amount_paid', o.amount_paid,
            'rider_name', o.rider_name,
            'prepared_by_name', o.prepared_by_name,
            'packed_by_name', o.packed_by_name,
            'dispatched_by_name', o.dispatched_by_name
        )
        FROM public.orders o
        WHERE o.id = p_order_id
    );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.barizi_transition_order(uuid, text, uuid, text, text)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.barizi_transition_order(uuid, text, uuid, text, text)
    TO authenticated;

COMMIT;
