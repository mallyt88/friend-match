import { supabase } from "./supabaseClient.js";
import { requireSession, renderNav } from "./app.js";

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
  let photoTag = `<img src="" alt="" />`;
  if (m.photoPath) {
    const { data: signed } = await supabase.storage.from("photos").createSignedUrl(m.photoPath, 3600);
    if (signed?.signedUrl) photoTag = `<img src="${signed.signedUrl}" alt="${m.nickname}" />`;
  }

  resultEl.innerHTML = `
    <div class="match-card">
      ${photoTag}
      <div>
        <div style="font-weight:700; font-size:1.1rem;">${m.nickname}</div>
        <div class="muted">${m.ageRange ?? ""}</div>
      </div>
    </div>
    <div class="score-display">${m.score.toFixed(1)}<span style="font-size:1.2rem; color:#7a6f78;">/10</span></div>
    ${m.nominatorName
      ? `<p class="hint">Recommended by <strong>${m.nominatorName}</strong> — reach out to them if you'd like an intro.</p>`
      : `<p class="hint">They joined on their own — no mutual go-between on file, you'll have to find a way to connect!</p>`}
  `;
};
