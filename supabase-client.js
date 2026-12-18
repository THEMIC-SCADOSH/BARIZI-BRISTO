(function () {
  if (!window.supabase || typeof window.supabase.createClient !== "function") {
    throw new Error("Supabase client library did not load.");
  }

  window.bariziSupabase = window.supabase.createClient(
    "https://epomafzfxamjklingsjp.supabase.co",
    "sb_publishable_dqR5jHZSoxE_Uo2nJRgKvg_kFG5RC_D",
    {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    }
  );
})();
