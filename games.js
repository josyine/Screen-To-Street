// ==========================================
// DAILY GAMES — "3 mini-jeux quotidiens" (demande du 11/12/2026)
// ==========================================
// Script classique (pas un module), chargé APRÈS script.js sur map.html UNIQUEMENT
// (voir map.html, <script defer src="games.min.js">, placé après script.min.js).
// Partage donc la même portée globale que script.js : réutilise directement
// `celebLocations`, `t()`/`translations`/`currentLang`, `window.openDetailsPanel`,
// `getMyTripsList()`/`syncTrips()`, `map` (l'instance Leaflet principale), sans jamais
// les redéclarer ni dupliquer l'initialisation Firebase (voir window.syncUserData/
// window.loadUserCloudData dans firebase-init.js, réutilisées telles quelles).
//
// Maquette de référence fournie par l'utilisatrice (carte_3_jeux.html) : design/
// textes/mécaniques repris fidèlement, mais AUCUN code copié tel quel — adapté à
// l'architecture réelle du site (vraie carte Leaflet pour les mini-cartes plutôt que
// le SVG du monde fait main de la maquette, vrai stockage Firestore/localStorage
// plutôt que l'état en mémoire de la démo, vraie rotation quotidienne déterministe
// alors que la maquette n'illustre qu'une seule journée figée).

(function () {
'use strict';

// ---------- Icônes (SVG inline, repris de la maquette) ----------
const DG_ICONS = {
    spot: '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    trip: '<circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M8.2 18H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.8"/>',
    near: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    flame: '<path d="M12 22c4 0 7-2.7 7-6.6 0-3.3-2.2-5.6-4-7.4.2 2-1 3.4-2.2 3.9C13 9 11.6 5.5 9 3c.3 3.4-4 6.4-4 11.4C5 19.3 8 22 12 22z"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6"/>',
    heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
    up: '<path d="m6 15 6-6 6 6"/>', dn: '<path d="m6 9 6 6 6-6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    game: '<rect x="2.5" y="7" width="19" height="11" rx="5.5"/><path d="M7.5 10.5v4M5.5 12.5h4"/><circle cx="15.5" cy="11.5" r=".9" fill="currentColor"/><circle cx="17.5" cy="13.8" r=".9" fill="currentColor"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
    back: '<path d="m15 18-6-6 6-6"/>',
    close: '<path d="M18 6 6 18M6 6l12 12"/>'
};
function icon(name, size) {
    size = size || 20;
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${DG_ICONS[name] || ''}</svg>`;
}

// ---------- Les 3 jeux ----------
const GAMES = [
    { id: 'spot', nameKey: 'gamesSpotName', descKey: 'gamesSpotDesc', bg: 'linear-gradient(150deg,#B44FE0,#D42759)', icon: 'spot' },
    { id: 'trip', nameKey: 'gamesTripName', descKey: 'gamesTripDesc', bg: 'linear-gradient(150deg,#2BC48A,#3A8DDE)', icon: 'trip' },
    { id: 'near', nameKey: 'gamesNearName', descKey: 'gamesNearDesc', bg: 'linear-gradient(150deg,#F5B13D,#E5576F)', icon: 'near' }
];

// Les NOMS des jeux restent toujours en anglais (demande explicite) : les clés
// gamesSpotName/gamesTripName/gamesNearName ont donc la même valeur anglaise dans les
// 4 blocs de `translations` (voir script.js) — seule la DESCRIPTION est traduite.

// ---------- Date de lancement (numérotation "SPOT IT #N") ----------
// Constante choisie ici — ajustable librement, n'affecte que le numéro affiché, jamais
// le contenu du jour (qui dépend uniquement de dayKey, pas de ce numéro).
const GAME_EPOCH = new Date(2026, 11, 1); // 1er décembre 2026, minuit local

// ---------- Date effective du jour (avec repli ?gameDate= réservé admin/localhost) ----------
let _dateOverride = null; // "YYYY-MM-DD" si autorisé et présent dans l'URL, sinon null

function pad2(n) { return String(n).padStart(2, '0'); }
function dateToDayKey(d) { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function dayKeyToDate(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }

function effectiveDate() {
    if (_dateOverride) return dayKeyToDate(_dateOverride);
    return new Date();
}
function currentDayKey() { return dateToDayKey(effectiveDate()); }
function dayNumber(dayKey) {
    const ms = dayKeyToDate(dayKey) - GAME_EPOCH;
    return Math.max(1, Math.floor(ms / 86400000) + 1);
}
function previousDayKey(dayKey) {
    const d = dayKeyToDate(dayKey);
    d.setDate(d.getDate() - 1);
    return dateToDayKey(d);
}

function isLocalTestHost() {
    return location.hostname === 'localhost' || location.hostname === '127.0.0.1' || location.hostname === '';
}
// Mode de test ?gameDate=YYYY-MM-DD (section 4 de la demande) : jamais actif pour un
// visiteur normal. Autorisé immédiatement en local (pas besoin d'attendre Firebase) ;
// ailleurs, seulement pour un compte admin confirmé (window.isCurrentUserAdmin, voir
// firebase-init.js) une fois la session prête — avant cette confirmation, la date
// réelle est utilisée (repli sûr, jamais une date de test non vérifiée).
(function initDateOverride() {
    const params = new URLSearchParams(location.search);
    const requested = params.get('gameDate');
    if (!requested || !/^\d{4}-\d{2}-\d{2}$/.test(requested)) return;
    if (isLocalTestHost()) { _dateOverride = requested; return; }
    const tryAdmin = async () => {
        try {
            if (typeof window.isCurrentUserAdmin === 'function' && await window.isCurrentUserAdmin()) {
                _dateOverride = requested;
                onNewDay();
            }
        } catch (e) { /* repli silencieux sur la vraie date */ }
    };
    if (window.firebaseCurrentUser) tryAdmin();
    document.addEventListener('firebase-ready', tryAdmin, { once: true });
})();

// ---------- Générateur pseudo-aléatoire seedé (hash de chaîne + mulberry32) ----------
// xmur3 (hash de chaîne vers un entier 32 bits) — standard, déterministe.
function xmur3(str) {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
        h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
        h = (h << 13) | (h >>> 19);
    }
    return function () {
        h = Math.imul(h ^ (h >>> 16), 2246822507);
        h = Math.imul(h ^ (h >>> 13), 3266489909);
        return (h ^= h >>> 16) >>> 0;
    };
}
function mulberry32(seed) {
    return function () {
        seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
function seededRng(str) { return mulberry32(xmur3(str)()); }

// ---------- Haversine (km) ----------
function haversineKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const toRad = d => d * Math.PI / 180;
    const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.asin(Math.sqrt(a));
}
const SEOUL = { lat: 37.5665, lng: 126.9780 };

// ---------- Sélection déterministe "une fois mélangé, piochée par numéro du jour" ----------
// Trie d'abord par id STABLE (jamais l'ordre Firestore, qui peut changer d'un
// chargement à l'autre), mélange une seule fois avec une graine FIXE (indépendante du
// jour — c'est la ROTATION qui dépend du jour, pas l'ordre de la liste elle-même),
// puis pioche par (numéro du jour - 1) modulo la longueur : round-robin qui épuise
// toute la liste avant de répéter un lieu.
function stableShuffledPool(items, fixedSeedLabel) {
    const pool = items.slice().sort((a, b) => (a.id > b.id ? 1 : a.id < b.id ? -1 : 0));
    const rng = seededRng('s2s-games-pool-' + fixedSeedLabel);
    for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
    }
    return pool;
}
function pickForDay(pool, dayKey) {
    if (!pool.length) return null;
    return pool[(dayNumber(dayKey) - 1) % pool.length];
}

// ---------- Données des lieux (celebLocations, voir script.js) ----------
// Une vignette YouTube (img.youtube.com/...) reste un indice visuel VALABLE pour Spot
// It (c'est une vraie image liée au lieu), donc non exclue ici par défaut — seuls les
// lieux sans aucun champ `img` exploitable, ou sans coordonnées, sont écartés.
//
// BUG corrigé (demande du 12/12/2026, "n'utilises que des lieux vérifiés par un
// admin") : `verifiedLocationIdsCache` (script.js, ~ligne 2601) est déjà rempli pour
// TOUT visiteur (pas seulement un admin) dès qu'une page a un `#map` — exactement le
// cas de map.html, où ce script tourne. Le chargement est asynchrone (petite lecture
// Firestore, voir script.js ~ligne 3901-3908) : `ensureVerifiedIdsLoaded()` attend ce
// chargement avant de calculer le pool Spot It, pour ne jamais mémoïser un pool non
// filtré par accident. Si le chargement échoue vraiment (réseau), repli sur le pool
// non filtré plutôt que de bloquer le jeu — même principe de repli silencieux que le
// filtre "vérifié uniquement" de la carte elle-même.
//
// BUG corrigé (demande répétée du 12/12/2026, "Spot It affiche encore des lieux non
// vérifiés") : la première version sondait `verifiedIdsLoaded` toutes les 100ms mais
// abandonnait au bout de 2s — trop court sur une connexion lente ou simplement un
// chargement Firebase Auth/Firestore un peu long (voir les notes sur le long-polling
// dans firebase-init.js), ce qui faisait retomber Spot It sur le pool NON filtré bien
// plus souvent qu'espéré en pratique. Écoute maintenant directement l'évènement
// 'verified-ids-ready' (dispatché par script.js dès que le chargement aboutit, voir
// juste au-dessus) pour résoudre IMMÉDIATEMENT dès que c'est prêt, sans attendre le
// prochain sondage — le sondage/délai ci-dessous ne sert plus que de filet de sécurité
// si cet évènement ne se produit jamais (ex: la lecture Firestore a vraiment échoué),
// porté à 8s pour laisser une vraie chance aux connexions lentes.
function ensureVerifiedIdsLoaded() {
    return new Promise(resolve => {
        if (typeof verifiedIdsLoaded !== 'undefined' && verifiedIdsLoaded) return resolve(true);
        const start = Date.now();
        let done = false;
        const finish = (ok) => { if (done) return; done = true; window.removeEventListener('verified-ids-ready', onReady); resolve(ok); };
        const onReady = () => finish(true);
        window.addEventListener('verified-ids-ready', onReady);
        (function poll() {
            if (done) return;
            if (typeof verifiedIdsLoaded !== 'undefined' && verifiedIdsLoaded) return finish(true);
            if (Date.now() - start > 8000) return finish(false);
            setTimeout(poll, 100);
        })();
    });
}
function isAdminVerified(loc) {
    if (typeof verifiedLocationIdsCache === 'undefined' || !verifiedIdsLoaded) return true; // repli : pas de filtre si le cache n'a jamais pu charger
    return verifiedLocationIdsCache.includes(String(loc.id));
}
function locationsWithPhoto() {
    return (typeof celebLocations !== 'undefined' ? celebLocations : [])
        .filter(l => l && l.img && typeof l.lat === 'number' && typeof l.lng === 'number' && isAdminVerified(l));
}
function locationsWithCoords() {
    return (typeof celebLocations !== 'undefined' ? celebLocations : [])
        .filter(l => l && typeof l.lat === 'number' && typeof l.lng === 'number');
}

// ---------- Villes cibles de "Closer To" (demande du 12/12/2026, remplace Séoul fixe) ----------
// Constante volontairement simple à modifier/étendre — 17 grandes villes réparties sur
// tous les continents, coordonnées réelles (reprises de la maquette de référence
// carte_3_jeux_v2.html, elle-même basée sur des coordonnées publiques connues).
const NEAR_TARGET_CITIES = [
    { n: 'Paris', lat: 48.857, lng: 2.352 }, { n: 'Tokyo', lat: 35.676, lng: 139.65 },
    { n: 'Los Angeles', lat: 34.052, lng: -118.244 }, { n: 'Sydney', lat: -33.869, lng: 151.209 },
    { n: 'London', lat: 51.507, lng: -0.128 }, { n: 'Mexico City', lat: 19.433, lng: -99.133 },
    { n: 'São Paulo', lat: -23.55, lng: -46.633 }, { n: 'Singapore', lat: 1.352, lng: 103.82 },
    { n: 'Dubai', lat: 25.205, lng: 55.271 }, { n: 'Toronto', lat: 43.653, lng: -79.383 },
    { n: 'Busan', lat: 35.18, lng: 129.075 }, { n: 'Chicago', lat: 41.878, lng: -87.63 },
    { n: 'Manila', lat: 14.6, lng: 120.984 }, { n: 'Jakarta', lat: -6.2, lng: 106.845 },
    { n: 'Madrid', lat: 40.417, lng: -3.704 }, { n: 'Osaka', lat: 34.694, lng: 135.502 },
    { n: 'Miami', lat: 25.762, lng: -80.192 }, { n: 'Hong Kong', lat: 22.32, lng: 114.17 }
];
function targetCityForDay(dayKey) {
    const rng = seededRng('s2s-games-' + dayKey + '-near-city');
    return NEAR_TARGET_CITIES[Math.floor(rng() * NEAR_TARGET_CITIES.length)];
}

// ---------- Génération du contenu du jour (déterministe, mémoïsé par dayKey) ----------
// BUG corrigé (demande du 12/12/2026) : devenu async pour pouvoir attendre
// ensureVerifiedIdsLoaded() avant de figer le pool Spot It (voir isAdminVerified() plus
// haut) — mémoïse la PROMESSE elle-même (pas juste sa valeur résolue), pour qu'un
// second appel concurrent avant résolution réutilise le même calcul en cours plutôt que
// de le relancer une deuxième fois.
const _dayContentCache = {};
async function dayContent(dayKey) {
    if (_dayContentCache[dayKey]) return _dayContentCache[dayKey];
    const promise = (async () => {
        await ensureVerifiedIdsLoaded();

        // Spot It : un lieu avec photo ET vérifié par un admin, pioché dans le pool
        // mélangé une fois.
        const spotPool = stableShuffledPool(locationsWithPhoto(), 'spot');
        const spotLoc = pickForDay(spotPool, dayKey);

        // Trip Puzzle : une ville ayant >= 5 lieux (pool de villes mélangé une fois),
        // puis les 5 lieux de cette ville (pool propre à CETTE ville, mélangé une fois
        // avec une graine qui dépend du nom de la ville — stable tant que la ville ne
        // change pas, mais distincte d'une ville à l'autre).
        let tripLocs = null, tripCity = null;
        {
            const all = locationsWithCoords();
            const byCity = {};
            all.forEach(l => { const c = (l.city || '').trim(); if (!c) return; (byCity[c] = byCity[c] || []).push(l); });
            const eligibleCities = Object.keys(byCity).filter(c => byCity[c].length >= 5).sort();
            if (eligibleCities.length) {
                const cityPool = stableShuffledPool(eligibleCities.map(c => ({ id: c })), 'trip-city');
                tripCity = pickForDay(cityPool, dayKey).id;
                const locPool = stableShuffledPool(byCity[tripCity], 'trip-locs-' + tripCity);
                tripLocs = locPool.slice(0, 5);
            }
        }

        // Closer To : ville cible tirée au sort pour le jour (voir targetCityForDay),
        // flux de paires généré à la demande (voir nearRng/nearPool ci-dessous, stockés
        // par dayKey pour rester déterministes pendant toute la partie du jour — même
        // graine pour tout le monde le même jour, donc classement équitable).
        const nearPool = locationsWithCoords();
        const nearCity = targetCityForDay(dayKey);

        return {
            dayKey,
            num: dayNumber(dayKey),
            spot: spotLoc ? { loc: spotLoc } : null,
            trip: tripLocs ? { city: tripCity, locs: tripLocs } : null,
            near: (nearPool.length >= 2 && nearCity) ? { pool: nearPool, city: nearCity, rng: seededRng('s2s-games-' + dayKey + '-near') } : null
        };
    })();
    _dayContentCache[dayKey] = promise;
    return promise;
}

// ---------- Sauvegarde (localStorage + Firestore si connecté) ----------
const LS_KEY = 's2s_games';
let _store = { results: {}, streak: 0, lastPlayed: null };
let _storeLoaded = false;

function loadLocalStore() {
    try {
        const raw = localStorage.getItem(LS_KEY);
        if (raw) _store = Object.assign({ results: {}, streak: 0, lastPlayed: null }, JSON.parse(raw));
    } catch (e) { /* repli sur un store vide */ }
}
function saveLocalStore() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(_store)); } catch (e) { /* stockage plein/indisponible : tant pis, la partie reste jouée en mémoire */ }
}
async function loadStore() {
    loadLocalStore();
    if (window.firebaseCurrentUser && typeof window.loadUserCloudData === 'function') {
        try {
            const cloud = await window.loadUserCloudData();
            if (cloud && (cloud.games || cloud.streak || cloud.lastPlayed)) {
                _store = {
                    results: cloud.games || _store.results || {},
                    streak: typeof cloud.streak === 'number' ? cloud.streak : (_store.streak || 0),
                    lastPlayed: cloud.lastPlayed || _store.lastPlayed || null
                };
                saveLocalStore();
            } else if (Object.keys(_store.results).length) {
                // Rien dans le cloud mais des résultats locaux déjà là (ex: joué avant de
                // se connecter) : on les pousse une fois vers Firestore plutôt que de les
                // perdre silencieusement.
                syncCloud();
            }
        } catch (e) { /* repli sur le store local déjà chargé */ }
    }
    _storeLoaded = true;
}
function syncCloud() {
    if (window.firebaseCurrentUser && typeof window.syncUserData === 'function') {
        window.syncUserData({ games: _store.results, streak: _store.streak, lastPlayed: _store.lastPlayed }).catch(() => {});
    }
}
function todayResults(dayKey) { return _store.results[dayKey || currentDayKey()] || {}; }
function recordResult(gameId, result) {
    const dayKey = currentDayKey();
    _store.results[dayKey] = Object.assign({}, _store.results[dayKey], { [gameId]: result });
    // Série : +1 seulement en passant d'hier à aujourd'hui (premier jeu de la
    // journée), remise à 1 si on reprend après un jour sauté, inchangée si on avait
    // déjà joué aujourd'hui.
    if (_store.lastPlayed !== dayKey) {
        _store.streak = (_store.lastPlayed === previousDayKey(dayKey)) ? (_store.streak || 0) + 1 : 1;
        _store.lastPlayed = dayKey;
    }
    saveLocalStore();
    syncCloud();
    // Classement (demande du 12/12/2026) : écrit le score de CE jeu une fois terminé.
    // Jamais pour un visiteur non connecté (window.writeGameScore vérifie déjà
    // l'authentification, mais on évite l'appel réseau inutile ici). "Closer To" rejoué
    // via "Play again" n'appelle jamais recordResult() (voir playNearRound(scored=false)
    // dans openNear()), donc jamais de double écriture pour ce jeu.
    if (window.firebaseCurrentUser && typeof window.writeGameScore === 'function' && typeof result.pts === 'number') {
        window.writeGameScore(gameId, result.pts, dayKey).catch(() => {});
    }
}

// ---------- UI : bouton déclencheur (pastille + bulle) ----------
let _fabBtn = null, _fabDot = null, _fabTip = null;
function refreshFab() {
    if (!_fabBtn) return;
    const n = Object.keys(todayResults()).length;
    if (_fabTip) _fabTip.textContent = t4Games('gamesTip', '{n}/3', n);
    if (_fabDot) _fabDot.style.display = n >= 3 ? 'none' : '';
}
function t4Games(key, fallbackTpl, n) {
    const raw = (typeof t === 'function' ? t(key) : null) || fallbackTpl;
    return raw.replace('{n}', n);
}

function buildFabButton() {
    const host = document.getElementById('badges-fab-btn');
    if (!host || !host.parentNode || document.getElementById('games-fab-btn')) return;
    const btn = document.createElement('button');
    btn.id = 'games-fab-btn';
    btn.type = 'button';
    btn.className = 'games-fab-btn';
    btn.setAttribute('aria-label', 'Daily games');
    btn.innerHTML = `${icon('game', 18)}<span class="dg-dot" style="display:none"></span><span class="dg-tip hidden"></span>`;
    host.parentNode.insertBefore(btn, host);
    _fabBtn = btn;
    _fabDot = btn.querySelector('.dg-dot');
    _fabTip = btn.querySelector('.dg-tip');
    btn.addEventListener('click', () => { hideTip(); openHub(); });

    // Bulle "Daily games · 0/3" au premier affichage DE LA JOURNÉE (une seule fois par
    // dayKey, voir localStorage ci-dessous) — pas à chaque chargement de page.
    const tipShownKey = 's2s_games_tip_shown';
    let shownFor = null;
    try { shownFor = localStorage.getItem(tipShownKey); } catch (e) {}
    if (shownFor !== currentDayKey()) {
        _fabTip.classList.remove('hidden');
        refreshFab();
        setTimeout(hideTip, 4000);
        try { localStorage.setItem(tipShownKey, currentDayKey()); } catch (e) {}
    }
    refreshFab();
}
function hideTip() { if (_fabTip) _fabTip.classList.add('hidden'); }

// ---------- UI : scrim + sheet (construits une seule fois) ----------
let _scrim, _sheet, _toastEl, _toastTimer;
function buildShell() {
    if (_sheet) return;
    _scrim = document.createElement('div');
    _scrim.className = 'dg-scrim';
    _scrim.addEventListener('click', closeHub);
    document.body.appendChild(_scrim);

    _sheet = document.createElement('div');
    _sheet.className = 'dg-sheet';
    _sheet.setAttribute('role', 'dialog');
    _sheet.setAttribute('aria-modal', 'true');
    _sheet.setAttribute('aria-label', 'Daily games');
    document.body.appendChild(_sheet);

    _toastEl = document.createElement('div');
    _toastEl.className = 'dg-toast';
    document.body.appendChild(_toastEl);

    document.addEventListener('keydown', e => { if (e.key === 'Escape' && _scrim.classList.contains('on')) closeHub(); });
}
function dgToast(msg) {
    if (!_toastEl) return;
    _toastEl.textContent = msg;
    _toastEl.classList.add('show');
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => _toastEl.classList.remove('show'), 1800);
}
function render(html) {
    buildShell();
    _sheet.innerHTML = `<div class="dg-grab"></div><button type="button" class="dg-close-x" aria-label="Close" data-dg-close>${icon('close', 15)}</button>${html}`;
    _sheet.classList.add('open');
    _scrim.classList.add('on');
    _sheet.querySelector('[data-dg-close]').addEventListener('click', closeHub);
}
function closeHub() {
    if (_sheet) _sheet.classList.remove('open');
    if (_scrim) _scrim.classList.remove('on');
    teardownActiveGameMap();
}
function streakBadgeHtml() {
    return `<span class="dg-streak">${icon('flame', 14)} ${_store.streak || 0} ${esc(t ? t('gamesDaysUnit') : 'days')}</span>`;
}

// ---------- Hub ----------
function openHub() {
    buildShell();
    dayContent(currentDayKey()); // préchauffe le cache en tâche de fond (renderHub() n'en a pas besoin, seuls openSpot/openTrip/openNear l'attendent)
    renderHub();
}
function renderHub() {
    const dayKey = currentDayKey();
    const results = todayResults(dayKey);
    const n = Object.keys(results).length;
    const dateLabel = effectiveDate().toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase();
    const rows = GAMES.map(g => {
        const done = results[g.id];
        return `<button type="button" class="dg-row" data-dg-game="${g.id}">
            <div class="dg-e" style="background:${g.bg};color:#fff">${icon(g.icon, 22)}</div>
            <div class="dg-m"><b>${esc(t ? t(g.nameKey) : g.id)}</b><span>${esc(t ? t(g.descKey) : '')}</span></div>
            <span class="dg-stt ${done ? 'done' : ''}">${done ? icon('check', 13) + ' ' + esc(done.label) : esc(t ? t('gamesPlayBtn') : 'Play')}</span>
        </button>`;
    }).join('');
    render(`
        <div class="dg-sh">
            <div><div class="dg-k">${esc(t ? t('gamesKicker') : 'DAILY GAMES')} · ${dateLabel}</div><h3>${esc(t ? t('gamesHubTitle') : "Play today's games")}</h3></div>
            <button type="button" class="dg-lb-btn" id="dg-open-lb" aria-label="${t ? esc(t('gamesLeaderboard')) : 'Leaderboard'}">${icon('trophy', 17)}</button>
            ${streakBadgeHtml()}
        </div>
        <div class="dg-prog">${t4Games('gamesProgress', '{n}/3 played today · new games every day at midnight', n)}</div>
        ${rows}
        ${n === 3 ? `<button type="button" class="dg-big" data-dg-shareday>${esc(t ? t('gamesShareDay') : 'Share my day')}</button>` : ''}
    `);
    _sheet.querySelectorAll('[data-dg-game]').forEach(b => b.addEventListener('click', () => openGame(b.dataset.dgGame)));
    const shareBtn = _sheet.querySelector('[data-dg-shareday]');
    if (shareBtn) shareBtn.addEventListener('click', shareDaySummary);
    const lbBtn = document.getElementById('dg-open-lb');
    if (lbBtn) lbBtn.addEventListener('click', () => { if (window.DailyGames && typeof window.DailyGames.openLeaderboard === 'function') window.DailyGames.openLeaderboard(); });
    refreshFab();
}
// Score total du jour, plafonné à 1000 par jeu (3000 max) — demande du 12/12/2026,
// "Share my day" doit maintenant inclure ce total.
function totalScoreOf(results) {
    return GAMES.reduce((sum, g) => sum + Math.min(1000, (results[g.id] && results[g.id].pts) || 0), 0);
}
function esc(s) { const d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; }

function gamePanelHeader(titleKey, titleFallback, sub) {
    return `<div class="dg-gh">
        <button type="button" class="dg-back" data-dg-back aria-label="Back">${icon('back', 16)}</button>
        <div class="dg-t"><b>${esc(t ? t(titleKey) : titleFallback)}</b><span>${esc(sub || '')}</span></div>
        ${streakBadgeHtml()}
    </div>`;
}
function wireBack() {
    const b = _sheet.querySelector('[data-dg-back]');
    if (b) b.addEventListener('click', () => { teardownActiveGameMap(); renderHub(); });
}

async function shareText(text) {
    if (navigator.share) {
        try { await navigator.share({ text }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text); } catch (e) { /* le toast s'affiche quand même, geste déjà tenté */ }
    dgToast(t ? t('gamesCopied') : 'Copied!');
}
function shareDaySummary() {
    const dayKey = currentDayKey();
    const results = todayResults(dayKey);
    const lines = GAMES.filter(g => results[g.id]).map(g => `${t ? t(g.nameKey) : g.id}: ${results[g.id].label}`);
    shareText(`Screen To Street — Daily games #${dayNumber(dayKey)}\n${lines.join('\n')}\nTotal: ${totalScoreOf(results)}/3000 🗺️`);
}

// ---------- Mini-cartes Leaflet (Spot It / Trip Puzzle) ----------
let _activeGameMap = null;
function teardownActiveGameMap() {
    if (_activeGameMap) { try { _activeGameMap.remove(); } catch (e) {} _activeGameMap = null; }
}

// ===================================================================
// 1. SPOT IT
// ===================================================================
function openGame(id) {
    if (id === 'spot') return openSpot();
    if (id === 'trip') return openTrip();
    if (id === 'near') return openNear();
}
// Petit état de chargement pendant l'attente de dayContent() (quasi instantané en
// pratique, le hub a déjà préchauffé le cache — voir openHub()) : évite un sheet vide
// le temps que ensureVerifiedIdsLoaded() se résolve.
function renderLoading(titleKey, titleFallback) {
    render(gamePanelHeader(titleKey, titleFallback) + `<div class="dg-empty">…</div>`);
    wireBack();
}

async function openSpot() {
    const dayKey = currentDayKey();
    const already = todayResults(dayKey).spot;
    renderLoading('gamesSpotName', 'Spot It');
    const content = (await dayContent(dayKey)).spot;
    if (!_sheet.classList.contains('open')) return; // le hub a été fermé pendant l'attente
    if (already) return spotResultScreen(content ? content.loc : null, already);
    if (!content) {
        render(gamePanelHeader('gamesSpotName', 'Spot It') + `<div class="dg-empty">${esc(t ? t('gamesNoDataToday') : 'No location available for today — try again tomorrow.')}</div>`);
        wireBack();
        return;
    }

    render(gamePanelHeader('gamesSpotName', 'Spot It', `#${dayNumber(dayKey)}`) + `
        <div class="dg-photo" style="background-image:url(${esc(content.loc.img)})"></div>
        <p class="dg-p">${esc(t ? t('gamesSpotIntro') : 'Look at the photo, then tap the map where you think it was taken. The closer you are, the more points you get.')}</p>
        <div class="dg-mini" id="dg-spot-map" style="height:300px;margin-top:10px"></div>
        <button type="button" class="dg-big" id="dg-spot-confirm" disabled>${esc(t ? t('gamesConfirmGuess') : 'Confirm')}</button>
    `);
    wireBack();
    let guess = null, answerMarker = null, guessMarker = null, line = null;
    const map2 = L.map('dg-spot-map', { zoomControl: true, attributionControl: false, worldCopyJump: true }).setView([20, 10], 2);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18 }).addTo(map2);
    _activeGameMap = map2;
    map2.on('click', e => {
        guess = e.latlng;
        if (guessMarker) map2.removeLayer(guessMarker);
        guessMarker = L.circleMarker(guess, { radius: 8, color: '#2E3644', weight: 3, fillColor: '#2E3644', fillOpacity: 1 }).addTo(map2);
        document.getElementById('dg-spot-confirm').disabled = false;
    });
    document.getElementById('dg-spot-confirm').addEventListener('click', () => {
        if (!guess) return;
        const d = haversineKm(guess.lat, guess.lng, content.loc.lat, content.loc.lng);
        const pts = Math.min(1000, Math.max(0, Math.round(1000 * Math.exp(-d / 1500))));
        answerMarker = L.circleMarker([content.loc.lat, content.loc.lng], { radius: 8, color: '#D42759', weight: 3, fillColor: '#D42759', fillOpacity: 1 }).addTo(map2);
        line = L.polyline([guess, [content.loc.lat, content.loc.lng]], { color: '#D42759', weight: 3, dashArray: '8 8' }).addTo(map2);
        map2.fitBounds(line.getBounds(), { padding: [30, 30] });
        const label = `${Math.round(d).toLocaleString('en-US')} km · ${pts} pts`;
        recordResult('spot', { label: `${pts} pts`, pts, distanceKm: Math.round(d), locId: content.loc.id });
        setTimeout(() => spotResultScreen(content.loc, { label: `${pts} pts`, pts, distanceKm: Math.round(d) }), 600);
    });
}
function spotResultScreen(loc, result) {
    teardownActiveGameMap();
    const d = result.distanceKm;
    const titleKey = d < 50 ? 'gamesSpotOn' : (d < 500 ? 'gamesSpotClose' : 'gamesSpotNice');
    const titleFallback = d < 50 ? 'Spot on!' : (d < 500 ? 'So close!' : 'Nice try!');
    render(gamePanelHeader('gamesSpotName', 'Spot It', `#${dayNumber(currentDayKey())} · ${t ? t(titleKey) : titleFallback}`) + `
        <div class="dg-score">
            <div><b>${d.toLocaleString('en-US')} km</b><span>${esc(t ? t('gamesFromReal') : 'from the real place')}</span></div>
            <div><b>${result.pts}</b><span>${esc(t ? t('gamesPointsOutOf') : 'points / 1000')}</span></div>
        </div>
        <div class="dg-ans" id="dg-spot-ans">
            <div class="dg-th" style="background-image:url(${esc(loc.img)})"></div>
            <div><b>${esc(loc.name)}</b><span>${esc([loc.city, loc.country].filter(Boolean).join(', '))}</span></div>
        </div>
        <button type="button" class="dg-big" data-dg-share>${icon('share', 14)} ${esc(t ? t('gamesShareScore') : 'Share my score')}</button>
        <button type="button" class="dg-big sec" data-dg-tohub>${esc(t ? t('gamesBackToHub') : 'Back to daily games')}</button>
    `);
    wireBack();
    const ansCard = document.getElementById('dg-spot-ans');
    if (ansCard) ansCard.addEventListener('click', () => { closeHub(); if (typeof window.openDetailsPanel === 'function') window.openDetailsPanel(loc.id); });
    _sheet.querySelector('[data-dg-share]').addEventListener('click', () => shareText(`Spot It #${dayNumber(currentDayKey())} · ${result.pts} pts on Screen To Street`));
    _sheet.querySelector('[data-dg-tohub]').addEventListener('click', renderHub);
}

// ===================================================================
// 2. TRIP PUZZLE
// ===================================================================
function routeLengthKm(locs, order) {
    let total = 0;
    for (let i = 1; i < order.length; i++) {
        const a = locs[order[i - 1]], b = locs[order[i]];
        total += haversineKm(a.lat, a.lng, b.lat, b.lng);
    }
    return total;
}
function permutations(arr) {
    if (arr.length < 2) return [arr];
    const out = [];
    arr.forEach((x, i) => {
        const rest = arr.slice(0, i).concat(arr.slice(i + 1));
        permutations(rest).forEach(p => out.push([x].concat(p)));
    });
    return out;
}
async function openTrip() {
    const dayKey = currentDayKey();
    const already = todayResults(dayKey).trip;
    renderLoading('gamesTripName', 'Trip Puzzle');
    const content = (await dayContent(dayKey)).trip;
    if (!_sheet.classList.contains('open')) return;
    if (!content) {
        render(gamePanelHeader('gamesTripName', 'Trip Puzzle') + `<div class="dg-empty">${esc(t ? t('gamesNoDataToday') : 'No eligible city today — try again tomorrow.')}</div>`);
        wireBack();
        return;
    }
    const locs = content.locs;
    const bestOrder = [0].concat(permutations([1, 2, 3, 4]).reduce((best, perm) => {
        const len = routeLengthKm(locs, [0].concat(perm));
        return (best === null || len < best.len) ? { len, perm } : best;
    }, null).perm);
    const bestLen = routeLengthKm(locs, bestOrder);

    if (already) return tripResultScreen(locs, already, bestLen);

    render(gamePanelHeader('gamesTripName', 'Trip Puzzle', `#${dayNumber(dayKey)} · ${esc(content.city)}`) + `
        <p class="dg-hint" id="dg-trip-hint">${t4Games('gamesTripStart', 'Start at {n} · visit all 5 in the shortest order', locs[0].name)}</p>
        <div class="dg-mini" id="dg-trip-map" style="height:280px"></div>
        <div class="dg-score" id="dg-trip-score"><div><b id="dg-trip-len">0 km</b><span>${esc(t ? t('gamesYourRoute') : 'your route')}</span></div><div><b>?</b><span>${esc(t ? t('gamesShortestRoute') : 'shortest route')}</span></div></div>
        <button type="button" class="dg-big sec" id="dg-trip-reset">${esc(t ? t('gamesRestart') : 'Restart')}</button>
    `);
    wireBack();

    // BUG corrigé (demande du 12/12/2026, "tracé en glissant") : la v1 utilisait les
    // marqueurs Leaflet natifs (clic = ajout). Ici, les marqueurs deviennent purement
    // visuels (divIcon, interactive:false) et le tracé au doigt/souris est géré À LA
    // MAIN via Pointer Events sur le conteneur de la carte, en convertissant écran <->
    // coordonnées via latLngToContainerPoint()/containerPointToLatLng() — ça évite tout
    // conflit avec les gestes natifs de Leaflet (pan/zoom/tap), qui sont de toute façon
    // désactivés ci-dessous puisque la vue reste fixe (fitBounds une seule fois).
    const map2 = L.map('dg-trip-map', {
        zoomControl: false, attributionControl: false,
        dragging: false, tap: false, touchZoom: false, doubleClickZoom: false, scrollWheelZoom: false, boxZoom: false, keyboard: false
    }).setView([locs[0].lat, locs[0].lng], 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18 }).addTo(map2);
    const bounds = L.latLngBounds(locs.map(l => [l.lat, l.lng]));
    map2.fitBounds(bounds, { padding: [26, 26] });
    _activeGameMap = map2;

    const container = map2.getContainer();
    container.style.touchAction = 'none';
    container.style.userSelect = 'none';
    container.style.cursor = 'pointer';

    let order = [0];
    let dotMarkers = [], pulseMarker = null, solidPoly = null, livePoly = null;
    let dragging = false, livePoint = null;

    function makeDotIcon(i, picked, pos) {
        const isStart = i === 0;
        return L.divIcon({
            className: '', html: `<div class="dg-trip-dot ${picked ? 'on' : ''}">${picked ? `<span class="num">${pos + 1}</span>` : ''}</div><div class="dg-trip-label ${isStart ? 'left' : 'below'}">${esc(locs[i].name)}</div>`,
            iconSize: [16, 16], iconAnchor: [8, 8]
        });
    }
    function draw() {
        dotMarkers.forEach(m => map2.removeLayer(m));
        dotMarkers = [];
        if (pulseMarker) { map2.removeLayer(pulseMarker); pulseMarker = null; }
        if (solidPoly) { map2.removeLayer(solidPoly); solidPoly = null; }
        if (livePoly) { map2.removeLayer(livePoly); livePoly = null; }

        const done = order.length === 5;
        const tail = order[order.length - 1];
        locs.forEach((l, i) => {
            const pos = order.indexOf(i);
            const m = L.marker([l.lat, l.lng], { icon: makeDotIcon(i, pos > -1, pos), interactive: false, keyboard: false }).addTo(map2);
            dotMarkers.push(m);
        });
        if (!done && !dragging) {
            const tl = locs[tail];
            pulseMarker = L.marker([tl.lat, tl.lng], { icon: L.divIcon({ className: '', html: '<div class="dg-trip-pulse"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }), interactive: false }).addTo(map2);
        }
        if (order.length > 1) {
            solidPoly = L.polyline(order.map(i => [locs[i].lat, locs[i].lng]), { color: '#D42759', weight: 3 }).addTo(map2);
        }
        if (dragging && livePoint && !done) {
            const tl = locs[tail];
            livePoly = L.polyline([[tl.lat, tl.lng], map2.containerPointToLatLng(livePoint)], { color: '#D42759', weight: 3, dashArray: '2 7' }).addTo(map2);
        }
        const len = routeLengthKm(locs, order);
        const lenEl = document.getElementById('dg-trip-len');
        if (lenEl) lenEl.textContent = `${len.toFixed(1)} km`;
        const hintEl = document.getElementById('dg-trip-hint');
        if (hintEl) hintEl.textContent = done ? '' : (order.length === 1
            ? t4Games('gamesTripStart', 'Start at {n} · visit all 5 in the shortest order', locs[0].name)
            : (t ? t('gamesTripContinue') : 'Keep sliding from your last stop. Lift your finger anytime, then continue from the last stop.'));
    }

    // Position du pointeur RELATIVE au conteneur de la carte (pas la page entière).
    function containerPoint(e) {
        const rect = container.getBoundingClientRect();
        return L.point(e.clientX - rect.left, e.clientY - rect.top);
    }
    // Zone de détection généreuse (~17px) autour du centre-écran de chaque lieu,
    // indépendante de la taille VISUELLE du point (8px) — plus facile au doigt.
    function hitTest(p) {
        let best = null, bestDist = 17;
        locs.forEach((l, i) => {
            const cp = map2.latLngToContainerPoint([l.lat, l.lng]);
            const d = cp.distanceTo(p);
            if (d < bestDist) { bestDist = d; best = i; }
        });
        return best;
    }
    function addToOrder(i) {
        order.push(i);
        if (order.length === 5) {
            dragging = false;
            draw();
            const len = routeLengthKm(locs, order);
            const pts = (len - bestLen < 0.05) ? 1000 : Math.round(1000 * bestLen / len);
            const result = { label: `${pts} pts`, pts, order: order.slice(), city: content.city, lenKm: Math.round(len * 10) / 10 };
            recordResult('trip', result);
            setTimeout(() => tripResultScreen(locs, result, bestLen), 450);
        } else {
            draw();
        }
    }
    container.addEventListener('pointerdown', e => {
        if (order.length === 5) return;
        const p = containerPoint(e);
        const h = hitTest(p);
        const tail = order[order.length - 1];
        if (h === null) return;
        if (h !== tail) {
            if (order.includes(h)) return; // déjà visité : ignore (pas de retour en arrière)
            addToOrder(h);
        }
        if (order.length < 5) {
            dragging = true; livePoint = p;
            try { container.setPointerCapture(e.pointerId); } catch (_) {}
        }
        draw();
        e.preventDefault();
    });
    container.addEventListener('pointermove', e => {
        if (!dragging) return;
        livePoint = containerPoint(e);
        const h = hitTest(livePoint);
        if (h !== null && !order.includes(h)) addToOrder(h);
        else draw();
    });
    const endDrag = () => { if (!dragging) return; dragging = false; livePoint = null; draw(); };
    container.addEventListener('pointerup', endDrag);
    container.addEventListener('pointercancel', endDrag);

    draw();
    const resetBtn = document.getElementById('dg-trip-reset');
    if (resetBtn) resetBtn.addEventListener('click', () => { order = [0]; dragging = false; livePoint = null; draw(); });
}
function tripResultScreen(locs, result, bestLen) {
    teardownActiveGameMap();
    const perfect = result.lenKm - bestLen < 0.05;
    render(gamePanelHeader('gamesTripName', 'Trip Puzzle', `#${dayNumber(currentDayKey())} · ${esc(result.city)}`) + `
        <div class="dg-score">
            <div><b>${result.lenKm} km</b><span>${esc(t ? t('gamesYourRoute') : 'your route')}</span></div>
            <div><b>${bestLen.toFixed(1)} km</b><span>${esc(t ? t('gamesShortestRoute') : 'shortest route')}</span></div>
        </div>
        <div class="dg-bigscore"><b>${result.pts} pts</b><span>${perfect ? esc(t ? t('gamesPerfectRoute') : 'Perfect route!') : ''}</span></div>
        <button type="button" class="dg-big" data-dg-share>${icon('share', 14)} ${esc(t ? t('gamesShareScore') : 'Share my score')}</button>
        <button type="button" class="dg-big sec" id="dg-trip-addtrip">${esc(t ? t('gamesAddToTrips') : 'Add this route to my Trips')}</button>
        <button type="button" class="dg-big sec" data-dg-tohub>${esc(t ? t('gamesBackToHub') : 'Back to daily games')}</button>
    `);
    wireBack();
    _sheet.querySelector('[data-dg-share]').addEventListener('click', () => shareText(`Trip Puzzle · ${result.pts} pts in ${result.city} on Screen To Street`));
    _sheet.querySelector('[data-dg-tohub]').addEventListener('click', renderHub);
    const addBtn = document.getElementById('dg-trip-addtrip');
    if (addBtn) addBtn.addEventListener('click', () => {
        if (typeof getMyTripsList !== 'function' || typeof syncTrips !== 'function') { dgToast(t ? t('gamesTripsUnavailable') : 'Trips unavailable'); return; }
        const dayCount = 1;
        const newTrip = {
            id: 'trip-games-' + Date.now(), name: `Trip Puzzle — ${result.city}`, dateType: 'duration', duration: '', startDate: '', endDate: '',
            days: [result.order.map(i => locs[i].id)],
            group: '', member: '', country: locs[0].country || '', city: result.city, categories: [],
            homeBase: null, homeBaseLabel: '', homeBaseAddress: '', accommodation: null
        };
        const trips = getMyTripsList();
        trips.push(newTrip);
        try { localStorage.setItem('myTrips', JSON.stringify(trips)); } catch (e) {}
        syncTrips(trips);
        dgToast(t ? t('gamesAddedToTrips') : 'Route added to My Trips');
        addBtn.disabled = true;
    });
}

// ===================================================================
// 3. CLOSER TO SEOUL
// ===================================================================
// Gabarit générique à variables nommées (ex: {city}) — t4Games() plus haut ne gère que
// {n}, conservé tel quel ailleurs pour ne pas toucher au code v1 qui fonctionne déjà.
function trVars(key, fallbackTpl, vars) {
    const raw = (typeof t === 'function' ? t(key) : null) || fallbackTpl;
    return raw.replace(/\{(\w+)\}/g, (_, k) => (vars && vars[k] != null) ? vars[k] : '');
}
function cityChipHtml(city) {
    return `<div class="dg-citychip">${icon('near', 14)}${esc(city.n)}</div>`;
}
async function openNear() {
    const dayKey = currentDayKey();
    const already = todayResults(dayKey).near;
    renderLoading('gamesNearName', 'Closer To');
    const content = (await dayContent(dayKey)).near;
    if (!_sheet.classList.contains('open')) return;
    if (already) return nearResultScreen(already, content ? content.city : null, true);
    if (!content) {
        render(gamePanelHeader('gamesNearName', 'Closer To') + `<div class="dg-empty">${esc(t ? t('gamesNoDataToday') : 'Not enough locations today — try again tomorrow.')}</div>`);
        wireBack();
        return;
    }
    playNearRound(content, true);
}
// `scored` : seule la PREMIÈRE partie du jour (depuis le hub, pas encore jouée) compte
// pour le classement (demande du 12/12/2026, "seule la première partie du jour
// compte") — "Play again" (depuis l'écran de résultat) relance une partie identique
// dans son déroulé déterministe mais n'écrase jamais le résultat déjà enregistré.
function playNearRound(content, scored) {
    const city = content.city;
    let streak = 0;
    function dist(l) { return haversineKm(city.lat, city.lng, l.lat, l.lng); }
    function pickPair() {
        const pool = content.pool;
        let a, b, tries = 0;
        do {
            a = pool[Math.floor(content.rng() * pool.length)];
            b = pool[Math.floor(content.rng() * pool.length)];
            tries++;
        } while (tries < 300 && (a === b || Math.abs(dist(a) - dist(b)) < Math.max(20, 0.04 * Math.min(dist(a), dist(b)))));
        return [a, b];
    }
    const title = () => gamePanelHeader('gamesNearName', 'Closer To', trVars('gamesNearCityTitle', 'Closer to {city}', { city: city.n }));
    function round() {
        const [a, b] = pickPair();
        const da = dist(a), db = dist(b);
        const card = (l, k) => `<button type="button" class="dg-vsb" data-dg-pick="${k}">
                <b>${esc(l.name)}</b><span>${esc([l.city, l.country].filter(Boolean).join(', '))}</span>
            </button>`;
        render(title() + `
            ${cityChipHtml(city)}
            <div class="dg-bigscore"><b>${streak}</b><span>${esc(t ? t('gamesInARow') : 'in a row')}</span></div>
            <p class="dg-hint">${esc(t ? t('gamesNearPrompt') : 'Which place is closer?')}</p>
            <div class="dg-vs">${card(a, 0)}<div class="dg-orr">${esc(t ? t('gamesOr') : 'OR')}</div>${card(b, 1)}</div>
        `);
        wireBack();
        _sheet.querySelectorAll('[data-dg-pick]').forEach(btn => btn.addEventListener('click', () => {
            const k = Number(btn.dataset.dgPick);
            const correct = (da < db ? 0 : 1) === k;
            if (correct) streak++;
            roundReveal([a, b], k, correct);
        }));
    }
    function roundReveal(pair, picked, correct) {
        const [a, b] = pair;
        const da = dist(a), db = dist(b);
        render(title() + `
            ${cityChipHtml(city)}
            <div class="dg-bigscore"><b>${streak}</b><span>${esc(t ? t('gamesInARow') : 'in a row')}</span></div>
            <div class="dg-vs">
                <button type="button" class="dg-vsb ${da <= db ? 'ok' : (picked === 0 ? 'ko' : '')}" disabled><b>${esc(a.name)}</b><span>${esc([a.city, a.country].filter(Boolean).join(', '))} · ${trVars('gamesNearKmFrom', '{d} km from {city}', { d: Math.round(da).toLocaleString('en-US'), city: city.n })}</span></button>
                <div class="dg-orr">${esc(t ? t('gamesOr') : 'OR')}</div>
                <button type="button" class="dg-vsb ${db <= da ? 'ok' : (picked === 1 ? 'ko' : '')}" disabled><b>${esc(b.name)}</b><span>${esc([b.city, b.country].filter(Boolean).join(', '))} · ${trVars('gamesNearKmFrom', '{d} km from {city}', { d: Math.round(db).toLocaleString('en-US'), city: city.n })}</span></button>
            </div>
            <button type="button" class="dg-big" id="dg-near-next">${correct ? esc(t ? t('gamesNextRound') : 'Next') : esc(t ? t('gamesSeeResult') : 'See result')}</button>
        `);
        wireBack();
        document.getElementById('dg-near-next').addEventListener('click', () => {
            if (!correct) {
                const result = { label: `${streak} ${t ? t('gamesInARow') : 'in a row'}`, streak, pts: Math.min(1000, streak * 100) };
                if (scored) recordResult('near', result);
                nearResultScreen(result, city, false);
                return;
            }
            round();
        });
    }
    round();
}
function nearResultScreen(result, city, locked) {
    render(gamePanelHeader('gamesNearName', 'Closer To', city ? trVars('gamesNearCityTitle', 'Closer to {city}', { city: city.n }) : '') + `
        ${city ? cityChipHtml(city) : ''}
        <div class="dg-bigscore"><b>${result.streak}</b><span>${esc(t ? t('gamesInARow') : 'in a row')}</span></div>
        <p class="dg-p">${esc(t ? t('gamesNearDone') : "That's your scored result for today — come back tomorrow for a new round!")}</p>
        <button type="button" class="dg-big" data-dg-share>${icon('share', 14)} ${esc(t ? t('gamesShareScore') : 'Share my score')}</button>
        <button type="button" class="dg-big sec" id="dg-near-again">${esc(t ? t('gamesPlayAgain') : 'Play again')}</button>
        <button type="button" class="dg-big sec" data-dg-tohub>${esc(t ? t('gamesBackToHub') : 'Back to daily games')}</button>
    `);
    wireBack();
    const againBtn = document.getElementById('dg-near-again');
    if (againBtn && city) againBtn.addEventListener('click', async () => {
        const content = (await dayContent(currentDayKey())).near;
        if (content) playNearRound(content, false);
    });
    _sheet.querySelector('[data-dg-share]').addEventListener('click', () => shareText(`Closer To${city ? ' ' + city.n : ''} · ${result.streak} in a row on Screen To Street`));
    _sheet.querySelector('[data-dg-tohub]').addEventListener('click', renderHub);
}

// ---------- Minuit local : renouvellement sans recharger la page ----------
let _midnightTimer = null;
function scheduleMidnightRollover() {
    clearTimeout(_midnightTimer);
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 2);
    _midnightTimer = setTimeout(onNewDay, Math.max(1000, next - now));
}
let _lastKnownDayKey = null;
function onNewDay() {
    const k = currentDayKey();
    if (k === _lastKnownDayKey) { scheduleMidnightRollover(); return; }
    _lastKnownDayKey = k;
    Object.keys(_dayContentCache).forEach(key => { if (key !== k) delete _dayContentCache[key]; });
    hideTip();
    try { localStorage.removeItem('s2s_games_tip_shown'); } catch (e) {}
    refreshFab();
    if (_sheet && _sheet.classList.contains('open')) { teardownActiveGameMap(); renderHub(); }
    scheduleMidnightRollover();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) onNewDay(); });

// ---------- Initialisation ----------
// Partie légère (pastille + bulle) : immédiate. Le reste (hub, jeux, cartes Leaflet)
// ne s'initialise qu'à l'ouverture du hub (buildShell()/dayContent() appelés
// paresseusement depuis openHub()/openGame()), comme demandé.
function init() {
    _lastKnownDayKey = currentDayKey();
    loadStore().then(() => { buildFabButton(); });
    if (!_fabBtn) buildFabButton(); // affichage immédiat, ne bloque pas sur le chargement cloud
    scheduleMidnightRollover();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

// ---------- Pont vers leaderboard.js ----------
// leaderboard.js est un script classique SÉPARÉ (fichier dédié, demande du 12/12/2026),
// chargé juste après celui-ci — chacun garde sa propre IIFE/portée privée pour ne pas
// tout mélanger dans un seul fichier géant, mais le classement a besoin de réutiliser
// la coquille du hub (scrim/sheet/toast), les icônes, le total du jour, etc. plutôt que
// de les dupliquer. `openLeaderboard` est rempli par leaderboard.js lui-même une fois
// chargé (scripts defer, donc dans l'ordre du document — ce fichier s'exécute avant).
window.DailyGames = {
    render, wireBack, gamePanelHeader, esc, icon, shareText, dgToast, closeHub, renderHub, hideTip,
    GAMES, recordResult, todayResults, currentDayKey, dayNumber, haversineKm, totalScoreOf,
    streakBadgeHtml, trVars,
    getStreak: () => _store.streak || 0,
    openLeaderboard: null
};

})();
