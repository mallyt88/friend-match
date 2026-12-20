import { supabase } from "./supabaseClient.js";
import { tagChipPicker, TAG_PROMPTERS } from "./app.js";

const params = new URLSearchParams(window.location.search);
const code = params.get("code");

if (!code) {
  document.getElementById("nameGate").innerHTML = "<p class='error'>No approval code in the link. Ask your friend to resend it.</p>";
  throw new Error("missing code");
}

let session;
let draft;
let interestPicker, valuePicker;
const lifestyleDealbreakers = new Set();
const lifestyleChosen = new Set();

document.getElementById("continueBtn").onclick = async () => {
  const displayName = document.getElementById("displayName").value.trim();
  if (!displayName) return;

  const { data: existingSession } = await supabase.auth.getSession();
  if (existingSession.session) {
    session = existingSession.session;
  } else {
    const { data, error } = await supabase.auth.signInAnonymously();
    if (error) {
      document.getElementById("nameGate").innerHTML = "<p class='error'>Couldn't start a session. Try again later.</p>";
      return;
    }
    session = data.session;
  }

  await supabase.from("members").upsert({ id: session.user.id, display_name: displayName });

  const { data: profile, error: lookupErr } = await supabase
    .from("profiles").select("*").eq("approve_code", code).is("owner_id", null).maybeSingle();

  if (lookupErr || !profile) {
    document.getElementById("nameGate").innerHTML = "<p class='error'>This link is invalid, or this profile has already been personalized by someone.</p>";
    return;
  }
  draft = profile;
  await showReviewForm();
};

async function showReviewForm() {
  document.getElementById("nameGate").style.display = "none";
  document.getElementById("reviewForm").style.display = "block";

  document.getElementById("nickname").value = draft.nickname;
  document.getElementById("age").value = draft.age;
  document.getElementById("gender").value = draft.gender;
  document.getElementById("genderPreference").value = draft.gender_preference;
  document.getElementById("bio").value = draft.bio ?? "";
  document.getElementById("minAge").value = draft.min_age ?? 18;
  document.getElementById("maxAge").value = draft.max_age ?? 120;

  const { data: tags } = await supabase.from("profile_tags").select("*").eq("profile_id", draft.id);

  interestPicker = tagChipPicker(document.getElementById("interestChips"), "interest",
    (tags ?? []).filter(t => t.category === "interest").map(t => t.tag));
  valuePicker = tagChipPicker(document.getElementById("valueChips"), "value",
    (tags ?? []).filter(t => t.category === "value").map(t => t.tag));

  (tags ?? []).filter(t => t.category === "lifestyle").forEach(t => {
    lifestyleChosen.add(t.tag);
    if (t.is_dealbreaker) lifestyleDealbreakers.add(t.tag);
  });
  drawLifestyle();

  const { data: photos } = await supabase.from("photos").select("*").eq("profile_id", draft.id);
  document.getElementById("currentPhoto").textContent = photos?.length
    ? "A photo was already added for you. Uploading a new one below will replace it."
    : "No photo yet. You can add one below (optional).";
}

function drawLifestyle() {
  const container = document.getElementById("lifestyleChips");
  container.innerHTML = "";
  TAG_PROMPTERS.lifestyle.forEach(tag => {
    const wrap = document.createElement("span");
    wrap.style.display = "inline-flex";
    wrap.style.alignItems = "center";
    wrap.style.marginRight = "6px";
    wrap.style.marginTop = "6px";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip" + (lifestyleChosen.has(tag) ? " chip-selected" : "");
    btn.textContent = tag;
    btn.onclick = () => {
      lifestyleChosen.has(tag) ? lifestyleChosen.delete(tag) : lifestyleChosen.add(tag);
      if (!lifestyleChosen.has(tag)) lifestyleDealbreakers.delete(tag);
      drawLifestyle();
    };

    const flag = document.createElement("span");
    flag.className = "dealbreaker-toggle" + (lifestyleDealbreakers.has(tag) ? " on" : "");
    flag.textContent = "⚑";
    flag.onclick = () => {
      if (!lifestyleChosen.has(tag)) return;
      lifestyleDealbreakers.has(tag) ? lifestyleDealbreakers.delete(tag) : lifestyleDealbreakers.add(tag);
      drawLifestyle();
    };

    wrap.appendChild(btn);
    wrap.appendChild(flag);
    container.appendChild(wrap);
  });
}

document.getElementById("approveBtn").onclick = async () => {
  const approveError = document.getElementById("approveError");
  approveError.textContent = "";

  const nickname = document.getElementById("nickname").value.trim();
  const age = parseInt(document.getElementById("age").value, 10);
  if (!nickname || !age) {
    approveError.textContent = "Nickname and age are required.";
    return;
  }

  const payload = {
    nickname, age,
    gender: document.getElementById("gender").value,
    gender_preference: document.getElementById("genderPreference").value,
    bio: document.getElementById("bio").value.trim(),
    min_age: parseInt(document.getElementById("minAge").value, 10) || 18,
    max_age: parseInt(document.getElementById("maxAge").value, 10) || 120,
    status: "active",
    owner_id: session.user.id,
    approved_at: new Date().toISOString()
  };

  const { error } = await supabase.from("profiles").update(payload).eq("id", draft.id);
  if (error) { approveError.textContent = error.message; return; }

  await supabase.from("profile_tags").delete().eq("profile_id", draft.id);
  const rows = [
    ...interestPicker.getSelected().map(tag => ({ profile_id: draft.id, category: "interest", tag, is_dealbreaker: false })),
    ...valuePicker.getSelected().map(tag => ({ profile_id: draft.id, category: "value", tag, is_dealbreaker: false })),
    ...Array.from(lifestyleChosen).map(tag => ({
      profile_id: draft.id, category: "lifestyle", tag, is_dealbreaker: lifestyleDealbreakers.has(tag)
    }))
  ];
  if (rows.length) await supabase.from("profile_tags").insert(rows);

  const newPhoto = document.getElementById("photoInput").files[0];
  if (newPhoto) {
    // Replace any existing (nominator-provided) photo with the subject's own choice.
    const { data: oldPhotos } = await supabase.from("photos").select("id, storage_path").eq("profile_id", draft.id);
    for (const p of oldPhotos ?? []) {
      await supabase.storage.from("photos").remove([p.storage_path]);
      await supabase.from("photos").delete().eq("id", p.id);
    }
    const path = `${draft.id}/${crypto.randomUUID()}.${newPhoto.name.split(".").pop()}`;
    const { error: uploadErr } = await supabase.storage.from("photos").upload(path, newPhoto);
    if (!uploadErr) {
      const { data: photoRow } = await supabase.from("photos").insert({ profile_id: draft.id, storage_path: path }).select().single();
      await supabase.functions.invoke("analyze-photo", { body: { photoId: photoRow.id } });
    }
  }

  document.getElementById("reviewForm").innerHTML = `<h2>You're in! 🎉</h2><p>Your profile is now live in the pool. You can edit it any time from <a href="profile.html">My profile</a>.</p>`;
};

document.getElementById("declineBtn").onclick = async () => {
  if (!confirm("This will permanently delete this profile from the pool, including any photo. Continue?")) return;
  const { data: photos } = await supabase.from("photos").select("storage_path").eq("profile_id", draft.id);
  for (const p of photos ?? []) await supabase.storage.from("photos").remove([p.storage_path]);
  await supabase.from("profiles").delete().eq("id", draft.id);
  document.getElementById("reviewForm").innerHTML = "<p>Done — you've been removed from the pool.</p>";
};
