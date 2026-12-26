import { supabase } from "./supabaseClient.js";
import { requireSession, renderNav, profileCardHTML, escapeHtml } from "./app.js";

const session = await requireSession();
if (!session) throw new Error("no session");
renderNav("match.html");

document.getElementById("findBtn").onclick = async () => {
  const resultEl = document.getElementById("result");
  resultEl.innerHTML = "<p class='hint'>Thinking...</p>";

  const { data, error } = await supabase.functions.invoke("compute-match", {
    body: { userId: session.user.id }
  });

  if (error) {
    resultEl.innerHTML = `<p class="error">Couldn't find a match right now. ${error.message ?? ""}</p>`;
    return;
  }

  if (!data || !data.match) {
    resultEl.innerHTML = `<p class="muted">${data?.reason ?? "No eligible matches yet — check back as more people join!"}</p>`;
    return;
  }

  const m = data.match;
  let photoUrl = null;
  if (m.photoPath) {
    const { data: signed } = await supabase.storage.from("photos").createSignedUrl(m.photoPath, 3600);
    photoUrl = signed?.signedUrl ?? null;
  }

  const footer = m.nominatorName
    ? `<p class="profile-card-footer">Recommended by <strong>${escapeHtml(m.nominatorName)}</strong> — reach out to them if you'd like an intro.</p>`
    : `<p class="profile-card-footer">They joined on their own — no mutual go-between on file, you'll have to find a way to connect!</p>`;

  resultEl.innerHTML = `
    ${profileCardHTML({ nickname: m.nickname, age: m.age, bio: m.bio, tags: m.tags ?? [], photoUrl, footer })}
    <div class="score-display">${m.score.toFixed(1)}<span>/10</span></div>
  `;
};
