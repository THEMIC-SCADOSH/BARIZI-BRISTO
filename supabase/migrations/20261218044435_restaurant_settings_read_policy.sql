CREATE POLICY "Barizi users view restaurant settings"
ON public.restaurant_settings FOR SELECT TO authenticated
USING (true);
