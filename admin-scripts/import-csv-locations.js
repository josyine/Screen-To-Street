// ==========================================
// Import en masse de lieux BTS depuis un CSV (demande du 11/12/2026, "ajoute tous les
// lieux de BTS ci joint qui n'existent pas déjà dans mon site").
// ==========================================
// Colonnes attendues (en-tête exact) : Liste, Lieu, Catégorie, Ville, Adresse, Note,
// Fermé définitivement.
//
// Utilise le SDK CLIENT (pas le SDK Admin) : aucun compte de service nécessaire, la règle
// Firestore sur `locationSubmissions` autorise déjà l'écriture publique (`create: if
// true`) — voir le commentaire au-dessus de window.submitLocationForReview dans
// firebase-init.js. Chaque lieu retenu est ajouté à `locationSubmissions` avec
// `status: 'pending'`, exactement comme une proposition de l'agent IA
// (example-ai-submission.js) : RIEN n'est publié directement, tout reste à relire et
// approuver à la main sur /admin.html.
//
// Dédoublonnage : réutilise duplicate-check.js (combineExistingLocations,
// loadApprovedLocations, normalizedNameKey) pour comparer aux 250 lieux "historiques"
// (historical-locations.json) + aux lieux déjà approuvés (Firestore, `newLocations`). Le
// géocodage (Nominatim) n'est pas accessible depuis ce type d'environnement serveur — donc
// le dédoublonnage normalement basé sur la DISTANCE GPS (voir duplicate-check.js) est ici
// remplacé par un dédoublonnage par ADRESSE (même ville + recouvrement significatif des
// mots de l'adresse). lat/lng ne sont JAMAIS devinés : chaque soumission part sans
// coordonnées, à compléter en relecture sur /admin.html (bouton "Geocode from address",
// ajouté le 11/12/2026 — voir admin.html, section Latitude/Longitude de la modale de
// relecture d'une soumission).
//
// Politique du site (rappel, IMPORTANT, voir example-ai-submission.js) : ne jamais
// inventer une adresse, une date, un lien ou un détail factuel. Le texte de chaque
// soumission est construit uniquement à partir des colonnes du CSV — jamais de détail
// ajouté qui n'y figure pas. Pour les lignes "RUN BTS!", la colonne Note ne donne qu'un
// numéro d'épisode + titre de segment, sans déroulé : le texte généré reste donc
// volontairement sobre pour ces lignes plutôt que d'inventer ce qui s'y est passé.
//
//   cd admin-scripts && npm install   (une fois)
//   node import-csv-locations.js <chemin.csv> --dry-run    # aperçu, n'écrit rien
//   node import-csv-locations.js <chemin.csv>               # écrit pour de vrai

const fs = require('fs');
const path = require('path');
const { initializeApp } = require('firebase/app');
const { getFirestore, collection, addDoc, serverTimestamp } = require('firebase/firestore');
const { combineExistingLocations, loadApprovedLocations, normalizedNameKey } = require('./duplicate-check');

const firebaseConfig = {
    apiKey: 'AIzaSyBa1e1JhWCxYI3fSWtVN6TsFiOnvxH7i5I',
    authDomain: 'screen-to-street-e29ff.firebaseapp.com',
    projectId: 'screen-to-street-e29ff',
    storageBucket: 'screen-to-street-e29ff.firebasestorage.app',
    messagingSenderId: '48854939735',
    appId: '1:48854939735:web:4f6264a5589ebbf5a70b12',
};

// ---------- CSV parsing (gère le BOM + les champs entre guillemets avec virgules) ----------
function parseCSV(text) {
    const clean = text.replace(/^﻿/, '');
    const lines = clean.split(/\r?\n/).filter((l) => l.length > 0);
    const header = splitCSVLine(lines[0]);
    return lines.slice(1).map((line) => {
        const cells = splitCSVLine(line);
        const obj = {};
        header.forEach((h, i) => { obj[h.trim()] = (cells[i] || '').trim(); });
        return obj;
    });
}
function splitCSVLine(line) {
    const result = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (inQuotes) {
            if (c === '"') {
                if (line[i + 1] === '"') { cur += '"'; i++; } else { inQuotes = false; }
            } else cur += c;
        } else if (c === '"') inQuotes = true;
        else if (c === ',') { result.push(cur); cur = ''; }
        else cur += c;
    }
    result.push(cur);
    return result;
}

// ---------- Normalisation / dédoublonnage par adresse ----------
function normalizeAddressTokens(address) {
    return (address || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        // "ro"/"gil"/"daero"/"no" : suffixes de rue coréens très génériques une fois
        // isolés par la tokenisation (ex: "Eonju-ro" -> "eonju","ro") — comptés comme un
        // token partagé entre deux rues DIFFÉRENTES qui finissent toutes les deux par "-ro"
        // (la quasi-totalité des rues de Séoul), gonflant le score sans rien prouver.
        .filter((t) => t.length > 1 && !['south', 'korea', 'seoul', 'city', 'district', 'gu', 'si', 'dong', 'ro', 'gil', 'daero', 'no'].includes(t));
}
// Deux adresses sont jugées "probablement le même lieu" si une bonne partie des tokens
// significatifs de la plus COURTE des deux adresses se retrouvent dans l'autre (ex: "27
// Apgujeong-ro 42-gil" est un sous-ensemble de "27 Apgujeong-ro 42-gil, Gangnam-gu, Seoul,
// South Korea"). Seuil à 0.6 : assez strict pour ne pas rapprocher deux adresses d'une même
// rue mais de numéros différents (peu de tokens partagés au-delà du nom de rue), assez
// souple pour absorber les variantes de ponctuation/ordre.
// BUG corrigé pendant le dry-run : certaines adresses existantes sont très génériques une
// fois les particules administratives filtrées (ex: "Gangnam District, Seoul, South Korea"
// -> un seul token "gangnam" significatif) — un score de 1.00 ne voulait alors rien dire
// (1 token sur 1 partagé, juste parce que "Gangnam" est un quartier immense partagé par
// des dizaines de lieux sans rapport). MIN_SIGNIFICANT_TOKENS impose qu'il reste assez de
// matière des DEUX côtés pour qu'un score élevé soit réellement significatif.
const MIN_SIGNIFICANT_TOKENS = 3;
function addressOverlapScore(a, b) {
    const ta = new Set(normalizeAddressTokens(a));
    const tb = new Set(normalizeAddressTokens(b));
    if (ta.size < MIN_SIGNIFICANT_TOKENS || tb.size < MIN_SIGNIFICANT_TOKENS) return 0;
    const shorter = ta.size <= tb.size ? ta : tb;
    const longer = ta.size <= tb.size ? tb : ta;
    let shared = 0;
    shorter.forEach((t) => { if (longer.has(t)) shared++; });
    return shared / shorter.size;
}
function findAddressDuplicate(candidate, existingLocations) {
    if (!candidate.address || !candidate.city) return null;
    const sameCity = existingLocations.filter(
        (l) => (l.city || '').toLowerCase().trim() === candidate.city.toLowerCase().trim()
    );
    // Seuil volontairement haut (0.85) : en cas de doute réel sur un doublon, la consigne
    // du site est d'inclure quand même la proposition plutôt que de la perdre
    // silencieusement — une vraie relecture humaine rejette un doublon sans dommage,
    // l'inverse (un lieu légitime jamais soumis) ne serait lui jamais rattrapé.
    let best = null;
    for (const loc of sameCity) {
        const score = addressOverlapScore(candidate.address, loc.address);
        if (score >= 0.95 && (!best || score > best.score)) best = { location: loc, score };
    }
    return best;
}

// ---------- Mapping Catégorie CSV -> taxonomie du site ----------
// Taxonomie réellement utilisée sur le site (vérifié dans historical-locations.json +
// newLocations) : Bon Voyage, Concert, Landmark, MV Location, Fashion, Cafe, Museum,
// Pop-up Store, Restaurant, Run BTS, Hotel. "Landmark" est le repli par défaut pour tout
// lieu public générique (parc, attraction touristique, gare, arrêt de bus...).
const CATEGORY_MAP = [
    [/hotel/i, 'Hotel'],
    [/caf[eé]/i, 'Cafe'],
    [/restaurant|sundae|soondae/i, 'Restaurant'],
    [/museum|gallery|exhibit/i, 'Museum'],
    [/library/i, 'Landmark'],
    [/.*/, 'Landmark'],
];
function mapCategory(csvCategory) {
    const main = (csvCategory || '').split('·')[0].trim();
    for (const [re, cat] of CATEGORY_MAP) if (re.test(main)) return cat;
    return 'Landmark';
}

// Overrides pour les lignes sans colonne Catégorie exploitable, ou dont le nom (souvent en
// coréen) révèle à lui seul le type réel de lieu mieux que ne le ferait un mot-clé
// générique — toujours basé sur ce que le nom/la colonne Note indique réellement, jamais
// une supposition en l'air.
const CATEGORY_OVERRIDES = {
    'THE PLAZA Seoul, Autograph Collection': 'Hotel',
    'Ondabile': 'Restaurant',
    'CJ Food World': 'Restaurant',
    'LINE FRIENDS Cafe and Store': 'Cafe',
    'HYBE INSIGHT': 'Museum',
    '앤게더 &Gather Cafe': 'Cafe',
};

// "Best Places in Seoul (BTS)" : chaque Note cite un ou plusieurs membres par leur nom
// (ex: `Jungkook: "..."`) — on retient le PREMIER nom cité comme membre associé (c'est
// lui qui recommande ce lieu), "All" si aucun nom n'est identifiable.
const KNOWN_MEMBERS = ['RM', 'Jin', 'Suga', 'J-Hope', 'Jimin', 'V', 'Jungkook'];
function extractMemberFromQuote(note) {
    for (const m of KNOWN_MEMBERS) {
        const re = new RegExp(`\\b${m.replace('-', '-?')}\\b\\s*:`, 'i');
        if (re.test(note)) return m;
    }
    return 'All';
}

// ---------- Construction du contenu d'une soumission à partir d'une ligne CSV ----------
function buildFullDescription(row, list) {
    const place = row['Lieu'];
    const city = row['Ville'] || '';
    const country = /korea/i.test(row['Adresse'] || '') || /seoul|yongin|gapyeong|inje|goyang|busan|cheonan|gwangyang|yangpyeong|uijeongbu|chuncheon|yangju|seongnam|gangneung|jeju/i.test(city)
        ? 'South Korea' : '';
    const catWord = (row['Catégorie'] || '').split('·')[0].trim().toLowerCase() || 'location';
    const locClause = country ? `in ${city}, ${country}` : `in ${city}`;
    const p1 = `<p>${place} is a ${catWord || 'location'} ${locClause}${row['Adresse'] ? `, at ${row['Adresse']}` : ''}.</p>`;

    let p2;
    if (list === 'RUN BTS!') {
        p2 = `<p>This is the filming location for ${row['Note']}, the Korean variety show Run BTS!.</p>`;
    } else if (row['Note'] && row['Note'].trim()) {
        p2 = `<p>${row['Note']}</p>`;
    } else {
        // Quelques lignes "Namjooning" n'ont pas de citation/source individuelle dans le
        // CSV (juste nom/ville/adresse) — plutôt qu'un paragraphe vide ou une visite
        // inventée, on formule honnêtement ce qu'on sait réellement : ce lieu fait partie
        // d'une liste commentée de sites d'art associés à RM, sans affirmer une visite
        // précise non sourcée.
        p2 = `<p>This venue is included in the "${list}" collection of art spaces publicly associated with RM.</p>`;
    }
    return { en: p1 + p2 };
}

function buildPracticalInfo(row) {
    if (!row['Ville']) return [];
    return [
        { title: { en: 'How to get there' }, text: { en: `Located in ${row['Ville']}${row['Adresse'] ? ` — address: ${row['Adresse']}` : ''}.` } },
    ];
}

function buildSubmission(row, list) {
    const closed = (row['Fermé définitivement'] || '').trim().toLowerCase() === 'oui';
    const name = closed ? `[CLOSED] ${row['Lieu']}` : row['Lieu'];
    const category = CATEGORY_OVERRIDES[row['Lieu']] || (list === 'RUN BTS!' ? 'Run BTS' : mapCategory(row['Catégorie']));
    const member = list === 'Namjooning in Korea' || list === 'Namjooning in the USA'
        ? 'RM'
        : (list === 'Best Places in Seoul (BTS)' ? extractMemberFromQuote(row['Note']) : 'All');
    const KOREAN_CITIES = /seoul|yongin|gapyeong|inje|goyang|busan|cheonan|gwangyang|yangpyeong|uijeongbu|chuncheon|yangju|seongnam|gangneung|jeju|hanam/i;
    const country = (/korea/i.test(row['Adresse'] || '') || KOREAN_CITIES.test(row['Ville'] || '')) ? 'South Korea'
        : (row['Ville'] === 'Houston' || row['Ville'] === 'Washington' || row['Ville'] === 'Marfa' || row['Ville'] === 'Beacon' || row['Ville'] === 'New York' || row['Ville'] === 'Gurnee') ? 'United States'
        : (row['Ville'] === 'Niagara' || row['Ville'] === 'Ontario (Canada)') ? 'Canada'
        : (row['Ville'] === 'Bangkok') ? 'Thailand' : '';

    return {
        name,
        group: 'BTS',
        member,
        country,
        city: (row['Ville'] || '').replace(/\s*\(.*\)$/, ''),
        category,
        year: '',
        address: row['Adresse'] || '',
        fullDescription: buildFullDescription(row, list),
        practicalInfo: buildPracticalInfo(row),
        tipsList: [],
        img: '',
        episodeLink: '',
        officialLink: '',
        youtubeUrl: '',
        tweetUrl: '',
        instagramUrl: '',
        facebookUrl: '',
        tiktokUrl: '',
        sourceNote: `Importé depuis une liste utilisateur ("${list}", CSV fourni le 11/12/2026) — coordonnées GPS à renseigner en relecture.`,
    };
}

// ---------- Programme principal ----------
async function main() {
    const args = process.argv.slice(2);
    const dryRun = args.includes('--dry-run');
    const csvPath = args.find((a) => !a.startsWith('--'));
    if (!csvPath) {
        console.error('Usage: node import-csv-locations.js <chemin.csv> [--dry-run]');
        process.exit(1);
    }

    const rows = parseCSV(fs.readFileSync(path.resolve(csvPath), 'utf8'));
    console.log(`CSV : ${rows.length} lignes lues.`);

    const historicalDataPath = path.join(__dirname, 'historical-locations.json');
    const approved = await loadApprovedLocations(firebaseConfig);
    const existing = combineExistingLocations(historicalDataPath, approved);
    // Liste étendue (avec adresses) pour le dédoublonnage par adresse, y compris les
    // entrées sans lat/lng (combineExistingLocations filtre dessus, mais une adresse peut
    // être comparée même sans coordonnées).
    const allHistoricalRaw = JSON.parse(fs.readFileSync(historicalDataPath, 'utf8'));
    const existingWithAddress = allHistoricalRaw.concat(approved).filter((l) => l.address);
    const existingNameKeys = new Set(existingWithAddress.map((l) => normalizedNameKey(l.name)).filter(Boolean));
    console.log(`Référence existante : ${allHistoricalRaw.length} historiques + ${approved.length} déjà approuvés.`);

    // Dédoublonnage INTERNE au CSV (même adresse exacte normalisée -> on fusionne, on garde
    // la première occurrence, on ajoute les Notes des occurrences suivantes à la suite).
    const byAddress = new Map();
    const mergedRows = [];
    for (const row of rows) {
        const key = `${(row['Ville'] || '').toLowerCase()}|${normalizeAddressTokens(row['Adresse']).join(' ')}`;
        if (key.trim() === '|' ) { mergedRows.push({ row, list: row['Liste'] }); continue; }
        if (byAddress.has(key)) {
            const prev = byAddress.get(key);
            if (row['Note'] && row['Note'] !== prev.row['Note']) {
                prev.row = Object.assign({}, prev.row, { Note: `${prev.row['Note']} ${row['Note']}` });
            }
            prev.mergedFrom = (prev.mergedFrom || []).concat(row['Lieu']);
        } else {
            const entry = { row, list: row['Liste'] };
            byAddress.set(key, entry);
            mergedRows.push(entry);
        }
    }
    const internalDupCount = rows.length - mergedRows.length;
    console.log(`Dédoublonnage interne au CSV (même adresse) : ${internalDupCount} ligne(s) fusionnée(s).`);

    const toSubmit = [];
    const skipped = [];
    for (const { row, list, mergedFrom } of mergedRows) {
        const nameKey = normalizedNameKey(row['Lieu']);
        if (nameKey && existingNameKeys.has(nameKey)) {
            skipped.push({ row, reason: 'nom déjà connu' });
            continue;
        }
        const addrDup = findAddressDuplicate({ city: row['Ville'], address: row['Adresse'] }, existingWithAddress);
        if (addrDup) {
            skipped.push({ row, reason: `adresse proche de "${addrDup.location.name}" (score ${addrDup.score.toFixed(2)})` });
            continue;
        }
        const sub = buildSubmission(row, list);
        if (mergedFrom) sub.sourceNote += ` Fusionné avec : ${mergedFrom.join(', ')}.`;
        toSubmit.push(sub);
    }

    console.log(`\n=== Résultat ===`);
    console.log(`À soumettre : ${toSubmit.length}`);
    console.log(`Écartés (doublons) : ${skipped.length}`);
    console.log(`\n--- Doublons écartés ---`);
    skipped.forEach((s) => console.log(`  SKIP "${s.row['Lieu']}" (${s.row['Liste']}) — ${s.reason}`));
    console.log(`\n--- À soumettre ---`);
    toSubmit.forEach((s) => console.log(`  SUBMIT "${s.name}" [${s.category}/${s.member}] — ${s.city}, ${s.country || '?'}`));

    if (dryRun) {
        console.log('\n(dry-run : rien écrit dans Firestore)');
        return;
    }

    const app = initializeApp(firebaseConfig, 'import-csv-locations-' + Date.now());
    const db = getFirestore(app);
    let written = 0;
    for (const sub of toSubmit) {
        await addDoc(collection(db, 'locationSubmissions'), Object.assign({}, sub, {
            status: 'pending',
            submittedAt: serverTimestamp(),
            submittedBy: 'Claude-CSV-Import',
        }));
        written++;
        console.log(`✓ Soumis : ${sub.name}`);
    }
    console.log(`\nTerminé : ${written} lieux ajoutés à la file de relecture (admin.html).`);
}

main().catch((e) => { console.error('Erreur :', e); process.exit(1); });
