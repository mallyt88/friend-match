import { supabase } from "./supabaseClient.js";
import { requireSession, renderNav, tagChipPicker, TAG_PROMPTERS } from "./app.js";

const session = await requireSession();
if (!session) throw new Error("no session");
renderNav("profile.html");

const saveError = document.getElementById("saveError");
let myProfile = null;

// Load existing profile (owner_id = me), if any.
{
  const { data } = await supabase
    .from("profiles")
    .select("*")
    .eq("owner_id", session.user.id)
    .maybeSingle();
  myProfile = data;
}

if (myProfile) {
  document.getElementById("nickname").value = myProfile.nickname;
  document.getElementById("age").value = myProfile.age;
  document.getElementById("gender").value = myProfile.gender;
  document.getElementById("genderPreference").value = myProfile.gender_preference;
  document.getElementById("bio").value = myProfile.bio ?? "";
  document.getElementById("minAge").value = myProfile.min_age;
  document.getElementById("maxAge").value = myProfile.max_age;
}

let existingTags = [];
if (myProfile) {
  const { data } = await supabase.from("profile_tags").select("*").eq("profile_id", myProfile.id);
  existingTags = data ?? [];
}

const interestPicker = tagChipPicker(
  document.getElementById("interestChips"), "interest",
  existingTags.filter(t => t.category === "interest").map(t => t.tag)
);
const valuePicker = tagChipPicker(
  document.getElementById("valueChips"), "value",
  existingTags.filter(t => t.category === "value").map(t => t.tag)
);

// Lifestyle chips need a per-tag "dealbreaker" flag, so handled separately.
const lifestyleDealbreakers = new Set(
  existingTags.filter(t => t.category === "lifestyle" && t.is_dealbreaker).map(t => t.tag)
);
const lifestyleChosen = new Set(existingTags.filter(t => t.category === "lifestyle").map(t => t.tag));
const lifestyleContainer = document.getElementById("lifestyleChips");

function drawLifestyle() {
  lifestyleContainer.innerHTML = "";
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
    flag.title = "Mark as a dealbreaker";
    flag.onclick = () => {
      if (!lifestyleChosen.has(tag)) return;
      lifestyleDealbreakers.has(tag) ? lifestyleDealbreakers.delete(tag) : lifestyleDealbreakers.add(tag);
      drawLifestyle();
    };

    wrap.appendChild(btn);
    wrap.appendChild(flag);
    lifestyleContainer.appendChild(wrap);
  });
}
drawLifestyle();

document.getElementById("saveBtn").onclick = async () => {
  saveError.textContent = "";
  const nickname = document.getElementById("nickname").value.trim();
  const age = parseInt(document.getElementById("age").value, 10);
  const gender = document.getElementById("gender").value;
  const genderPreference = document.getElementById("genderPreference").value;
  const bio = document.getElementById("bio").value.trim();
  const minAge = parseInt(document.getElementById("minAge").value, 10) || 18;
  const maxAge = parseInt(document.getElementById("maxAge").value, 10) || 120;

  if (!nickname || !age) {
    saveError.textContent = "Nickname and age are required.";
    return;
  }

  const payload = {
    nickname, age, gender, gender_preference: genderPreference, bio,
    min_age: minAge, max_age: maxAge,
    status: "active",
    created_by: session.user.id,
    owner_id: session.user.id
  };

  let profileId;
  if (myProfile) {
    profileId = myProfile.id;
    const { error } = await supabase.from("profiles").update(payload).eq("id", profileId);
    if (error) { saveError.textContent = error.message; return; }
  } else {
    const { data, error } = await supabase.from("profiles").insert(payload).select().single();
    if (error) { saveError.textContent = error.message; return; }
    profileId = data.id;
    myProfile = data;
  }

  // Replace this profile's tags wholesale with the current selections.
  await supabase.from("profile_tags").delete().eq("profile_id", profileId);
  const rows = [
    ...interestPicker.getSelected().map(tag => ({ profile_id: profileId, category: "interest", tag, is_dealbreaker: false })),
    ...valuePicker.getSelected().map(tag => ({ profile_id: profileId, category: "value", tag, is_dealbreaker: false })),
    ...Array.from(lifestyleChosen).map(tag => ({
      profile_id: profileId, category: "lifestyle", tag, is_dealbreaker: lifestyleDealbreakers.has(tag)
    }))
  ];
  if (rows.length) await supabase.from("profile_tags").insert(rows);

  saveError.textContent = "";
  saveError.style.color = "#2a7a2a";
  saveError.textContent = "Saved!";
};

// --- Photo upload + AI guess tags ---

async function loadGuesses() {
  const guessChips = document.getElementById("guessChips");
  guessChips.innerHTML = "";
  if (!myProfile) return;

  const { data: photos } = await supabase
    .from("photos").select("id").eq("profile_id", myProfile.id).order("uploaded_at", { ascending: false }).limit(1);
  if (!photos?.length) return;

  const { data: guesses } = await supabase.from("photo_guesses").select("*").eq("photo_id", photos[0].id);
  (guesses ?? []).forEach(g => {
    const chip = document.createElement("span");
    chip.className = "guess-chip";
    chip.innerHTML = `${g.confirmed ? "✅" : "🤔"} ${g.tag} `;
    const confirmBtn = document.createElement("button");
    confirmBtn.textContent = g.confirmed ? "unconfirm" : "confirm";
    confirmBtn.onclick = async () => {
      await supabase.from("photo_guesses").update({ confirmed: !g.confirmed }).eq("id", g.id);
      loadGuesses();
    };
    const removeBtn = document.createElement("button");
    removeBtn.textContent = "✕";
    removeBtn.onclick = async () => {
      await supabase.from("photo_guesses").delete().eq("id", g.id);
      loadGuesses();
    };
    chip.appendChild(confirmBtn);
    chip.appendChild(removeBtn);
    guessChips.appendChild(chip);
  });
}
loadGuesses();

document.getElementById("photoInput").onchange = async (e) => {
  const file = e.target.files[0];
  const statusEl = document.getElementById("photoStatus");
  if (!file) return;
  if (!myProfile) {
    statusEl.textContent = "Save your profile first, then add a photo.";
    return;
  }

  statusEl.textContent = "Uploading...";
  const path = `${myProfile.id}/${crypto.randomUUID()}.${file.name.split(".").pop()}`;
  const { error: uploadErr } = await supabase.storage.from("photos").upload(path, file);
  if (uploadErr) { statusEl.textContent = "Upload failed: " + uploadErr.message; return; }

  const { data: photoRow, error: insertErr } = await supabase
    .from("photos").insert({ profile_id: myProfile.id, storage_path: path }).select().single();
  if (insertErr) { statusEl.textContent = "Save failed: " + insertErr.message; return; }

  statusEl.textContent = "Uploaded. Generating guesses...";
  const { error: fnError } = await supabase.functions.invoke("analyze-photo", { body: { photoId: photoRow.id } });
  statusEl.textContent = fnError ? "Uploaded (guess generation unavailable right now)." : "Uploaded!";
  loadGuesses();
};
