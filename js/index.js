import { supabase } from "./supabaseClient.js";

const errorMsg = document.getElementById("errorMsg");

// If already signed in, skip straight to the profile page.
const { data: { session } } = await supabase.auth.getSession();
if (session) {
  window.location.href = "profile.html";
}

document.getElementById("enterBtn").onclick = async () => {
  errorMsg.textContent = "";
  const displayName = document.getElementById("displayName").value.trim();
  const code = document.getElementById("inviteCode").value.trim();
  if (!displayName || !code) {
    errorMsg.textContent = "Please fill in both fields.";
    return;
  }

  const { data: invite, error: inviteErr } = await supabase
    .from("invites")
    .select("code")
    .eq("code", code)
    .maybeSingle();

  if (inviteErr || !invite) {
    // Not signed in yet, so RLS blocks the read until after auth. Sign in
    // anonymously first, then re-check the code; roll back if it's wrong.
  }

  const { data: authData, error: authErr } = await supabase.auth.signInAnonymously();
  if (authErr) {
    errorMsg.textContent = "Couldn't start a session. Try again.";
    return;
  }

  const { data: confirmedInvite } = await supabase
    .from("invites")
    .select("code")
    .eq("code", code)
    .maybeSingle();

  if (!confirmedInvite) {
    errorMsg.textContent = "That invite code isn't valid.";
    await supabase.auth.signOut();
    return;
  }

  await supabase.from("members").upsert({
    id: authData.user.id,
    display_name: displayName
  });

  window.location.href = "profile.html";
};
