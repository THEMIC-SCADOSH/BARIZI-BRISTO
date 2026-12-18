module.exports = function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");

  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Method not allowed." });
  }

  const siteKey = process.env.CLOUDFLARE_TURNSTILE_SITE_KEY;
  if (!siteKey) {
    return response.status(503).json({
      error: "Cloudflare Turnstile is not configured for this deployment."
    });
  }

  return response.status(200).json({ siteKey });
};
