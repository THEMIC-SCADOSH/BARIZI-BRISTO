# Barizi staff account setup

Staff passwords are handled by Supabase Auth. The browser never receives the Supabase service-role key and never sets staff roles. Staff roles are stored in trusted `app_metadata.barizi_role`.

## Vercel environment variables

Set these in the Vercel project settings for the deployment environments you use:

- `SUPABASE_SERVICE_ROLE_KEY`: the Supabase project's service-role secret. Keep this server-side; never add it to HTML, JavaScript served to browsers, Git, or chat.
- `BARIZI_INITIAL_ADMIN_EMAIL`: the exact email address of the existing, verified Supabase Auth account that should become the first administrator.
- `BARIZI_STAFF_REDIRECT_URL` (optional): the staff invitation acceptance page URL. Defaults to `https://barizi-bristo.vercel.app/staff-accept.html`.
- `SUPABASE_URL` (optional): defaults to this Barizi project's current Supabase URL. Set it if the project URL changes.

Redeploy after setting or changing environment variables.

## Session security

The browser signs out locally when someone leaves a Barizi page in the current tab for a non-Barizi page or closes the tab. Navigating among Barizi pages keeps the session. Returning to Barizi after leaving requires signing in again. Opening a non-Barizi link in a separate tab does not sign out the current Barizi tab. The browser does not allow Barizi to close the tab itself.

## CAPTCHA for sign-in and account creation

Set `CLOUDFLARE_TURNSTILE_SITE_KEY` in Vercel to the public site key for the Turnstile widget. In Supabase Authentication settings, enable CAPTCHA with Turnstile and enter the matching secret key there. Allow the deployed Barizi domain in the Turnstile widget configuration. The site key is returned by `/api/turnstile-config`; never put the Turnstile secret in browser code.

## SMS verification and M-Pesa STK

Before applying migrations, check Supabase migration history and the live schema. If a migration was already run manually, do not run its SQL again; reconcile its history entry first. Apply any missing migrations in timestamp order: `20261218043958_barizi_supabase_integration.sql`, `20261218044435_restaurant_settings_read_policy.sql`, `20261218091905_preserve_orders_on_auth_user_delete.sql`, `20261218121500_verified_checkout_and_role_transitions.sql`, `20261218142631_in_app_order_notifications.sql`, `20261218142646_limit_rider_order_visibility.sql`, `20261218150844_remember_phone_verification_on_device.sql`, `20261219205800_allow_unverified_checkout_phone.sql`, `20261219215000_default_unassigned_role_to_customer.sql`, then `20261222202500_admin_audit_ledger_offers_reviews.sql`. Note that `20261219205800` removed the mandatory SMS OTP requirement at checkout while `20261222202500` adds unpaid-order rate limiting, staff attribution (`prepared_by`, `packed_by`, `dispatched_by`, `cancelled_by`), immutable order event logs, admin audit logs, customer ledger, frequent-customer offers, and delivery reviews (admin-only soft delete). Deploy the matching application code only after the required migrations are present. Test with provider sandbox accounts before using production credentials or accepting live payments.

Set these additional Vercel environment variables. Keep every value server-side; do not use `NEXT_PUBLIC_` prefixes or put secrets in frontend files:

- `BARIZI_OTP_HMAC_SECRET`: a randomly generated secret used to hash short-lived SMS verification codes.
- `AFRICASTALKING_API_KEY` and `AFRICASTALKING_USERNAME`: Africa's Talking credentials for phone-verification OTP SMS only. Barizi order-status and payment notifications are in-app.
- `AFRICASTALKING_ENVIRONMENT`: `sandbox` or `production`; `AFRICASTALKING_SENDER_ID` is optional if configured by the provider.

In Vercel, enter the left column exactly in the **Key** field and the corresponding instruction in the **Value** field:

| Key | Value to enter |
|---|---|
| `MPESA_ENVIRONMENT` | `sandbox` while testing with sandbox credentials. Use `production` only with production credentials. |
| `MPESA_CONSUMER_KEY` | Copy **Consumer Key** from your Daraja sandbox app's credentials. |
| `MPESA_CONSUMER_SECRET` | Copy **Consumer Secret** from that same Daraja sandbox app. |
| `MPESA_SHORTCODE` | Copy **Shortcode** from the sandbox Lipa Na M-Pesa Online test credentials. |
| `MPESA_PASSKEY` | Copy **Passkey** from those same Lipa Na M-Pesa Online test credentials. |
| `MPESA_TRANSACTION_TYPE` | `CustomerPayBillOnline` for a PayBill shortcode or `CustomerBuyGoodsOnline` for a Buy Goods shortcode. The code defaults to `CustomerPayBillOnline` if omitted. |
| `MPESA_CALLBACK_URL` | `https://barizi-bristo.vercel.app/api/mpesa-callback` — your deployed HTTPS endpoint, not a URL copied from Daraja. Do not add a token query parameter. |
| `MPESA_CALLBACK_TOKEN` | Generate a long random secret yourself (a password manager can do this). Daraja does not provide it. The server appends it to the callback URL and checks it on each callback. |

Use the Consumer Key and Consumer Secret from the same Daraja app, and the Shortcode and Passkey from the same sandbox test credentials; do not mix sandbox and production credentials. Keep credentials only in Vercel—never paste them into chat, commit them, or put them in browser JavaScript. Apply them to the Vercel environment used by the deployment you are testing. A sandbox-configured deployment is for test transactions only and must not collect live customer payments.

Ensure the callback endpoint is publicly reachable over HTTPS and configure or allow it in the Daraja setup if required for your app/environment. Customers verify a Kenyan mobile number by SMS once per browser profile, Supabase account, and phone number. The browser keeps an opaque trust token; only its hash is stored in Supabase. A new browser, new account, changed phone number, or cleared browser storage requires a fresh OTP. This is the only Barizi-generated SMS. At checkout, customers can opt in to in-app payment and order-status notifications. Accountants and admins receive successful-payment alerts in their in-app Notifications tab. Safaricom controls any STK payment confirmation SMS sent to the payer; Barizi cannot send or redirect Safaricom's provider SMS to an accountant. Wait-up items request 80% upfront and the remaining balance by STK when the assigned rider arrives; ready-only orders charge the full total upfront. The kitchen is notified only after a successful M-Pesa callback is reconciled. Failed and pending STK attempts remain in the accountant/admin M-Pesa ledger. Cancelled paid orders require the accountant to send the refund through the business M-Pesa channel and then record its receipt reference; Barizi does not issue refunds automatically.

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

This action is **disabled by default** in production. To allow it only during controlled staging resets, set `BARIZI_ALLOW_DESTRUCTIVE_RESET=true` in Vercel. When enabled, the owner account configured in `BARIZI_INITIAL_ADMIN_EMAIL` can use **Remove other sign-in accounts** under **Users & rights**. Type `DELETE OTHER AUTH USERS` to confirm. This deletes every Supabase Auth account except the owner and its associated profile. Orders and order items remain; customer ownership is detached, while the saved order name and phone remain for history. Menu items and settings are not changed. Auth account deletion cannot be undone.

## Manage existing accounts, ledger, offers, reviews & staff audit

After applying `20261222202500_admin_audit_ledger_offers_reviews.sql`:

- **Assign roles to existing users**: Open **Users & rights** in the Admin dashboard to promote or change the role of any existing account directly, or cancel pending invitations. The account's dashboard refreshes its role automatically and opens the correct role page without signing out.
- **Chef activity oversight**: Open **Chef activity** in the Admin dashboard for read-only visibility of customer orders handled by chefs, including preparation, packing, gate dispatch, rider delivery, and final completion. This view does not allow the administrator to perform chef actions.
- **Customer Ledger & Offers**: Open **Customers & offers** to search/filter customers by tier (`New`, `Regular`, `Frequent`, `VIP`), export sanitized CSV, create percentage/fixed-KES offer templates, and assign offers to frequent customers.
- **Delivery Reviews**: Customers rate the rider, service, and optional food after delivery (linked to the `BBxxxx` order code). Reviews are read-only in the customer **Reviews** tab and can be soft-deleted **only by an admin** with a logged reason.
- **Staff Audit**: Open **Staff audit** to see kitchen and rider scorecards, execution timelines (`barizi_order_events`), cancellations, and linked customer reviews by order code.
- **Stuck STK Recovery**: Admin and Accountant ledgers provide a **Reconcile** action for pending/initiating M-Pesa attempts via `/api/mpesa-reconcile`.
