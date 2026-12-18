// ==========================================
// Agent IA (Gemini) — propose les chansons surprises & "iconic moments" d'un soir de
// concert BTS "Arirang" déjà passé, pour relecture dans l'onglet "Tour nights" de
// admin.html.
// ==========================================
// Demande du 05/10/2026 : "chaque fin de concert, qu'un agent IA ajoute automatiquement
// les informations que je viens de t'envoyer : Les chansons surprises et les iconic
// moment du concert... Ajoute ces infos en mode admin, je veux pouvoir vérifier avant de
// les publier."
//
//   npm install firebase-admin @google/generative-ai dotenv
//   node tour-night-agent.js
//
// Automatisation : voir .github/workflows/tour-night-agent.yml (cron quotidien — "fin de
// concert" est approximée ici par "la date du concert est déjà passée", voir la note sur
// isPast() plus bas).
//
// Source de vérité des dates : admin-scripts/tour-schedule.json (PAS script.js — ce
// script tourne en Node, jamais dans un navigateur, et ARIRANG_TOUR vit dans un fichier
// écrit pour le navigateur avec plein de code DOM autour ; tour-schedule.json est une
// copie DÉLIBÉRÉE, légère, des seules infos nécessaires ici (ville/pays/dates), à tenir à
// jour à la main si de nouvelles dates de tournée sont ajoutées côté script.js — rare,
// contrairement au contenu qui change tout le temps).
//
// Politique du site (rappel, IMPORTANT, identique à example-ai-submission.js) : ne jamais
// inventer une information. Si l'IA ne peut pas sourcer une chanson surprise ou un
// moment marquant avec certitude, elle doit renvoyer des tableaux vides plutôt qu'une
// réponse plausible mais non vérifiée — c'est à l'admin de voir "rien de fiable trouvé"
// et de laisser la fiche de côté, jamais de publier une invention.
//
// setlist.fm (demande du 05/12/2026) : avant d'interroger Gemini, fetchVerifiedSetlist()
// (plus bas) récupère si possible le VRAI setlist de ce concert précis — Gemini raisonne
// alors sur des faits vérifiés plutôt que sur sa seule mémoire, au lieu de renvoyer "rien
// de fiable trouvé" quasi systématiquement comme observé début décembre 2026. Variable
// d'environnement optionnelle SETLISTFM_API_KEY (clé gratuite, voir README.md) — absente
// ou sans résultat pour cette date, l'agent continue de fonctionner exactement comme avant
// (Gemini seul, sans setlist réel en entrée).
//
// Recherche web (demande du 06/12/2026, "ça n'a pas rédigé les highlights de Kaohsiung") :
// setlist.fm ne couvre que les CHANSONS jouées, jamais les "iconic moments" (anecdotes,
// réactions de fans...) — pour ceux-là, Gemini essaie maintenant d'abord avec son outil de
// recherche Google natif (modelWithSearch, voir plus bas), et ne retombe sur une réponse
// sans recherche que si l'API rejette carrément cet outil (jamais à cause d'un 429/503,
// déjà gérés séparément).

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const admin = require('firebase-admin');
const { GoogleGenerativeAI } = require('@google/generative-ai');

function loadServiceAccount() {
    const localPath = path.join(__dirname, 'serviceAccountKey.json');
    if (fs.existsSync(localPath)) return require(localPath);
    if (process.env.FIREBASE_SERVICE_ACCOUNT) return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    throw new Error(
        "Compte de service introuvable : ni serviceAccountKey.json en local, ni la variable " +
        "d'environnement FIREBASE_SERVICE_ACCOUNT (secret GitHub Actions). Voir README.md."
    );
}

admin.initializeApp({ credential: admin.credential.cert(loadServiceAccount()) });
const db = admin.firestore();
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// "Fin de concert" est approximée par "la date du concert est strictement avant
// aujourd'hui (UTC)" — on ne peut pas connaître l'heure réelle de fin d'un concert précis,
// et ce script ne tourne qu'1x/jour (voir le workflow) : le lendemain matin, un concert
// d'hier est forcément déjà fini, quel que soit son fuseau horaire.
function isPast(dateStr) {
    const today = new Date().toISOString().slice(0, 10);
    return dateStr < today;
}

async function alreadyCovered(tourId, stopId, date, existingOverrideIds, existingSubmissionKeys) {
    const overrideId = `${tourId}_${stopId}_${date}`;
    if (existingOverrideIds.has(overrideId)) return true;
    const subKey = `${tourId}_${stopId}_${date}`;
    return existingSubmissionKeys.has(subKey);
}

// Cherche les jetons de l'admin (collection `admins`, voir firestore.rules) pour lui
// envoyer une notification push DÈS que cet agent a proposé une nouvelle fiche — but
// explicite de la demande : "envoie moi une notification dès que l'agent IA à ajouté ces
// infos afin que je sache quand vérifier." Jamais de diffusion générale ici (voir
// send-tour-push.js, un script séparé, pour la notification "grand public" envoyée après
// l'APPROBATION, pas après la proposition).
async function notifyAdminOfNewSubmissions(count, firstCity) {
    const adminsSnap = await db.collection('admins').get();
    const adminUids = adminsSnap.docs.map(d => d.id);
    if (!adminUids.length) {
        console.log('⚠️  Aucun document dans la collection `admins` — impossible de cibler une notification push.');
        return;
    }
    // "in" accepte au plus 30 valeurs — largement suffisant ici (un seul compte admin
    // aujourd'hui), mais découpé par precaution si la liste grandissait un jour.
    const tokens = [];
    for (let i = 0; i < adminUids.length; i += 30) {
        const batch = adminUids.slice(i, i + 30);
        const snap = await db.collection('pushTokens').where('uid', 'in', batch).get();
        snap.forEach(d => tokens.push(d.id));
    }
    if (!tokens.length) {
        console.log('⚠️  Aucun appareil admin abonné aux notifications push (pushTokens vide pour cet uid) — rien envoyé. Active le toggle "Push notifications" dans Settings, connecté en admin.');
        return;
    }
    const body = count === 1
        ? `New tour night ready to review: ${firstCity}.`
        : `${count} new tour nights ready to review, starting with ${firstCity}.`;
    // Message "data-only" (jamais de clé `notification` au niveau racine) : avec une clé
    // `notification`, certains navigateurs affichent eux-mêmes une notification générique
    // SANS déclencher l'écouteur 'push' de sw.js, qui n'aurait alors plus la main pour
    // construire l'URL de clic (event.notification.data.url) — "data-only" garantit que
    // c'est TOUJOURS notre propre code dans sw.js qui construit et affiche la notification.
    const res = await admin.messaging().sendEachForMulticast({
        tokens,
        data: { title: 'Tour nights — review needed', body, url: '/admin.html' }
    });
    console.log(`🔔 Notification push envoyée à l'admin (${res.successCount}/${tokens.length} appareil(s)).`);
    await removeInvalidTokens(tokens, res.responses);
}

// FCM renvoie une erreur par jeton expiré/désinstallé plutôt qu'une exception globale —
// nettoyer ici évite de réessayer d'envoyer indéfiniment à un appareil qui n'existe plus
// (même soin que findDuplicate() ailleurs dans ce dossier : un correctif silencieux plutôt
// qu'un échec répété non expliqué).
async function removeInvalidTokens(tokens, responses) {
    const toDelete = [];
    responses.forEach((r, i) => {
        if (!r.success && r.error && ['messaging/invalid-registration-token', 'messaging/registration-token-not-registered'].includes(r.error.code)) {
            toDelete.push(tokens[i]);
        }
    });
    await Promise.all(toDelete.map(t => db.collection('pushTokens').doc(t).delete().catch(() => {})));
    if (toDelete.length) console.log(`   🧹 ${toDelete.length} jeton(s) expiré(s) retiré(s) de pushTokens.`);
}

// setlist.fm — données réelles de concert (demande du 05/12/2026, "mets en place
// setlist.fm") : avant d'interroger Gemini, on récupère si possible le VRAI setlist joué ce
// soir-là — déjà la source que l'admin utilise pour corriger les fiches à la main (voir les
// commentaires "confirmées par recherche web : NME/Setlist.fm" dans ARIRANG_TOUR, script.js).
// Ça donne à Gemini de quoi raisonner sur des faits vérifiés plutôt que sur sa seule mémoire
// d'entraînement (la cause principale du "rien de fiable trouvé" quasi systématique jusqu'ici),
// et un lien source toujours exact quand un setlist est trouvé. Gratuit, clé à demander sur
// https://api.setlist.fm/docs/1.0/index.html (voir README.md pour la marche à suivre) —
// dégrade silencieusement vers EXACTEMENT le comportement d'avant (Gemini seul, sans setlist
// réel) si la clé manque ou si aucun setlist n'est encore référencé pour cette date (fréquent
// pour un concert très récent, pas encore saisi par la communauté) : jamais d'erreur bloquante.
function stripDiacritics(s) {
    return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}
async function fetchVerifiedSetlist(night) {
    const apiKey = process.env.SETLISTFM_API_KEY;
    if (!apiKey) return null;
    const [y, m, d] = night.date.split('-');
    const setlistFmDate = `${d}-${m}-${y}`; // setlist.fm attend dd-MM-yyyy, pas yyyy-MM-dd
    try {
        const url = `https://api.setlist.fm/rest/1.0/search/setlists?artistName=${encodeURIComponent('BTS')}&date=${setlistFmDate}&p=1`;
        const res = await fetch(url, { headers: { 'x-api-key': apiKey, Accept: 'application/json' } });
        if (res.status === 404) return null; // aucun setlist pour cette date — pas une erreur
        if (!res.ok) {
            console.log(`   ⚠️  setlist.fm : réponse ${res.status} pour ${night.city} (${night.date}) — repli sur Gemini seul.`);
            return null;
        }
        const data = await res.json();
        const candidates = Array.isArray(data.setlist) ? data.setlist : [];
        // Une recherche par date seule (sans ville) peut renvoyer plusieurs concerts du même
        // jour dans des villes différentes (rare mais pas impossible en tournée mondiale) —
        // on ne garde que celui dont la ville correspond, comparaison insensible aux accents
        // ("São Paulo" vs "Sao Paulo"). Si aucune ne correspond exactement, on ne devine pas :
        // mieux vaut repartir sans setlist vérifié que d'utiliser celui d'une autre ville.
        const wantedCity = stripDiacritics(night.city);
        const match = candidates.find(sl => stripDiacritics(sl.venue && sl.venue.city && sl.venue.city.name) === wantedCity)
            || (candidates.length === 1 ? candidates[0] : null);
        if (!match) return null;
        const songs = [];
        ((match.sets && match.sets.set) || []).forEach(set => {
            (set.song || []).forEach(song => {
                if (song && song.name) songs.push(song.info ? `${song.name} (${song.info})` : song.name);
            });
        });
        if (!songs.length) return null;
        return { songs, showInfo: match.info || '', url: match.url || '' };
    } catch (e) {
        console.log(`   ⚠️  setlist.fm injoignable pour ${night.city} (${night.date}) : ${e.message} — repli sur Gemini seul.`);
        return null;
    }
}

// Bouton "Refresh now" de admin.html (demande du 05/12/2026) : le cron quotidien
// ('0 5 * * *', voir le workflow) doit toujours tourner normalement, mais le nouveau cron
// fréquent ('*/15 * * * *', ajouté pour ce bouton) ne doit faire le vrai travail QUE si
// l'admin a cliqué "Refresh now" depuis le dernier passage — sinon, 96 runs/jour appelant
// Gemini/setlist.fm pour rien. GitHub Actions expose le cron qui a déclenché le run dans
// `github.event.schedule` (voir TRIGGER_CRON dans le workflow) ; un déclenchement manuel
// ("Run workflow") ou le cron quotidien n'ont pas cette valeur précise et tournent donc
// toujours normalement.
const FREQUENT_POLL_CRON = '*/15 * * * *';
async function shouldRunNow() {
    if (process.env.TRIGGER_CRON !== FREQUENT_POLL_CRON) return true; // cron quotidien ou workflow_dispatch manuel
    try {
        const ref = db.collection('siteConfig').doc('tourNightAgentTrigger');
        const snap = await ref.get();
        const data = snap.exists ? snap.data() : {};
        const requestedAtMs = data.requestedAtMs || 0;
        const lastHandledAtMs = data.lastHandledAtMs || 0;
        const nowMs = Date.now();
        if (requestedAtMs > lastHandledAtMs) {
            await ref.set({ lastHandledAtMs: requestedAtMs, lastRunAtMs: nowMs }, { merge: true });
            console.log('🔘 "Refresh now" détecté depuis admin.html — traitement du backlog en cours.');
            return true;
        }
        await ref.set({ lastRunAtMs: nowMs }, { merge: true });
        return false;
    } catch (e) {
        // Un poll de 15 min qui échoue silencieusement n'est pas grave (le prochain passage,
        // dans 15 min, réessaiera) — jamais la peine de faire échouer tout le run pour ça.
        console.log('⚠️  Vérification du drapeau "Refresh now" impossible :', e.message || e);
        return false;
    }
}

async function runAgent() {
    if (!(await shouldRunNow())) return; // poll de 15 min sans demande en attente — rien à faire
    try {
        console.log('🔍 Chargement du calendrier de la tournée et des nuits déjà couvertes...');
        const schedule = JSON.parse(fs.readFileSync(path.join(__dirname, 'tour-schedule.json'), 'utf8'));

        const [overridesSnap, submissionsSnap] = await Promise.all([
            db.collection('tourNightOverrides').get(),
            db.collection('tourNightSubmissions').get(), // toutes (pending/approved/rejected) : évite de reproposer une nuit déjà rejetée aussi
        ]);
        const existingOverrideIds = new Set(overridesSnap.docs.map(d => d.id));
        const existingSubmissionKeys = new Set(submissionsSnap.docs.map(d => {
            const data = d.data();
            return `${data.tourId}_${data.stopId}_${data.date}`;
        }));

        const pendingDates = [];
        for (const stop of schedule) {
            for (const date of stop.showDates) {
                if (!isPast(date)) continue;
                if (await alreadyCovered(stop.tourId, stop.stopId, date, existingOverrideIds, existingSubmissionKeys)) continue;
                pendingDates.push({ ...stop, date });
            }
        }

        if (!pendingDates.length) {
            console.log('✅ Rien à proposer — toutes les nuits déjà passées sont déjà couvertes (publiées ou en attente de relecture).');
            return;
        }
        console.log(`   ${pendingDates.length} nuit(s) de concert déjà passée(s) sans fiche encore proposée.`);

        // BUG corrigé (demande du 08/10/2026, "l'agent IA n'a pas fonctionné... concert
        // hier à Lima") : ce script traitait jusqu'ici tout le retard dans l'ordre
        // chronologique du calendrier (avril 2026 en premier) — avec des dizaines de
        // nuits jamais couvertes depuis le lancement de cette fonctionnalité, ça épuisait
        // le quota Gemini (429 "exceeded your current quota") bien avant d'atteindre les
        // nuits RÉCENTES (Bogota, puis Lima) qui sont les seules qui comptent encore pour
        // l'admin — un concert d'avril n'a plus d'intérêt à être proposé en octobre. Les
        // plus récentes d'abord, et un plafond par exécution, pour ne plus jamais épuiser
        // le quota avant de les atteindre (le reste du retard sera traité au fil des
        // prochains passages quotidiens, plus récent en premier à chaque fois).
        pendingDates.sort((a, b) => b.date.localeCompare(a.date));
        const MAX_NIGHTS_PER_RUN = 8;
        const nightsToProcess = pendingDates.slice(0, MAX_NIGHTS_PER_RUN);
        if (pendingDates.length > MAX_NIGHTS_PER_RUN) {
            console.log(`   (${pendingDates.length - MAX_NIGHTS_PER_RUN} nuit(s) plus ancienne(s) laissée(s) pour un prochain passage — priorité aux plus récentes.)`);
        }

        // Recherche web réelle (demande du 06/12/2026, "ça n'a pas rédigé les highlights de
        // Kaohsiung alors que le concert est passé") : setlist.fm (plus haut) ne couvre que
        // les CHANSONS jouées, jamais les "iconic moments" (anecdotes, réactions de fans,
        // incidents...) — pour ceux-là, Gemini n'avait jusqu'ici que sa mémoire
        // d'entraînement, insuffisante pour un fait aussi récent et précis, d'où des
        // "highlights" vides quasi systématiques même quand "surpriseSongs" finissait par
        // être rempli grâce au setlist. modelWithSearch ajoute l'outil de recherche Google
        // natif de Gemini (grounding) : il peut chercher lui-même l'actualité de ce concert
        // précis avant de répondre, au lieu de deviner. Essayé EN PREMIER ; si l'API rejette
        // cet outil (modèle qui ne le supporte pas, erreur 400) plutôt qu'un simple 429/503
        // déjà géré par generateWithRetry(), on retombe automatiquement sur `model` (sans
        // recherche) pour cette même nuit — jamais d'échec total à cause de ce nouvel outil.
        const modelWithSearch = genAI.getGenerativeModel({ model: 'gemini-3.6-flash', generationConfig: { maxOutputTokens: 4096 }, tools: [{ googleSearch: {} }] });
        const model = genAI.getGenerativeModel({ model: 'gemini-3.6-flash', generationConfig: { maxOutputTokens: 4096 } });
        let addedCount = 0;
        let firstCity = null;

        // BUG corrigé (demande du 05/12/2026, "l'agent IA ne fonctionne pas") : les logs de
        // TOUS les passages quotidiens depuis au moins le 30/11/2026 se terminent par "0
        // nouvelle(s) nuit(s)" — deux causes distinctes, toutes deux visibles dans les
        // messages d'erreur Gemini eux-mêmes :
        //  1. La clé API utilisée est en Free Tier ("limit: 5... Free Tier" dans le corps du
        //     429 ci-dessous) : 5 requêtes/minute maximum. L'ancienne pause de 3s entre deux
        //     nuits (voir plus bas) autorise jusqu'à 20/min — un run "sans 503" (ex: le
        //     05/12/2026) épuise donc le quota dès la 6e-7e requête. Cette pause est montée
        //     à 13s (< 5/min en comptant une petite marge) pour ne plus jamais la déclencher.
        //  2. Même en-dehors de 1., ce Free Tier reçoit aussi beaucoup plus souvent des [503
        //     Service Unavailable] "high demand" (priorité moindre que les clés payantes en
        //     cas de forte charge côté Google) — observé sur QUASIMENT CHAQUE nuit traitée
        //     les 30/11, 01/12 et 03/12. Les 3 essais déjà en place (15s/30s) aident mais ne
        //     suffisent pas toujours (toutes les nuits du run du 03/12 ont fini par échouer).
        // Un 429 est maintenant aussi retenté UNE fois, en respectant le "retryDelay" indiqué
        // par Gemini lui-même dans le corps de l'erreur plutôt qu'un délai fixe arbitraire —
        // mais la vraie limite de fond (quota ET fréquence des 503) ne peut être levée que
        // còté compte Google (passer la clé Gemini d'un plan Free Tier à un plan payant/
        // pay-as-you-go dans Google AI Studio), pas par ce script.
        function parseRetryDelaySeconds(msg) {
            const m = /"retryDelay"\s*:\s*"(\d+)s"/.exec(msg || '');
            return m ? parseInt(m[1], 10) : null;
        }
        async function generateWithRetry(prompt, whichModel) {
            const delays = [15000, 30000];
            let retried429 = false;
            for (let attempt = 0; ; attempt++) {
                try {
                    return await whichModel.generateContent(prompt);
                } catch (err) {
                    const msg = (err && err.message) || '';
                    if (/\[429/.test(msg) && !retried429) {
                        retried429 = true;
                        const serverDelaySec = parseRetryDelaySeconds(msg);
                        const delay = (serverDelaySec ? serverDelaySec * 1000 : 20000) + 2000;
                        console.log(`   ⏳ 429 (quota Free Tier) — nouvel essai dans ${Math.round(delay / 1000)}s...`);
                        await new Promise(r => setTimeout(r, delay));
                        continue;
                    }
                    if (!/\[503/.test(msg) || attempt >= delays.length) throw err;
                    const delay = delays[attempt];
                    console.log(`   ⏳ 503 (surcharge temporaire du modèle) — nouvel essai dans ${delay / 1000}s...`);
                    await new Promise(r => setTimeout(r, delay));
                }
            }
        }

        for (const night of nightsToProcess) {
            console.log(`🤖 Recherche pour ${night.city} (${night.date})...`);
            const verified = await fetchVerifiedSetlist(night);
            if (verified) console.log(`   📋 Setlist vérifié trouvé sur setlist.fm (${verified.songs.length} titres) — utilisé comme base pour Gemini.`);
            const prompt = verified ? `Tu es un expert BTS suivant de très près la tournée mondiale "Arirang" (2026-2027).

Concert : BTS, "Arirang" World Tour, ${night.city}, ${night.country}, le ${night.date}.

Voici le VRAI setlist de ce concert précis, tel que renseigné par la communauté sur
setlist.fm (source fiable, déjà utilisée pour vérifier les fiches de ce site) :
${verified.songs.map(s => `- ${s}`).join('\n')}
${verified.showInfo ? `\nNotes de la communauté sur ce concert : ${verified.showInfo}` : ''}

À partir de CE setlist réel (pas une supposition de ta part) :
1. Identifie les "chansons surprises" (surprise songs) : les titres de CE setlist qui
   sortent de la setlist habituelle/standard de la tournée (rarement joués en live, qui
   changent chaque soir) — pas les titres qui reviennent dans la setlist standard de
   chaque concert de cette tournée.
2. Les "iconic moments" (moments marquants) de ce concert précis — une anecdote, une
   réaction de fans, un incident technique, une déclaration d'un membre, un record
   d'affluence... tout fait réel et notable spécifique à cette date (le setlist seul ne
   donne pas ça ; utilise tes connaissances générales uniquement si tu peux les vérifier).

Règle absolue, identique partout ailleurs sur ce site : ne JAMAIS inventer une information.
Si tu n'es pas certain à 100% qu'un titre est une chanson surprise (plutôt qu'un titre de
la setlist standard) ou qu'un moment est réel et vérifiable pour CETTE DATE PRÉCISE, laisse
le champ correspondant vide (tableau vide) plutôt que de deviner. Mieux vaut renvoyer une
fiche vide que remplie avec des suppositions.

Renvoie UNIQUEMENT un objet JSON avec cette structure exacte :
{
  "surpriseSongs": ["Titre 1", "Titre 2"],
  "highlights": ["Phrase décrivant un premier moment marquant.", "Phrase décrivant un deuxième moment marquant, si vérifiable."],
  "sources": ["https://url-source-reelle-1.com"]
}` : `Tu es un expert BTS suivant de très près la tournée mondiale "Arirang" (2026-2027).

Concert : BTS, "Arirang" World Tour, ${night.city}, ${night.country}, le ${night.date}.

Cherche UNIQUEMENT deux choses à propos de CE concert précis (cette date exacte, pas une
autre date de la même ville) :
1. Les "chansons surprises" (surprise songs) jouées ce soir-là — des titres rarement joués
   en live, annoncés spontanément pendant le concert, en plus de la setlist habituelle.
2. Les "iconic moments" (moments marquants) de ce concert précis — une anecdote, une
   réaction de fans, un incident technique, une déclaration d'un membre, un record
   d'affluence... tout fait réel et notable spécifique à cette date.

Règle absolue, identique partout ailleurs sur ce site : ne JAMAIS inventer une information.
Si tu n'es pas certain à 100% qu'une chanson surprise ou qu'un moment est réel et
vérifiable pour CETTE DATE PRÉCISE, laisse le champ correspondant vide (tableau vide)
plutôt que de deviner ou d'extrapoler depuis une autre date de la tournée. Mieux vaut
renvoyer une fiche vide que remplie avec des suppositions.

Renvoie UNIQUEMENT un objet JSON avec cette structure exacte :
{
  "surpriseSongs": ["Titre 1", "Titre 2"],
  "highlights": ["Phrase décrivant un premier moment marquant.", "Phrase décrivant un deuxième moment marquant, si vérifiable."],
  "sources": ["https://url-source-reelle-1.com", "https://url-source-reelle-2.com"]
}`;

            try {
                let result;
                try {
                    result = await generateWithRetry(prompt, modelWithSearch);
                } catch (searchErr) {
                    const msg = (searchErr && searchErr.message) || '';
                    // Un 429/503 a déjà épuisé ses essais dans generateWithRetry() avant de
                    // remonter ici — pas la peine de réessayer sans recherche, ça échouerait
                    // pour la même raison. Seule une erreur DIFFÉRENTE (ex: 400, l'outil de
                    // recherche rejeté par ce modèle/cette clé) justifie ce repli.
                    if (/\[429/.test(msg) || /\[503/.test(msg)) throw searchErr;
                    console.log(`   ⚠️  Recherche web refusée par l'API (${msg.slice(0, 120)}) — nouvel essai sans elle pour ${night.city} (${night.date}).`);
                    result = await generateWithRetry(prompt, model);
                }
                const text = result.response.text().replace(/```json/g, '').replace(/```/g, '').trim();
                const parsed = JSON.parse(text);
                const surpriseSongs = Array.isArray(parsed.surpriseSongs) ? parsed.surpriseSongs.filter(Boolean) : [];
                const highlights = Array.isArray(parsed.highlights) ? parsed.highlights.filter(Boolean) : [];
                const sources = Array.isArray(parsed.sources) ? parsed.sources.filter(Boolean) : [];
                // Le lien setlist.fm est toujours un vrai lien exact vers CE concert quand on
                // en a un — on le garantit en tête des sources plutôt que de dépendre de
                // Gemini pour le retrouver/le deviner lui-même.
                if (verified && verified.url && !sources.includes(verified.url)) sources.unshift(verified.url);

                if (!surpriseSongs.length && !highlights.length) {
                    console.log(`   ⚠️  Rien de fiable trouvé pour ${night.city} (${night.date}) — pas de fiche créée (pas de place pour une invention).`);
                    continue;
                }

                await db.collection('tourNightSubmissions').add({
                    tourId: night.tourId,
                    stopId: night.stopId,
                    city: night.city,
                    country: night.country,
                    date: night.date,
                    surpriseSongs,
                    highlights: { en: highlights },
                    sources,
                    status: 'pending',
                    submittedAt: admin.firestore.FieldValue.serverTimestamp(),
                    submittedBy: 'Gemini-AI-Agent',
                });
                console.log(`✅ Proposition ajoutée pour ${night.city} (${night.date}) — ${surpriseSongs.length} chanson(s) surprise, ${highlights.length} moment(s) marquant(s).`);
                if (!firstCity) firstCity = night.city;
                addedCount++;
            } catch (err) {
                console.error(`❌ Échec pour ${night.city} (${night.date}) :`, err.message || err);
                // BUG corrigé (signalé le 18/12/2026, "Tour nights ne fonctionne pas") : un 429
                // qui survit déjà à la seule relance de generateWithRetry() n'est plus un simple
                // ralentissement ponctuel — tout le quota Free Tier du moment est épuisé (observé
                // ce jour-là : 8 nuits sur 8 échouées au même run, chacune après sa propre
                // relance). Continuer sur les nuits suivantes du même run ne faisait
                // qu'enchaîner les mêmes échecs un par un (jusqu'à ~45s perdues par nuit, pour un
                // run qui finissait quand même par ne rien produire) : on arrête ce run ici dès
                // le premier 429 qui persiste, le reste du retard sera retenté au prochain
                // passage (quotidien, ou un nouveau "Refresh now") une fois le quota reconstitué.
                if (/\[429/.test((err && err.message) || '')) {
                    console.log(`   🛑 Quota Gemini manifestement épuisé — arrêt de ce passage plutôt que d'échouer sur chaque nuit restante.`);
                    break;
                }
            }
            // Pause entre deux nuits (demande du 05/12/2026, voir la note plus haut sur le
            // Free Tier à 5 requêtes/minute) : 3s laissait passer jusqu'à 20 requêtes/minute,
            // largement au-dessus de cette limite — un run sans le moindre 503 épuisait donc
            // le quota dès la 6e-7e nuit (observé le 05/12/2026). 13s plafonne à un peu moins
            // de 5/minute, avec une petite marge.
            await new Promise(r => setTimeout(r, 13000));
        }

        console.log(`🎉 Terminé ! ${addedCount} nouvelle(s) nuit(s) à relire dans l'onglet "Tour nights" de admin.html.`);
        if (addedCount > 0) await notifyAdminOfNewSubmissions(addedCount, firstCity);
    } catch (error) {
        console.error('❌ Erreur :', error);
    }
}

runAgent();
