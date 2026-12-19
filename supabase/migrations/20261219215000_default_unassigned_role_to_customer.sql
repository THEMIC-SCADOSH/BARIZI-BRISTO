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
    IF coalesce(nullif(auth.jwt() -> 'app_metadata' ->> 'barizi_role', ''), 'customer') <> 'customer' THEN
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
    IF v_customer_id IS NULL THEN
        RAISE EXCEPTION 'Sign in is required to place an order.';
    END IF;
    IF coalesce(nullif(auth.jwt() -> 'app_metadata' ->> 'barizi_role', ''), 'customer') <> 'customer' THEN
        RAISE EXCEPTION 'Only customer accounts can place orders.';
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
    v_role text := coalesce(
        nullif(auth.jwt() -> 'app_metadata' ->> 'barizi_role', ''),
        'customer'
    );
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
        IF v_role <> 'customer' OR v_order.customer_id IS DISTINCT FROM v_user_id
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

COMMIT;
