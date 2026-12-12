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

console.log('Minification JS...');
JS_FILES.forEach(minifyJs);
console.log('Minification CSS...');
CSS_FILES.forEach(minifyCss);
console.log('Terminé.');
