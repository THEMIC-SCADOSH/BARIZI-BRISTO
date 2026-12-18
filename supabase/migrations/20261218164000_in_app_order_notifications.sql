BEGIN;

ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS in_app_notifications_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE public.barizi_notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    event_key text NOT NULL,
    title text NOT NULL,
    message text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at timestamptz,
    UNIQUE (user_id, order_id, event_key)
);

CREATE INDEX barizi_notifications_user_created_at_idx
    ON public.barizi_notifications (user_id, created_at DESC);

ALTER TABLE public.barizi_notifications ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.barizi_notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE (read_at) ON TABLE public.barizi_notifications TO authenticated;
GRANT ALL ON TABLE public.barizi_notifications TO service_role;

CREATE POLICY "Users read their own Barizi notifications"
ON public.barizi_notifications FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()));

CREATE POLICY "Users mark their own Barizi notifications read"
ON public.barizi_notifications FOR UPDATE TO authenticated
USING (user_id = (SELECT auth.uid()))
WITH CHECK (user_id = (SELECT auth.uid()));

CREATE OR REPLACE FUNCTION public.place_barizi_order_with_notifications(
    p_items jsonb,
    p_phone text,
    p_delivery_address text,
    p_special_request text,
    p_in_app_notifications_enabled boolean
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

    v_order_id := public.place_barizi_order(
        p_items,
        p_phone,
        p_delivery_address,
        p_special_request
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

CREATE OR REPLACE FUNCTION public.notify_barizi_order_events()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_order_number text := coalesce(NEW.order_number, NEW.id::text);
    v_event_key text;
    v_title text;
    v_message text;
    v_payment_amount numeric(10, 2);
BEGIN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
        v_event_key := 'status:' || NEW.status;
        v_title := CASE NEW.status
            WHEN 'placed' THEN 'Payment confirmed'
            WHEN 'preparing' THEN 'Order is being prepared'
            WHEN 'packed' THEN 'Order is packed'
            WHEN 'enroute' THEN 'Rider is on the way'
            WHEN 'arrived' THEN 'Rider has arrived'
            WHEN 'delivered' THEN 'Order handed over'
            WHEN 'done' THEN 'Order completed'
            WHEN 'cancelled' THEN 'Order cancelled'
            ELSE 'Order updated'
        END;
        v_message := CASE NEW.status
            WHEN 'placed' THEN 'Order ' || v_order_number || ' is paid and has been sent to the kitchen.'
            WHEN 'preparing' THEN 'The kitchen has started preparing order ' || v_order_number || '.'
            WHEN 'packed' THEN 'Order ' || v_order_number || ' is packed and waiting at the gate.'
            WHEN 'enroute' THEN 'Your assigned rider is on the way with order ' || v_order_number || '.'
            WHEN 'arrived' THEN 'Your rider has arrived with order ' || v_order_number || '.'
            WHEN 'delivered' THEN 'Order ' || v_order_number || ' was handed over. Please confirm receipt.'
            WHEN 'done' THEN 'Thank you for confirming receipt of order ' || v_order_number || '.'
            WHEN 'cancelled' THEN CASE
                WHEN NEW.refund_status = 'manual_review'
                    THEN 'Order ' || v_order_number || ' was cancelled. Accounts must review the M-Pesa refund; it is not automatic.'
                ELSE 'Order ' || v_order_number || ' was cancelled.'
            END
            ELSE 'The status of order ' || v_order_number || ' has changed.'
        END;

        IF NEW.customer_id IS NOT NULL AND NEW.in_app_notifications_enabled THEN
            INSERT INTO public.barizi_notifications (
                user_id, order_id, event_key, title, message
            )
            VALUES (
                NEW.customer_id, NEW.id, v_event_key, v_title, v_message
            )
            ON CONFLICT (user_id, order_id, event_key) DO NOTHING;
        END IF;
    END IF;

    IF NEW.payment_status IS DISTINCT FROM OLD.payment_status
       AND NEW.payment_status IN ('partial', 'received')
       AND NEW.amount_paid > OLD.amount_paid THEN
        v_event_key := 'payment:' || NEW.payment_status;
        v_payment_amount := NEW.amount_paid - OLD.amount_paid;
        v_title := 'M-Pesa payment received';
        v_message := 'Received KES ' || pg_catalog.round(v_payment_amount)::text
            || ' for order ' || v_order_number || '.';

        IF NEW.customer_id IS NOT NULL AND NEW.in_app_notifications_enabled THEN
            INSERT INTO public.barizi_notifications (
                user_id, order_id, event_key, title, message
            )
            VALUES (
                NEW.customer_id, NEW.id, v_event_key, v_title,
                'KES ' || pg_catalog.round(v_payment_amount)::text
                    || ' payment confirmed for order ' || v_order_number || '.'
            )
            ON CONFLICT (user_id, order_id, event_key) DO NOTHING;
        END IF;

        INSERT INTO public.barizi_notifications (
            user_id, order_id, event_key, title, message
        )
        SELECT
            u.id,
            NEW.id,
            v_event_key,
            v_title,
            v_message
        FROM auth.users AS u
        WHERE u.raw_app_meta_data ->> 'barizi_role' IN ('accountant', 'admin')
        ON CONFLICT (user_id, order_id, event_key) DO NOTHING;
    END IF;

    IF NEW.refund_status = 'processed'
       AND OLD.refund_status IS DISTINCT FROM NEW.refund_status
       AND NEW.customer_id IS NOT NULL
       AND NEW.in_app_notifications_enabled THEN
        INSERT INTO public.barizi_notifications (
            user_id, order_id, event_key, title, message
        )
        VALUES (
            NEW.customer_id,
            NEW.id,
            'refund:processed',
            'Refund marked as processed',
            'Accounts marked the refund for order ' || v_order_number
                || ' as processed. Reference: ' || coalesce(NEW.refund_reference, 'not provided') || '.'
        )
        ON CONFLICT (user_id, order_id, event_key) DO NOTHING;
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.place_barizi_order_with_notifications(jsonb, text, text, text, boolean)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_barizi_order_with_notifications(jsonb, text, text, text, boolean)
    TO authenticated;
REVOKE EXECUTE ON FUNCTION public.notify_barizi_order_events()
    FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS barizi_order_notifications ON public.orders;
CREATE TRIGGER barizi_order_notifications
AFTER UPDATE OF status, payment_status, refund_status
ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.notify_barizi_order_events();

COMMIT;
