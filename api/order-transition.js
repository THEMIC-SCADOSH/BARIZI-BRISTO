const {
  getBearerToken,
  getSupabaseUrl,
  isUuid,
  parseBody,
  respond,
  supabaseFetch
} = require("./_lib/helpers");

const ACTIONS = new Set([
  "start_preparing", "pack", "dispatch", "reassign_rider", "arrive", "deliver",
  "customer_confirm", "cancel", "refund_processed"
]);

async function supabaseRequest(url, serviceRoleKey, options) {
  return supabaseFetch(url, serviceRoleKey, options);
}

module.exports = async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return respond(response, 405, { error: "Method not allowed." });
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const supabaseUrl = getSupabaseUrl();
  if (!serviceRoleKey) {
    return respond(response, 503, { error: "Order workflow is not configured on this deployment." });
  }
  const token = getBearerToken(request);
  if (!token) return respond(response, 401, { error: "Sign in before updating an order." });
  const tokenMatch = [null, token];

  const body = parseBody(request);
  if (!body || !ACTIONS.has(body.action) || !isUuid(body.orderId)) {
    return respond(response, 400, { error: "Choose a valid order transition." });
  }
  if (["dispatch", "reassign_rider"].includes(body.action) && !isUuid(String(body.riderId || ""))) {
    return respond(response, 400, { error: "Assign an active rider before dispatch." });
  }
  if (body.action === "refund_processed" &&
      (typeof body.refundReference !== "string" || body.refundReference.trim().length < 3)) {
    return respond(response, 400, { error: "Enter the M-Pesa refund reference after processing it." });
  }

  try {
    const user = await supabaseRequest(`${supabaseUrl}/auth/v1/user`, serviceRoleKey, {
      method: "GET",
      headers: { Authorization: `Bearer ${tokenMatch[1]}` }
    });
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : null;
    const order = await supabaseRequest(`${supabaseUrl}/rest/v1/rpc/barizi_transition_order`, serviceRoleKey, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokenMatch[1]}` },
      body: JSON.stringify({
        p_order_id: body.orderId,
        p_action: body.action,
        p_rider_id: body.riderId || null,
        p_refund_reference: body.refundReference || null,
        p_reason: reason || null
      })
    });

    return respond(response, 200, {
      message: "Order status updated.",
      order,
      actorId: user.id
    });
  } catch (error) {
    console.error("Barizi order transition failed.", error);
    if (error.status === 401) {
      return respond(response, 401, { error: "Your sign-in may have expired. Sign in again." });
    }
    if (error.status === 400 && error.code === "P0001") {
      return respond(response, 400, { error: error.message });
    }
    return respond(response, 500, {
      error: "The order could not be updated. Check your connection and try again. If it continues, contact the restaurant administrator."
    });
  }
};
