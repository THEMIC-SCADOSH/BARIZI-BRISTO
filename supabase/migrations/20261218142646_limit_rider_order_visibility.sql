BEGIN;

DROP POLICY IF EXISTS "Barizi users view permitted orders" ON public.orders;
CREATE POLICY "Barizi users view permitted orders"
ON public.orders FOR SELECT TO authenticated
USING (
    customer_id = (SELECT auth.uid())
    OR (auth.jwt() -> 'app_metadata' ->> 'barizi_role')
       IN ('admin', 'chef', 'gate', 'accountant')
    OR (
        (auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'rider'
        AND assigned_rider_id = (SELECT auth.uid())
    )
);

DROP POLICY IF EXISTS "Barizi users view permitted order items" ON public.order_items;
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
                 IN ('admin', 'chef', 'gate', 'accountant')
              OR (
                  (auth.jwt() -> 'app_metadata' ->> 'barizi_role') = 'rider'
                  AND orders.assigned_rider_id = (SELECT auth.uid())
              )
          )
    )
);

COMMIT;
