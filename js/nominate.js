import { supabase } from "./supabaseClient.js";
import { requireSession, renderNav, tagChipPicker, groupedTagChipPicker, LIFESTYLE_GROUPS, profileCardHTML, escapeHtml } from "./app.js";

const session = await requireSession();
if (!session) throw new Error("no session");
renderNav("nominate.html");

const interestPicker = tagChipPicker(document.getElementById("interestChips"), "interest");
const valuePicker = tagChipPicker(document.getElementById("valueChips"), "value");
const lifestylePicker = groupedTagChipPicker(document.getElementById("lifestyleChips"), LIFESTYLE_GROUPS);

document.getElementById("submitBtn").onclick = async () => {
  const submitError = document.getElementById("submitError");
  submitError.textContent = "";

  const nickname = document.getElementById("nickname").value.trim();
  const age = parseInt(document.getElementById("age").value, 10);
  const gender = document.getElementById("gender").value;
  const genderPreference = document.getElementById("genderPreference").value;
  const bio = document.getElementById("bio").value.trim();

  if (!nickname || !age) {
    submitError.textContent = "Nickname and age are required.";
    return;
  }

  const { data: draft, error } = await supabase.from("profiles").insert({
    nickname, age, gender, gender_preference: genderPreference, bio,
    status: "active",
    created_by: session.user.id
  }).select().single();

  if (error) { submitError.textContent = error.message; return; }

  const rows = [
    ...interestPicker.getSelected().map(tag => ({ profile_id: draft.id, category: "interest", tag })),
    ...valuePicker.getSelected().map(tag => ({ profile_id: draft.id, category: "value", tag })),
    ...lifestylePicker.getSelected().map(tag => ({ profile_id: draft.id, category: "lifestyle", tag }))
  ];
  if (rows.length) await supabase.from("profile_tags").insert(rows);

  const photoFile = document.getElementById("photoInput").files[0];
  if (photoFile) {
    const path = `${draft.id}/${crypto.randomUUID()}.${photoFile.name.split(".").pop()}`;
    const { error: uploadErr } = await supabase.storage.from("photos").upload(path, photoFile);
    if (!uploadErr) {
      const { data: photoRow } = await supabase.from("photos").insert({ profile_id: draft.id, storage_path: path }).select().single();
      if (photoRow) await supabase.functions.invoke("analyze-photo", { body: { photoId: photoRow.id } });
    }
  }

  const link = `${window.location.origin}${window.location.pathname.replace("nominate.html", "approve.html")}?code=${draft.approve_code}`;
  document.getElementById("approvalLink").value = link;
  document.getElementById("linkCard").style.display = "block";

  loadMyNominations();
};

async function loadMyNominations() {
  const container = document.getElementById("myNominations");
  const { data } = await supabase
    .from("profiles")
    .select("id, nickname, age, bio, owner_id, approve_code")
    .eq("created_by", session.user.id)
    .order("created_at", { ascending: false });

  if (!data?.length) {
    container.innerHTML = `<p class="muted">You haven't recommended anyone yet.</p>`;
    return;
  }

  const cards = await Promise.all(data.map(async p => {
    const { data: tags } = await supabase.from("profile_tags").select("tag")
      .eq("profile_id", p.id).in("category", ["interest", "value", "lifestyle"]);
    const { data: photos } = await supabase.from("photos").select("storage_path")
      .eq("profile_id", p.id).order("uploaded_at", { ascending: false }).limit(1);

    let photoUrl = null;
    if (photos?.length) {
      const { data: signed } = await supabase.storage.from("photos").createSignedUrl(photos[0].storage_path, 3600);
      photoUrl = signed?.signedUrl ?? null;
    }

    const link = `${window.location.origin}${window.location.pathname.replace("nominate.html", "approve.html")}?code=${p.approve_code}`;
    const footer = p.owner_id
      ? `<p class="profile-card-footer">They've personalized their own entry</p>`
      : `<p class="profile-card-footer">Not personalized yet</p><input type="text" readonly value="${escapeHtml(link)}" onclick="this.select()" style="margin-top:4px; font-size:0.72rem;" />`;

    return profileCardHTML({
      nickname: p.nickname, age: p.age, bio: p.bio,
      tags: (tags ?? []).map(t => t.tag), photoUrl, compact: true, footer
    });
  }));

  container.innerHTML = cards.join("");
}
loadMyNominations();
