BEGIN;

ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS amount_paid numeric(10, 2) NOT NULL DEFAULT 0
        CHECK (amount_paid >= 0),
    ADD COLUMN IF NOT EXISTS assigned_rider_id uuid,
    ADD COLUMN IF NOT EXISTS arrived_at timestamptz,
    ADD COLUMN IF NOT EXISTS refund_status text NOT NULL DEFAULT 'not_required',
    ADD COLUMN IF NOT EXISTS refund_reference text;

ALTER TABLE public.orders
    ADD CONSTRAINT orders_assigned_rider_id_fkey
        FOREIGN KEY (assigned_rider_id)
        REFERENCES auth.users(id)
        ON DELETE SET NULL;

CREATE TABLE public.barizi_phone_verifications (
    user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    phone text NOT NULL,
    code_hash text NOT NULL,
    requested_at timestamptz NOT NULL DEFAULT now(),
    rate_window_started_at timestamptz NOT NULL DEFAULT now(),
    send_count smallint NOT NULL DEFAULT 1 CHECK (send_count BETWEEN 1 AND 5),
    expires_at timestamptz NOT NULL,
    attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
    verified_at timestamptz,
    consumed_at timestamptz
);

CREATE TABLE public.barizi_mpesa_payments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    initiated_by uuid NOT NULL,
    stage text NOT NULL CHECK (stage IN ('initial', 'balance')),
    amount numeric(10, 2) NOT NULL CHECK (amount > 0),
    phone text NOT NULL,
    account_reference text NOT NULL,
    checkout_request_id text UNIQUE,
    merchant_request_id text,
    status text NOT NULL DEFAULT 'initiating'
        CHECK (status IN ('initiating', 'pending', 'succeeded', 'failed')),
    result_code text,
    result_description text,
    receipt_number text UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    completed_at timestamptz
);

CREATE UNIQUE INDEX barizi_one_pending_payment_per_order_stage
    ON public.barizi_mpesa_payments (order_id, stage)
    WHERE status IN ('initiating', 'pending');

ALTER TABLE public.barizi_phone_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.barizi_mpesa_payments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.barizi_phone_verifications,
    public.barizi_mpesa_payments FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.barizi_phone_verifications,
    public.barizi_mpesa_payments TO service_role;
GRANT SELECT ON TABLE public.barizi_mpesa_payments TO authenticated;

CREATE POLICY "Barizi accounting staff view M-Pesa payments"
ON public.barizi_mpesa_payments FOR SELECT TO authenticated
USING (
    (auth.jwt() -> 'app_metadata' ->> 'barizi_role')
    IN ('admin', 'accountant')
);

CREATE OR REPLACE FUNCTION public.barizi_request_phone_otp(
    p_user_id uuid,
    p_phone text,
    p_code_hash text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_row public.barizi_phone_verifications%ROWTYPE;
BEGIN
    IF coalesce(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Not authorized.';
    END IF;
    IF p_phone !~ '^254[17][0-9]{8}$'
       OR p_code_hash !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'Invalid phone verification request.';
    END IF;

    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(p_user_id::text || ':' || p_phone, 0)
    );
    SELECT * INTO v_row
    FROM public.barizi_phone_verifications
    WHERE user_id = p_user_id
    FOR UPDATE;

    IF FOUND THEN
        IF v_row.requested_at > pg_catalog.now() - interval '60 seconds' THEN
            RAISE EXCEPTION 'Wait one minute before requesting another code.';
        END IF;
        IF v_row.rate_window_started_at <= pg_catalog.now() - interval '1 hour' THEN
            UPDATE public.barizi_phone_verifications
            SET phone = p_phone,
                code_hash = p_code_hash,
                requested_at = pg_catalog.now(),
                rate_window_started_at = pg_catalog.now(),
                send_count = 1,
                expires_at = pg_catalog.now() + interval '5 minutes',
                attempts = 0,
                verified_at = NULL,
                consumed_at = NULL
            WHERE user_id = p_user_id;
        ELSE
            IF v_row.send_count >= 5 THEN
                RAISE EXCEPTION 'The code request limit has been reached. Try again in an hour.';
            END IF;
            UPDATE public.barizi_phone_verifications
            SET phone = p_phone,
                code_hash = p_code_hash,
                requested_at = pg_catalog.now(),
                send_count = send_count + 1,
                expires_at = pg_catalog.now() + interval '5 minutes',
                attempts = 0,
                verified_at = NULL,
                consumed_at = NULL
            WHERE user_id = p_user_id;
        END IF;
    ELSE
        INSERT INTO public.barizi_phone_verifications (
            user_id, phone, code_hash, expires_at
        )
        VALUES (
            p_user_id, p_phone, p_code_hash, pg_catalog.now() + interval '5 minutes'
        );
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.barizi_verify_phone_otp(
    p_user_id uuid,
    p_phone text,
    p_code_hash text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_row public.barizi_phone_verifications%ROWTYPE;
BEGIN
    IF coalesce(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Not authorized.';
    END IF;

    SELECT * INTO v_row
    FROM public.barizi_phone_verifications
    WHERE user_id = p_user_id AND phone = p_phone
    FOR UPDATE;

    IF NOT FOUND OR v_row.expires_at <= pg_catalog.now()
       OR v_row.consumed_at IS NOT NULL OR v_row.verified_at IS NOT NULL
       OR v_row.attempts >= 5 THEN
        RETURN false;
    END IF;

    IF v_row.code_hash = p_code_hash THEN
        UPDATE public.barizi_phone_verifications
        SET verified_at = pg_catalog.now()
        WHERE user_id = p_user_id;
        RETURN true;
    END IF;

    UPDATE public.barizi_phone_verifications
    SET attempts = attempts + 1
    WHERE user_id = p_user_id;
    RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION public.barizi_create_mpesa_attempt(
    p_order_id uuid,
    p_user_id uuid,
    p_stage text
)
RETURNS TABLE(payment_id uuid, payment_amount numeric, payment_phone text, account_reference text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_order public.orders%ROWTYPE;
    v_amount numeric(10, 2);
    v_payment_id uuid;
BEGIN
    IF coalesce(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Not authorized.';
    END IF;
    SELECT * INTO v_order
    FROM public.orders
    WHERE id = p_order_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order not found.';
    END IF;

    IF p_stage = 'initial' THEN
        IF v_order.customer_id IS DISTINCT FROM p_user_id
           OR v_order.status <> 'awaiting_payment'
           OR v_order.payment_status <> 'pending_initial' THEN
            RAISE EXCEPTION 'This order is not awaiting its initial payment.';
        END IF;
        v_amount := pg_catalog.round(v_order.amount_due_now);
    ELSIF p_stage = 'balance' THEN
        IF v_order.assigned_rider_id IS DISTINCT FROM p_user_id
           OR v_order.status <> 'arrived'
           OR v_order.payment_status <> 'partial'
           OR NOT EXISTS (
               SELECT 1 FROM auth.users u
               WHERE u.id = p_user_id
                 AND u.raw_app_meta_data ->> 'barizi_role' = 'rider'
           ) THEN
            RAISE EXCEPTION 'Only the assigned rider can request the balance at delivery.';
        END IF;
        v_amount := pg_catalog.round(v_order.total_amount - v_order.amount_paid);
    ELSE
        RAISE EXCEPTION 'Unsupported payment stage.';
    END IF;

    IF v_amount <= 0 OR v_order.phone !~ '^254[17][0-9]{8}$' THEN
        RAISE EXCEPTION 'The order has no payable amount or a valid verified phone.';
    END IF;

    INSERT INTO public.barizi_mpesa_payments (
        order_id, initiated_by, stage, amount, phone, account_reference
    )
    VALUES (
        v_order.id, p_user_id, p_stage, v_amount, v_order.phone, v_order.order_number
    )
    RETURNING id INTO v_payment_id;

    RETURN QUERY SELECT v_payment_id, v_amount, v_order.phone, v_order.order_number;
END;
$function$;

CREATE OR REPLACE FUNCTION public.barizi_attach_mpesa_request(
    p_payment_id uuid,
    p_checkout_request_id text,
    p_merchant_request_id text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
    IF coalesce(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Not authorized.';
    END IF;
    UPDATE public.barizi_mpesa_payments
    SET checkout_request_id = p_checkout_request_id,
        merchant_request_id = p_merchant_request_id,
        status = 'pending'
    WHERE id = p_payment_id AND status = 'initiating';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The STK payment attempt could not be attached.';
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.barizi_fail_mpesa_attempt(
    p_payment_id uuid,
    p_result_description text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
    IF coalesce(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Not authorized.';
    END IF;
    UPDATE public.barizi_mpesa_payments
    SET status = 'failed',
        result_description = left(coalesce(p_result_description, 'STK request failed.'), 300),
        completed_at = pg_catalog.now()
    WHERE id = p_payment_id AND status = 'initiating';
END;
$function$;

CREATE OR REPLACE FUNCTION public.barizi_finish_mpesa_payment(
    p_checkout_request_id text,
    p_result_code text,
    p_result_description text,
    p_amount numeric,
    p_phone text,
    p_receipt_number text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_payment public.barizi_mpesa_payments%ROWTYPE;
    v_order public.orders%ROWTYPE;
    v_new_payment_status text;
BEGIN
    IF coalesce(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Not authorized.';
    END IF;

    SELECT * INTO v_payment
    FROM public.barizi_mpesa_payments
    WHERE checkout_request_id = p_checkout_request_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Unknown STK checkout request.';
    END IF;
    IF v_payment.status = 'succeeded' THEN
        RETURN jsonb_build_object('duplicate', true, 'status', 'succeeded');
    END IF;
    IF v_payment.status <> 'pending' THEN
        RETURN jsonb_build_object('duplicate', true, 'status', v_payment.status);
    END IF;

    IF coalesce(p_result_code, '') <> '0' THEN
        UPDATE public.barizi_mpesa_payments
        SET status = 'failed',
            result_code = p_result_code,
            result_description = left(coalesce(p_result_description, 'Payment was not completed.'), 300),
            completed_at = pg_catalog.now()
        WHERE id = v_payment.id;
        RETURN jsonb_build_object('duplicate', false, 'status', 'failed');
    END IF;

    IF p_amount IS DISTINCT FROM v_payment.amount
       OR p_phone IS DISTINCT FROM v_payment.phone
       OR coalesce(p_receipt_number, '') = '' THEN
        UPDATE public.barizi_mpesa_payments
        SET status = 'failed',
            result_code = 'validation_failed',
            result_description = 'Provider callback values did not match the stored payment attempt.',
            completed_at = pg_catalog.now()
        WHERE id = v_payment.id;
        RETURN jsonb_build_object('duplicate', false, 'status', 'rejected');
    END IF;

    SELECT * INTO v_order
    FROM public.orders
    WHERE id = v_payment.order_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The payment order no longer exists.';
    END IF;

    IF v_payment.stage = 'initial' THEN
        IF v_order.status <> 'awaiting_payment'
           OR v_order.payment_status <> 'pending_initial'
           OR v_order.amount_paid <> 0 THEN
            RAISE EXCEPTION 'The order is no longer awaiting initial payment.';
        END IF;
        v_new_payment_status := CASE
            WHEN v_order.total_amount > v_payment.amount THEN 'partial'
            ELSE 'received'
        END;
        UPDATE public.orders
        SET status = 'placed',
            payment_status = v_new_payment_status,
            amount_paid = v_payment.amount
        WHERE id = v_order.id;
    ELSE
        IF v_order.status <> 'arrived'
           OR v_order.payment_status <> 'partial'
           OR v_order.assigned_rider_id IS DISTINCT FROM v_payment.initiated_by
           OR v_order.amount_paid + v_payment.amount < v_order.total_amount THEN
            RAISE EXCEPTION 'The order is no longer awaiting its delivery balance.';
        END IF;
        v_new_payment_status := 'received';
        UPDATE public.orders
        SET payment_status = 'received',
            amount_paid = amount_paid + v_payment.amount
        WHERE id = v_order.id;
    END IF;

    UPDATE public.barizi_mpesa_payments
    SET status = 'succeeded',
        result_code = p_result_code,
        result_description = left(coalesce(p_result_description, 'Payment received.'), 300),
        receipt_number = p_receipt_number,
        completed_at = pg_catalog.now()
    WHERE id = v_payment.id;

    RETURN jsonb_build_object(
        'duplicate', false,
        'status', 'succeeded',
        'stage', v_payment.stage,
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'phone', v_payment.phone,
        'amount', v_payment.amount,
        'receipt_number', p_receipt_number,
        'payment_status', v_new_payment_status
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.barizi_transition_order(
    p_order_id uuid,
    p_action text,
    p_rider_id uuid DEFAULT NULL,
    p_refund_reference text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_user_id uuid := auth.uid();
    v_role text := auth.jwt() -> 'app_metadata' ->> 'barizi_role';
    v_order public.orders%ROWTYPE;
    v_rider_name text;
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

    IF p_action = 'start_preparing' THEN
        IF coalesce(v_role, '') NOT IN ('chef', 'admin')
           OR v_order.status <> 'placed'
           OR v_order.payment_status NOT IN ('partial', 'received')
           OR v_order.amount_paid <= 0 THEN
            RAISE EXCEPTION 'Only kitchen staff can start a paid order.';
        END IF;
        UPDATE public.orders SET status = 'preparing' WHERE id = p_order_id;
    ELSIF p_action = 'pack' THEN
        IF coalesce(v_role, '') NOT IN ('chef', 'admin') OR v_order.status <> 'preparing' THEN
            RAISE EXCEPTION 'Only kitchen staff can pack an order being prepared.';
        END IF;
        UPDATE public.orders SET status = 'packed' WHERE id = p_order_id;
    ELSIF p_action = 'dispatch' THEN
        IF coalesce(v_role, '') NOT IN ('gate', 'admin') OR v_order.status <> 'packed'
           OR p_rider_id IS NULL THEN
            RAISE EXCEPTION 'Gate staff must assign a real rider to a packed order.';
        END IF;
        SELECT coalesce(p.display_name, u.raw_user_meta_data ->> 'display_name', u.email)
        INTO v_rider_name
        FROM auth.users u
        LEFT JOIN public.profiles p ON p.id = u.id
        WHERE u.id = p_rider_id
          AND u.raw_app_meta_data ->> 'barizi_role' = 'rider';
        IF v_rider_name IS NULL THEN
            RAISE EXCEPTION 'The selected account is not an active rider.';
        END IF;
        UPDATE public.orders
        SET status = 'enroute',
            assigned_rider_id = p_rider_id,
            rider_name = v_rider_name,
            progress = 0,
            arrived_at = NULL
        WHERE id = p_order_id;
    ELSIF p_action = 'arrive' THEN
        IF coalesce(v_role, '') <> 'rider' OR v_order.assigned_rider_id IS DISTINCT FROM v_user_id
           OR v_order.status <> 'enroute' THEN
            RAISE EXCEPTION 'Only the assigned rider can mark arrival.';
        END IF;
        UPDATE public.orders
        SET status = 'arrived', progress = 100, arrived_at = pg_catalog.now()
        WHERE id = p_order_id;
    ELSIF p_action = 'deliver' THEN
        IF coalesce(v_role, '') <> 'rider' OR v_order.assigned_rider_id IS DISTINCT FROM v_user_id
           OR v_order.status <> 'arrived'
           OR v_order.payment_status <> 'received'
           OR v_order.amount_paid < v_order.total_amount THEN
            RAISE EXCEPTION 'The assigned rider can complete handoff only after the full STK payment is confirmed.';
        END IF;
        UPDATE public.orders SET status = 'delivered' WHERE id = p_order_id;
    ELSIF p_action = 'customer_confirm' THEN
        IF coalesce(v_role, '') <> 'customer' OR v_order.customer_id IS DISTINCT FROM v_user_id
           OR v_order.status <> 'delivered'
           OR v_order.payment_status <> 'received' THEN
            RAISE EXCEPTION 'Only the customer can confirm a fully paid delivered order.';
        END IF;
        UPDATE public.orders SET status = 'done' WHERE id = p_order_id;
    ELSIF p_action = 'cancel' THEN
        IF coalesce(v_role, '') NOT IN ('chef', 'admin')
           OR v_order.status NOT IN ('placed', 'preparing') THEN
            RAISE EXCEPTION 'Only kitchen staff can cancel an order before packing.';
        END IF;
        UPDATE public.orders
        SET status = 'cancelled',
            refund_status = CASE WHEN amount_paid > 0 THEN 'manual_review' ELSE 'not_required' END
        WHERE id = p_order_id;
    ELSIF p_action = 'refund_processed' THEN
        IF coalesce(v_role, '') NOT IN ('accountant', 'admin')
           OR v_order.status <> 'cancelled'
           OR v_order.refund_status <> 'manual_review'
           OR nullif(btrim(coalesce(p_refund_reference, '')), '') IS NULL THEN
            RAISE EXCEPTION 'Accounts must enter an external M-Pesa refund reference.';
        END IF;
        UPDATE public.orders
        SET refund_status = 'processed',
            refund_reference = btrim(p_refund_reference)
        WHERE id = p_order_id;
    ELSE
        RAISE EXCEPTION 'Unsupported order transition.';
    END IF;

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
            'rider_name', o.rider_name
        )
        FROM public.orders o
        WHERE o.id = p_order_id
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.place_barizi_order(
    p_items jsonb,
    p_phone text,
    p_delivery_address text,
    p_special_request text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_customer_id uuid := auth.uid();
    v_order_id uuid;
    v_total numeric(10, 2);
    v_amount_due_now numeric(10, 2);
    v_balance_due numeric(10, 2);
    v_customer_name text;
    v_phone text := pg_catalog.regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
BEGIN
    IF v_customer_id IS NULL THEN
        RAISE EXCEPTION 'Sign in is required to place an order.';
    END IF;
    IF coalesce(auth.jwt() -> 'app_metadata' ->> 'barizi_role', '') <> 'customer' THEN
        RAISE EXCEPTION 'Only customer accounts can place orders.';
    END IF;
    IF pg_catalog.left(v_phone, 1) = '0' THEN
        v_phone := '254' || pg_catalog.substring(v_phone FROM 2);
    END IF;
    IF v_phone !~ '^254[17][0-9]{8}$' THEN
        RAISE EXCEPTION 'Enter a valid Kenyan mobile number.';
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

    PERFORM 1
    FROM public.barizi_phone_verifications
    WHERE user_id = v_customer_id
      AND phone = v_phone
      AND verified_at > pg_catalog.now() - interval '15 minutes'
      AND consumed_at IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Verify this phone number by SMS before placing the order.';
    END IF;
    UPDATE public.barizi_phone_verifications
    SET consumed_at = pg_catalog.now()
    WHERE user_id = v_customer_id;

    SELECT
        pg_catalog.round(sum(menu.price * requested.quantity)),
        pg_catalog.round(sum((CASE WHEN menu.kind = 'wait' THEN menu.price * 0.8 ELSE menu.price END) * requested.quantity))
    INTO v_total, v_amount_due_now
    FROM jsonb_to_recordset(p_items) AS requested(item_id integer, quantity integer)
    JOIN public.menu_items AS menu ON menu.id = requested.item_id;
    v_balance_due := v_total - v_amount_due_now;

    SELECT coalesce(display_name, 'Customer')
    INTO v_customer_name
    FROM public.profiles
    WHERE id = v_customer_id;

    INSERT INTO public.orders (
        customer_id, status, delivery_address, total_amount, phone,
        special_request, amount_due_now, balance_due, payment_status,
        amount_paid, customer_display_name
    )
    VALUES (
        v_customer_id, 'awaiting_payment', btrim(p_delivery_address), v_total, v_phone,
        nullif(btrim(coalesce(p_special_request, '')), ''), v_amount_due_now,
        v_balance_due, 'pending_initial', 0, coalesce(v_customer_name, 'Customer')
    )
    RETURNING id INTO v_order_id;

    INSERT INTO public.order_items (order_id, item_name, item_kind, quantity, unit_price)
    SELECT v_order_id, menu.name, menu.kind, requested.quantity, menu.price
    FROM jsonb_to_recordset(p_items) AS requested(item_id integer, quantity integer)
    JOIN public.menu_items AS menu ON menu.id = requested.item_id;

    RETURN v_order_id;
END;
$function$;

DROP POLICY IF EXISTS "Barizi staff update orders" ON public.orders;
DROP POLICY IF EXISTS "Customers complete delivered orders" ON public.orders;
REVOKE UPDATE (status, rider_name, progress, assigned_rider_id, arrived_at, payment_status, amount_paid, refund_status, refund_reference)
    ON public.orders FROM authenticated;

REVOKE EXECUTE ON FUNCTION public.barizi_request_phone_otp(uuid, text, text)
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.barizi_verify_phone_otp(uuid, text, text)
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.barizi_create_mpesa_attempt(uuid, uuid, text)
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.barizi_attach_mpesa_request(uuid, text, text)
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.barizi_fail_mpesa_attempt(uuid, text)
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.barizi_finish_mpesa_payment(text, text, text, numeric, text, text)
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.barizi_transition_order(uuid, text, uuid, text)
    FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.barizi_request_phone_otp(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.barizi_verify_phone_otp(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.barizi_create_mpesa_attempt(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.barizi_attach_mpesa_request(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.barizi_fail_mpesa_attempt(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.barizi_finish_mpesa_payment(text, text, text, numeric, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.barizi_transition_order(uuid, text, uuid, text) TO authenticated;

COMMIT;
