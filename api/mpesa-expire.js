const {
  deleteUnpaidInitialOrder,
  getBearerToken,
  getSupabaseUrl,
  isUuid,
  parseBody,
  respond,
  supabaseFetch
} = require("./_lib/helpers");

module.exports = async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (!["GET", "POST"].includes(request.method)) {
    response.setHeader("Allow", "GET, POST");
    return respond(response, 405, { error: "Method not allowed." });
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    return respond(response, 503, { error: "Supabase is not configured." });
  }

  const supabaseUrl = getSupabaseUrl();
  const cutoff = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  let orders;

  if (request.method === "GET") {
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret || getBearerToken(request) !== cronSecret) {
      return respond(response, 401, { error: "Unauthorized." });
    }
    orders = await supabaseFetch(
      `${supabaseUrl}/rest/v1/orders?status=eq.awaiting_payment&payment_status=eq.pending_initial&created_at=lt.${encodeURIComponent(cutoff)}&select=id`,
      serviceRoleKey,
      { method: "GET" }
    );
  } else {
    const token = getBearerToken(request);
    if (!token) return respond(response, 401, { error: "Sign in before removing an unpaid order." });
    const user = await supabaseFetch(`${supabaseUrl}/auth/v1/user`, serviceRoleKey, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` }
    });
    const body = parseBody(request);
    if (body && body.action === "expire-own") {
      orders = await supabaseFetch(
        `${supabaseUrl}/rest/v1/orders?customer_id=eq.${encodeURIComponent(user.id)}&status=eq.awaiting_payment&payment_status=eq.pending_initial&created_at=lt.${encodeURIComponent(cutoff)}&select=id`,
        serviceRoleKey,
        { method: "GET" }
      );
    } else if (body && isUuid(body.orderId)) {
      const owned = await supabaseFetch(
        `${supabaseUrl}/rest/v1/orders?id=eq.${encodeURIComponent(body.orderId)}&customer_id=eq.${encodeURIComponent(user.id)}&select=id,created_at,status,payment_status`,
        serviceRoleKey,
        { method: "GET" }
      );
      const order = Array.isArray(owned) ? owned[0] : owned;
      if (!order) return respond(response, 404, { error: "Order not found." });
      if (order.status !== "awaiting_payment" ||
          order.payment_status !== "pending_initial" ||
          Date.parse(order.created_at) > Date.now() - 5 * 60 * 1000) {
        return respond(response, 200, { expired: 0 });
      }
      orders = [order];
    } else {
      return respond(response, 400, { error: "A valid unpaid order action is required." });
    }
  }

  let expired = 0;
  const failed = [];
  for (const order of orders) {
    try {
      expired += await deleteUnpaidInitialOrder(supabaseUrl, serviceRoleKey, order.id);
    } catch (error) {
      failed.push({ orderId: order.id, message: error.message || "Cleanup failed." });
    }
  }

  if (failed.length) {
    return respond(response, 500, {
      error: "Some unpaid orders could not be removed.",
      expired,
      failed
    });
  }
  return respond(response, 200, { expired });
};
