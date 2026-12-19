// ==========================================
// Vérification des photos et liens cassés — pour relecture dans l'onglet "Health check"
// de admin.html.
// ==========================================
// Demande du 19/12/2026 : "je veux que tu m'aides à vérifier si des photos ont sauté ou si
// des liens ne fonctionnent plus. Crée un onglet dans la page admin qui liste ce qui ne
// fonctionne plus."
//
//   npm install firebase-admin
//   node check-broken-links.js
//
// Automatisation : voir .github/workflows/check-broken-links.yml (cron quotidien + bouton
// "Refresh now" dans l'onglet, même principe de file d'attente Firestore que
// tour-night-agent.js — voir shouldRunNow() ci-dessous, identique).
//
// Ce que ce script vérifie, pour les 405 lieux de locations-data.js (voir
// admin-scripts/export-locations.js — c'est la même source que ce que le site affiche
// réellement, donc un résultat ici reflète ce qu'un visiteur verrait) :
//  - Les PHOTOS : `img`, `recreatedPhoto`, `storyImage`, chaque élément de
//    `recreatedPhotos[]`. Une valeur commençant par "images/" est un fichier LOCAL du dépôt
//    (vérifié par simple présence sur disque — instantané, aucune requête réseau) ; une
//    valeur en http(s) (ex: miniature YouTube) est vérifiée comme un lien normal.
//  - Les LIENS : `episodeLink`, `officialLink`, `naverLink`, les réseaux sociaux
//    (`instagramUrl(s)`, `facebookUrl(s)`, `tiktokUrl(s)`, `tweetUrl(s)`, `pinterestUrl(s)`,
//    `youtubeUrls`) — une requête HTTP réelle (HEAD, puis GET en repli si HEAD est refusé)
//    pour chacun.
//
// Certains réseaux sociaux (Instagram/Facebook/TikTok/Twitter-X/Pinterest) bloquent
// systématiquement les requêtes automatisées (401/403/429) même quand le lien est
// parfaitement valide — les classer en "cassé" comme les autres donnerait une liste pleine
// de faux positifs, inutilisable. Un statut distinct "unverifiable" (BOT_BLOCKED_HOSTS
// ci-dessous) les met de côté pour vérification manuelle, séparément des vraies ruptures
// (404/410/erreur réseau), qui elles sont fiables quel que soit l'hébergeur.

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const admin = require('firebase-admin');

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

// Même logique que tour-night-agent.js (shouldRunNow()) : le cron quotidien tourne toujours,
// le poll de 15 min ne traite que si "Refresh now" a été cliqué depuis admin.html.
const FREQUENT_POLL_CRON = '*/15 * * * *';
async function shouldRunNow() {
    if (process.env.TRIGGER_CRON !== FREQUENT_POLL_CRON) return true;
    try {
        const ref = db.collection('siteConfig').doc('brokenLinksCheckerTrigger');
        const snap = await ref.get();
        const data = snap.exists ? snap.data() : {};
        const requestedAtMs = data.requestedAtMs || 0;
        const lastHandledAtMs = data.lastHandledAtMs || 0;
        const nowMs = Date.now();
        if (requestedAtMs > lastHandledAtMs) {
            await ref.set({ lastHandledAtMs: requestedAtMs, lastRunAtMs: nowMs }, { merge: true });
            console.log('🔘 "Refresh now" détecté depuis admin.html — vérification en cours.');
            return true;
        }
        await ref.set({ lastRunAtMs: nowMs }, { merge: true });
        return false;
    } catch (e) {
        console.log('⚠️  Vérification du drapeau "Refresh now" impossible :', e.message || e);
        return false;
    }
}

function loadLocations() {
    const raw = fs.readFileSync(path.join(__dirname, '..', 'locations-data.js'), 'utf8');
    const json = raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1);
    return JSON.parse(json);
}

const IMAGE_SCALAR_FIELDS = ['img', 'recreatedPhoto', 'storyImage'];
const IMAGE_ARRAY_FIELDS = ['recreatedPhotos'];
const LINK_SCALAR_FIELDS = ['episodeLink', 'officialLink', 'naverLink', 'instagramUrl', 'facebookUrl', 'tiktokUrl', 'tweetUrl', 'pinterestUrl'];
const LINK_ARRAY_FIELDS = ['instagramUrls', 'facebookUrls', 'tiktokUrls', 'tweetUrls', 'pinterestUrls', 'youtubeUrls'];

// Construit la liste à plat de tout ce qu'il faut vérifier pour un lieu donné — une entrée
// par champ (ou par élément de tableau), jamais fusionnée, pour que l'admin retrouve
// exactement OÙ corriger (voir renderBrokenLinkRow() côté admin.html).
function buildCheckItems(locations) {
    const items = [];
    locations.forEach(loc => {
        IMAGE_SCALAR_FIELDS.forEach(field => {
            if (loc[field]) items.push({ locationId: loc.id, locationName: loc.name || '', field, url: loc[field], kind: 'image' });
        });
        IMAGE_ARRAY_FIELDS.forEach(field => {
            if (Array.isArray(loc[field])) {
                loc[field].forEach((url, idx) => {
                    if (url) items.push({ locationId: loc.id, locationName: loc.name || '', field: `${field}[${idx}]`, url, kind: 'image' });
                });
            }
        });
        LINK_SCALAR_FIELDS.forEach(field => {
            if (loc[field]) items.push({ locationId: loc.id, locationName: loc.name || '', field, url: loc[field], kind: 'link' });
        });
        LINK_ARRAY_FIELDS.forEach(field => {
            if (Array.isArray(loc[field])) {
                loc[field].forEach((url, idx) => {
                    if (url) items.push({ locationId: loc.id, locationName: loc.name || '', field: `${field}[${idx}]`, url, kind: 'link' });
                });
            }
        });
    });
    return items;
}

// Hébergeurs connus pour bloquer systématiquement les requêtes automatisées, valide ou non
// (voir la note en tête de fichier) — un échec dessus est "à vérifier à la main", jamais
// classé "cassé" aux côtés d'un vrai 404.
const BOT_BLOCKED_HOSTS = /(^|\.)(instagram\.com|facebook\.com|fb\.watch|tiktok\.com|twitter\.com|x\.com|pinterest\.(com|fr)|pin\.it)$/i;

const REQUEST_TIMEOUT_MS = 10000;
async function fetchWithTimeout(url, method) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        return await fetch(url, {
            method,
            redirect: 'follow',
            signal: controller.signal,
            // Beaucoup de sites (Naver, Weverse...) renvoient un 403 générique à un client
            // sans User-Agent de navigateur — celui-ci reste honnête (pas un faux user-agent
            // Chrome) tout en se présentant comme un client web standard.
            headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ScreenToStreetLinkChecker/1.0)' }
        });
    } finally {
        clearTimeout(timer);
    }
}

// Vérifie UNE url : HEAD d'abord (le plus léger), puis GET en repli si HEAD est refusé par
// le serveur (405/501, assez courant) ou échoue réseau — certains sites ne répondent
// correctement qu'à un GET.
async function checkUrl(url) {
    let lastErr = null;
    for (const method of ['HEAD', 'GET']) {
        try {
            const res = await fetchWithTimeout(url, method);
            if (res.status === 405 || res.status === 501) { lastErr = null; continue; } // repli sur GET
            return { ok: res.ok, status: res.status, error: null };
        } catch (e) {
            lastErr = e;
        }
    }
    return { ok: false, status: null, error: (lastErr && lastErr.message) || 'network error' };
}

function isLocalImagePath(url) {
    return !/^https?:\/\//i.test(url);
}

async function checkItem(item, urlCache) {
    if (item.kind === 'image' && isLocalImagePath(item.url)) {
        const fullPath = path.join(__dirname, '..', item.url);
        const exists = fs.existsSync(fullPath);
        return Object.assign({}, item, {
            status: exists ? 'ok' : 'broken',
            httpStatus: null,
            errorMessage: exists ? null : 'Fichier introuvable dans le dépôt (images/…)'
        });
    }
    if (urlCache.has(item.url)) {
        const cached = urlCache.get(item.url);
        return Object.assign({}, item, cached);
    }
    const host = (() => { try { return new URL(item.url).hostname; } catch (e) { return ''; } })();
    const result = await checkUrl(item.url);
    let computed;
    if (result.ok) {
        computed = { status: 'ok', httpStatus: result.status, errorMessage: null };
    } else if (BOT_BLOCKED_HOSTS.test(host) && result.status !== 404 && result.status !== 410) {
        computed = { status: 'unverifiable', httpStatus: result.status, errorMessage: result.error };
    } else {
        computed = { status: 'broken', httpStatus: result.status, errorMessage: result.error };
    }
    urlCache.set(item.url, computed);
    return Object.assign({}, item, computed);
}

// Vérifie toute la liste avec une concurrence limitée (CONCURRENCY requêtes HTTP en vol en
// même temps) — assez pour rester rapide (~1300 éléments, dont environ 800 réellement en
// réseau, tiennent en quelques minutes) sans bombarder les serveurs distants.
const CONCURRENCY = 8;
async function checkAll(items) {
    const urlCache = new Map();
    const results = new Array(items.length);
    let nextIndex = 0;
    async function worker() {
        while (true) {
            const i = nextIndex++;
            if (i >= items.length) return;
            results[i] = await checkItem(items[i], urlCache);
            if ((i + 1) % 100 === 0) console.log(`   ... ${i + 1}/${items.length} vérifiés`);
        }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    return results;
}

async function notifyAdminOfBrokenItems(brokenCount, unverifiableCount) {
    const adminsSnap = await db.collection('admins').get();
    const adminUids = adminsSnap.docs.map(d => d.id);
    if (!adminUids.length) return;
    const tokens = [];
    for (let i = 0; i < adminUids.length; i += 30) {
        const batch = adminUids.slice(i, i + 30);
        const snap = await db.collection('pushTokens').where('uid', 'in', batch).get();
        snap.forEach(d => tokens.push(d.id));
    }
    if (!tokens.length) return;
    const body = unverifiableCount
        ? `${brokenCount} broken photo(s)/link(s) found, ${unverifiableCount} more to double-check manually.`
        : `${brokenCount} broken photo(s)/link(s) found.`;
    await admin.messaging().sendEachForMulticast({
        tokens,
        data: { title: 'Health check — review needed', body, url: '/admin.html' }
    });
}

async function run() {
    if (!(await shouldRunNow())) return;
    console.log('🔍 Chargement de locations-data.js...');
    const locations = loadLocations();
    const items = buildCheckItems(locations);
    console.log(`   ${items.length} élément(s) à vérifier (${locations.length} lieux).`);

    const results = await checkAll(items);
    const broken = results.filter(r => r.status === 'broken');
    const unverifiable = results.filter(r => r.status === 'unverifiable');

    // Rapport toujours entièrement regénéré (plus simple et plus fiable qu'un diff
    // incrémental) : ce qui est corrigé entre deux passages disparaît naturellement de la
    // liste au prochain passage, ce qui reste cassé y réapparaît.
    const prevSnap = await db.collection('brokenLinksReport').get();
    let batch = db.batch();
    let opCount = 0;
    async function commitIfFull() {
        if (opCount >= 450) { await batch.commit(); batch = db.batch(); opCount = 0; }
    }
    for (const doc of prevSnap.docs) {
        batch.delete(doc.ref);
        opCount++;
        await commitIfFull();
    }
    for (const r of broken.concat(unverifiable)) {
        const ref = db.collection('brokenLinksReport').doc();
        batch.set(ref, {
            locationId: r.locationId,
            locationName: r.locationName,
            field: r.field,
            url: r.url,
            kind: r.kind,
            status: r.status,
            httpStatus: r.httpStatus,
            errorMessage: r.errorMessage,
            checkedAt: admin.firestore.FieldValue.serverTimestamp()
        });
        opCount++;
        await commitIfFull();
    }
    if (opCount > 0) await batch.commit();

    await db.collection('siteConfig').doc('brokenLinksCheckerStatus').set({
        lastScanCompletedAtMs: Date.now(),
        totalChecked: items.length,
        totalBroken: broken.length,
        totalUnverifiable: unverifiable.length
    }, { merge: true });

    console.log(`🎉 Terminé ! ${broken.length} cassé(s), ${unverifiable.length} à vérifier manuellement, sur ${items.length} éléments.`);
    if (broken.length > 0) await notifyAdminOfBrokenItems(broken.length, unverifiable.length);
}

run().catch(err => {
    console.error('❌ Erreur :', err);
    process.exit(1);
});
