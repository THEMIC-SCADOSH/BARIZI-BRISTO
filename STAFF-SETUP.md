# Barizi staff account setup

Staff passwords are handled by Supabase Auth. The browser never receives the Supabase service-role key and never sets staff roles. Staff roles are stored in trusted `app_metadata.barizi_role`.

## Vercel environment variables

Set these in the Vercel project settings for the deployment environments you use:

- `SUPABASE_SERVICE_ROLE_KEY`: the Supabase project's service-role secret. Keep this server-side; never add it to HTML, JavaScript served to browsers, Git, or chat.
- `BARIZI_INITIAL_ADMIN_EMAIL`: the exact email address of the existing, verified Supabase Auth account that should become the first administrator.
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

After the first administrator signs in, open **Users & rights** in the admin dashboard. Enter the staff member's email and role. Supabase sends the invitation email; the staff member sets their own password through Supabase Auth. The server assigns their role in `app_metadata`.

Supported roles are `admin`, `chef`, `gate`, `rider`, and `accountant`. Self-registration continues to create customer accounts only.
