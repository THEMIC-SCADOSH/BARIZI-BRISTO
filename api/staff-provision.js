const {
  getBearerToken,
  getSupabaseUrl,
  isUuid,
  parseBody,
  respond,
  roleFromUser,
  supabaseFetch
} = require("./_lib/helpers");

const STAFF_ROLES = new Set(["admin", "chef", "gate", "rider", "accountant"]);
const ALL_ROLES = new Set(["customer", "admin", "chef", "gate", "rider", "accountant"]);

function sendError(response, status, message, code) {
  return respond(response, status, code ? { error: message, code } : { error: message });
}

async function supabaseRequest(path, options, serviceRoleKey, supabaseUrl) {
  return supabaseFetch(`${supabaseUrl}/auth/v1/${path}`, serviceRoleKey, options);
}

async function recordAuditLog(supabaseUrl, serviceRoleKey, actor, action, targetType, targetId, details) {
  try {
    await supabaseFetch(`${supabaseUrl}/rest/v1/barizi_audit_log`, serviceRoleKey, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${serviceRoleKey}`,
        Prefer: "return=minimal"
      },
      body: JSON.stringify({
        actor_id: actor.id,
        actor_name: (actor.user_metadata && actor.user_metadata.display_name) || actor.email || "Administrator",
        actor_role: roleFromUser(actor),
        action,
        target_type: targetType,
        target_id: targetId || null,
        details: details || {}
      })
    });
  } catch (error) {
    console.warn("Could not write Barizi audit log entry (migration may be pending).", error.message);
  }
}

function requestBody(request) {
  return parseBody(request);
}

async function listAuthUsers(serviceRoleKey, supabaseUrl) {
  const allUsers = [];
  for (let page = 1; ; page++) {
    const result = await supabaseRequest(`admin/users?page=${page}&per_page=1000`, {
      method: "GET",
      headers: { Authorization: `Bearer ${serviceRoleKey}` }
    }, serviceRoleKey, supabaseUrl);
    if (!Array.isArray(result.users)) {
      throw new Error("Supabase returned an unexpected user list.");
    }
    allUsers.push(...result.users);
    if (result.users.length < 1000) return allUsers;
  }
}

function hasPasswordAuthentication(accessToken) {
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split(".")[1], "base64url").toString("utf8"));
    return Array.isArray(payload.amr) && payload.amr.some(method => method.method === "password");
  } catch {
    return false;
  }
}

module.exports = async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return sendError(response, 405, "Method not allowed.");
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const supabaseUrl = getSupabaseUrl();
  if (!serviceRoleKey) {
    return sendError(
      response,
      503,
      "Staff provisioning is not configured on this deployment (missing SUPABASE_SERVICE_ROLE_KEY).",
      "STAFF_PROVISION_NOT_CONFIGURED"
    );
  }

  const token = getBearerToken(request);
  if (!token) return sendError(response, 401, "Sign in before managing staff accounts.", "AUTH_REQUIRED");
  const accessToken = [null, token];

  const body = requestBody(request);
  if (!body || typeof body.action !== "string") {
    return sendError(response, 400, "A valid provisioning action is required.");
  }

  try {
    const user = await supabaseRequest("user", {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken[1]}` }
    }, serviceRoleKey, supabaseUrl);

    if (body.action === "bootstrap") {
      const allowedEmail = (process.env.BARIZI_INITIAL_ADMIN_EMAIL || "").trim().toLowerCase();
      if (!allowedEmail) {
        return sendError(response, 503, "Initial administrator setup is not configured.");
      }
      if (!user.email || user.email.toLowerCase() !== allowedEmail ||
          !(user.email_confirmed_at || user.confirmed_at)) {
        return sendError(response, 403, "Use the verified account configured for initial administrator setup.");
      }

      const users = await listAuthUsers(serviceRoleKey, supabaseUrl);
      if (users.some(account => account.app_metadata && account.app_metadata.barizi_role === "admin")) {
        return sendError(response, 409, "An administrator already exists. Initial setup is closed.");
      }

      const appMetadata = { ...(user.app_metadata || {}), barizi_role: "admin" };
      await supabaseRequest(`admin/users/${encodeURIComponent(user.id)}`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${serviceRoleKey}` },
        body: JSON.stringify({ app_metadata: appMetadata })
      }, serviceRoleKey, supabaseUrl);
      return response.status(200).json({ message: "Initial administrator role assigned." });
    }

    if (body.action === "accept") {
      const appMetadata = user.app_metadata || {};
      const role = appMetadata.barizi_pending_role;
      if (!user.email_confirmed_at && !user.confirmed_at) {
        return sendError(response, 403, "Accept the invitation from your verified email before setting up staff access.");
      }
      if (!STAFF_ROLES.has(role)) {
        return sendError(response, 403, "This account has no pending staff invitation.");
      }
      if (!hasPasswordAuthentication(accessToken[1])) {
        return sendError(response, 403, "Set your password, then sign in with it to activate your staff role.");
      }

      const activeMetadata = { ...appMetadata };
      delete activeMetadata.barizi_pending_role;
      delete activeMetadata.barizi_invited_at;
      await supabaseRequest(`admin/users/${encodeURIComponent(user.id)}`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${serviceRoleKey}` },
        body: JSON.stringify({
          app_metadata: { ...activeMetadata, barizi_role: role }
        })
      }, serviceRoleKey, supabaseUrl);
      return response.status(200).json({ message: "Invitation accepted.", role });
    }

    if (body.action === "reset-auth-users") {
      if (process.env.BARIZI_ALLOW_DESTRUCTIVE_RESET !== "true") {
        return sendError(
          response,
          403,
          "Account reset is disabled in this environment. Set BARIZI_ALLOW_DESTRUCTIVE_RESET=true only for controlled staging resets.",
          "RESET_DISABLED"
        );
      }
      const ownerEmail = (process.env.BARIZI_INITIAL_ADMIN_EMAIL || "").trim().toLowerCase();
      if (!ownerEmail) {
        return sendError(response, 503, "The account reset is not configured for the owner.");
      }
      if (!user.email || user.email.toLowerCase() !== ownerEmail ||
          !(user.email_confirmed_at || user.confirmed_at) ||
          !user.app_metadata || user.app_metadata.barizi_role !== "admin") {
        return sendError(response, 403, "Only the verified owner administrator can reset other accounts.");
      }
      if (body.confirmation !== "DELETE OTHER AUTH USERS") {
        return sendError(response, 400, "Confirm the account reset before continuing.");
      }

      const users = await listAuthUsers(serviceRoleKey, supabaseUrl);
      const owner = users.find(account => account.id === user.id &&
        typeof account.email === "string" && account.email.toLowerCase() === ownerEmail);
      if (!owner) {
        return sendError(response, 409, "The configured owner account could not be verified in the Auth user list.");
      }

      let deleted = 0;
      for (const account of users) {
        if (account.id === owner.id) continue;
        try {
          await supabaseRequest(`admin/users/${encodeURIComponent(account.id)}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${serviceRoleKey}` }
          }, serviceRoleKey, supabaseUrl);
          deleted++;
        } catch (error) {
          console.error("Could not delete a non-owner Barizi Auth account.", error);
          return sendError(response, 502, `Deleted ${deleted} other Auth account(s), but another account could not be removed. Check Supabase Auth users before retrying.`);
        }
      }
      return response.status(200).json({
        message: `Removed ${deleted} other Auth account(s) and their profiles. Order history, menu, and settings were retained.`,
        deleted
      });
    }

    if (body.action === "list-riders") {
      const role = roleFromUser(user);
      if (!["admin", "gate"].includes(role)) {
        return sendError(response, 403, "Only gate staff or an administrator can view rider accounts.");
      }
      try {
        const rpcRiders = await supabaseFetch(`${supabaseUrl}/rest/v1/rpc/barizi_list_active_riders`, serviceRoleKey, {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken[1]}` },
          body: JSON.stringify({})
        });
        if (Array.isArray(rpcRiders)) {
          return response.status(200).json({ riders: rpcRiders });
        }
      } catch (rpcError) {
        console.warn("Falling back to Auth admin user scan for riders.", rpcError.message);
      }
      const users = await listAuthUsers(serviceRoleKey, supabaseUrl);
      const riders = users
        .filter(account => account.app_metadata && account.app_metadata.barizi_role === "rider")
        .map(account => ({
          id: account.id,
          email: account.email,
          name: (account.user_metadata && account.user_metadata.display_name) || account.email
        }));
      return response.status(200).json({ riders });
    }

    if (body.action === "list-users") {
      if (roleFromUser(user) !== "admin") {
        return sendError(response, 403, "Only an administrator can view user accounts.", "ADMIN_REQUIRED");
      }
      const users = await listAuthUsers(serviceRoleKey, supabaseUrl);
      const mapped = users
        .map(account => {
          const meta = account.app_metadata || {};
          return {
            id: account.id,
            email: account.email || "",
            name: (account.user_metadata && account.user_metadata.display_name) || account.email || "Account",
            role: typeof meta.barizi_role === "string" && meta.barizi_role ? meta.barizi_role : "customer",
            pendingRole: typeof meta.barizi_pending_role === "string" ? meta.barizi_pending_role : "",
            invitedAt: meta.barizi_invited_at || null,
            emailConfirmed: Boolean(account.email_confirmed_at || account.confirmed_at),
            createdAt: account.created_at || null,
            lastSignInAt: account.last_sign_in_at || null
          };
        })
        .sort((a, b) => {
          const rank = r => (r === "admin" ? 0 : r === "customer" ? 2 : 1);
          return rank(a.role) - rank(b.role) || a.name.localeCompare(b.name);
        });
      return response.status(200).json({ users: mapped });
    }

    if (body.action === "assign-role") {
      if (roleFromUser(user) !== "admin") {
        return sendError(response, 403, "Only an administrator can assign staff roles.", "ADMIN_REQUIRED");
      }
      const targetUserId = typeof body.userId === "string" ? body.userId.trim() : "";
      const newRole = typeof body.role === "string" ? body.role.trim().toLowerCase() : "";
      if (!isUuid(targetUserId)) {
        return sendError(response, 400, "Select a valid user account.", "INVALID_USER_ID");
      }
      if (!ALL_ROLES.has(newRole)) {
        return sendError(response, 400, "Choose a valid role (customer, chef, gate, rider, accountant, or admin).", "INVALID_ROLE");
      }

      const targetResult = await supabaseRequest(`admin/users/${encodeURIComponent(targetUserId)}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${serviceRoleKey}` }
      }, serviceRoleKey, supabaseUrl);
      const target = targetResult.user || targetResult;
      if (!target || !target.id) {
        return sendError(response, 404, "That user account could not be found.", "USER_NOT_FOUND");
      }

      const previousRole = roleFromUser(target);
      const ownerEmail = (process.env.BARIZI_INITIAL_ADMIN_EMAIL || "").trim().toLowerCase();
      if (previousRole === "admin" && newRole !== "admin") {
        if (ownerEmail && typeof target.email === "string" && target.email.toLowerCase() === ownerEmail) {
          return sendError(response, 409, "The configured owner administrator account cannot be demoted.", "OWNER_PROTECTED");
        }
        const allUsers = await listAuthUsers(serviceRoleKey, supabaseUrl);
        const adminCount = allUsers.filter(
          account => account.app_metadata && account.app_metadata.barizi_role === "admin"
        ).length;
        if (adminCount <= 1) {
          return sendError(response, 409, "Cannot remove the last remaining administrator.", "LAST_ADMIN_PROTECTED");
        }
      }

      const updatedMetadata = { ...(target.app_metadata || {}), barizi_role: newRole };
      delete updatedMetadata.barizi_pending_role;
      delete updatedMetadata.barizi_invited_at;

      await supabaseRequest(`admin/users/${encodeURIComponent(target.id)}`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${serviceRoleKey}` },
        body: JSON.stringify({ app_metadata: updatedMetadata })
      }, serviceRoleKey, supabaseUrl);

      await recordAuditLog(supabaseUrl, serviceRoleKey, user, "role_assigned", "user", target.id, {
        target_email: target.email || "",
        previous_role: previousRole,
        new_role: newRole
      });

      return response.status(200).json({
        message: `Updated ${target.email || "account"} from ${previousRole} to ${newRole}. They may need to sign out and sign in again to refresh their session.`,
        userId: target.id,
        role: newRole,
        previousRole
      });
    }

    if (body.action === "cancel-invite") {
      if (roleFromUser(user) !== "admin") {
        return sendError(response, 403, "Only an administrator can cancel invitations.", "ADMIN_REQUIRED");
      }
      const targetUserId = typeof body.userId === "string" ? body.userId.trim() : "";
      if (!isUuid(targetUserId)) {
        return sendError(response, 400, "Select a valid invited account.", "INVALID_USER_ID");
      }
      const targetResult = await supabaseRequest(`admin/users/${encodeURIComponent(targetUserId)}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${serviceRoleKey}` }
      }, serviceRoleKey, supabaseUrl);
      const target = targetResult.user || targetResult;
      if (!target || !target.id) {
        return sendError(response, 404, "That account could not be found.", "USER_NOT_FOUND");
      }
      const updatedMetadata = { ...(target.app_metadata || {}) };
      const cancelledRole = updatedMetadata.barizi_pending_role || "";
      delete updatedMetadata.barizi_pending_role;
      delete updatedMetadata.barizi_invited_at;
      await supabaseRequest(`admin/users/${encodeURIComponent(target.id)}`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${serviceRoleKey}` },
        body: JSON.stringify({ app_metadata: updatedMetadata })
      }, serviceRoleKey, supabaseUrl);

      await recordAuditLog(supabaseUrl, serviceRoleKey, user, "invite_cancelled", "user", target.id, {
        target_email: target.email || "",
        cancelled_pending_role: cancelledRole
      });
      return response.status(200).json({ message: `Pending invitation cancelled for ${target.email || "account"}.` });
    }

    if (body.action !== "invite") {
      return sendError(response, 400, "Unsupported provisioning action.");
    }
    if (!STAFF_ROLES.has(body.role)) {
      return sendError(response, 400, "Choose a supported staff role.");
    }
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return sendError(response, 400, "Enter a valid staff email address.");
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (name.length < 2 || name.length > 80) {
      return sendError(response, 400, "Enter the staff member's name.");
    }
    if (!user.app_metadata || user.app_metadata.barizi_role !== "admin") {
      return sendError(response, 403, "Only an administrator can invite staff.");
    }

    const staffRedirectUrl = process.env.BARIZI_STAFF_REDIRECT_URL ||
      "https://barizi-bristo.vercel.app/staff-accept.html";
    const invitation = await supabaseRequest(`invite?redirect_to=${encodeURIComponent(staffRedirectUrl)}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${serviceRoleKey}` },
      body: JSON.stringify({ email, data: { display_name: name } })
    }, serviceRoleKey, supabaseUrl);
    const invitedUser = invitation.user || invitation;
    if (!invitedUser.id) throw new Error("Supabase did not return the invited user's ID.");

    try {
      await supabaseRequest(`admin/users/${encodeURIComponent(invitedUser.id)}`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${serviceRoleKey}` },
        body: JSON.stringify({
          app_metadata: {
            ...(invitedUser.app_metadata || {}),
            barizi_pending_role: body.role,
            barizi_invited_at: new Date().toISOString()
          }
        })
      }, serviceRoleKey, supabaseUrl);
    } catch (error) {
      console.error("The staff invitation was sent, but its role could not be assigned.", error);
      return sendError(response, 502, "The invitation was sent, but its pending role could not be recorded. Do not treat this account as staff until an administrator resolves it in Supabase.");
    }

      await recordAuditLog(supabaseUrl, serviceRoleKey, user, "staff_invited", "user", invitedUser.id, {
        target_email: email,
        invited_role: body.role
      });
      return response.status(200).json({
        message: `Invitation sent to ${email}. The ${body.role} role activates after the invitee sets a password and signs in.`
      });
  } catch (error) {
    console.error("Barizi staff provisioning failed.", error);
    if (error.status === 401) {
      return sendError(response, 401, "Your sign-in may have expired. Sign in again.", "AUTH_SESSION_EXPIRED");
    }
    if (error.status === 429) {
      return sendError(response, 429, "Too many account requests. Wait a few minutes, then try again.", "RATE_LIMITED");
    }
    if (/already registered|already exists|email.*in use/i.test(error.message || "")) {
      return sendError(
        response,
        409,
        "That email already has an account. Assign its role directly in the Accounts & Roles table below instead of sending a new invite.",
        "EMAIL_ALREADY_EXISTS"
      );
    }
    return sendError(response, 500, "Staff management couldn't be completed. Check your connection and contact the administrator if it continues.", "PROVISION_FAILED");
  }
};
