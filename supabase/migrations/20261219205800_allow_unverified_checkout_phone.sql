BEGIN;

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
        RAISE EXCEPTION 'The order has no payable amount or a valid Kenyan mobile number.';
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

COMMIT;
