BEGIN;

REVOKE EXECUTE ON FUNCTION public.handle_new_barizi_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;

CREATE SEQUENCE IF NOT EXISTS public.barizi_order_number_seq START WITH 1001;

CREATE TABLE IF NOT EXISTS public.menu_items (
    id integer PRIMARY KEY,
    name text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('ready', 'wait')),
    price numeric(10, 2) NOT NULL CHECK (price >= 0),
    tags text NOT NULL DEFAULT '',
    available boolean NOT NULL DEFAULT true,
    time_range text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.restaurant_settings (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    kitchen_closed boolean NOT NULL DEFAULT false,
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS order_number text,
    ADD COLUMN IF NOT EXISTS phone text,
    ADD COLUMN IF NOT EXISTS special_request text,
    ADD COLUMN IF NOT EXISTS amount_due_now numeric(10, 2) NOT NULL DEFAULT 0 CHECK (amount_due_now >= 0),
    ADD COLUMN IF NOT EXISTS balance_due numeric(10, 2) NOT NULL DEFAULT 0 CHECK (balance_due >= 0),
    ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'not_integrated',
    ADD COLUMN IF NOT EXISTS customer_display_name text,
    ADD COLUMN IF NOT EXISTS rider_name text,
    ADD COLUMN IF NOT EXISTS progress smallint NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100);

ALTER TABLE public.orders
    ALTER COLUMN status SET DEFAULT 'placed',
    ALTER COLUMN order_number SET DEFAULT ('BB' || nextval('public.barizi_order_number_seq')::text);

CREATE UNIQUE INDEX IF NOT EXISTS orders_order_number_key
    ON public.orders (order_number);

ALTER TABLE public.order_items
    ADD COLUMN IF NOT EXISTS item_kind text NOT NULL DEFAULT 'wait'
    CHECK (item_kind IN ('ready', 'wait'));

INSERT INTO public.menu_items (id, name, kind, price, tags, available, time_range)
VALUES
    (1, 'Grilled tilapia & ugali', 'wait', 1200, 'protein,fish,low-fat', true, '35–45 min'),
    (2, 'Chicken pilau', 'wait', 950, 'rice,spiced,energy', true, '30–40 min'),
    (3, 'Vegetable stir-fry bowl', 'wait', 800, 'vegetarian,fibre,light', true, '25–35 min'),
    (4, 'Beef stew & chapati', 'wait', 1100, 'iron,protein,hearty', true, '40–50 min'),
    (5, 'Samosa box (6)', 'ready', 600, 'snack,quick', true, '10 min'),
    (6, 'Fresh passion juice', 'ready', 300, 'drink,vitamin c,light', true, '10 min'),
    (7, 'Fruit platter', 'ready', 550, 'fruit,fibre,vitamin,light', true, '10 min'),
    (8, 'Kenyan tea flask', 'ready', 250, 'drink,warm', true, '10 min')
ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    kind = EXCLUDED.kind,
    price = EXCLUDED.price,
    tags = EXCLUDED.tags,
    time_range = EXCLUDED.time_range;

INSERT INTO public.restaurant_settings (id, kitchen_closed)
VALUES (true, false)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.profiles, public.orders, public.order_items,
    public.menu_items, public.restaurant_settings FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.profiles, public.orders, public.order_items,
    public.menu_items, public.restaurant_settings TO authenticated;
GRANT UPDATE (display_name, username) ON TABLE public.profiles TO authenticated;
GRANT UPDATE (status, rider_name, progress) ON TABLE public.orders TO authenticated;
GRANT UPDATE (available, time_range) ON TABLE public.menu_items TO authenticated;
GRANT UPDATE (kitchen_closed) ON TABLE public.restaurant_settings TO authenticated;

DROP POLICY IF EXISTS "Customers can create their own orders" ON public.orders;
DROP POLICY IF EXISTS "Customers can view their own orders" ON public.orders;
DROP POLICY IF EXISTS "Customers view own order items" ON public.order_items;
DROP POLICY IF EXISTS "Barizi users view permitted orders" ON public.orders;
DROP POLICY IF EXISTS "Barizi staff update orders" ON public.orders;
DROP POLICY IF EXISTS "Customers complete delivered orders" ON public.orders;
DROP POLICY IF EXISTS "Barizi users view permitted order items" ON public.order_items;
DROP POLICY IF EXISTS "Barizi users view menu" ON public.menu_items;
DROP POLICY IF EXISTS "Barizi kitchen staff update menu" ON public.menu_items;
DROP POLICY IF EXISTS "Barizi staff update restaurant settings" ON public.restaurant_settings;

CREATE POLICY "Barizi users view permitted orders"
ON public.orders FOR SELECT TO authenticated
USING (
    customer_id = (SELECT auth.uid())
    OR (auth.jwt() -> 'app_metadata' ->> 'barizi_role')
       IN ('admin', 'chef', 'gate', 'rider', 'accountant')
);

CREATE POLICY "Barizi staff update orders"
ON public.orders FOR UPDATE TO authenticated
USING (
    (auth.jwt() -> 'app_metadata' ->> 'barizi_role')
    IN ('admin', 'chef', 'gate', 'rider')
)
WITH CHECK (
    (auth.jwt() -> 'app_metadata' ->> 'barizi_role')
    IN ('admin', 'chef', 'gate', 'rider')
);

CREATE POLICY "Customers complete delivered orders"
ON public.orders FOR UPDATE TO authenticated
USING (customer_id = (SELECT auth.uid()) AND status = 'delivered')
WITH CHECK (customer_id = (SELECT auth.uid()) AND status = 'done');

CREATE POLICY "Barizi users view permitted order items"
ON public.order_items FOR SELECT TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.orders
        WHERE orders.id = order_items.order_id
          AND (
              orders.customer_id = (SELECT auth.uid())
              OR (auth.jwt() -> 'app_metadata' ->> 'barizi_role')
                 IN ('admin', 'chef', 'gate', 'rider', 'accountant')
          )
    )
);

CREATE POLICY "Barizi users view menu"
ON public.menu_items FOR SELECT TO authenticated
USING (true);

CREATE POLICY "Barizi kitchen staff update menu"
ON public.menu_items FOR UPDATE TO authenticated
USING ((auth.jwt() -> 'app_metadata' ->> 'barizi_role') IN ('admin', 'chef'))
WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'barizi_role') IN ('admin', 'chef'));

CREATE POLICY "Barizi staff update restaurant settings"
ON public.restaurant_settings FOR UPDATE TO authenticated
USING ((auth.jwt() -> 'app_metadata' ->> 'barizi_role') IN ('admin', 'chef'))
WITH CHECK ((auth.jwt() -> 'app_metadata' ->> 'barizi_role') IN ('admin', 'chef'));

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
BEGIN
    IF v_customer_id IS NULL THEN
        RAISE EXCEPTION 'Sign in is required to place an order.';
    END IF;

    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_items) < 1
       OR jsonb_array_length(p_items) > 30 THEN
        RAISE EXCEPTION 'Choose between 1 and 30 menu items.';
    END IF;

    IF length(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g')) < 9
       OR length(btrim(coalesce(p_delivery_address, ''))) = 0 THEN
        RAISE EXCEPTION 'A valid phone number and delivery address are required.';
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
        sum(menu.price * requested.quantity),
        sum((CASE WHEN menu.kind = 'wait' THEN menu.price * 0.8 ELSE menu.price END) * requested.quantity),
        sum((CASE WHEN menu.kind = 'wait' THEN menu.price * 0.2 ELSE 0 END) * requested.quantity)
    INTO v_total, v_amount_due_now, v_balance_due
    FROM jsonb_to_recordset(p_items) AS requested(item_id integer, quantity integer)
    JOIN public.menu_items AS menu ON menu.id = requested.item_id;

    SELECT coalesce(display_name, 'Customer')
    INTO v_customer_name
    FROM public.profiles
    WHERE id = v_customer_id;

    INSERT INTO public.orders (
        customer_id, status, delivery_address, total_amount, phone,
        special_request, amount_due_now, balance_due, payment_status,
        customer_display_name
    )
    VALUES (
        v_customer_id, 'placed', btrim(p_delivery_address), v_total, btrim(p_phone),
        nullif(btrim(coalesce(p_special_request, '')), ''), v_amount_due_now,
        v_balance_due, 'not_integrated', coalesce(v_customer_name, 'Customer')
    )
    RETURNING id INTO v_order_id;

    INSERT INTO public.order_items (order_id, item_name, item_kind, quantity, unit_price)
    SELECT v_order_id, menu.name, menu.kind, requested.quantity, menu.price
    FROM jsonb_to_recordset(p_items) AS requested(item_id integer, quantity integer)
    JOIN public.menu_items AS menu ON menu.id = requested.item_id;

    RETURN v_order_id;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.place_barizi_order(jsonb, text, text, text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_barizi_order(jsonb, text, text, text)
    TO authenticated;

COMMIT;
