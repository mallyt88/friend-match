// Edge Function: analyze-photo
// Given { photoId }, downloads the photo from private storage, asks Claude's vision
// for a handful of tentative, low-confidence guesses from a fixed vocabulary, and
// stores them as UNCONFIRMED photo_guesses rows. Nothing here is used for matching
// until the profile owner explicitly confirms a given guess in the UI.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY");

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

// Browsers calling this function cross-origin (from GitHub Pages, not from
// Supabase itself) need these CORS headers, plus a handled OPTIONS preflight,
// or the request never leaves the browser at all.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const GUESS_PROMPT = `You will be shown a single photo of a person for a casual, playful friend-group
matchmaking app. Produce up to 5 short, tentative guesses about them that could help a friend find
common ground -- things like a probable hobby/interest (e.g. "may enjoy hiking", "possibly has a dog"),
an approximate build/height bucket (e.g. "appears tall", "average height"), or similar surface-level,
non-sensitive observations. Do NOT guess at race, ethnicity, religion, disability, sexual orientation,
income, or any other sensitive/protected characteristic. Every guess must be phrased tentatively
("appears to...", "may...", "possibly...") since this is just a casual guess, not a fact.
Respond with ONLY a JSON array of strings, nothing else. Example: ["appears to enjoy the outdoors", "possibly has a pet"]`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  try {
    if (!ANTHROPIC_API_KEY) {
      return new Response(JSON.stringify({ error: "ANTHROPIC_API_KEY not configured" }), { status: 200, headers: corsHeaders });
    }
    const { photoId } = await req.json();
    if (!photoId) return new Response(JSON.stringify({ error: "photoId required" }), { status: 400, headers: corsHeaders });

    const { data: photo, error: photoErr } = await admin.from("photos").select("*").eq("id", photoId).maybeSingle();
    if (photoErr) return new Response(JSON.stringify({ error: "db error", detail: photoErr.message }), { status: 500, headers: corsHeaders });
    if (!photo) return new Response(JSON.stringify({ error: "photo not found" }), { status: 404, headers: corsHeaders });

    const { data: fileBlob, error: downloadErr } = await admin.storage.from("photos").download(photo.storage_path);
    if (downloadErr || !fileBlob) {
      return new Response(JSON.stringify({ error: "could not download photo" }), { status: 500, headers: corsHeaders });
    }

    const arrayBuffer = await fileBlob.arrayBuffer();
    const base64 = btoa(String.fromCharCode(...new Uint8Array(arrayBuffer)));
    const mediaType = fileBlob.type || "image/jpeg";

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: "claude-sonnet-5-5",
        max_tokens: 300,
        messages: [{
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } },
            { type: "text", text: GUESS_PROMPT }
          ]
        }]
      })
    });

    const json = await res.json();
    if (!res.ok) {
      return new Response(JSON.stringify({ error: "anthropic api error", status: res.status, detail: json }), { status: 500, headers: corsHeaders });
    }
    const text = json?.content?.[0]?.text?.trim() ?? "[]";
    let guesses: string[] = [];
    try {
      guesses = JSON.parse(text);
    } catch {
      guesses = [];
    }
    guesses = guesses.filter(g => typeof g === "string").slice(0, 5);
    if (!guesses.length) {
      // Temporary debug info so we can see what Claude actually returned.
      return new Response(JSON.stringify({ guesses: [], debug_raw_text: text }), { status: 200, headers: { ...corsHeaders, "content-type": "application/json" } });
    }

    if (guesses.length) {
      await admin.from("photo_guesses").insert(
        guesses.map(tag => ({ photo_id: photoId, tag, confirmed: false }))
      );
    }

    return new Response(JSON.stringify({ guesses }), { status: 200, headers: { ...corsHeaders, "content-type": "application/json" } });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), { status: 500, headers: corsHeaders });
  }
});
