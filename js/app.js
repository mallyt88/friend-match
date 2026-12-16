import { supabase } from "./supabaseClient.js";

export const TAG_PROMPTERS = {
  interest: [
    "Hiking/outdoors", "Travel", "Foodie", "Gaming", "Reading", "Fitness/gym",
    "Music", "Art/creative", "Movies & TV", "Sports", "Cooking",
    "Pets/animals", "Volunteering", "Board games", "Live music/concerts"
  ],
  value: [
    "Family-oriented", "Career-driven", "Spiritual/religious",
    "Environmentally conscious", "Adventurous", "Homebody",
    "Community-minded", "Financially cautious", "Spontaneous"
  ],
  lifestyle: [
    "Smoker", "Non-smoker", "Drinks socially", "Doesn't drink",
    "Wants kids", "Doesn't want kids", "Open either way (kids)",
    "Early bird", "Night owl", "Vegetarian/vegan", "No dietary restriction",
    "Introvert", "Extrovert"
  ]
};

const NAV_LINKS = [
  { href: "profile.html", label: "My profile" },
  { href: "nominate.html", label: "Recommend a friend" },
  { href: "match.html", label: "Who's my best match?" }
];

export function renderNav(activeHref) {
  const nav = document.querySelector("nav.site-nav");
  if (!nav) return;
  nav.innerHTML = NAV_LINKS.map(l =>
    `<a href="${l.href}" class="${l.href === activeHref ? "active" : ""}">${l.label}</a>`
  ).join("");
}

// Call at the top of every page except index.html. Redirects to the invite
// gate if there's no session yet, otherwise returns the current session.
export async function requireSession() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) {
    window.location.href = "index.html";
    return null;
  }
  return session;
}

export async function getMyDisplayName(userId) {
  const { data } = await supabase.from("members").select("display_name").eq("id", userId).single();
  return data?.display_name ?? "Someone";
}

export function tagChipPicker(container, category, preset = []) {
  const chosen = new Set(preset);
  const chipsEl = document.createElement("div");
  chipsEl.className = "chip-row";

  function draw() {
    chipsEl.innerHTML = "";
    TAG_PROMPTERS[category].forEach(tag => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (chosen.has(tag) ? " chip-selected" : "");
      btn.textContent = tag;
      btn.onclick = () => {
        chosen.has(tag) ? chosen.delete(tag) : chosen.add(tag);
        draw();
      };
      chipsEl.appendChild(btn);
    });
  }
  draw();
  container.appendChild(chipsEl);
  return {
    getSelected: () => Array.from(chosen),
    addCustom: (tag) => { chosen.add(tag); draw(); }
  };
}
