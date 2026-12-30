// Génère les versions minifiées (.min.js / .min.css) des fichiers JS/CSS partagés à
// la racine du dépôt (demande du 05/12/2026, "temps de chargement très long, surtout
// sur mobile"). Les fichiers sources restent la référence pour toute édition future —
// ne jamais éditer un .min.* à la main, relancer ce script à la place.
//
//   node scripts/minify.js
// (ou via npm run build:minify, voir package.json)
//
// sw.js est volontairement exclu : c'est un Service Worker enregistré par son nom
// exact ('sw.js', voir script.js) — le renommer casserait son enregistrement, et son
// propre poids n'est pas le problème ici (voir ses commentaires sur CACHE_VERSION).
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

const JS_FILES = [
    'artists-content.js', 'countries.js', 'country-borders.js', 'destinations-content.js',
    'firebase-init.js', 'games.js', 'itinerary.js', 'leaderboard.js', 'locations-data.js', 'map-tour.js', 'mei-onboarding.js',
    'page-loader.js', 'place-sheet.js', 'script.js', 'tour-mode.js', 'visited-map-data.js',
    'welcome-script.js',
];
const CSS_FILES = ['style.css', 'welcome-style.css', 'mei-onboarding.css', 'games.css'];

// locations-data-light.js (demande du 30/12/2026, "améliore le temps de chargement du
// site") : locations-data.js pèse ~1,4Mo minifié, surtout à cause de practicalInfo/
// tipsList/recreatedPhotos/directions/storyImage/tip (infos pratiques, conseils, galerie
// "Mei's Pictures", story image...) — des champs que seules les 3 pages carte
// (map.html/map-artists.html/map-destinations.html, fiche lieu complète via
// renderLocationRichContent() dans script.js) et admin.html (formulaire d'édition) lisent
// réellement. wishlist.html/visited.html/account.html/settings.html/badges.html/
// friends.html/payment.html/profile.html n'ont besoin que du reste (nom/coordonnées/
// catégorie/fullDescription pour la modale générique openLocModal()...) — trips.html et
// feed.html gardent le fichier complet (itinéraire auto-généré via loc.directions pour le
// premier, galerie recreatedPhotos pour le second). Régénéré ICI, à partir de
// locations-data.js, à chaque build : locations-data.js lui-même reste la seule source de
// vérité (réexporté depuis Firestore par admin-scripts/export-locations.js), jamais édité
// à la main ni dupliqué.
const LOCATIONS_LIGHT_HEAVY_FIELDS = ['practicalInfo', 'tipsList', 'recreatedPhotos', 'recreatedPhoto', 'directions', 'storyImage', 'tip'];
function generateLocationsLight() {
    const srcPath = path.join(ROOT, 'locations-data.js');
    const raw = fs.readFileSync(srcPath, 'utf8');
    const jsonPart = raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1);
    const locs = JSON.parse(jsonPart);
    const light = locs.map(loc => {
        const out = {};
        for (const k in loc) { if (!LOCATIONS_LIGHT_HEAVY_FIELDS.includes(k)) out[k] = loc[k]; }
        return out;
    });
    const header = '// ==========================================\n'
        + '// AUTO-GÉNÉRÉ — NE PAS ÉDITER À LA MAIN.\n'
        + '// ==========================================\n'
        + '// Régénéré par scripts/minify.js (npm run build:minify) à partir de\n'
        + '// locations-data.js, en retirant ' + LOCATIONS_LIGHT_HEAVY_FIELDS.join('/') + '\n'
        + '// — voir le commentaire au-dessus de generateLocationsLight() dans ce script pour\n'
        + '// la liste des pages qui chargent cette version allégée. locations-data.js reste\n'
        + '// la seule source de vérité ; ne jamais éditer ce fichier-ci directement.\n';
    const destPath = path.join(ROOT, 'locations-data-light.js');
    fs.writeFileSync(destPath, header + 'window.STATIC_LOCATIONS = ' + JSON.stringify(light) + ';\n', 'utf8');
    const before = fs.statSync(srcPath).size;
    const after = fs.statSync(destPath).size;
    const pct = (100 * (1 - after / before)).toFixed(1);
    console.log(`  locations-data-light.js généré depuis locations-data.js: ${before} -> ${after} octets (-${pct}%)`);
}

function minifyJs(file) {
    const src = path.join(ROOT, file);
    const dest = path.join(ROOT, file.replace(/\.js$/, '.min.js'));
    // --compress sans --mangle : on retire seulement commentaires/espaces, jamais les
    // noms de variables — le gain de taille d'un mangle est faible ici (pas le but) et
    // le risque de régression silencieuse (variable renommée différemment entre deux
    // fichiers qui communiquent via window.X) n'en vaut pas la peine.
    execFileSync(
        path.join(ROOT, 'node_modules', '.bin', 'terser'),
        [src, '--compress', '--comments=false', '-o', dest],
        { stdio: 'inherit' }
    );
    report(file, src, dest);
}

function minifyCss(file) {
    const src = path.join(ROOT, file);
    const dest = path.join(ROOT, file.replace(/\.css$/, '.min.css'));
    execFileSync(
        path.join(ROOT, 'node_modules', '.bin', 'cleancss'),
        ['-o', dest, src],
        { stdio: 'inherit' }
    );
    report(file, src, dest);
}

function report(file, src, dest) {
    const before = fs.statSync(src).size;
    const after = fs.statSync(dest).size;
    const pct = (100 * (1 - after / before)).toFixed(1);
    console.log(`  ${file}: ${before} -> ${after} octets (-${pct}%)`);
}

generateLocationsLight();
console.log('Minification JS...');
JS_FILES.concat(['locations-data-light.js']).forEach(minifyJs);
console.log('Minification CSS...');
CSS_FILES.forEach(minifyCss);
console.log('Terminé.');
