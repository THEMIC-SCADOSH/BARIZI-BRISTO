# Barizi staff account setup

Staff passwords are handled by Supabase Auth. The browser never receives the Supabase service-role key and never sets staff roles. Staff roles are stored in trusted `app_metadata.barizi_role`.

## Vercel environment variables

Set these in the Vercel project settings for the deployment environments you use:

- `SUPABASE_SERVICE_ROLE_KEY`: the Supabase project's service-role secret. Keep this server-side; never add it to HTML, JavaScript served to browsers, Git, or chat.
- `BARIZI_INITIAL_ADMIN_EMAIL`: the exact email address of the existing, verified Supabase Auth account that should become the first administrator.
- `BARIZI_STAFF_REDIRECT_URL` (optional): the staff invitation acceptance page URL. Defaults to `https://barizi-bristo.vercel.app/staff-accept.html`.
- `SUPABASE_URL` (optional): defaults to this Barizi project's current Supabase URL. Set it if the project URL changes.

Redeploy after setting or changing environment variables.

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

The owner account configured in `BARIZI_INITIAL_ADMIN_EMAIL` can use **Remove other sign-in accounts** under **Users & rights**. Type `DELETE OTHER AUTH USERS` to confirm. This deletes every Supabase Auth account except the owner; it does not delete profiles, orders, order items, menu items, or settings. Auth account deletion cannot be undone. Ensure `SUPABASE_SERVICE_ROLE_KEY` and `BARIZI_INITIAL_ADMIN_EMAIL` are configured in Vercel and redeploy before using this action.
