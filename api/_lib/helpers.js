const DEFAULT_SUPABASE_URL = "https://epomafzfxamjklingsjp.supabase.co";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function getBearerToken(request) {
  const authorization = request.headers && request.headers.authorization;
  const match = typeof authorization === "string" && authorization.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : "";
}

function getSupabaseUrl() {
  return (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, "");
}

function normalizeKenyanPhone(value) {
  let phone = String(value || "").replace(/\D/g, "");
  if (phone.length < 10 || phone.length > 13) return "";
  if (phone.startsWith("0")) phone = `254${phone.slice(1)}`;
  return /^254[17]\d{8}$/.test(phone) ? phone : "";
}

function isUuid(value) {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

async function supabaseFetch(url, apiKey, options = {}) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(15000),
    headers: {
      apikey: apiKey,
      Authorization: `Bearer ${apiKey}`,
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
    const error = new Error(
      data.message || data.msg || data.error_description || data.hint || "Supabase request failed."
    );
    error.status = response.status;
    error.code = data.code || "";
    throw error;
  }
  return data;
}

async function deleteUnpaidInitialOrder(supabaseUrl, serviceRoleKey, orderId) {
  if (!isUuid(orderId)) throw new Error("A valid unpaid order ID is required.");

  await supabaseFetch(
    `${supabaseUrl}/rest/v1/barizi_order_events?order_id=eq.${encodeURIComponent(orderId)}`,
    serviceRoleKey,
    {
      method: "DELETE",
      headers: { Prefer: "return=minimal" }
    }
  );

  await supabaseFetch(
    `${supabaseUrl}/rest/v1/barizi_mpesa_payments?order_id=eq.${encodeURIComponent(orderId)}`,
    serviceRoleKey,
    {
      method: "DELETE",
      headers: { Prefer: "return=minimal" }
    }
  );

  const deleted = await supabaseFetch(
    `${supabaseUrl}/rest/v1/orders?id=eq.${encodeURIComponent(orderId)}&status=eq.awaiting_payment&payment_status=eq.pending_initial`,
    serviceRoleKey,
    {
      method: "DELETE",
      headers: { Prefer: "return=representation" }
    }
  );
  return Array.isArray(deleted) ? deleted.length : 0;
}

function roleFromUser(user) {
  const raw = user && user.app_metadata && user.app_metadata.barizi_role;
  const role = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return role || "customer";
}

module.exports = {
  DEFAULT_SUPABASE_URL,
  deleteUnpaidInitialOrder,
  getBearerToken,
  getSupabaseUrl,
  isUuid,
  normalizeKenyanPhone,
  parseBody,
  respond,
  roleFromUser,
  supabaseFetch
};
