# Admin scripts

One-off scripts run locally by the site owner — never deployed with the static site,
never run from the browser. Requires a Firebase service account key (see each
script's header comment for how to get one).

## Firestore migration — step 1 (`migrate-location-content.js`)

Moves each location's rich content (Story, practical info, tips, video link) into
its own Firestore document under `locationContent/{id}`. `script.js` still ships
this same content today (nothing was removed from it yet) — it now *also* tries to
read `locationContent/{id}` after first rendering the local copy, and swaps in the
Firestore version if one exists. That's what unlocks:

- fixing or adding a location's content **without touching `script.js`** (edit the
  Firestore doc directly, or run this script again after updating
  `locationContent.seed.json`);
- the `locationSubmissions` review queue (see `add-location-submission.js` and
  `settings.html`'s "Location submissions" tab) writing approved content straight
  into `locationContent` once a submission is approved.

Actually shrinking `script.js` (removing these fields from the ~184 location
objects now that Firestore has a copy) is a separate, later, riskier step — not
done yet, kept deliberately for once the Firestore read path has been confirmed
reliable in production.

### Required Firestore rule (add manually in the Firebase console — this repo has
no way to deploy rules on its own):

```
match /locationContent/{locationId} {
  allow read: if true;
  allow write: if false; // written only via this script's Admin SDK credentials
}
```

### Running it

```
cd admin-scripts
npm install
# download a service account key (Firebase console > Project settings >
# Service accounts > Generate new private key) and save it here as
# serviceAccountKey.json — NEVER commit this file (see .gitignore)
node migrate-location-content.js
```

Safe to re-run: it writes with `{merge: true}`, so running it again after editing
`locationContent.seed.json` just refreshes those fields.

## Import en masse depuis un CSV (`import-csv-locations.js`)

Ajouté le 11/12/2026 ("ajoute tous les lieux de BTS ci joint qui n'existent pas déjà dans
mon site"). Prend un CSV de lieux (colonnes attendues : `Liste, Lieu, Catégorie, Ville,
Adresse, Note, Fermé définitivement`) et soumet chaque lieu qui n'est pas déjà connu à la
file `locationSubmissions` — exactement le même principe que `example-ai-submission.js`,
en attente de relecture sur `/admin.html`, rien n'est publié directement.

Utilise le SDK CLIENT (pas de compte de service nécessaire) : la règle Firestore sur
`locationSubmissions` autorise déjà l'écriture publique (`create: if true`).

Dédoublonnage en 3 passes :
1. Même adresse exacte DANS le CSV lui-même (deux lignes du CSV décrivant le même lieu
   physique, ex: citées dans deux listes différentes) — fusionnées en une seule soumission.
2. Nom déjà connu (`normalizedNameKey`, voir `duplicate-check.js`).
3. Adresse très proche (même ville + recouvrement fort des mots de l'adresse une fois les
   particules administratives/génériques filtrées) d'un lieu déjà connu — le géocodage
   (distance GPS, normalement la méthode la plus fiable) n'est pas utilisable depuis un
   environnement serveur sans navigateur (Nominatim bloque ce type de trafic), donc ce
   dédoublonnage par adresse en tient lieu, avec un seuil volontairement strict : en cas de
   doute, la ligne est quand même soumise plutôt que perdue silencieusement (un doublon se
   rejette sans dommage en relecture, un lieu jamais soumis ne serait lui jamais rattrapé).

**lat/lng** : passées via `--coords <fichier.json>` (format `{"Nom du lieu": {lat, lng,
note} | null}`) — PAS de géocodage automatique dans ce script (Nominatim bloque le trafic
serveur depuis un environnement sans navigateur). `bts-csv-import-coords.json` dans ce
dossier est le fichier déjà préparé pour le CSV du 11/12/2026 (connaissances géographiques
+ WebSearch pour confirmer les adresses, détail dans le champ `note` de chaque entrée) —
un lieu sans adresse exploitable y vaut `null` plutôt qu'une coordonnée inventée. Le bouton
"Geocode from address" ajouté dans `/admin.html` (à côté des champs Latitude/Longitude de
la modale de relecture) reste disponible pour corriger ou compléter en relecture.

### État au 11/12/2026 : import à relancer avec ce fichier de coordonnées

Un premier import (sans `--coords`, 66 lieux soumis) a été poussé AVANT que l'utilisatrice
ne précise ses attentes (coordonnées réelles + style narratif + "How to get there"
systématique). Le script a été corrigé en conséquence, et `bts-csv-import-coords.json` a
été préparé pour la relance — mais le RÉ-IMPORT CORRIGÉ lui-même a été bloqué par le
classifieur de sécurité du mode automatique (action jugée "destructive ou non désirée",
probablement parce qu'elle ajoute 66 nouveaux documents par-dessus les 66 déjà soumis).

**Deux actions restent à faire à la main :**
1. Lancer le ré-import corrigé :
   ```
   node import-csv-locations.js <chemin-du-csv> --coords bts-csv-import-coords.json
   ```
2. Sur `/admin.html`, **rejeter les 66 premières soumissions** (celles sans coordonnées,
   au texte plus mécanique) une fois les 66 corrigées approuvées à leur place — aucun
   script ne peut le faire : la règle Firestore sur `locationSubmissions` n'autorise la
   lecture/modification/suppression qu'à un compte admin connecté, jamais au SDK client
   public utilisé par ce script.

```
cd admin-scripts
npm install
node import-csv-locations.js <chemin.csv> --coords <fichier.json> --dry-run   # aperçu
node import-csv-locations.js <chemin.csv> --coords <fichier.json>             # écrit pour de vrai
```

Politique de contenu identique au reste du site (voir `example-ai-submission.js`) : jamais
d'adresse, de date ou de détail inventé — le texte généré pour chaque lieu vient
exclusivement des colonnes du CSV. Pour les lignes sans véritable source textuelle
exploitable, le contenu généré reste volontairement sobre (constat factuel du lieu +
mention du numéro d'épisode ou de la liste d'origine) plutôt que d'inventer un récit.

## Location submissions queue (`locationSubmissions` collection)

See the comment block above `window.submitLocationForReview` in `firebase-init.js`
for the full review-before-publish workflow: an AI agent (or anyone else) proposes
a location by writing a `locationSubmissions` doc. `example-ai-submission.js` is
the actual running agent: it calls Gemini (`@google/generative-ai`) to propose 20
new BTS locations per run, filters out anything too close to a known location (see
"Anti-duplicate check" below), and writes the rest to `locationSubmissions` using
the Admin SDK (a service account key, same as `migrate-location-content.js` —
because this script also *reads* Firestore before it can decide what's new, and
`locationContent`/`newLocations` reads are otherwise either restricted or would
need a second, client-SDK connection). Writing a `locationSubmissions` doc is
public by rule (`create: if true`) if you'd rather build a lighter agent with just
the client SDK — only reading/approving submissions requires being an admin.

Review pending submissions and approve or reject them at `/admin.html` (requires
being signed in AND having an `admins/{your-uid}` document — see the rule comment
in `firebase-init.js` for how to add yourself as one, from the Firebase console).

### Agenda events queue (`liveEventSubmissions` collection)

Since 15/09/2026, the same script also runs `runLiveEventAgent()` after
`runAgent()` finishes: it asks Gemini for real, verifiable upcoming BTS
group/member public events (tour dates, festivals, award shows, fan meetings)
not already known, and writes each one to `liveEventSubmissions` (status
`pending`) — the exact same queue the manual "Agenda" form in admin.html
writes to (see `wireLiveEventForm()`). Nothing reaches the public `liveEvents`
collection (and therefore the site's Agenda panel) without being approved by
hand on admin.html, same as location submissions. This was added because the
original agent only ever proposed locations — real upcoming events (like the
2026 iHeartRadio Music Festival) had no agent watching for them at all and
depended entirely on someone noticing and typing them in manually.

### Running it automatically (GitHub Actions)

`.github/workflows/ai-agent.yml` runs `example-ai-submission.js` on a schedule
(4 times a day by default, every 6 hours — edit the `cron` line to change that)
using GitHub's own servers, so it works even when your Mac is off. At 20
location proposals per run × 4 runs/day, expect up to ~80 raw location
proposals a day before anti-duplicate filtering — comfortably enough to build
and maintain a 50-100 item backlog on `/admin.html`. Each run also checks for
new Agenda events (see above). You can also trigger it by hand any time from
the repo's **Actions** tab → "Agent IA — propositions de lieux BTS + Agenda" →
**Run workflow**.

One-time setup — the script needs the same two secrets it needs locally
(`GEMINI_API_KEY` and your service account), but neither can be committed to the
repo, so they're stored as encrypted GitHub secrets instead:

1. Repo → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**.
2. Add `GEMINI_API_KEY`: paste your Google AI Studio key (same value as in your local `.env`).
3. Add `FIREBASE_SERVICE_ACCOUNT`: paste the **entire contents** of your
   `serviceAccountKey.json` file (open it in a text editor, copy everything, paste
   it as the secret's value — it's JSON, GitHub stores the whole blob as one secret).
4. Push (or merge) the workflow file — it starts running on its schedule immediately,
   no further action needed.

`example-ai-submission.js` picks up `FIREBASE_SERVICE_ACCOUNT` automatically
whenever `serviceAccountKey.json` isn't present on disk (see `loadServiceAccount()`
near the top of the file), so the exact same script file runs locally and in CI.

Check results under the **Actions** tab → click a run → see its logs (same
`console.log` output you'd see running it locally). Anything the agent adds still
needs your manual approval at `/admin.html` — this only automates the "search
and propose" step, never publishing.

Approving a submission:
- always writes its content into `locationContent/{id}` (read by every visitor via
  `window.fetchLocationContent`, step 1 of the Firestore migration above);
- for a brand-new location (no `matchedLocId` on the submission) also writes its
  light map fields into `newLocations/{id}`, which `map.html` merges into
  `celebLocations` at load time — so a new location goes live for visitors right
  after approval, without ever editing `script.js`.
- for a correction to an existing location (`matchedLocId` set to that location's
  numeric id), only `locationContent` is touched — the existing map pin, name,
  category etc. (still defined in `script.js`) are unaffected.

## "Recreate the Photo" with Mei (`generate-mei-recreation.js`)

Automates the admin's manual workflow (previously done by hand via ChatGPT): take a real
photo of a BTS location + a fixed reference image of the admin's custom avatar "Mei", and
generate a recreation where Mei replaces every BTS member visible in the photo, for the
"Recreate the Photo" section on that location's page.

```
cd admin-scripts
npm install
# place Mei's reference screenshot here (never committed, see .gitignore):
#   admin-scripts/mei-reference.jpg
node generate-mei-recreation.js <locationId> <path-to-bts-location-photo>
```

Rules (as specified by the admin, applied via the prompt — the model detects the member
count itself, no manual flag needed):
- **One member visible** → Mei replaces them, in the EXACT same pose, wearing HER OWN
  original outfit (from the reference image).
- **Multiple members visible** → Mei appears once per member (same respective poses): one
  occurrence in her original outfit, the others in alternative outfits within the same art
  direction (pastel colors, feminine cuts, adapted to the photo's visible season/context).

Writes the result into `locationContent/{locationId}.recreatedPhoto` — the exact same field
and format (base64 data URL) that `admin.html`'s manual "Recreate the Photo" upload already
writes to (see `adminUpdateLocationContent()`). No new infrastructure: the existing
base64-extraction step already in `export-locations.js` turns it into a real static
`images/admin-upload-*-recreated.*` file on the next catalog export, exactly like a manual
upload would. A local `mei-preview-<locationId>.<ext>` copy is also saved next to the script
for a quick visual check before that next export runs.

Uses the same service-account/`GEMINI_API_KEY` setup as `example-ai-submission.js` above —
no new secrets or dependencies needed if that script is already configured. The image-capable
model id in the script (`gemini-3.6-flash-image`) may need adjusting to whatever
image-generation model is actually available on your Google AI Studio account when you run
this — model ids change over time.

## Audit the pending queue for duplicates (`check-submission-duplicates.js`)

One-off audit of everything currently sitting in `locationSubmissions` (status `pending`) —
useful after a long pause of the AI agent, or a big manual batch import — against every
already-published location, using the exact same distance/name check the agent uses before
proposing (see "Anti-duplicate check" below). Only checks brand-new-location proposals (no
`matchedLocId`); a submission with `matchedLocId` is a deliberate correction to an existing
location, never a duplicate.

```
cd admin-scripts
npm install
node check-submission-duplicates.js            # report only, changes nothing
node check-submission-duplicates.js --reject    # also rejects every duplicate found
```

Same service-account setup as the other scripts here (`serviceAccountKey.json` or
`FIREBASE_SERVICE_ACCOUNT`).

## Anti-duplicate check (`duplicate-check.js`)

Checking whether an AI-proposed location already exists **by name** is unreliable:
the same model can phrase, translate or romanize a name differently between runs
("Cafe Camptong" vs "카페 캠프통" vs a slightly different spelling). A physical
location never moves, so comparing **coordinates** is the reliable check.

This is trickier than it sounds because the site's two location sources aren't
symmetric:
- the 184 "historical" locations live **only** in `script.js`'s `celebLocations`
  array — `locationContent/{id}` in Firestore has the rich text but never lat/lng
  or the name;
- locations approved since (via `admin.html`) live in Firestore's `newLocations`
  collection, which **does** have lat/lng (public read, see `firebase-init.js`).

`duplicate-check.js` combines both into one list. Two ways to fetch the "approved"
half depending on which Firebase SDK your script already uses:

```js
// Client SDK (no service account) — one call does everything:
const { loadAllExistingLocations, findNearbyDuplicate } = require('./duplicate-check');
const existing = await loadAllExistingLocations(pathToScriptJs, firebaseConfig);

// Admin SDK (you already have a `db` from a service account, e.g. an agent that
// also writes to Firestore) — reuse it instead of opening a second connection:
const { combineExistingLocations, locationsFromSnapshot, findNearbyDuplicate } = require('./duplicate-check');
const snapshot = await db.collection('newLocations').get();
const existing = combineExistingLocations(pathToScriptJs, locationsFromSnapshot(snapshot));

// Either way:
const dup = findNearbyDuplicate(candidateLat, candidateLng, existing); // 50m default threshold
if (dup) {
    console.log(`Skip — already known: "${dup.location.name}" (${dup.distanceMeters}m away)`);
}
```

Run `node duplicate-check.js` directly for a self-test (uses the client-SDK path).
`example-ai-submission.js` uses the Admin SDK path above before submitting each
of the AI's 5 proposals — check for a nearby duplicate right after the AI
proposes coordinates, and skip that one proposal (don't even bother formatting
it further) when one is found. Comparing **names** doesn't work here, and it's
not just an LLM-phrasing problem: `locationContent` (the collection an earlier
version of this script read for its duplicate list) never stores a location's
name at all, only its rich text — so a name-based filter built on it silently
matches nothing, ever.

## Tour nights — surprise songs & iconic moments (`tourNightSubmissions`/`tourNightOverrides`)

Added 05/10/2026 ("chaque fin de concert, qu'un agent IA ajoute automatiquement les
informations... chansons surprises et iconic moment"). Three pieces, same
review-before-publish principle as everything else in this file:

1. **`tour-night-agent.js`** — runs once a day (`.github/workflows/tour-night-agent.yml`).
   Reads `tour-schedule.json` (a small, hand-maintained copy of just the BTS "Arirang"
   tour's stop ids/cities/dates — rare to change, unlike the actual content, so it's kept
   separate from `script.js`'s much bigger `ARIRANG_TOUR`, which this Node script never
   parses). For every show date that's already passed and has no existing submission or
   published override yet, it asks Gemini for that specific concert's surprise songs and
   iconic moments (strict "never invent, leave empty if unsure" policy, same as
   `example-ai-submission.js`), and writes a `tourNightSubmissions` doc (`status: pending`).
   If it added anything, it also sends a push notification **to the admin only** (looked up
   via the `admins` collection → `pushTokens`), so you know to go check `/admin.html`'s new
   "Tour nights" tab.
   - **"Refresh now" button** (added 05/12/2026, in that same tab): can't trigger a GitHub
     workflow directly from the browser (no safe way to hold a GitHub token client-side), so
     clicking it just sets a flag in `siteConfig/tourNightAgentTrigger`
     (`window.requestTourNightAgentRefresh()`). A second cron in the workflow
     (`*/15 * * * *`) checks that flag every ~15 minutes (`shouldRunNow()` in the script) and
     runs the full backlog check the moment it sees a pending request — so "now" really means
     "within about 15 minutes," not instantly. The tab also shows "Agent last checked: ..."
     (`lastRunAtMs`, updated on every poll, hit or miss) so you can tell the poller is alive
     even when there's nothing to report.
2. **Review on `/admin.html`** ("Tour nights" tab) — edit the proposed surprise songs/
   highlights text if needed, then Approve (writes `tourNightOverrides/{tourId}_{stopId}_
   {date}`, `pushSent: false`) or Reject. `tourNightOverrides` is public-read, merged by
   `tour-mode.js` into the in-memory `ARIRANG_TOUR` at runtime (see
   `ensureTourNightOverridesApplied()`) — no `script.js` republish needed, same principle as
   `liveEvents`/`newLocations`.
3. **`send-tour-push.js`** — runs every ~15 minutes (`.github/workflows/send-tour-push.yml`),
   polling `tourNightOverrides` for anything with `pushSent: false` and broadcasting a push
   notification to every subscribed device the moment it finds one. No Cloud Function here
   (this site has no way to deploy one) — polling is the free alternative, at the cost of a
   few minutes' delay between approval and the notification actually going out.

### One-time setup: push notifications (VAPID key)

Both scripts above send through Firebase Cloud Messaging, which needs a Web Push key pair
that only exists once generated in the Firebase console — **this repo cannot generate or
deploy it for you**:

1. Firebase console → **Project settings** → **Cloud Messaging** tab → **Web configuration**
   → **Generate key pair** (skip if one already exists).
2. Copy the public key shown there.
3. Paste it as the value of `VAPID_PUBLIC_KEY` near the top of `firebase-init.js` (currently
   an empty string — see the comment right above it). Until this is filled in, the push
   toggle in Settings silently does nothing (no error, just no subscription), and both
   scripts above simply find zero subscribed devices to notify.

Someone also needs to actually turn the "Push notifications" toggle on in Settings (while
signed in as the admin account) at least once per device/browser for `tour-night-agent.js`'s
admin-only ping to have anywhere to go.

**A note on API keys**: if your AI agent script calls an external API (Gemini,
etc.), never hardcode that key in a file you intend to commit. Put it in a local
`.env` file (already covered by this folder's `.gitignore`) and read it with
`process.env.YOUR_KEY_NAME` (add `require('dotenv').config()` at the top, or pass
it via `GEMINI_API_KEY=... node your-script.js`) — the same way `serviceAccountKey.json`
is kept out of git.

### Optional: grounding `tour-night-agent.js` with real setlist.fm data

Added 05/12/2026 ("mets en place setlist.fm"). Before asking Gemini, the script now tries
`fetchVerifiedSetlist()` first — a free, no-cost lookup against
[setlist.fm](https://www.setlist.fm/), the same community-maintained source already used to
hand-correct `ARIRANG_TOUR` entries in `script.js` (see the "confirmées par recherche web :
NME/Setlist.fm" comments there). Giving Gemini the real setlist for that exact night, instead
of asking it to recall everything from training data alone, is what actually fixes the
near-constant "rien de fiable trouvé" seen throughout late November/early December 2026 — not
just the rate-limit fix from the previous entry in this file.

This is entirely optional: without the key below, `tour-night-agent.js` keeps working exactly
as before (Gemini only, no real setlist as input).

1. Create a free account at [setlist.fm](https://www.setlist.fm/), then request an API key at
   <https://api.setlist.fm/docs/1.0/index.html> ("Get an API key") — non-commercial use,
   usually approved within a few hours.
2. Add it as a GitHub secret the same way as the others: repo → **Settings** → **Secrets and
   variables** → **Actions** → **New repository secret** → name it `SETLISTFM_API_KEY`.
3. Nothing else to do — the next run (scheduled or manually triggered from the **Actions**
   tab) picks it up automatically. Its logs log a `📋 Setlist vérifié trouvé...` line whenever
   a match was used, so you can tell at a glance whether it's kicking in for a given night.

If setlist.fm has no setlist yet for a given date (common for a very recent show — the
community hasn't entered it yet) or the city name in its response doesn't match
`tour-schedule.json`'s, the script silently falls back to the Gemini-only prompt for that
night — never an error, never a wrong night's setlist used.

## Community "Notify me" email (`send-community-open-email.js`)

Added 03/11/2026 ("active les notifications email quand quelqu'un notify me"). Community
is behind a "Coming soon" screen for lot 1 of the site (see `window.COMMUNITY_ENABLED` in
`script.js`); anyone who taps "Notify me" there gets `users/{uid}.notifyCommunity = true`
in Firestore (`window.setCommunityNotifyPreference()` in `firebase-init.js`). This script
emails everyone who opted in, in one bilingual (EN/FR) message, once you actually open
Community.

- **Not automated.** Unlike `send-tour-push.js`, this does not run on a schedule — you run
  it yourself, once, the day you flip `COMMUNITY_ENABLED` to `true`. Either locally
  (`node send-community-open-email.js`) or via **Actions → "Email — ouverture de
  Community" → Run workflow**, where you must type `SEND` in the confirmation field or
  the run aborts — a safeguard against an accidental click sending it to everyone.
- **Idempotent**: each account notified gets `users/{uid}.communityOpenEmailSent = true`,
  so re-running the script (e.g. after new people opt in later) never double-emails anyone
  already notified.
- **Provider**: [Resend](https://resend.com) (free tier) — no backend here to send email
  directly. Requires a `RESEND_API_KEY` repository secret.
- **No custom domain yet** (confirmed 03/11/2026): without a verified sending domain in
  Resend, the default sender (`onboarding@resend.dev`) can only deliver to the Resend
  account's own email address, not to real subscribers. Once a domain is verified
  (Resend dashboard → Domains → Add Domain, then its DNS records), add a
  `RESEND_FROM_EMAIL` secret (e.g. `"Screen To Street <notifications@yourdomain.com>"`) —
  the script picks it up automatically, no code change needed.
- The email's "Open Community" link points at `https://screentostreet.app` (the site's
  custom domain, live since 28/11/2026 — see `SITE_URL` near the top of the script).

### Setup

```
cd admin-scripts
npm install
node send-community-open-email.js
```

Needs the same `FIREBASE_SERVICE_ACCOUNT` as the other scripts (local
`serviceAccountKey.json`, or that env var), plus `RESEND_API_KEY` (from the Resend
dashboard → API Keys — never paste this key into a chat or commit it; add it as a
repository secret under **Settings → Secrets and variables → Actions**, same place as
`FIREBASE_SERVICE_ACCOUNT`).

## Health check — broken photos & links (`check-broken-links.js`)

Added 19/12/2026 ("je veux que tu m'aides à vérifier si des photos ont sauté ou si des
liens ne fonctionnent plus. Crée un onglet dans la page admin qui liste ce qui ne
fonctionne plus."). Same review-queue principle as everything else in this file, but
nothing here needs approving — it only reports, you fix the location by hand and dismiss
the row.

1. **`check-broken-links.js`** — runs once a day (`.github/workflows/check-broken-links.yml`).
   Reads `../locations-data.js` (the same file the site itself ships — a result here
   reflects what a visitor would actually see) and checks, for every one of the ~405
   locations:
   - **Photos**: `img`, `recreatedPhoto`, `storyImage`, each entry of `recreatedPhotos[]`. A
     value starting with `images/` is a local file in this repo — checked by simple
     existence on disk (instant, no network request). An `http(s)://` value (e.g. a YouTube
     thumbnail) is checked like any other link below.
   - **Links**: `episodeLink`, `officialLink`, `naverLink`, and every social link
     (`instagramUrl(s)`, `facebookUrl(s)`, `tiktokUrl(s)`, `tweetUrl(s)`, `pinterestUrl(s)`,
     `youtubeUrls`) — a real HTTP request (`HEAD`, falling back to `GET` if the server
     refuses `HEAD`).
   - Instagram/Facebook/TikTok/Twitter-X/Pinterest routinely block automated requests
     (401/403/429) even when the link is perfectly valid — those are reported separately as
     "could not verify automatically" rather than mixed in with genuine breakage
     (404/410/network error), which stays reliable regardless of host.
   - Writes one `brokenLinksReport` doc per broken/unverifiable item found, replacing the
     entire previous report each run (whatever got fixed between two runs simply drops off
     the list on its own). Sends a push notification to the admin only when something broken
     was found, same mechanism as `tour-night-agent.js`.
   - **"Refresh now" button** (same "Firestore flag + 15-minute poll" principle as "Tour
     nights" above, see `window.requestBrokenLinksRefresh()`/`shouldRunNow()`) — a 30-minute
     cooldown (not Gemini-quota-sized, just enough to avoid re-running while a scan is still
     in flight) prevents re-queuing a scan that's already running.
2. **Review on `/admin.html`** ("Health check" tab) — each row shows the location, which
   field, the broken URL, and why it's flagged; fix it from the "Existing locations" tab,
   then click "Dismiss" here. If it wasn't actually fixed, the next scan reports it again.

### Required Firestore rule (add manually in the Firebase console — this repo has no way
to deploy rules on its own):

```
match /brokenLinksReport/{itemId} {
  allow read, write: if request.auth != null
    && exists(/databases/$(database)/documents/admins/$(request.auth.uid));
}
```

(`siteConfig/brokenLinksCheckerTrigger` and `siteConfig/brokenLinksCheckerStatus` need no
new rule — already covered by the generic `match /siteConfig/{configId}` rule.)

### Running it

```
cd admin-scripts
npm install
node check-broken-links.js
```

Only needs `FIREBASE_SERVICE_ACCOUNT` (local `serviceAccountKey.json`, or that env var) —
no other API key, no quota to manage. Safe to re-run any time: the report is always fully
regenerated from the current state of `locations-data.js`.
