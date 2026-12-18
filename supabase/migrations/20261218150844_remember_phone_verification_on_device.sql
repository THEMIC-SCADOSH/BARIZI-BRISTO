BEGIN;

CREATE TABLE public.barizi_trusted_phone_devices (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    phone text NOT NULL CHECK (phone ~ '^254[17][0-9]{8}$'),
    token_hash text NOT NULL CHECK (token_hash ~ '^[a-f0-9]{64}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, phone, token_hash)
);

ALTER TABLE public.barizi_trusted_phone_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.barizi_trusted_phone_devices FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.barizi_trusted_phone_devices TO service_role;

CREATE OR REPLACE FUNCTION public.barizi_verify_phone_otp_and_trust_device(
    p_user_id uuid,
    p_phone text,
    p_code_hash text,
    p_device_token_hash text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
    IF coalesce(auth.role(), '') <> 'service_role' THEN
        RAISE EXCEPTION 'Not authorized.';
    END IF;
    IF p_phone !~ '^254[17][0-9]{8}$'
       OR p_code_hash !~ '^[a-f0-9]{64}$'
       OR p_device_token_hash !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'Invalid phone verification request.';
    END IF;

    IF NOT public.barizi_verify_phone_otp(p_user_id, p_phone, p_code_hash) THEN
        RETURN false;
    END IF;

    UPDATE public.barizi_phone_verifications
    SET consumed_at = pg_catalog.now()
    WHERE user_id = p_user_id
      AND phone = p_phone
      AND verified_at > pg_catalog.now() - interval '15 minutes'
      AND consumed_at IS NULL;
    IF NOT FOUND THEN
        RETURN false;
    END IF;

    DELETE FROM public.barizi_trusted_phone_devices
    WHERE user_id = p_user_id AND phone <> p_phone;

    INSERT INTO public.barizi_trusted_phone_devices (user_id, phone, token_hash)
    VALUES (p_user_id, p_phone, p_device_token_hash)
    ON CONFLICT (user_id, phone, token_hash) DO NOTHING;

    RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.place_barizi_order_for_device(
    p_items jsonb,
    p_phone text,
    p_delivery_address text,
    p_special_request text,
    p_trusted_device_token text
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
    v_device_token_hash text;
    v_trusted_device_id uuid;
    v_device_trusted boolean := false;
BEGIN
    IF v_customer_id IS NULL THEN
        RAISE EXCEPTION 'Sign in is required to place an order.';
    END IF;
    IF coalesce(auth.jwt() -> 'app_metadata' ->> 'barizi_role', '') <> 'customer' THEN
        RAISE EXCEPTION 'Only customer accounts can place orders.';
    END IF;
    IF pg_catalog.left(v_phone, 1) = '0' THEN
        v_phone := '254' || pg_catalog.substr(v_phone, 2);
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

    IF p_trusted_device_token ~ '^[a-f0-9]{64}$' THEN
        v_device_token_hash := pg_catalog.encode(
            extensions.digest(
                pg_catalog.convert_to(p_trusted_device_token, 'UTF8'),
                'sha256'
            ),
            'hex'
        );
        SELECT id
        INTO v_trusted_device_id
        FROM public.barizi_trusted_phone_devices
        WHERE user_id = v_customer_id
          AND phone = v_phone
          AND token_hash = v_device_token_hash
        FOR UPDATE;
        v_device_trusted := FOUND;
    END IF;

    IF v_device_trusted THEN
        UPDATE public.barizi_trusted_phone_devices
        SET last_used_at = pg_catalog.now()
        WHERE id = v_trusted_device_id;
    ELSE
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
    END IF;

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

CREATE OR REPLACE FUNCTION public.place_barizi_order(
    p_items jsonb,
    p_phone text,
    p_delivery_address text,
    p_special_request text
)
RETURNS uuid
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
    SELECT public.place_barizi_order_for_device(
        p_items,
        p_phone,
        p_delivery_address,
        p_special_request,
        NULL
    );
$function$;

CREATE OR REPLACE FUNCTION public.place_barizi_order_with_notifications(
    p_items jsonb,
    p_phone text,
    p_delivery_address text,
    p_special_request text,
    p_in_app_notifications_enabled boolean,
    p_trusted_device_token text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_customer_id uuid := auth.uid();
    v_order_id uuid;
BEGIN
    IF v_customer_id IS NULL
       OR coalesce(auth.jwt() -> 'app_metadata' ->> 'barizi_role', '') <> 'customer' THEN
        RAISE EXCEPTION 'Only signed-in customers can place orders.';
    END IF;

    v_order_id := public.place_barizi_order_for_device(
        p_items,
        p_phone,
        p_delivery_address,
        p_special_request,
        p_trusted_device_token
    );

    UPDATE public.orders
    SET in_app_notifications_enabled = coalesce(p_in_app_notifications_enabled, false)
    WHERE id = v_order_id AND customer_id = v_customer_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Could not save the notification preference for this order.';
    END IF;

    RETURN v_order_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.barizi_verify_phone_otp_and_trust_device(uuid, text, text, text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.barizi_verify_phone_otp_and_trust_device(uuid, text, text, text)
    TO service_role;
REVOKE EXECUTE ON FUNCTION public.place_barizi_order_for_device(jsonb, text, text, text, text)
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.place_barizi_order_with_notifications(jsonb, text, text, text, boolean, text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_barizi_order_with_notifications(jsonb, text, text, text, boolean, text)
    TO authenticated;

COMMIT;
