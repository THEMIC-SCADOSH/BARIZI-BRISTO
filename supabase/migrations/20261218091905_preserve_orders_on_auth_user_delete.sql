BEGIN;

ALTER TABLE public.orders
    ALTER COLUMN customer_id DROP NOT NULL;

ALTER TABLE public.orders
    DROP CONSTRAINT orders_customer_id_fkey,
    ADD CONSTRAINT orders_customer_id_fkey
        FOREIGN KEY (customer_id)
        REFERENCES auth.users(id)
        ON DELETE SET NULL;

COMMENT ON COLUMN public.orders.customer_id IS
    'Null when the customer Auth account is deleted; customer_display_name and phone preserve the order record.';

COMMIT;
