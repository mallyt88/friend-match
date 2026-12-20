// Edge Function: compute-match
// Given { userId }, finds that person's best eligible match using a hybrid model:
// hard dealbreaker filters -> rule-based tag-overlap score -> an LLM "nuance" pass
// on the top few candidates -> blended final score. Never returns the breakdown,
// only the final number (and, if the matched profile was originally nominated by
// a friend rather than self-registered, that friend's name as a go-between).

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

function jaccard(a: string[], b: string[]) {
  const setA = new Set(a), setB = new Set(b);
  if (setA.size === 0 && setB.size === 0) return 0;
  const intersection = [...setA].filter(x => setB.has(x)).length;
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

function tagsByCategory(tags: any[], category: string) {
  return tags.filter(t => t.category === category).map(t => t.tag);
}

function ruleBasedScore(me: any, meTags: any[], cand: any, candTags: any[]) {
  const interestOverlap = jaccard(tagsByCategory(meTags, "interest"), tagsByCategory(candTags, "interest"));
  const valueOverlap = jaccard(tagsByCategory(meTags, "value"), tagsByCategory(candTags, "value"));
  const lifestyleOverlap = jaccard(tagsByCategory(meTags, "lifestyle"), tagsByCategory(candTags, "lifestyle"));
  const ageGap = Math.abs(me.age - cand.age);
  const agePenalty = Math.min(ageGap / 20, 1); // 20+ year gap maxes out the penalty
  const raw = (interestOverlap * 0.4 + valueOverlap * 0.35 + lifestyleOverlap * 0.25) * 10;
  return Math.max(0, raw - agePenalty * 2);
}

function violatesDealbreakers(me: any, meTags: any[], cand: any, candTags: any[]) {
  if (cand.age < me.min_age || cand.age > me.max_age) return true;
  if (me.age < cand.min_age || me.age > cand.max_age) return true;

  if (!genderPrefMatches(me.gender_preference, cand.gender)) return true;
  if (!genderPrefMatches(cand.gender_preference, me.gender)) return true;

  const myDealbreakers = meTags.filter((t: any) => t.category === "lifestyle" && t.is_dealbreaker).map((t: any) => t.tag);
  const candLifestyle = new Set(tagsByCategory(candTags, "lifestyle"));
  for (const db of myDealbreakers) {
    if (!candLifestyle.has(db)) return true;
  }
  const candDealbreakers = candTags.filter((t: any) => t.category === "lifestyle" && t.is_dealbreaker).map((t: any) => t.tag);
  const myLifestyle = new Set(tagsByCategory(meTags, "lifestyle"));
  for (const db of candDealbreakers) {
    if (!myLifestyle.has(db)) return true;
  }
  return false;
}

function genderPrefMatches(pref: string, gender: string) {
  if (pref === "everyone") return true;
  const g = gender.toLowerCase();
  if (pref === "women") return g === "woman";
  if (pref === "men") return g === "man";
  return pref === gender;
}

async function llmNuanceScore(me: any, meTags: any[], cand: any, candTags: any[]): Promise<number | null> {
  if (!ANTHROPIC_API_KEY) return null;
  const describe = (p: any, tags: any[]) =>
    `Bio: ${p.bio || "(none)"}\nInterests: ${tagsByCategory(tags, "interest").join(", ") || "none"}\n` +
    `Values: ${tagsByCategory(tags, "value").join(", ") || "none"}\nLifestyle: ${tagsByCategory(tags, "lifestyle").join(", ") || "none"}`;

  const prompt = `You are scoring romantic compatibility between two people for a casual friend-group matchmaking app.
Rate how compatible they seem on a scale of 0-10 (one decimal place), based only on vibe/nuance from their bios and tags
-- not demographics. Respond with ONLY the number, nothing else.

Person A:
${describe(me, meTags)}

Person B:
${describe(cand, candTags)}`;

  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: "claude-sonnet-5-5",
        max_tokens: 10,
        messages: [{ role: "user", content: prompt }]
      })
    });
    const json = await res.json();
    const text = json?.content?.[0]?.text?.trim();
    const num = parseFloat(text);
    return Number.isFinite(num) ? Math.max(0, Math.min(10, num)) : null;
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  try {
    const { userId } = await req.json();
    if (!userId) return new Response(JSON.stringify({ error: "userId required" }), { status: 400, headers: corsHeaders });

    const { data: me } = await admin.from("profiles").select("*").eq("owner_id", userId).eq("status", "active").maybeSingle();
    if (!me) return new Response(JSON.stringify({ match: null, reason: "Create your profile first." }), { status: 200, headers: corsHeaders });

    const { data: meTags } = await admin.from("profile_tags").select("*").eq("profile_id", me.id);

    const { data: candidates } = await admin.from("profiles").select("*").eq("status", "active").neq("id", me.id);
    if (!candidates?.length) {
      return new Response(JSON.stringify({ match: null, reason: "No one else has joined yet." }), { status: 200, headers: corsHeaders });
    }

    const eligible = [];
    for (const cand of candidates) {
      const { data: candTags } = await admin.from("profile_tags").select("*").eq("profile_id", cand.id);
      if (violatesDealbreakers(me, meTags ?? [], cand, candTags ?? [])) continue;
      const ruleScore = ruleBasedScore(me, meTags ?? [], cand, candTags ?? []);
      eligible.push({ cand, candTags: candTags ?? [], ruleScore });
    }

    if (!eligible.length) {
      return new Response(JSON.stringify({ match: null, reason: "No eligible matches right now (everyone remaining hits a dealbreaker)." }), { status: 200, headers: corsHeaders });
    }

    eligible.sort((a, b) => b.ruleScore - a.ruleScore);
    const topCandidates = eligible.slice(0, 3);

    let best = null;
    for (const entry of topCandidates) {
      const nuance = await llmNuanceScore(me, meTags ?? [], entry.cand, entry.candTags);
      const final = nuance !== null ? entry.ruleScore * 0.6 + nuance * 0.4 : entry.ruleScore;
      const clamped = Math.max(0, Math.min(10, final));
      if (!best || clamped > best.score) best = { cand: entry.cand, score: clamped };
    }

    const [a, b] = [me.id, best.cand.id].sort();
    await admin.from("match_scores").upsert({ profile_a: a, profile_b: b, score: best.score, computed_at: new Date().toISOString() });

    const { data: photos } = await admin.from("photos").select("storage_path").eq("profile_id", best.cand.id).order("uploaded_at", { ascending: false }).limit(1);

    let nominatorName = null;
    if (best.cand.created_by && best.cand.created_by !== best.cand.owner_id) {
      const { data: nominator } = await admin.from("members").select("display_name").eq("id", best.cand.created_by).maybeSingle();
      nominatorName = nominator?.display_name ?? null;
    }

    return new Response(JSON.stringify({
      match: {
        nickname: best.cand.nickname,
        score: best.score,
        photoPath: photos?.[0]?.storage_path ?? null,
        nominatorName
      }
    }), { status: 200, headers: { ...corsHeaders, "content-type": "application/json" } });
  } catch (err) {
    return new Response(JSON.stringify({ error: String(err) }), { status: 500, headers: corsHeaders });
  }
});
