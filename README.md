# Friend Match

A small, just-for-fun matchmaking pool for a closed friend group. People fill in their
own preferences, or a friend fills one in on their behalf — nominated profiles go live
immediately (only nominate people who've already said it's okay), and the nominated
person can optionally personalize or take over editing their own entry later via a link.
Ask "who's my best match?" to get a score out of 10 (no breakdown shown) and, if someone
nominated the match, that friend's name as a go-between.

This is a hobby project for a trusted group, not a public product — it deliberately
favors low friction (no passwords, a single shared invite code) over hardened security.
Don't point this at strangers on the internet.

## What's here

- Plain static HTML/CSS/JS frontend (no build step) — deployable straight to GitHub Pages.
- A [Supabase](https://supabase.com) backend (Postgres + Auth + Storage + Edge Functions)
  for everything that needs real data or a server-side API key.
- Photos auto-delete after 90 days, along with every AI-generated guess made from them.

## One-time setup

### 1. Create the Supabase project
1. Go to [supabase.com](https://supabase.com), sign up (free tier is enough), and create a new project.
2. In **Project Settings → API**, copy the **Project URL** and the **anon public key**.
3. Paste them into [`js/config.js`](js/config.js) in this repo.

### 2. Run the schema
1. In the Supabase dashboard, open **SQL Editor → New query**.
2. Paste in the entire contents of [`supabase/schema.sql`](supabase/schema.sql) and run it.
3. This creates all tables, Row Level Security policies, the private `photos` storage
   bucket, and seeds one invite code: `FRIENDCIRCLE2026`. **Change this** (edit the
   `insert into invites` line, or just update the row afterward) before sharing the link
   with friends.

### 3. Get a fresh Anthropic API key
The photo-guess feature and the LLM nuance-scoring pass both call Claude. Get a current
key from [console.anthropic.com](https://console.anthropic.com) (your existing one may
have already expired).

### 4. Deploy the Edge Functions
Install the [Supabase CLI](https://supabase.com/docs/guides/cli), then from this folder:

```powershell
supabase login
supabase link --project-ref YOUR-PROJECT-REF
supabase secrets set ANTHROPIC_API_KEY=sk-ant-your-real-key
supabase functions deploy compute-match
supabase functions deploy analyze-photo
supabase functions deploy purge-expired
```

### 5. Schedule the daily purge
In the SQL Editor, run (replace the URL/key with your project's values — the
`service_role` key is in Project Settings → API, keep it secret, never put it in the
frontend):

```sql
select cron.schedule(
  'purge-expired-daily',
  '0 3 * * *', -- 3am UTC daily
  $$
  select net.http_post(
    url := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/purge-expired',
    headers := jsonb_build_object('Authorization', 'Bearer YOUR-SERVICE-ROLE-KEY')
  );
  $$
);
```
(This needs the `pg_cron` and `pg_net` extensions enabled — **Database → Extensions**
in the dashboard.)

### 6. Publish to GitHub Pages
```powershell
git add .
git commit -m "Initial commit"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/friend-match.git
git push -u origin main
```
Then in the GitHub repo: **Settings → Pages → Source: Deploy from branch → main / (root)**.

## Trying it out

1. Open the Pages URL, enter your name and the invite code.
2. Fill in **My profile** (or go to **Recommend a friend** to add one for someone else —
   they go live immediately, so only nominate people who've already agreed to it).
3. Optional: copy the personalize link a nomination gives you and send it to them so they
   can edit their own entry — not required for them to appear or be matched.
4. Upload a photo from **My profile** to see the AI's tentative guess-tags; confirm or
   remove each one (only confirmed tags count toward matching).
5. Fill in **Your match must-haves** (separate from the "about you" tags above) — an
   age range and any lifestyle traits a match absolutely must have.
6. Click **Who's my best match?** to get a score.

## How matching works

- **Dealbreakers vs. self-description.** "Lifestyle" tags describe *you*. "Must-haves"
  are a completely separate question — requirements for a match, checked against the
  *other* person's lifestyle tags. A must-have violation (either direction) removes
  that pair from consideration entirely; it never just lowers a score.
- **The score itself** (computed server-side in `supabase/functions/compute-match`,
  never sent to the browser as a breakdown): tag overlap across interests (40%),
  values (35%), and lifestyle (25%), with an age-gap penalty, blended 60/40 with an
  LLM "vibe" pass run only on the top 3 rule-based candidates.
- **Nominator diversity.** Everyone active is in one shared pool regardless of how
  they joined. But if two candidates were added by the same nominator (including
  someone you nominated yourself), that pair's score is heavily suppressed — not
  blocked outright, just made very unlikely to surface as a top match.

## Known limitations (acceptable for a trusted friend-group hobby project, worth knowing)

- The invite code is shared and not single-use — anyone who has it can join.
- Row Level Security is deliberately permissive: any logged-in member can read any
  profile's data, including an unclaimed profile's `approve_code`. The friction-saving
  trade-off here is real — don't use this for anything beyond a small trusted group.
- Nominated profiles go live immediately with no required confirmation step — this
  only makes sense because it's a closed group where consent happens socially before
  someone's added, not because the app verifies it.
- There's no email/SMS delivery — personalize links must be copied and sent manually.
- AI photo guesses and the LLM nuance score are inherently approximate; treat them as
  playful, not authoritative.
