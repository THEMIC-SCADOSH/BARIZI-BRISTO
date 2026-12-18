# Barizi staff account setup

Staff passwords are handled by Supabase Auth. The browser never receives the Supabase service-role key and never sets staff roles. Staff roles are stored in trusted `app_metadata.barizi_role`.

## Vercel environment variables

Set these in the Vercel project settings for the deployment environments you use:

- `SUPABASE_SERVICE_ROLE_KEY`: the Supabase project's service-role secret. Keep this server-side; never add it to HTML, JavaScript served to browsers, Git, or chat.
- `BARIZI_INITIAL_ADMIN_EMAIL`: the exact email address of the existing, verified Supabase Auth account that should become the first administrator.
- `BARIZI_STAFF_REDIRECT_URL` (optional): the staff invitation acceptance page URL. Defaults to `https://barizi-bristo.vercel.app/staff-accept.html`.
- `SUPABASE_URL` (optional): defaults to this Barizi project's current Supabase URL. Set it if the project URL changes.

Redeploy after setting or changing environment variables.

## SMS verification and M-Pesa STK

Apply `supabase/migrations/20261218121500_verified_checkout_and_role_transitions.sql` to Supabase after `20261218043958_barizi_supabase_integration.sql` and before deploying this checkout code. Test with provider sandbox accounts before using production credentials or accepting live payments.

Set these additional Vercel environment variables. Keep every value server-side; do not use `NEXT_PUBLIC_` prefixes or put secrets in frontend files:

- `BARIZI_OTP_HMAC_SECRET`: a randomly generated secret used to hash short-lived SMS verification codes.
- `AFRICASTALKING_API_KEY` and `AFRICASTALKING_USERNAME`: Africa's Talking credentials for verification and order-status SMS.
- `AFRICASTALKING_ENVIRONMENT`: `sandbox` or `production`; `AFRICASTALKING_SENDER_ID` is optional if configured by the provider.
- `MPESA_ENVIRONMENT`: `sandbox` or `production`.
- `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_SHORTCODE`, and `MPESA_PASSKEY`: Safaricom Daraja credentials for the selected environment.
- `MPESA_TRANSACTION_TYPE`: `CustomerPayBillOnline` or `CustomerBuyGoodsOnline`, matching the shortcode configuration.
- `MPESA_CALLBACK_URL`: the HTTPS URL `https://barizi-bristo.vercel.app/api/mpesa-callback`.
- `MPESA_CALLBACK_TOKEN`: a long random token; the server adds it to the callback URL and checks it on every callback.

In the Daraja portal, allow the callback URL for the same environment. Customers must verify a Kenyan mobile number by SMS before ordering. Wait-up items request 80% upfront and the remaining balance by STK when the assigned rider arrives; ready-only orders charge the full total upfront. The kitchen is notified only after a successful M-Pesa callback is reconciled. Failed and pending STK attempts remain in the accountant/admin M-Pesa ledger. Cancelled paid orders require the accountant to send the refund through the business M-Pesa channel and then record its receipt reference; Barizi does not issue refunds automatically.

## Create the first administrator

1. Register the intended owner account through Barizi's customer sign-up, then verify the email if Supabase requires it.
2. Set `BARIZI_INITIAL_ADMIN_EMAIL` to that account's email and configure the service-role secret in Vercel.
3. Sign in as that verified account and open `/staff-setup.html`.
4. Choose **Assign administrator role**. The server checks the allowlisted email and confirms that no administrator already exists. Once assigned, this bootstrap path is permanently closed unless the project has no administrator again.
5. The page refreshes the Supabase session and opens the admin dashboard.

The allowlist is the bootstrap credential: configure it only for the intended owner. Do not expose the service-role secret or try to establish the first administrator from browser code.

## Invite staff

In Supabase Authentication URL configuration, allow the staff acceptance URL from `BARIZI_STAFF_REDIRECT_URL` (or the default above). Then open **Users & rights** in the admin dashboard and enter the staff member's email and role. Supabase sends the invitation email with a pending role. The invitee opens the link, creates a password, completes Turnstile, and signs in with that password. Only then does the server move the pending role into `app_metadata.barizi_role` and route them to their role dashboard.

Supported roles are `admin`, `chef`, `gate`, `rider`, and `accountant`. Self-registration continues to create customer accounts only.

## Remove other sign-in accounts

The owner account configured in `BARIZI_INITIAL_ADMIN_EMAIL` can use **Remove other sign-in accounts** under **Users & rights**. Type `DELETE OTHER AUTH USERS` to confirm. This deletes every Supabase Auth account except the owner and its associated profile. Orders and order items remain; customer ownership is detached, while the saved order name and phone remain for history. Menu items and settings are not changed. Auth account deletion cannot be undone. The migration `20261218120000_preserve_orders_on_auth_user_delete.sql` must be applied before using this action. Ensure `SUPABASE_SERVICE_ROLE_KEY` and `BARIZI_INITIAL_ADMIN_EMAIL` are configured in Vercel and redeploy before using it.
