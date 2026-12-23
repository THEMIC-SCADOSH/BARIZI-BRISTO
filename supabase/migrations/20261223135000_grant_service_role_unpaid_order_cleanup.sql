BEGIN;

GRANT ALL ON TABLE public.orders TO service_role;
GRANT ALL ON TABLE public.barizi_mpesa_payments TO service_role;
GRANT ALL ON TABLE public.barizi_order_events TO service_role;

COMMIT;
