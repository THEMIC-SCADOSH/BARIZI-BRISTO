const STAFF_ROLES = new Set(["admin", "chef", "gate", "rider", "accountant"]);
const DEFAULT_SUPABASE_URL = "https://epomafzfxamjklingsjp.supabase.co";

function sendError(response, status, message) {
  return response.status(status).json({ error: message });
}

async function supabaseRequest(path, options, serviceRoleKey, supabaseUrl) {
  const result = await fetch(`${supabaseUrl}/auth/v1/${path}`, {
    ...options,
    signal: AbortSignal.timeout(15000),
    headers: {
      apikey: serviceRoleKey,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const text = await result.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }
  if (!result.ok) {
    const error = new Error(data.msg || data.message || data.error_description || "Supabase rejected the request.");
    error.status = result.status;
    throw error;
  }
  return data;
}

function requestBody(request) {
  if (request.body && typeof request.body === "object") return request.body;
  if (typeof request.body === "string") {
    try {
      return JSON.parse(request.body);
    } catch {
      return null;
    }
  }
  return null;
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
  const supabaseUrl = (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, "");
  if (!serviceRoleKey) {
    return sendError(response, 503, "Staff provisioning is not configured on this deployment.");
  }

  const authorization = request.headers && request.headers.authorization;
  const accessToken = authorization && authorization.match(/^Bearer\s+(.+)$/i);
  if (!accessToken) return sendError(response, 401, "Sign in before managing staff accounts.");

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
      const role = user.app_metadata && user.app_metadata.barizi_role;
      if (!["admin", "gate"].includes(role)) {
        return sendError(response, 403, "Only gate staff or an administrator can view rider accounts.");
      }
      const users = await listAuthUsers(serviceRoleKey, supabaseUrl);
      const riders = users
        .filter(account => account.app_metadata && account.app_metadata.barizi_role === "rider")
        .map(account => ({
          id: account.id,
          email: account.email,
          name: account.user_metadata && account.user_metadata.display_name || account.email
        }));
      return response.status(200).json({ riders });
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

    return response.status(200).json({
      message: `Invitation sent to ${email}. The ${body.role} role activates after the invitee sets a password and signs in.`
    });
  } catch (error) {
    console.error("Barizi staff provisioning failed.", error);
    if (error.status === 401) {
      return sendError(response, 401, "Your sign-in may have expired. Sign in again.");
    }
    if (error.status === 429) {
      return sendError(response, 429, "Too many account requests. Wait a few minutes, then try again.");
    }
    if (/already registered|already exists|email.*in use/i.test(error.message || "")) {
      return sendError(response, 409, "That email already has an account. Ask the staff member to sign in or contact the administrator.");
    }
    return sendError(response, 500, "Staff management couldn't be completed. Check your connection and contact the administrator if it continues.");
  }
};
