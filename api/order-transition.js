const DEFAULT_SUPABASE_URL = "https://epomafzfxamjklingsjp.supabase.co";
const ACTIONS = new Set([
  "start_preparing", "pack", "dispatch", "arrive", "deliver",
  "customer_confirm", "cancel", "refund_processed"
]);

function respond(response, status, payload) {
  return response.status(status).json(payload);
}

function parseBody(request) {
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

async function supabaseRequest(url, serviceRoleKey, options) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(15000),
    headers: {
      apikey: serviceRoleKey,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }
  if (!response.ok) {
    const error = new Error(data.message || data.msg || data.hint || "Supabase request failed.");
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}

module.exports = async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return respond(response, 405, { error: "Method not allowed." });
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const supabaseUrl = (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, "");
  if (!serviceRoleKey) {
    return respond(response, 503, { error: "Order workflow is not configured on this deployment." });
  }
  const authorization = request.headers && request.headers.authorization;
  const tokenMatch = authorization && authorization.match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch) return respond(response, 401, { error: "Sign in before updating an order." });

  const body = parseBody(request);
  if (!body || !ACTIONS.has(body.action) ||
      typeof body.orderId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.orderId)) {
    return respond(response, 400, { error: "Choose a valid order transition." });
  }
  if (body.action === "dispatch" && !/^[0-9a-f-]{36}$/i.test(String(body.riderId || ""))) {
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
    const order = await supabaseRequest(`${supabaseUrl}/rest/v1/rpc/barizi_transition_order`, serviceRoleKey, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokenMatch[1]}` },
      body: JSON.stringify({
        p_order_id: body.orderId,
        p_action: body.action,
        p_rider_id: body.riderId || null,
        p_refund_reference: body.refundReference || null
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
