// Edge Function: purge-expired
// Runs daily (see README for the pg_cron schedule). Deletes any photo older than
// 90 days -- storage object, the photos row, and ALL of its photo_guesses rows,
// confirmed or not -- and any profile still stuck in pending_approval after 90 days
// (an abandoned nomination), including that draft's photo.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

Deno.serve(async () => {
  const cutoff = new Date(Date.now() - NINETY_DAYS_MS).toISOString();
  let photosDeleted = 0;
  let profilesDeleted = 0;

  const { data: expiredPhotos } = await admin.from("photos").select("id, storage_path").lt("uploaded_at", cutoff);
  for (const photo of expiredPhotos ?? []) {
    await admin.storage.from("photos").remove([photo.storage_path]);
    await admin.from("photo_guesses").delete().eq("photo_id", photo.id); // belt-and-braces; FK cascade also covers this
    await admin.from("photos").delete().eq("id", photo.id);
    photosDeleted++;
  }

  const { data: stalePending } = await admin
    .from("profiles").select("id").eq("status", "pending_approval").lt("created_at", cutoff);
  for (const profile of stalePending ?? []) {
    const { data: leftoverPhotos } = await admin.from("photos").select("storage_path").eq("profile_id", profile.id);
    for (const p of leftoverPhotos ?? []) await admin.storage.from("photos").remove([p.storage_path]);
    await admin.from("profiles").delete().eq("id", profile.id); // cascades to profile_tags/photos/photo_guesses
    profilesDeleted++;
  }

  return new Response(JSON.stringify({ photosDeleted, profilesDeleted }), { status: 200, headers: { "content-type": "application/json" } });
});
