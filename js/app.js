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
};

// Lifestyle is grouped (unlike interests/values) because the vocabulary covers a lot
// of ground -- used both for "about you" self-description and, separately, for
// "match must-haves" (see groupedTagChipPicker). Some broader topics (commitment
// timeline, communication style) are translated into concrete selectable options
// here since matching works by exact tag overlap, not an open scale.
export const LIFESTYLE_GROUPS = {
  "Relationship intentions": [
    "Wants marriage", "Not looking for marriage", "Looking for something serious",
    "Open to casual dating", "Monogamous", "Open to non-monogamy",
    "Ready to settle down", "Taking it slow"
  ],
  "Family & children": [
    "Wants kids", "Doesn't want kids", "Open either way (kids)",
    "Already has kids", "Comfortable dating someone with kids"
  ],
  "Smoking, drinking & substances": [
    "Smoker", "Non-smoker", "Vapes", "Doesn't vape",
    "Drinks socially", "Doesn't drink", "Drug-free", "Occasional recreational drug use"
  ],
  "Daily rhythm & fitness": [
    "Early bird", "Night owl", "Fitness-focused", "Not into fitness",
    "Very social / big nights out", "Prefers quiet nights in"
  ],
  "Religion & beliefs": [
    "Religious", "Not religious", "Spiritual but not religious",
    "Faith is central to my life", "Faith is personal, not central",
    "Open to any partner's beliefs", "Prefers a partner who shares my faith",
    "Open to a partner converting", "Not open to conversion"
  ],
  "Personality & communication": [
    "Introvert", "Ambivert", "Extrovert",
    "Direct communicator", "Gentle communicator",
    "Very affectionate", "Reserved with affection",
    "Talks it out right away", "Needs space to cool off"
  ],
  "Food & diet": ["Vegetarian/vegan", "Halal", "No dietary restriction"],
  "Pets & animals": ["Has pets", "No pets", "Loves pets", "Not a pet person", "Allergic to pets"],
  "Career & work lifestyle": [
    "Career-focused", "Work-life balance focused",
    "Financially cautious", "Financially spontaneous",
    "Works long hours", "Standard 9-to-5",
    "Travels often for work", "Rarely travels for work"
  ]
};

TAG_PROMPTERS.lifestyle = Object.values(LIFESTYLE_GROUPS).flat();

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

export function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}

// Shared profile-card markup used on My profile, the best-match result, and the
// recommended-friends grid, so all three look and behave the same way.
export function profileCardHTML({ nickname, age, bio, tags = [], photoUrl, compact = false, footer = "" }) {
  const photo = photoUrl
    ? `<img class="profile-card-photo" src="${photoUrl}" alt="${escapeHtml(nickname)}" />`
    : `<div class="profile-card-photo profile-card-photo-empty">no photo</div>`;

  const shownTags = compact ? tags.slice(0, 3) : tags;
  const tagList = shownTags.length
    ? `<div class="profile-card-tags">${shownTags.map(t => `<span class="profile-card-tag">${escapeHtml(t)}</span>`).join("")}</div>`
    : "";

  return `
    <div class="profile-card${compact ? " compact" : ""}">
      <div class="profile-card-media">${photo}</div>
      <div class="profile-card-body">
        <div class="profile-card-name">${escapeHtml(nickname)}${age ? `, ${age}` : ""}</div>
        ${!compact && bio ? `<p class="profile-card-bio">${escapeHtml(bio)}</p>` : ""}
        ${tagList}
        ${footer}
      </div>
    </div>
  `;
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

// Same interface as tagChipPicker, but for a vocabulary split into labeled
// sub-groups (currently just lifestyle) so a long list stays scannable instead
// of one unbroken wall of chips.
export function groupedTagChipPicker(container, groups, preset = []) {
  const chosen = new Set(preset);

  function draw() {
    container.innerHTML = "";
    Object.entries(groups).forEach(([groupLabel, tags]) => {
      const heading = document.createElement("div");
      heading.className = "chip-group-label";
      heading.textContent = groupLabel;
      container.appendChild(heading);

      const row = document.createElement("div");
      row.className = "chip-row";
      tags.forEach(tag => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chip" + (chosen.has(tag) ? " chip-selected" : "");
        btn.textContent = tag;
        btn.onclick = () => {
          chosen.has(tag) ? chosen.delete(tag) : chosen.add(tag);
          draw();
        };
        row.appendChild(btn);
      });
      container.appendChild(row);
    });
  }
  draw();
  return {
    getSelected: () => Array.from(chosen),
    addCustom: (tag) => { chosen.add(tag); draw(); }
  };
}
