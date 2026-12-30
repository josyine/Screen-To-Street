// ==========================================
// FIREBASE : INITIALISATION PARTAGÉE (toutes les pages de l'app)
// ==========================================
// Ce fichier est chargé en tant que <script type="module"> sur chaque page qui a
// besoin de lire/écrire des données de compte (map.html, trips.html, wishlist.html,
// et bientôt visited.html, account.html...). Il expose sur `window` tout ce dont
// script.js (un script classique, pas un module) a besoin pour parler à Firestore,
// via un pont simple : des fonctions globales + un événement "firebase-ready".
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.18.0/firebase-app.js";
import {
    getAuth,
    onAuthStateChanged,
    GoogleAuthProvider,
    signInWithPopup,
    signInWithCredential,
    signInWithEmailAndPassword,
    sendPasswordResetEmail,
    signOut,
    deleteUser,
    reauthenticateWithPopup,
    reauthenticateWithCredential,
    EmailAuthProvider,
    updatePassword
} from "https://www.gstatic.com/firebasejs/12.18.0/firebase-auth.js";
import { initializeFirestore, doc, getDoc, getDocs, collection, setDoc, deleteDoc, deleteField, increment, arrayUnion, arrayRemove, serverTimestamp, query, where, orderBy, limit, limitToLast, startAfter, documentId, onSnapshot, getCountFromServer, getAggregateFromServer, average } from "https://www.gstatic.com/firebasejs/12.18.0/firebase-firestore.js";
// Notifications push (demande du 05/10/2026) — isSupported() exclut proprement les
// navigateurs/contextes sans FCM (Safari iOS en PWA non installée, navigation privée...)
// au lieu de laisser getMessaging() lever une exception plus bas.
import { getMessaging, isSupported as isMessagingSupported, getToken, deleteToken } from "https://www.gstatic.com/firebasejs/12.18.0/firebase-messaging.js";

const firebaseConfig = {
    apiKey: "AIzaSyBa1e1JhWCxYI3fSWtVN6TsFiOnvxH7i5I",
    authDomain: "screen-to-street-e29ff.firebaseapp.com",
    projectId: "screen-to-street-e29ff",
    storageBucket: "screen-to-street-e29ff.firebasestorage.app",
    messagingSenderId: "48854939735",
    appId: "1:48854939735:web:4f6264a5589ebbf5a70b12"
};

// Clé VAPID (Web Push) — distincte de firebaseConfig.apiKey ci-dessus, propre à la
// MESSAGERIE (pas juste au projet Firebase). ACTION MANUELLE REQUISE (une seule fois) :
// Console Firebase > Paramètres du projet > Cloud Messaging > onglet "Web configuration"
// > "Générer une paire de clés" (si aucune n'existe encore) > coller la clé publique
// générée ci-dessous à la place de la chaîne vide. Tant que c'est vide, les notifications
// restent silencieusement désactivées (voir window.initPushNotifications plus bas) —
// aucune erreur bloquante, le reste du site continue de fonctionner normalement.
const VAPID_PUBLIC_KEY = 'BEFe8zj5pTYnJAaSmN7WzoYlr5H_iOCq2mTyTMEZO3KUM46QbCvLgJGBs3rIrszDKat10xBoBPECi69Qb-1YSuM';

// Sélecteur de texte à 4 langues (fr/en/es/ko), voir script.js pour le détail — ici
// `window.currentLang` est lu directement, puisque ce module n'a pas de `currentLang`
// de portée fichier comme script.js/welcome-script.js (script classique).
function t4(lang, fr, en, es, ko) {
    switch (lang) {
        case 'fr': return fr;
        case 'es': return es;
        case 'ko': return ko;
        default: return en;
    }
}

const firebaseApp = initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);
// BUG corrigé (demande répétée du 20/09/2026, "la page feed ne fonctionne toujours pas
// sur mobile... rien n'apparait dans Community et Mei's picture... connecté ET en version
// gratuite" — même symptôme sur les DEUX comptes, en navigation privée ET normale) :
// getFirestore() par défaut utilise un canal de streaming (WebChannel/gRPC-Web) pour
// parler à Firestore. Sur certains réseaux mobiles (proxy transparent d'opérateur,
// box/routeur, filtrage DNS/contenu), ce type de connexion longue durée est bloqué ou
// coupé silencieusement — sans erreur JS, la requête reste simplement pendante jusqu'à
// notre propre timeout (withTimeout() dans feed.html), d'où "la page s'affiche mais sans
// photos" malgré 4 correctifs précédents individuellement vérifiés (données, race
// condition, cache du Service Worker, CSS aspect-ratio) qui ne pouvaient rien changer à un
// problème de transport réseau. Comme ce blocage dépend du RÉSEAU (pas du compte ni du
// mode de navigation), il touche logiquement les deux comptes testés ET la navigation
// privée ET normale, sur mobile uniquement (desktop de l'utilisateur passant probablement
// par un réseau/box différent, moins susceptible d'interférer) — exactement le symptôme
// rapporté. experimentalAutoDetectLongPolling fait basculer automatiquement sur du
// long-polling HTTP classique (requêtes courtes et répétées, bien plus tolérant aux
// proxys/pare-feux) quand ce type de blocage est détecté, sans rien changer sur les
// réseaux qui fonctionnaient déjà avec le canal de streaming.
//
// BUG corrigé (demande du 07/10/2026, "sur mon ordinateur ça marche, mais sur un autre
// ordinateur ou sur téléphone il y a toujours 'Connection issue'") : la DÉTECTION
// automatique ci-dessus se fait via une sonde envoyée au tout premier appel Firestore —
// sur un réseau qui bloque ou coupe silencieusement le canal de streaming (voir
// l'explication au-dessus), cette sonde elle-même peut ne jamais aboutir proprement, donc
// le SDK ne bascule pas toujours à temps (ou pas du tout) sur le long-polling avant que
// syncUserData()/etc. plus bas n'échouent déjà — "toujours" (pas juste parfois) sur CES
// appareils précis pointe vers une détection qui ne se déclenche jamais sur leur réseau,
// plutôt qu'un simple problème intermittent. experimentalForceLongPolling retire cette
// détection et impose le long-polling dès le départ, pour TOUS les appareils — un peu
// moins réactif que le canal de streaming (latence de quelques centaines de ms en plus
// sur les mises à jour en temps réel, onSnapshot compris) mais ne dépend plus jamais d'une
// sonde réseau qui peut elle-même échouer.
const db = initializeFirestore(firebaseApp, {
    experimentalForceLongPolling: true,
    useFetchStreams: false
});
const googleProvider = new GoogleAuthProvider();

window.firebaseAuth = auth;
window.firebaseDb = db;
window.firebaseCurrentUser = null;

// Se connecter par pseudo (demande du 06/09/2026), en plus de l'e-mail — mêmes
// formulaires de connexion que map.html (popup "gate") et legal.html, qui appellent tous
// deux firebaseSignInEmail()/firebaseSendPasswordReset() ci-dessous : un seul endroit à
// corriger pour que la connexion par pseudo fonctionne partout. Voir resolveLoginEmail()
// dans welcome-script.js (page d'accueil, copie séparée car ce module n'y est pas chargé)
// pour l'explication complète de usernameLogin/{pseudo} -> {email} et pourquoi c'est une
// collection à part de `usernames` (jamais d'e-mail exposé en liste).
async function resolveLoginEmail(value) {
    const trimmed = (value || '').trim();
    if (!trimmed || trimmed.includes('@')) return trimmed;
    try {
        const snap = await getDoc(doc(db, 'usernameLogin', trimmed.toLowerCase()));
        return snap.exists() ? (snap.data().email || trimmed) : trimmed;
    } catch (e) {
        return trimmed;
    }
}

// Fonctions de connexion exposées globalement, pour que des pages qui n'ont pas
// leur propre module (map.html, legal.html...) puissent proposer un formulaire de
// connexion sans dupliquer toute la logique Firebase.
window.firebaseSignInEmail = async (emailOrUsername, password) => signInWithEmailAndPassword(auth, await resolveLoginEmail(emailOrUsername), password);

// BUG corrigé (demande du 10/12/2026, "fais fonctionner la connexion Google dans l'app
// App Store") : Google refuse explicitement signInWithPopup()/signInWithRedirect() depuis
// une WebView embarquée (message exact : "disallowed_useragent") — exactement le contexte
// dans lequel tourne le site une fois empaqueté avec Capacitor (voir ios-app/README.md).
// Sur le vrai site web (screentostreet.app), `window.Capacitor` n'existe pas : le chemin
// ci-dessous ne change donc RIEN pour les visiteurs normaux, qui continuent d'utiliser la
// popup habituelle. Dans l'app iOS, `@capacitor-firebase/authentication` ouvre la connexion
// Google NATIVEMENT (hors WebView, via l'app Google/Safari du téléphone) puis on "rejoue"
// le jeton obtenu dans le SDK Firebase JS classique via signInWithCredential — tout le
// reste du code (onAuthStateChanged, auth.currentUser, etc.) continue de fonctionner sans
// aucun changement, exactement comme avec signInWithPopup().
function isNativeApp() {
    return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
}
async function signInWithGoogleNative() {
    const { FirebaseAuthentication } = window.Capacitor.Plugins;
    const result = await FirebaseAuthentication.signInWithGoogle();
    const idToken = result.credential && result.credential.idToken;
    const accessToken = result.credential && result.credential.accessToken;
    if (!idToken) throw Object.assign(new Error('no-id-token'), { code: 'auth/no-id-token' });
    const credential = GoogleAuthProvider.credential(idToken, accessToken);
    return signInWithCredential(auth, credential);
}
window.firebaseSignInGoogle = () => isNativeApp() ? signInWithGoogleNative() : signInWithPopup(auth, googleProvider);
window.firebaseSendPasswordReset = async (emailOrUsername) => sendPasswordResetEmail(auth, await resolveLoginEmail(emailOrUsername));
// Vraie déconnexion Firebase (ferme la session), pas juste un nettoyage du localStorage.
// Dans l'app, on ferme aussi la session Google NATIVE (sinon la prochaine tentative de
// connexion peut ré-utiliser silencieusement le compte Google déjà choisi, sans jamais
// redemander lequel utiliser).
window.firebaseSignOut = async () => {
    if (isNativeApp() && window.Capacitor.Plugins.FirebaseAuthentication) {
        try { await window.Capacitor.Plugins.FirebaseAuthentication.signOut(); } catch (e) { /* on continue même si ça échoue */ }
    }
    return signOut(auth);
};

// Suppression définitive du compte : le document Firestore ET le compte
// d'authentification Firebase lui-même. Si Firebase exige une reconnexion récente
// (mesure de sécurité pour les actions sensibles) : pour un compte email/mot de passe,
// on demande le mot de passe avant de réessayer. `password` est optionnel : fourni
// seulement lors d'une deuxième tentative, une fois que la personne l'a saisi suite à
// l'erreur 'needs-password'.
//
// Pour un compte Google, on NE tente PAS reauthenticateWithPopup ici : ce code
// s'exécute après un premier `await doDelete()` qui a échoué, donc plusieurs ticks
// après le clic d'origine — la plupart des navigateurs ne considèrent alors plus
// l'ouverture d'une popup comme un geste utilisateur direct et la bloquent
// silencieusement (l'erreur qui en résulte, ex. 'auth/popup-blocked', ne correspond à
// aucun cas géré par l'appelant, d'où le message générique "Something went wrong"
// observé). On renvoie donc 'needs-google-reauth' pour que l'UI propose un bouton
// dédié : reauthenticateWithPopup sera alors appelée en tout premier, directement
// depuis le gestionnaire de clic de CE bouton (voir firebaseReauthenticateGoogleAndDelete
// ci-dessous), ce qui reste un geste utilisateur direct aux yeux du navigateur.
// Nettoyage Firestore avant suppression définitive du compte (voir doDelete() ci-dessous
// et le bouton Google équivalent plus bas) : deleteUser() (Firebase Auth) ne touche JAMAIS
// Firestore, un service complètement séparé — sans ce nettoyage explicite, l'entrée
// usernames/{pseudo} restait bloquée à jamais sur l'ancien uid (empêchant un nouveau
// compte de reprendre le même pseudo), et les conversations DM de ce compte restaient
// visibles/fantômes côté amis, avec impossibilité de les supprimer (demande du
// 06/09/2026 : "j'ai supprimé un utilisateur et la conversation existe encore"). Best-
// effort et volontairement silencieux sur erreur : chaque étape est indépendante, une
// erreur sur l'une ne doit jamais empêcher les autres ni bloquer la suppression du compte
// lui-même. Doit tourner AVANT la suppression de users/{uid} (a besoin d'y lire le pseudo
// et, via listMyFriends(), de la sous-collection friendIndex).
async function cleanupFirestoreBeforeAccountDeletion(uid) {
    let username = null;
    try {
        const snap = await getDoc(doc(db, 'users', uid));
        if (snap.exists()) username = snap.data().username || null;
    } catch (e) { /* tant pis, on continue sans libérer le pseudo */ }

    if (username) {
        const key = username.toLowerCase().trim();
        try {
            const unameSnap = await getDoc(doc(db, 'usernames', key));
            // Ne supprime que si l'entrée pointe bien vers CE compte (jamais celle d'un
            // autre compte qui aurait par ailleurs le même pseudo affiché localement).
            if (unameSnap.exists() && unameSnap.data().uid === uid) {
                await deleteDoc(doc(db, 'usernames', key));
            }
        } catch (e) { console.warn('Libération du pseudo échouée :', e); }
    }

    try {
        if (typeof window.listMyFriends === 'function') {
            const friends = await window.listMyFriends();
            await Promise.all(friends.map(f =>
                deleteDoc(doc(db, 'conversations', dmConversationId(uid, f.uid))).catch(() => {})
            ));
        }
    } catch (e) { console.warn('Suppression des conversations échouée :', e); }
}

window.firebaseDeleteAccount = async function (password) {
    const user = auth.currentUser;
    if (!user) throw Object.assign(new Error('not-authenticated'), { code: 'not-authenticated' });

    const doDelete = async () => {
        await cleanupFirestoreBeforeAccountDeletion(user.uid);
        try { await deleteDoc(doc(db, 'users', user.uid)); } catch (e) { /* on continue même si le document n'existe pas/plus */ }
        await deleteUser(user);
    };

    try {
        await doDelete();
    } catch (err) {
        if (err.code === 'auth/requires-recent-login') {
            const providerId = user.providerData[0] && user.providerData[0].providerId;
            if (providerId === 'google.com') {
                throw Object.assign(new Error('needs-google-reauth'), { code: 'needs-google-reauth' });
            } else if (password) {
                const cred = EmailAuthProvider.credential(user.email, password);
                await reauthenticateWithCredential(user, cred);
                await doDelete();
            } else {
                throw Object.assign(new Error('needs-password'), { code: 'needs-password' });
            }
        } else {
            throw err;
        }
    }
};

// Déclenchée directement par le clic sur le bouton "Confirm with Google" (geste
// utilisateur direct requis pour que la popup Google ne soit pas bloquée par le
// navigateur) : ré-authentifie puis relance la suppression, sans repasser par
// firebaseDeleteAccount ni par un quelconque await intermédiaire avant l'appel popup.
// Même correctif que window.firebaseSignInGoogle ci-dessus (popup impossible dans la
// WebView de l'app iOS) : dans l'app, on redemande une connexion Google native et on
// l'utilise comme preuve de ré-authentification récente, au lieu de reauthenticateWithPopup.
window.firebaseReauthenticateGoogleAndDelete = async function () {
    const user = auth.currentUser;
    if (!user) throw Object.assign(new Error('not-authenticated'), { code: 'not-authenticated' });

    if (isNativeApp()) {
        const { FirebaseAuthentication } = window.Capacitor.Plugins;
        const result = await FirebaseAuthentication.signInWithGoogle();
        const idToken = result.credential && result.credential.idToken;
        const accessToken = result.credential && result.credential.accessToken;
        if (!idToken) throw Object.assign(new Error('no-id-token'), { code: 'auth/no-id-token' });
        await reauthenticateWithCredential(user, GoogleAuthProvider.credential(idToken, accessToken));
    } else {
        await reauthenticateWithPopup(user, googleProvider);
    }
    await cleanupFirestoreBeforeAccountDeletion(user.uid);
    try { await deleteDoc(doc(db, 'users', user.uid)); } catch (e) { /* on continue même si le document n'existe pas/plus */ }
    await deleteUser(user);
};

// Changement de mot de passe (settings.html) : ne s'applique qu'aux comptes
// email/mot de passe — un compte connecté uniquement via Google n'a pas de mot de
// passe Firebase à changer (settings.html détecte ce cas et n'appelle pas cette
// fonction). On ré-authentifie toujours avec le mot de passe actuel avant de définir
// le nouveau, ce qui satisfait au passage l'exigence Firebase de connexion récente
// pour cette action sensible et vérifie naturellement que l'ancien mot de passe est
// correct (sinon reauthenticateWithCredential rejette avec auth/wrong-password).
window.firebaseChangePassword = async function (currentPassword, newPassword) {
    const user = auth.currentUser;
    if (!user) throw Object.assign(new Error('not-authenticated'), { code: 'not-authenticated' });

    const cred = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, cred);
    await updatePassword(user, newPassword);
};

// Écrit (fusionne, sans écraser le reste du document) les champs donnés dans le
// document Firestore de l'utilisateur actuellement connecté. Ne fait rien si
// personne n'est connecté (visiteur non authentifié → wishlist locale uniquement,
// comme avant).
//
// Bug corrigé le 10/09/2026 : c'est LA fonction derrière la sauvegarde cloud des
// voyages/wishlist/lieux visités (voir syncVisited()/openTripModal()/toggleWishlist()
// dans script.js, tous des appels "fire and forget" sans vérifier de retour) — mais
// elle avalait silencieusement toute erreur Firestore (juste un console.warn). Le
// localStorage local était TOUJOURS écrit avant l'appel (ailleurs dans script.js),
// donc la sauvegarde avait l'air de marcher sur cet appareil même quand elle
// n'atteignait jamais Firestore (règles refusées, hors-ligne, requête bloquée...) —
// invisible pour qui ne garde pas la console ouverte, et donc absente pour tout
// autre appareil/compte qui consulterait les mêmes données ensuite. Retourne
// maintenant {success,code} ET affiche un toast d'erreur (limité à un seul à la
// fois, pour ne pas spammer si plusieurs sync échouent d'affilée hors-ligne).
//
// BUG corrigé (demande du 23/10/2026, "sur un appareil autre que l'ordinateur de
// l'admin, ça affiche toujours 'Connection issue'") : malgré experimentalForceLongPolling
// (voir plus haut), un appareil qui vient tout juste d'ouvrir le site peut encore avoir
// son canal long-polling pas totalement établi au moment du tout premier setDoc() —
// cette fenêtre de quelques centaines de ms à 1-2s suffit à faire échouer un appel isolé
// avec un code transitoire ('unavailable'/'deadline-exceeded'/'cancelled'), sans que la
// connexion soit réellement perdue. Un seul essai suffisait rarement à distinguer "le
// réseau est VRAIMENT bloqué" de "pas encore prêt" — d'où un faux "Connection issue"
// quasi systématique sur tout appareil qui n'a pas déjà "chauffé" sa connexion (le
// propre ordinateur de l'admin, resté ouvert sur le site toute la journée, ne retombe
// quasiment jamais dans cette fenêtre). Seuls ces codes transitoires sont retentés (avec
// un court backoff) — 'permission-denied' échoue toujours immédiatement, un vrai refus
// de règles ne devenant jamais vrai en réessayant.
// BUG corrigé (demande répétée du 25/10/2026, "il y a encore écrit 'Connection issue'" —
// APRÈS les deux correctifs précédents, taille de document ET retry transitoire) :
// 'resource-exhausted' (quota Firestore temporairement dépassé, fréquent en rafale de
// requêtes au chargement d'une page) et 'unknown' (le SDK l'utilise pour un échec réseau
// bas niveau qui n'a pas de code Firestore propre, notamment au tout début d'une session
// réseau mobile) manquaient à cette liste — un appareil qui les rencontrait tombait
// directement sur le message d'erreur sans jamais retenter, pile le genre de défaillance
// vraiment transitoire que cette liste est censée couvrir.
const TRANSIENT_FIRESTORE_CODES = ['unavailable', 'deadline-exceeded', 'cancelled', 'internal', 'aborted', 'resource-exhausted', 'unknown'];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// File d'attente pour une seule reprise automatique dès que la connexion revient (voir
// l'écouteur 'online' plus bas) : si l'appareil est VRAIMENT hors ligne (pas juste un
// aller-retour Firestore lent), aucun nombre de tentatives immédiates ne peut réussir —
// mais dès que `online` se déclenche, les données sont déjà là en mémoire/localStorage et
// peuvent repartir sans que la personne ait à refaire son action. Un seul jeu de champs en
// attente suffit : un appel plus récent à syncUserData() remplace l'ancien (merge:true n'a
// besoin que de la dernière valeur de chaque champ).
let _pendingSyncFields = null;
window.addEventListener('online', () => {
    if (_pendingSyncFields && typeof window.syncUserData === 'function') {
        const fields = _pendingSyncFields;
        _pendingSyncFields = null;
        window.syncUserData(fields);
    }
});

// BUG corrigé (demande répétée du 24/10/2026, "il y a encore écrit 'Connection issue'" —
// APRÈS le correctif de retry transitoire ci-dessus, qui ne pouvait rien changer à une
// vraie cause persistante) : chaque trip de myTrips peut porter une coverImage en base64
// INLINE (voir resizeTripCoverDataUrl() dans script.js, jusqu'à ~1200px — couramment
// 100-300 Ko UNE FOIS encodée en base64) — ET myTrips/visitedLocs/wishlistLocs/photo
// vivent TOUS dans le MÊME document users/{uid} (voir syncTrips()/syncVisited() dans
// script.js). Un compte avec ne serait-ce que 4-5 voyages personnalisés avec couverture
// dépasse déjà, à lui seul, la limite Firestore de 1 Mio PAR DOCUMENT — après quoi CHAQUE
// écriture suivante échoue EN PERMANENCE (pas juste "pas encore prêt"), quelle que soit la
// donnée réellement modifiée (même un simple ajout à la wishlist), avec un code qui n'est
// NI 'permission-denied' NI un des codes transitoires retentés plus haut — d'où "Connection
// issue" qui ne disparaît jamais sur CE compte, contrairement au propre compte de test de
// l'admin (peu ou pas de voyages avec couverture personnalisée, donc jamais dans cette
// zone). Seul l'admin ayant un compte "propre" explique pourquoi ça n'arrivait "que sur un
// autre appareil" : la variable qui compte est le volume de données accumulées sur CE
// COMPTE, pas l'appareil lui-même.
//
// Repli automatique : si la toute première tentative échoue ET que fields.myTrips et/ou
// fields.visitedLocs contient au moins une image encodée en base64, on retente UNE fois
// avec ces images retirées du PAYLOAD ENVOYÉ seulement (jamais des tableaux locaux passés
// par l'appelant, qui doivent continuer à les afficher sur CET appareil). Si ce deuxième
// essai réussit, le reste des données (jours, dates, lieux, wishlist, visites, notes...)
// est bien synchronisé — seules les photos personnalisées ne suivent pas sur un autre
// appareil tant que le compte reste trop volumineux, ce qui vaut largement mieux qu'un
// blocage total et silencieux de toute synchronisation cloud.
//
// visitedLocs[].visits[].photo (demande du 24/10/2026, suite logique du même diagnostic) :
// qaSaveVisit() (script.js) peut attacher une photo en base64 à CHAQUE visite enregistrée
// via "Add a visited place" — exactement le même risque que myTrips[].coverImage ci-dessus,
// dans le MÊME document users/{uid}, et sans doute PLUS fréquent en pratique (ajouter une
// visite avec photo est une action plus courante que personnaliser la couverture d'un
// voyage) — le premier correctif (couvertures seules) aurait donc laissé "Connection issue"
// réapparaître pour quiconque accumule des photos de visite plutôt que des couvertures.
//
// BUG corrigé une 3e fois (demande répétée du 30/10/2026, "il y a encore écrit 'Connection
// issue'" — APRÈS les deux correctifs ci-dessus, coverImage ET visits[].photo) : lister les
// champs photo UN PAR UN (coverImage, puis visits[].photo) oblige à deviner à l'avance tous
// les champs base64 existants — et en oublie un troisième si jamais il en existe un, ou un
// futur champ pas encore ajouté quand ce code a été écrit. stripDataUrlsDeep() ci-dessous
// parcourt récursivement N'IMPORTE QUELLE structure (objets/tableaux imbriqués à n'importe
// quelle profondeur) et retire TOUTE chaîne "data:" rencontrée, quel que soit le nom du champ
// qui la porte — plus besoin d'énumérer les champs photo un par un, connus ou futurs.
function stripDataUrlsDeep(value, found) {
    if (typeof value === 'string') {
        if (value.length > 500 && value.startsWith('data:')) { found.hit = true; return ''; }
        return value;
    }
    if (Array.isArray(value)) return value.map(v => stripDataUrlsDeep(v, found));
    if (value && typeof value === 'object') {
        const out = {};
        for (const k in value) { if (Object.prototype.hasOwnProperty.call(value, k)) out[k] = stripDataUrlsDeep(value[k], found); }
        return out;
    }
    return value;
}
function stripLargeInlineMedia(fields) {
    if (!fields) return null;
    const found = { hit: false };
    const result = stripDataUrlsDeep(fields, found);
    return found.hit ? result : null;
}

// BUG corrigé (demande du 24/10/2026, "je viens de déployer les règles Firestore et ça
// affiche encore 'Connection issue'") : stripLargeInlineMedia() ci-dessus n'allège QUE le
// payload DE CET APPEL (fields) — mais la limite Firestore de 1 Mio s'applique au document
// STOCKÉ dans son ENTIER, pas seulement aux champs que cet appel modifie. Une fois le
// document users/{uid} déjà gonflé par une coverImage/photo de visite acceptée AVANT que ce
// correctif n'existe, TOUTE écriture suivante échoue définitivement — y compris un simple
// syncUserData({wishlistLocs: wList}) ou {viewedLocationIds: viewed} qui ne mentionne même
// pas myTrips/visitedLocs — et stripLargeInlineMedia(fields) ne trouve alors rien à alléger
// puisque le champ responsable n'est tout simplement pas dans CE payload. D'où "Connection
// issue" qui persiste pour ce compte quoi qu'on fasse côté règles : ce n'en a jamais été une.
// Cette fonction relit myTrips/visitedLocs/wishlistLocs directement depuis localStorage
// (source locale toujours à jour, peu importe ce que l'appel en cours écrit) pour pouvoir les
// réinjecter, allégés (même nettoyage générique stripDataUrlsDeep() ci-dessus), dans LA MÊME
// tentative de rattrapage — ce qui réduit enfin la taille du document stocké au lieu de ne
// jamais toucher aux champs qui le font dépasser 1 Mio.
function buildFallbackSlimPayload() {
    let out = null;
    ['myTrips', 'visitedLocs', 'wishlistLocs'].forEach((key) => {
        try {
            const raw = JSON.parse(localStorage.getItem(key) || '[]');
            const found = { hit: false };
            const slim = stripDataUrlsDeep(raw, found);
            if (found.hit) { out = out || {}; out[key] = slim; }
        } catch (e) { /* localStorage corrompu/absent pour ce champ : on ignore, ça n'empêche pas les autres */ }
    });
    return out;
}

// BUG corrigé (demande répétée "il y a encore écrit Connection issue" — confirmé le
// 31/10/2026 grâce au message exact copié depuis la console du navigateur, jamais vu avant
// ce jour malgré ce même rapport répété à de nombreuses reprises, le toast générique plus
// bas masquant systématiquement le vrai message FirebaseError) : "Function setDoc() called
// with invalid data. Nested arrays are not supported". Firestore refuse catégoriquement un
// tableau qui contient DIRECTEMENT un autre tableau comme élément — currentTrip.days est
// pourtant depuis toujours un tableau de tableaux d'ids de lieux par jour, un par jour du
// voyage (ex: [[id1,id2],[id3]], voir saveTrip()/createNewTripAdvanced() dans script.js). Une
// erreur de VALIDATION CÔTÉ CLIENT (jamais réseau) qui échoue À COUP SÛR avant même la
// moindre tentative réseau — aucune des reprises/délais de syncUserData() plus bas n'a jamais
// pu la corriger, expliquant pourquoi ce même "Connection issue" revenait identique après
// CHAQUE correctif précédent (long-polling, retry transitoire, taille de document...) : des
// pistes réelles et chacune vérifiée, mais jamais la bonne, puisque ce toast ne laissait
// jamais voir le vrai message. Convertit récursivement et de façon TOTALEMENT TRANSPARENTE
// chaque tableau trouvé à l'intérieur d'un autre tableau en objet {__arr:[...]} (autorisé par
// Firestore) juste avant l'écriture — toFirestoreSafeArrays()/fromFirestoreSafeArrays()
// (cette dernière dans loadUserCloudData() plus bas) sont le seul endroit du code à connaître
// cette conversion ; le reste de l'app continue de lire/écrire de vrais tableaux partout.
function toFirestoreSafeArrays(value) {
    if (Array.isArray(value)) {
        return value.map(item => Array.isArray(item) ? { __arr: toFirestoreSafeArrays(item) } : toFirestoreSafeArrays(item));
    }
    if (value && typeof value === 'object') {
        const out = {};
        for (const k in value) { if (Object.prototype.hasOwnProperty.call(value, k)) out[k] = toFirestoreSafeArrays(value[k]); }
        return out;
    }
    return value;
}
function fromFirestoreSafeArrays(value) {
    if (Array.isArray(value)) return value.map(fromFirestoreSafeArrays);
    if (value && typeof value === 'object') {
        if (Array.isArray(value.__arr) && Object.keys(value).length === 1) return fromFirestoreSafeArrays(value.__arr);
        const out = {};
        for (const k in value) { if (Object.prototype.hasOwnProperty.call(value, k)) out[k] = fromFirestoreSafeArrays(value[k]); }
        return out;
    }
    return value;
}

let _syncUserDataErrorToastShown = false;
let _syncUserDataCoverToastShown = false;
window.syncUserData = async function (fields) {
    const user = auth.currentUser;
    if (!user) return { success: false, code: 'not-authenticated' };
    // BUG corrigé (demande répétée du 25/10/2026) : [0, 800, 2000] ne laissait qu'environ
    // 2,8s de délai total avant d'abandonner — trop court pour un réseau mobile qui mettrait
    // 4-5s à stabiliser son long-polling (voir experimentalForceLongPolling plus haut) après
    // l'ouverture de l'app ou un changement Wi-Fi/4G. Porté à ~11,5s sur 4 tentatives.
    const attempts = [0, 1000, 2500, 5000];
    let lastError = null;
    for (let i = 0; i < attempts.length; i++) {
        if (attempts[i]) await wait(attempts[i]);
        try {
            await setDoc(doc(db, 'users', user.uid), toFirestoreSafeArrays(fields), { merge: true });
            return { success: true };
        } catch (e) {
            lastError = e;
            if (!TRANSIENT_FIRESTORE_CODES.includes(e && e.code)) break;
        }
    }
    if (lastError && lastError.code !== 'permission-denied') {
        const slimFromFields = stripLargeInlineMedia(fields);
        const fallbackSlim = buildFallbackSlimPayload();
        let slimFields = slimFromFields ? Object.assign({}, fields, slimFromFields) : null;
        // Réinjecte les versions allégées de myTrips/visitedLocs lues depuis localStorage
        // UNIQUEMENT pour celui des deux champs qui n'est pas déjà couvert par fields/
        // slimFromFields ci-dessus (voir buildFallbackSlimPayload) — c'est ce qui permet de
        // rattraper l'écriture même quand ce n'est PAS myTrips/visitedLocs qui est en train
        // d'être synchronisé par cet appel.
        if (fallbackSlim) {
            if (fallbackSlim.myTrips && !('myTrips' in fields)) { slimFields = slimFields || Object.assign({}, fields); slimFields.myTrips = fallbackSlim.myTrips; }
            if (fallbackSlim.visitedLocs && !('visitedLocs' in fields)) { slimFields = slimFields || Object.assign({}, fields); slimFields.visitedLocs = fallbackSlim.visitedLocs; }
        }
        if (slimFields) {
            try {
                await setDoc(doc(db, 'users', user.uid), toFirestoreSafeArrays(slimFields), { merge: true });
                if (!_syncUserDataCoverToastShown && typeof window.showSimpleToast === 'function') {
                    _syncUserDataCoverToastShown = true;
                    const isFr = document.documentElement.lang === 'fr' || (window.currentLang === 'fr');
                    window.showSimpleToast(t4(window.currentLang, "Vos données sont synchronisées, mais certaines photos (couvertures de voyage, photos de visite...) sont trop volumineuses pour l'instant — elles restent visibles sur cet appareil.", "Your data is synced, but some photos (trip covers, visit photos...) are too large to sync right now — they stay visible on this device.", "Tus datos están sincronizados, pero algunas fotos (portadas de viaje, fotos de visita...) son demasiado grandes para sincronizarse ahora — siguen visibles en este dispositivo.", "데이터는 동기화되었지만, 일부 사진(여행 커버, 방문 사진 등)은 용량이 너무 커서 지금은 동기화되지 않았습니다 — 이 기기에서는 계속 보실 수 있어요."), { isError: false });
                    setTimeout(() => { _syncUserDataCoverToastShown = false; }, 15000);
                }
                return { success: true, coversSkipped: true };
            } catch (e2) {
                lastError = e2;
            }
        }
    }
    // Dernier recours avant d'alarmer la personne : une coupure réseau RÉELLE (avion,
    // tunnel, zone blanche) ne se résout pas en 11,5s, mais beaucoup de "coupures" sur
    // mobile se résolvent en quelques secondes de plus (retour de signal, bascule Wi-Fi ↔
    // 4G déjà en cours). Une dernière tentative silencieuse après un répit plus long évite
    // d'afficher "Connection issue" pour une connexion qui, en pratique, vient de revenir.
    if (lastError && lastError.code !== 'permission-denied') {
        await wait(6000);
        try {
            await setDoc(doc(db, 'users', user.uid), toFirestoreSafeArrays(fields), { merge: true });
            return { success: true };
        } catch (e3) {
            lastError = e3;
        }
    }
    // Toujours pas de connexion : on garde les champs en mémoire pour les renvoyer
    // automatiquement dès que le navigateur signale 'online' (voir l'écouteur plus haut),
    // sans que la personne ait à refaire son action — elle n'a pas besoin de le savoir pour
    // que ça marche, mais ça évite qu'une coupure prolongée perde la synchronisation pour de
    // bon si elle quitte la page avant que la connexion ne revienne.
    if (lastError && lastError.code !== 'permission-denied') {
        _pendingSyncFields = Object.assign({}, _pendingSyncFields, fields);
    }
    {
        const e = lastError;
        console.warn('Synchronisation Firestore échouée :', e);
        // Diagnostic (demande répétée, "Connection issue" encore vu après coverImage ET
        // visits[].photo déjà retirés par stripDataUrlsDeep() ci-dessus) : si MALGRÉ ce
        // nettoyage générique la synchronisation échoue toujours, la cause n'est
        // probablement plus un champ photo isolé mais un VOLUME de données (beaucoup de
        // voyages/lieux visités/texte), que ce nettoyage ne peut pas deviner comment réduire
        // sans perdre des données. Ce log donne, champ par champ, la taille réelle envoyée —
        // de quoi identifier précisément le prochain coupable plutôt que reproduire un 6e
        // correctif à l'aveugle.
        if (e && e.code !== 'permission-denied' && !TRANSIENT_FIRESTORE_CODES.includes(e && e.code)) {
            try {
                const sizes = {};
                Object.keys(fields || {}).forEach((k) => { sizes[k] = JSON.stringify(fields[k]).length; });
                console.warn('Taille (octets JSON) par champ synchronisé :', sizes, '— total :', JSON.stringify(fields).length);
            } catch (diagErr) { /* purement informatif, ne doit jamais faire échouer la suite */ }
        }
        if (!_syncUserDataErrorToastShown && typeof window.showSimpleToast === 'function') {
            _syncUserDataErrorToastShown = true;
            const isFr = document.documentElement.lang === 'fr' || (window.currentLang === 'fr');
            // Distingue 'permission-denied' du reste (demande du 11/09/2026, "pourquoi
            // j'ai ce message ?") : ce toast générique couvrait aussi bien une vraie
            // coupure réseau qu'un refus serveur — deux causes très différentes pour la
            // personne qui le lit. La règle users/{uid} elle-même (allow read, write: if
            // request.auth.uid == uid) est déjà aussi permissive que possible dans ce
            // dépôt ; un 'permission-denied' ici pointe donc presque toujours vers des
            // règles Firestore DÉPLOYÉES (console Firebase) en retard sur ce fichier —
            // jamais auto-déployées, voir CLAUDE.md — plutôt qu'une vraie règle qui
            // bloquerait ce compte.
            // BUG corrigé (demande du 19/09/2026, "sur mobile... Server permission error...
            // ça bug dès qu'il faut utiliser les données de firebase") : la tentative du
            // 13/09/2026 de couvrir les cas où e.code n'est pas littéralement
            // 'permission-denied' s'appuyait sur navigator.onLine — mais cette API ne fait
            // que constater qu'une interface réseau existe (Wi-Fi/cellulaire allumé), PAS
            // que Firestore est réellement joignable : sur mobile en particulier, elle reste
            // `true` y compris pendant une coupure réelle (signal faible, bascule Wi-Fi ↔
            // cellulaire, DNS capricieux...). Résultat : ce toast alarmant "contactez
            // l'administrateur du site" s'affichait pour à peu près TOUT échec Firestore dès
            // lors que le téléphone affichait la moindre barre de réseau — un simple
            // problème de connexion, bien plus fréquent sur mobile qu'un vrai refus serveur,
            // était donc quasi systématiquement mal diagnostiqué. e.code reste le seul
            // signal fiable ici : Firestore renvoie bien 'permission-denied' pour un refus
            // de règles, code que le SDK ne réutilise jamais pour un problème réseau/timeout.
            const looksLikeServerRefusal = e && e.code === 'permission-denied';
            const message = looksLikeServerRefusal
                ? (t4(window.currentLang, "Erreur de permission serveur : vos changements sont enregistrés sur cet appareil, mais le serveur les refuse pour l'instant. Réessayez plus tard ou contactez l'administrateur du site.", "Server permission error: your changes are saved on this device, but the server is refusing them right now. Try again later or contact the site admin.", "Error de permisos del servidor: tus cambios se guardaron en este dispositivo, pero el servidor los está rechazando por ahora. Inténtalo de nuevo más tarde o contacta al administrador del sitio.", "서버 권한 오류: 변경 사항은 이 기기에 저장되었지만, 서버가 현재 이를 거부하고 있습니다. 나중에 다시 시도하거나 사이트 관리자에게 문의해주세요."))
                : (t4(window.currentLang, "Problème de connexion : vos changements sont enregistrés sur cet appareil mais pas encore dans le cloud.", "Connection issue: your changes are saved on this device but not yet synced to the cloud.", "Problema de conexión: tus cambios se guardaron en este dispositivo, pero aún no se sincronizaron con la nube.", "연결 문제: 변경 사항은 이 기기에 저장되었지만 아직 클라우드에 동기화되지 않았습니다."));
            window.showSimpleToast(message, { isError: true });
            setTimeout(() => { _syncUserDataErrorToastShown = false; }, 15000);
        }
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Récupère le document complet de l'utilisateur connecté (ou null si personne
// n'est connecté, ou si le document n'existe pas encore).
window.loadUserCloudData = async function () {
    const user = auth.currentUser;
    if (!user) return null;
    try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        // fromFirestoreSafeArrays() défait la conversion {__arr:[...]} appliquée par
        // toFirestoreSafeArrays() à l'écriture (voir syncUserData() plus haut) — totalement
        // transparent, le reste de l'app ne voit jamais de différence avec un vrai tableau
        // de tableaux (currentTrip.days, etc.) tel qu'il l'a toujours manipulé.
        return snap.exists() ? fromFirestoreSafeArrays(snap.data()) : null;
    } catch (e) {
        console.warn('Lecture Firestore échouée :', e);
        return null;
    }
};

// "Notify me" de l'écran "Coming soon" de Community (demande du 02/11/2026, voir window.
// COMMUNITY_ENABLED en tête de script.js) : un simple booléen sur le document privé du
// compte — réutilise syncUserData() ci-dessus (déjà résilient aux coupures réseau) plutôt
// que d'écrire un second setDoc(). Pas de nouvelle règle Firestore : users/{uid} autorise
// déjà son propriétaire à écrire n'importe quel champ (voir firestore.rules). Lecture :
// pas de fonction dédiée, feed.html lit directement .notifyCommunity sur le résultat de
// window.loadUserCloudData() ci-dessus (déjà le document complet, pas la peine d'un second
// getDoc() rien que pour ce champ).
window.setCommunityNotifyPreference = async function (enabled) {
    return window.syncUserData({ notifyCommunity: !!enabled });
};

// Note communautaire (/5) d'un lieu : moyenne partagée entre TOUS les utilisateurs, pas
// la moyenne des visites d'une seule personne. Stockée dans une collection PUBLIQUE
// séparée des documents utilisateur privés (`users/{uid}`) : chaque document ne contient
// que sum+count agrégés, jamais les notes individuelles ni qui a noté quoi.
//
// IMPORTANT — nécessite une règle Firestore dédiée que ce fichier ne peut pas déployer
// lui-même (à ajouter dans la console Firebase, onglet Firestore > Rules) :
//   match /locationRatings/{locationId} {
//     allow read: if true;
//     allow write: if request.auth != null
//       && request.resource.data.diff(resource.data).affectedKeys()
//            .hasOnly(['sum', 'count', 'foodSum', 'foodCount', 'valueSum', 'valueCount',
//                      'accessibilitySum', 'accessibilityCount', 'siteQualitySum', 'siteQualityCount']);
//   }
// (Si la règle précédente, sans les 4 derniers champs, est encore en place, remplacez-la
// par celle-ci — sinon les nouvelles notes accessibilité/qualité échoueront silencieusement
// avec permission-denied.)
// Limite connue : un client malveillant authentifié pourrait tout de même écrire un
// incrément arbitraire (ex: +1000) puisque les règles Firestore seules ne peuvent pas
// vérifier qu'un increment() correspond à "une vraie note entre 1 et 5" sans passer par
// une Cloud Function — hors de portée d'un site 100% statique sans backend comme celui-ci.
//
// `deltas` : objet ne contenant QUE les clés à incrémenter parmi sum/count et, pour
// chaque dimension de OPTIONAL_RATING_DIMENSIONS (script.js), <dim>Sum/<dim>Count —
// foodSum/foodCount n'existent que pour les lieux Cafe/Restaurants, les autres
// dimensions (value/accessibility/siteQuality) s'appliquent à tous les lieux.
// BUG rapporté le 27/10/2026 ("j'ai ajouté une note pour Rue Aubriot mais ça ne s'est pas
// ajouté") : un échec ici (le plus probable étant une règle Firestore locationRatings pas
// encore republiée avec les champs value/accessibility/siteQuality, voir le commentaire
// au-dessus) ne remontait jusqu'ici qu'un console.warn — totalement invisible pour la
// personne, qui voyait sa note s'appliquer dans l'interface (mise à jour locale optimiste
// dans applyCommunityRatingDelta(), script.js) sans jamais savoir qu'elle n'avait pas
// réellement été sauvegardée côté serveur. Retourne désormais {success} comme
// window.setLocationReview() (même fichier), pour qu'applyCommunityRatingDelta() puisse la
// remonter à son tour à l'appelant (voir saveMemoryBtn dans script.js).
window.updateLocationRatingAggregate = async function (locationId, deltas) {
    if (!deltas) return { success: true };
    const payload = {};
    for (const key of ['sum', 'count', 'foodSum', 'foodCount', 'valueSum', 'valueCount',
                        'accessibilitySum', 'accessibilityCount', 'siteQualitySum', 'siteQualityCount']) {
        if (deltas[key]) payload[key] = increment(deltas[key]);
    }
    if (Object.keys(payload).length === 0) return { success: true };
    try {
        await setDoc(doc(db, 'locationRatings', String(locationId)), payload, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Mise à jour de la note communautaire échouée :', e);
        return { success: false, code: e && e.code };
    }
};

// Récupère la collection entière des notes communautaires en un seul aller-retour
// (plutôt qu'une lecture par lieu) — appelée une fois au chargement de map.html.
window.loadAllLocationRatings = async function () {
    try {
        const snap = await getDocs(collection(db, 'locationRatings'));
        const result = {};
        snap.forEach(d => { result[d.id] = d.data(); });
        return result;
    } catch (e) {
        console.warn('Lecture des notes communautaires échouée :', e);
        return {};
    }
};

// Compteur public "combien d'utilisateurs ont ce lieu dans leur wishlist" — utilisé pour
// afficher une statistique dans l'onglet Info ("X% des utilisateurs ont ajouté ce lieu à
// leur wishlist"), voir applyWishlistCountDeltas()/syncWishlist() dans script.js.
//
// IMPORTANT — nécessite une règle Firestore dédiée (à ajouter dans la console Firebase) :
//   match /locationStats/{locationId} {
//     allow read: if true;
//     allow write: if request.auth != null
//       && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['wishlistCount']);
//   }
// Même limite connue que locationRatings : un client malveillant authentifié pourrait
// envoyer un increment() arbitraire — hors de portée d'un site statique sans backend.
window.updateLocationWishlistCount = async function (locationId, delta) {
    if (!delta) return;
    try {
        await setDoc(doc(db, 'locationStats', String(locationId)), { wishlistCount: increment(delta) }, { merge: true });
    } catch (e) {
        console.warn('Mise à jour du compteur wishlist échouée :', e);
    }
};

// Compteur public "nombre de vues" par lieu (demande du 14/09/2026, "ajoute le nombre de
// vue par lieu, pour qu'on puisse savoir les lieux les plus consultés" — mode admin).
// Champ distinct de wishlistCount/checkinCount ci-dessus sur le MÊME document
// locationStats/{locationId} : appelé depuis openDetailsPanel() (script.js), y compris
// pour les visiteurs non connectés (voir la règle Firestore dédiée ci-dessous, qui ne
// requiert donc PAS request.auth != null contrairement aux deux autres champs).
//
// IMPORTANT — nécessite une règle Firestore dédiée (à ajouter dans la console Firebase,
// voir firestore.rules à la racine du dépôt pour la version à jour) :
//   match /locationStats/{locationId} {
//     allow write: if (resource == null && request.resource.data.keys().hasOnly(['viewCount']))
//       || (resource != null && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['viewCount']));
//   }
window.incrementLocationViewCount = async function (locationId) {
    try {
        await setDoc(doc(db, 'locationStats', String(locationId)), { viewCount: increment(1) }, { merge: true });
    } catch (e) {
        console.warn('Mise à jour du compteur de vues échouée :', e);
    }
};

window.loadAllLocationStats = async function () {
    try {
        const snap = await getDocs(collection(db, 'locationStats'));
        const result = {};
        snap.forEach(d => { result[d.id] = d.data(); });
        return result;
    } catch (e) {
        console.warn('Lecture des statistiques de lieux échouée :', e);
        return {};
    }
};

// Badge de collection géolocalisée (demande du 13/09/2026, "un peu comme Pokemon GO") —
// débloqué automatiquement quand la position GPS réelle de la personne passe à proximité
// d'un lieu (voir checkBadgeUnlocksNearPosition() dans script.js, appelée à chaque
// évènement watchPosition tant que la géolocalisation reste active). Stocké dans
// publicProfiles/{uid}.badges plutôt que dans le document privé users/{uid} : contrairement
// à visitedLocs (coché manuellement, privé), une collection de badges est faite pour être
// montrée — même choix que photos/reviews/bio, déjà dans ce même document public — et ça
// permet à l'onglet "Badges" de profile.html de fonctionner aussi bien sur son propre
// profil que sur celui d'un(e) ami(e). Aucune nouvelle règle Firestore nécessaire pour ce
// champ : publicProfiles/{uid} autorise déjà l'écriture complète par son propriétaire.
//
// IMPORTANT — nécessite d'ajouter 'checkinCount' à la règle Firestore existante de
// locationStats/{locationId} (voir updateLocationWishlistCount() ci-dessus pour la règle
// actuelle, et firestore.rules à la racine du dépôt pour la version à jour) :
//   match /locationStats/{locationId} {
//     allow read: if true;
//     allow write: if request.auth != null
//       && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['wishlistCount', 'checkinCount']);
//   }
//
// Renvoie le rang (Nième personne) du déblocage pour l'écran de célébration — une seconde
// lecture juste après l'écriture plutôt qu'une transaction : ce compteur est purement
// cosmétique (comme wishlistCount), une légère imprécision en cas de déblocages simultanés
// par deux personnes différentes n'a aucune conséquence réelle.
window.awardLocationBadge = async function (locationId) {
    const user = auth.currentUser;
    if (!user) return { success: false, code: 'not-signed-in' };
    const idStr = String(locationId);
    try {
        await setDoc(doc(db, 'publicProfiles', user.uid), { badges: { [idStr]: { unlockedAt: serverTimestamp() } } }, { merge: true });
    } catch (e) {
        console.warn('Déblocage du badge échoué :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
    let rank = null;
    try {
        await setDoc(doc(db, 'locationStats', idStr), { checkinCount: increment(1) }, { merge: true });
        const statsSnap = await getDoc(doc(db, 'locationStats', idStr));
        rank = (statsSnap.exists() && statsSnap.data().checkinCount) || null;
    } catch (e) {
        console.warn('Mise à jour du compteur de badge échouée :', e);
    }
    return { success: true, rank };
};

// Nombre total de comptes créés sur le site — dénominateur du pourcentage ci-dessus.
// Incrémenté une seule fois par compte, juste après createUserWithEmailAndPassword
// (voir welcome-script.js). Document public à un seul champ, jamais de données perso.
//
// IMPORTANT — nécessite une règle Firestore dédiée (à ajouter dans la console Firebase) :
//   match /siteStats/global {
//     allow read: if true;
//     allow write: if request.auth != null
//       && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['totalUsers']);
//   }
window.incrementSiteUserCount = async function () {
    try {
        await setDoc(doc(db, 'siteStats', 'global'), { totalUsers: increment(1) }, { merge: true });
    } catch (e) {
        console.warn('Incrémentation du compteur global d\'utilisateurs échouée :', e);
    }
};

window.loadSiteStats = async function () {
    try {
        const snap = await getDoc(doc(db, 'siteStats', 'global'));
        return snap.exists() ? snap.data() : {};
    } catch (e) {
        console.warn('Lecture des statistiques globales échouée :', e);
        return {};
    }
};

// ==========================================
// CONTENU RICHE D'UN LIEU (migration progressive hors de script.js)
// ==========================================
// Étape 1 de la migration vers Firestore (04/09/2026) : script.js contient encore les
// textes de TOUS les lieux (fullDescription/practicalInfo/tipsList), mais openDetailsPanel()
// tente maintenant AUSSI de lire une version à jour depuis Firestore et l'utilise si elle
// existe — sans jamais bloquer l'affichage (le contenu déjà dans script.js s'affiche
// immédiatement, cette lecture vient seulement le compléter/remplacer en arrière-plan si
// elle répond). Ça permet dès maintenant d'ajouter/corriger un lieu uniquement via
// Firestore (pas de modification de script.js), sans rien casser pour les lieux qui n'ont
// pas encore de document ici. Une étape 2 séparée (plus tard, plus risquée) retirera
// progressivement ces champs de script.js une fois cette lecture confirmée fiable en
// production, ce qui réduira enfin la taille du fichier envoyé à chaque visite.
//
// IMPORTANT — nécessite une règle Firestore dédiée que ce fichier ne peut pas déployer
// lui-même (à ajouter dans la console Firebase, onglet Firestore > Rules) :
//   match /locationContent/{locationId} {
//     allow read: if true;
//     allow write: if request.auth != null
//       && exists(/databases/$(database)/documents/admins/$(request.auth.uid));
//   }
// (écrit uniquement par un compte admin — voir approveLocationSubmission() plus bas, qui
// écrit ici après approbation d'une proposition ; "write: if false" a longtemps bloqué
// cette écriture avec une erreur "permission-denied" au clic sur "Approuver".)
window.fetchLocationContent = async function (locationId) {
    try {
        const snap = await getDoc(doc(db, 'locationContent', String(locationId)));
        return snap.exists() ? snap.data() : null;
    } catch (e) {
        console.warn('Lecture du contenu Firestore du lieu échouée :', e);
        return null;
    }
};

// Avis publics ("Reviews") sur un lieu : une personne peut rendre publique sa fiche
// "J'ai visité ce lieu" (note + notes + photo) pour que les autres utilisateurs la
// voient dans le nouvel onglet "Reviews" du détail d'un lieu. Un avis par personne et
// par lieu (écrase le précédent s'il republie), stocké dans une sous-collection dédiée
// pour pouvoir lire tous les avis d'UN SEUL lieu sans lire toute la collection (pas de
// requête where() disponible ici, seulement collection()+getDocs()).
//
// IMPORTANT — nécessite une règle Firestore dédiée que ce fichier ne peut pas déployer
// lui-même (à ajouter dans la console Firebase, onglet Firestore > Rules) :
//   match /locationReviews/{locationId}/items/{uid} {
//     allow read: if true;
//     allow write: if request.auth != null && request.auth.uid == uid;
//   }
// Renvoie {success:true} ou {success:false, code} (jamais une exception) pour que
// l'appelant (script.js) puisse prévenir la personne si la publication a échoué —
// notamment si les règles Firestore ci-dessus n'ont pas encore été ajoutées côté
// console (code 'permission-denied'), auquel cas la publication échouait jusqu'ici
// TOUJOURS en silence : la case restait cochée dans l'interface, mais rien n'était
// réellement publié, donnant l'impression trompeuse que ça avait marché.
// ==========================================
// INDEX DU FIL GLOBAL (feedPosts) — optimisation perf du 13/09/2026
// ==========================================
// Symptôme rapporté : feed.html mettait un temps "infini" à s'afficher avec seulement 2
// publications réelles en base. Cause : fetchGlobalPhotoFeed() (plus bas) téléchargeait
// jusqu'ici la collection usernames/ ENTIÈRE (léger) PUIS, pour CHAQUE compte, le
// document publicProfiles/{uid} COMPLET (un getDoc() par compte, jamais une seule requête
// groupée) — un document qui peut peser plusieurs Mo, puisque les photos y sont stockées
// en base64 directement dans le champ `photo` (voir resizeImageDataUrl() dans script.js).
// Un site avec ne serait-ce qu'une poignée de comptes ayant chacun quelques photos
// suffisait donc à transférer des Mo de données rien que pour en afficher deux.
//
// feedPosts/{uid}_{itemId} est un index dénormalisé, tenu à jour en écriture (fan-out)
// par setLocationReview()/deleteLocationReview() ci-dessous et
// addProfilePhoto()/updateProfilePhoto()/deleteProfilePhoto()/adminDeleteProfilePhoto()
// plus bas — chaque document ne contient QUE ce qu'une tuile du fil affiche (jamais les
// autres lieux/avis de ce compte). fetchGlobalPhotoFeed() n'a alors plus qu'UNE seule
// requête à faire, peu importe le nombre de comptes du site. Le nombre de "J'aime" est lui
// aussi dénormalisé (champ likeCount, tenu à jour par increment() dans togglePhotoLike())
// au lieu de télécharger toute la sous-collection photoLikes/{key}/items pour la compter
// (voir getPhotoLikeState() plus bas) — deuxième symptôme signalé par l'utilisateur.
//
// Règle Firestore (voir firestore.rules) : lisible par tous, un compte ne peut créer/
// modifier/supprimer que SES PROPRES documents (uid == auth.uid) — SAUF le champ
// likeCount, que n'importe quel compte connecté peut modifier (aimer la publication d'un
// autre), et la suppression, qu'un admin peut aussi faire (modération, voir
// adminDeleteProfilePhoto()).
//
// Migration : ce fan-out ne couvre que les écritures FUTURES. Les publications déjà
// existantes avant ce correctif n'ont pas de document feedPosts tant qu'un admin n'a pas
// lancé window.adminBackfillFeedPosts() une fois (voir plus bas, bouton dans admin.html)
// — see également le fallback de fetchGlobalPhotoFeed() si la collection est encore vide.
function feedPostKey(uid, itemId) { return uid + '_' + itemId; }
// isPrivate ajouté au même cache/à la même lecture (demande du 01/11/2026, "vérifie que
// si on créé un compte privé... les publications n'apparaissent pas dans Community") —
// BUG corrigé : addProfilePhoto()/setLocationReview() ci-dessous indexaient CHAQUE photo/
// avis dans feedPosts/ (lu par fetchGlobalPhotoFeed(), le fil Community) sans jamais
// vérifier la confidentialité du compte qui publie. setAccountPrivacy() ne retire les
// documents feedPosts DÉJÀ existants qu'au moment où le compte PASSE en privé — toute
// publication faite APRÈS, par un compte DÉJÀ privé, se réindexait donc quand même,
// fuitant dans le fil public malgré le réglage. _getMyUsernameCached() lit déjà
// users/{uid} à chaque appel de ces deux fonctions (pour le pseudo affiché dans le post) :
// isPrivate vient de la même lecture, sans coût Firestore supplémentaire.
let _myUsernameCache = null;
async function _getMyUsernameCached(uid) {
    if (_myUsernameCache && _myUsernameCache.uid === uid) return _myUsernameCache.username;
    try {
        const snap = await getDoc(doc(db, 'users', uid));
        const data = snap.exists() ? snap.data() : {};
        _myUsernameCache = { uid, username: data.username || '', isPrivate: !!data.isPrivate };
        return _myUsernameCache.username;
    } catch (e) {
        return '';
    }
}
async function _isMyAccountPrivateCached(uid) {
    if (!_myUsernameCache || _myUsernameCache.uid !== uid) await _getMyUsernameCached(uid);
    return !!(_myUsernameCache && _myUsernameCache.uid === uid && _myUsernameCache.isPrivate);
}
// Invalidé par setAccountPrivacy() ci-dessous (voir plus bas) dès qu'on change ce réglage,
// pour qu'une publication faite juste après reflète immédiatement la nouvelle valeur sans
// attendre qu'autre chose ne vide ce cache en premier.
function _invalidateMyUsernameCache(uid) { if (_myUsernameCache && _myUsernameCache.uid === uid) _myUsernameCache = null; }
// BUG corrigé (demande du 16/10/2026, répétée — "je viens de publier 2 lieux à Paris et
// ils n'apparaissent pas" dans le tiroir du chevron) : invalidateLocPostsIndex() (script.js,
// posé la dernière fois) ne remettait à zéro QUE le cache d'ensurelocPostsIndex() côté
// script.js — mais fetchGlobalPhotoFeed() plus bas dans ce fichier a son PROPRE cache
// indépendant (_globalPhotoFeedCache), déjà rempli dès le premier appel et jamais invalidé
// par aucun appelant de _upsertFeedPost() (addProfilePhoto/setLocationReview, ni le flux
// "+" ni aucun autre) — seul un outil de reconstruction en masse de l'index (plus bas dans
// ce fichier) pensait à le faire. Résultat : même après le correctif précédent, le tout
// premier appel de fetchGlobalPhotoFeed() de la session restait indéfiniment en cache,
// masquant TOUTE publication faite après lui pour le reste de la session. Invalider ici,
// au point d'écriture UNIQUE que partagent tous les appelants (voir aussi _deleteFeedPost
// ci-dessous pour la suppression), couvre tous les cas à la fois plutôt que de devoir
// ajouter cet appel dans chaque fonction qui publie du contenu.
function _invalidateGlobalPhotoFeedCache() { _globalPhotoFeedCache = null; }
async function _upsertFeedPost(uid, itemId, fields) {
    try {
        await setDoc(doc(db, 'feedPosts', feedPostKey(uid, itemId)), Object.assign({ uid, itemId }, fields), { merge: true });
        _invalidateGlobalPhotoFeedCache();
    } catch (e) {
        // Ne bloque jamais l'action principale (publier une photo/un avis) : au pire, la
        // publication n'apparaît pas tout de suite dans le fil global, mais reste visible
        // partout ailleurs (profil, fiche du lieu).
        console.warn('Mise à jour de l\'index du fil échouée :', e);
    }
}
async function _deleteFeedPost(uid, itemId) {
    try {
        await deleteDoc(doc(db, 'feedPosts', feedPostKey(uid, itemId)));
        _invalidateGlobalPhotoFeedCache();
    } catch (e) {
        console.warn('Suppression de l\'index du fil échouée :', e);
    }
}

window.setLocationReview = async function (locationId, reviewData) {
    const user = auth.currentUser;
    if (!user) return { success: false, code: 'not-authenticated' };
    try {
        await setDoc(doc(db, 'locationReviews', String(locationId), 'items', user.uid), Object.assign({
            uid: user.uid,
            updatedAt: serverTimestamp()
        }, reviewData));
        // Miroir vers publicProfiles/{uid} (voir plus haut) pour la page de profil public :
        // ne bloque jamais la publication de l'avis lui-même si ce miroir échoue (ex: règle
        // Firestore pas encore déployée) — l'avis reste visible sur la fiche du lieu même
        // si le profil met du temps à le refléter.
        try {
            await setDoc(doc(db, 'publicProfiles', user.uid), {
                reviews: { [String(locationId)]: Object.assign({}, reviewData, { locationId: String(locationId), updatedAt: serverTimestamp() }) }
            }, { merge: true });
        } catch (mirrorErr) {
            console.warn('Miroir public de l\'avis échoué :', mirrorErr);
        }
        // Index du fil global (voir la note au-dessus) : seuls les avis AVEC photo
        // apparaissent dans feed.html, comme avant côté lecture — jamais pour un compte
        // privé (voir la note sur _isMyAccountPrivateCached() plus haut).
        if (reviewData.photo && !(await _isMyAccountPrivateCached(user.uid))) {
            const username = await _getMyUsernameCached(user.uid);
            await _upsertFeedPost(user.uid, String(locationId), {
                username, locationId: String(locationId), locationName: reviewData.locationName || '',
                photo: reviewData.photo, caption: reviewData.notes || '', date: reviewData.date || null,
                updatedAt: serverTimestamp(), standalone: false
            });
        } else {
            // Avis republié sans photo (photo retirée) : ne doit plus apparaître dans le fil.
            await _deleteFeedPost(user.uid, String(locationId));
        }
        return { success: true };
    } catch (e) {
        console.warn('Publication de l\'avis échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

window.deleteLocationReview = async function (locationId) {
    const user = auth.currentUser;
    if (!user) return;
    try {
        await deleteDoc(doc(db, 'locationReviews', String(locationId), 'items', user.uid));
        await setDoc(doc(db, 'publicProfiles', user.uid), {
            reviews: { [String(locationId)]: deleteField() }
        }, { merge: true });
        await _deleteFeedPost(user.uid, String(locationId));
    } catch (e) {
        console.warn('Suppression de l\'avis échouée :', e);
    }
};

// Modération admin (demande du 16/10/2026, "en mode admin il y a un post que je n'arrive
// pas à supprimer... fais en sorte que les admins puissent supprimer tous les posts") —
// même principe que adminDeleteProfilePhoto() ci-dessus, mais pour un AVIS plutôt qu'une
// photo autonome : la modale de publication (openLocModal(), script.js) affiche les deux
// types indifféremment dans le même fil (voir fetchGlobalPhotoFeed()), mais un avis n'a
// pas de photoId (standalone=false) — le bouton corbeille existant, limité à
// postContext.photoId, ne s'affichait donc JAMAIS sur un avis, quel que soit le compte
// qui l'avait publié. Nécessite une règle Firestore dédiée (voir locationReviews dans
// firestore.rules, qui n'autorisait jusqu'ici QUE l'auteur à supprimer son propre avis —
// aucune autre règle ici ne pouvait donc jamais réussir, admin ou non) et une extension de
// la règle publicProfiles existante (déjà admin-éditable pour "photos" uniquement, "reviews"
// ajouté au même titre).
window.adminDeleteLocationReview = async function (locationId, ownerUid) {
    const user = auth.currentUser;
    if (!user || !locationId || !ownerUid) return { success: false, code: 'not-authenticated' };
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        await deleteDoc(doc(db, 'locationReviews', String(locationId), 'items', ownerUid));
        await setDoc(doc(db, 'publicProfiles', ownerUid), {
            reviews: { [String(locationId)]: deleteField() }
        }, { merge: true });
        await _deleteFeedPost(ownerUid, String(locationId));
        return { success: true };
    } catch (e) {
        console.warn('Suppression admin de l\'avis échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Page de profil public (profile.html) : miroir des avis d'un compte, voir
// setLocationReview()/deleteLocationReview() ci-dessus. Le champ .photos retourné fusionne
// les anciennes photos (encore dans la map publicProfiles/{uid}.photos, demande du
// 28/10/2026 — voir la note au-dessus d'addProfilePhoto()) et les nouvelles (sous-
// collection publicProfiles/{uid}/photos) dans un seul objet {photoId: {...}}, pour que
// profile.html (Object.entries(publicProfile.photos || {})) n'ait rien à changer.
// BUG corrigé (demande du 01/11/2026, "sur mobile... ça affiche 'This user could not be
// found'") : avalait jusqu'ici TOUTE erreur (réseau, permission, timeout — fréquent sur
// mobile en changeant de réseau) en un simple `{ reviews: {} }`, qui ressemble en tout
// point à un compte sans aucun avis — profile.html (loadProfilePage()) ne peut alors plus
// distinguer "ce compte existe mais n'a rien publié" de "la lecture a échoué", et son
// mécanisme de retry-puis-message-de-connexion (déjà écrit, voir withTimeout() plus bas
// dans ce même appelant) ne se déclenche jamais : Promise.all() ne voit passer aucun rejet
// à retenter. Relance maintenant l'erreur — chaque appelant qui tolérait un échec
// silencieux (badges.html, account.html, script.js) a déjà son propre try/catch ou
// .catch(), sauf account.html qui en reçoit un ici même.
window.fetchPublicProfile = async function (uid) {
    const [snap, photosSnap] = await Promise.all([
        getDoc(doc(db, 'publicProfiles', uid)),
        getDocs(collection(db, 'publicProfiles', uid, 'photos'))
    ]);
    const data = snap.exists() ? snap.data() : { reviews: {} };
    const mergedPhotos = Object.assign({}, data.photos || {});
    photosSnap.forEach(d => { mergedPhotos[d.id] = d.data(); });
    return Object.assign({}, data, { photos: mergedPhotos });
};

// Abonnement à sens unique façon Instagram (bouton "Follow" du profil public, demande du
// 08/09/2026) — voir follows/{targetUid}/items/{followerUid} dans firestore.rules.
// Distinct du système d'amis mutuel (friendIndex/friendCount) existant plus haut : ici,
// suivre quelqu'un n'exige aucune réciprocité ni acceptation.
window.isFollowing = async function (targetUid) {
    const user = auth.currentUser;
    if (!user || !targetUid) return false;
    try {
        const snap = await getDoc(doc(db, 'follows', targetUid, 'items', user.uid));
        return snap.exists();
    } catch (e) {
        console.warn('Lecture du statut d\'abonnement échouée :', e);
        return false;
    }
};
window.followUser = async function (targetUid) {
    const user = auth.currentUser;
    if (!user || !targetUid || targetUid === user.uid) return false;
    try {
        await setDoc(doc(db, 'follows', targetUid, 'items', user.uid), { at: serverTimestamp() });
        return true;
    } catch (e) {
        console.warn('Abonnement échoué :', e);
        return false;
    }
};
window.unfollowUser = async function (targetUid) {
    const user = auth.currentUser;
    if (!user || !targetUid) return false;
    try {
        await deleteDoc(doc(db, 'follows', targetUid, 'items', user.uid));
        return true;
    } catch (e) {
        console.warn('Désabonnement échoué :', e);
        return false;
    }
};
window.getFollowerCount = async function (targetUid) {
    if (!targetUid) return 0;
    try {
        const snap = await getDocs(collection(db, 'follows', targetUid, 'items'));
        return snap.size;
    } catch (e) {
        console.warn('Lecture du nombre d\'abonnés échouée :', e);
        return 0;
    }
};

// Liste des UID qui suivent targetUid (demande du 12/09/2026, "je veux voir qui me suit,
// comme sur Instagram") — l'ID de chaque document de follows/{targetUid}/items EST le
// UID de la personne qui suit (voir followUser() plus haut, setDoc(...items, followerUid)),
// pas de champ séparé à relire.
window.listFollowers = async function (targetUid) {
    if (!targetUid) return [];
    try {
        const snap = await getDocs(collection(db, 'follows', targetUid, 'items'));
        return snap.docs.map((d) => d.id);
    } catch (e) {
        console.warn('Lecture de la liste des abonnés échouée :', e);
        return [];
    }
};

// "Followed by X and N others you know" (demande du 01/11/2026, maquette jointe,
// profile.html sur un compte privé) : parmi les abonnés de targetUid, lesquels le compte
// CONNECTÉ suit-il déjà lui-même ("des gens que vous connaissez"). follows/{uid}/items/
// {followerUid} ne stocke QUE followerUid comme ID de document (voir followUser()
// ci-dessus), sans champ dédié — une requête collectionGroup("items") filtrée par
// "abonné == moi" sur TOUT le site nécessiterait un index composite à créer à la main
// dans la console Firebase (comme firestore.rules, ce dépôt n'a aucun pipeline de
// déploiement d'index), un pré-requis fragile et facile à oublier pour une fonctionnalité
// mineure. Lit donc directement, pour chaque abonné de targetUid, si follows/{abonné}/
// items/{moi} existe — une lecture par abonné (collection généralement petite sur un site
// de cette taille), sans aucun index à créer. Retourne jusqu'à `limit` comptes {uid,
// username}, le compte lui-même toujours exclu.
window.listMutualFollowers = async function (targetUid, limit_) {
    const user = auth.currentUser;
    if (!user || !targetUid || targetUid === user.uid) return [];
    try {
        const theirFollowers = (await window.listFollowers(targetUid)).filter(uid => uid !== user.uid);
        const checks = await Promise.all(theirFollowers.map(async (uid) => {
            try {
                const snap = await getDoc(doc(db, 'follows', uid, 'items', user.uid));
                return snap.exists() ? uid : null;
            } catch (e) {
                return null;
            }
        }));
        const mutualUids = checks.filter(Boolean).slice(0, limit_ || 50);
        const withUsernames = await Promise.all(mutualUids.map(async (uid) => {
            const username = await window.lookupUsernameByUid(uid).catch(() => null);
            return username ? { uid, username } : null;
        }));
        return withUsernames.filter(Boolean);
    } catch (e) {
        console.warn('Lecture des abonnés en commun échouée :', e);
        return [];
    }
};

// Photo publiée de façon autonome (bouton "+" -> "Add a photo", demande du 09/09/2026) —
// distincte des photos attachées à un avis "I visited this place"/"Add a review" : pas de
// note ni de visite associée, juste un lieu, une date et une légende facultative. Stockée
// dans publicProfiles/{uid}.photos.{id} (même document que .reviews, déjà en écriture
// libre pour son propriétaire — pas de règle Firestore dédiée nécessaire), lue à la fois
// par l'onglet Photos de profile.html et par fetchGlobalPhotoFeed() ci-dessous.
// taggedFriends (demande du 15/10/2026, nouvelle fenêtre "Add a photo" — voir
// window.openQuickAddFormSheet() dans script.js) : tableau d'uids identifiés sur cette
// photo, stocké tel quel — rien ne l'affiche encore nulle part, posé en prévision d'un
// futur usage (ex: notifier les amis tagués) plutôt que perdu silencieusement.
// BUG corrigé (demande du 28/10/2026, "Something went wrong" à l'ajout d'une photo) :
// cette fonction écrivait auparavant CHAQUE photo comme une entrée de plus dans
// publicProfiles/{uid}.photos — un seul document accumulant TOUTES les photos jamais
// publiées par ce compte. Firestore plafonne un document à 1 Mo ; même compressées
// (~100-300 Ko chacune en base64, voir fileToResizedDataUrl() dans script.js), il ne
// fallait qu'une poignée de photos pour dépasser cette limite, après quoi CHAQUE
// nouvelle tentative échouait avec cette même erreur générique. Chaque photo est
// désormais son propre document dans la sous-collection publicProfiles/{uid}/photos
// (voir firestore.rules) — même principe que feedPosts, qui n'a jamais eu ce problème.
window.addProfilePhoto = async function ({ locationId, locationName, photo, date, caption, taggedFriends }) {
    const user = auth.currentUser;
    if (!user) return { success: false, code: 'not-authenticated' };
    try {
        const photoId = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        await setDoc(doc(db, 'publicProfiles', user.uid, 'photos', photoId), {
            locationId, locationName: locationName || null, photo,
            date: date || null, caption: (caption || '').slice(0, 280),
            taggedFriends: Array.isArray(taggedFriends) && taggedFriends.length ? taggedFriends : [],
            updatedAt: serverTimestamp()
        });
        // Index du fil global (voir la note au-dessus de setLocationReview()). date/
        // taggedFriends ajoutés (demande du 16/10/2026, "dans les posts publiés... ajoute
        // aussi la date de visite... et s'il a identifié des personnes il faut les
        // ajouter") : déjà écrits juste au-dessus dans publicProfiles/{uid}.photos, mais
        // jamais recopiés ici — openLocModal() (script.js) ne lit QUE cet index pour
        // afficher une publication, ces deux champs y étaient donc invisibles jusqu'ici.
        // Jamais pour un compte privé (voir la note sur _isMyAccountPrivateCached() plus
        // haut, au-dessus de setLocationReview()) — la photo reste publiée sur le profil
        // lui-même (déjà écrite ci-dessus), juste absente du fil Community public.
        if (!(await _isMyAccountPrivateCached(user.uid))) {
            const username = await _getMyUsernameCached(user.uid);
            await _upsertFeedPost(user.uid, photoId, {
                username, locationId: locationId || null, locationName: locationName || '',
                photo, caption: (caption || '').slice(0, 280), date: date || null,
                taggedFriends: Array.isArray(taggedFriends) && taggedFriends.length ? taggedFriends : [],
                updatedAt: serverTimestamp(), standalone: true
            });
        }
        return { success: true };
    } catch (e) {
        console.warn('Publication de la photo échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Modifier/supprimer une publication autonome (demande du 10/09/2026, icône crayon dans
// la modale plein-écran mobile de profile.html) — SEULEMENT les photos autonomes
// (publicProfiles/{uid}.photos.{photoId}, voir addProfilePhoto() ci-dessus), pas les
// photos attachées à un avis "I visited this place" (celles-ci font partie d'un avis
// complet avec note/visite, modifiées via ce flux existant, pas celui-ci).
// Une photo publiée AVANT ce correctif (28/10/2026) peut encore vivre dans l'ancienne
// map publicProfiles/{uid}.photos plutôt que dans la sous-collection — pas de script de
// migration : on détecte simplement où elle habite et on écrit au même endroit, pour ne
// jamais recréer une entrée partielle dans la sous-collection (champs manquants) à côté
// de l'originale restée dans l'ancienne map.
async function _profilePhotoLivesInSubcollection(uid, photoId) {
    const snap = await getDoc(doc(db, 'publicProfiles', uid, 'photos', photoId));
    return snap.exists();
}
window.updateProfilePhoto = async function (photoId, { photo, caption }) {
    const user = auth.currentUser;
    if (!user || !photoId) return { success: false, code: 'not-authenticated' };
    try {
        const fields = { updatedAt: serverTimestamp() };
        if (photo !== undefined) fields.photo = photo;
        if (caption !== undefined) fields.caption = (caption || '').slice(0, 280);
        if (await _profilePhotoLivesInSubcollection(user.uid, photoId)) {
            await setDoc(doc(db, 'publicProfiles', user.uid, 'photos', photoId), fields, { merge: true });
        } else {
            await setDoc(doc(db, 'publicProfiles', user.uid), { photos: { [photoId]: fields } }, { merge: true });
        }
        // Index du fil global : jamais likeCount ici (merge ne touche que les champs
        // fournis), pour ne pas remettre le compteur de "J'aime" à zéro sur une simple
        // modification de légende/photo. Jamais non plus pour un compte privé (voir la
        // note sur _isMyAccountPrivateCached() plus haut) — un merge() sur un document
        // feedPosts qui n'existe pas encore (publication jamais indexée, compte déjà
        // privé au moment de sa publication initiale) le CRÉERAIT ici avec seulement ces
        // quelques champs, fuitant quand même une entrée dans le fil public.
        if (!(await _isMyAccountPrivateCached(user.uid))) {
            const feedFields = { updatedAt: serverTimestamp() };
            if (photo !== undefined) feedFields.photo = photo;
            if (caption !== undefined) feedFields.caption = (caption || '').slice(0, 280);
            await _upsertFeedPost(user.uid, photoId, feedFields);
        }
        return { success: true };
    } catch (e) {
        console.warn('Modification de la photo échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};
window.deleteProfilePhoto = async function (photoId) {
    const user = auth.currentUser;
    if (!user || !photoId) return { success: false, code: 'not-authenticated' };
    try {
        if (await _profilePhotoLivesInSubcollection(user.uid, photoId)) {
            await deleteDoc(doc(db, 'publicProfiles', user.uid, 'photos', photoId));
        } else {
            await setDoc(doc(db, 'publicProfiles', user.uid), { photos: { [photoId]: deleteField() } }, { merge: true });
        }
        await _deleteFeedPost(user.uid, photoId);
        return { success: true };
    } catch (e) {
        console.warn('Suppression de la photo échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Modération admin (demande du 11/09/2026, "en mode admin, je veux avoir la possibilité
// de supprimer des publications qui me déplaisent") — même document que deleteProfilePhoto
// ci-dessus, mais pour le compte d'un AUTRE utilisateur (feed.html liste des photos de
// tout le monde). La règle Firestore (publicProfiles/{uid}) n'autorise cette écriture
// que si le compte connecté est dans la collection admins/ ET qu'elle ne touche que la
// clé "photos" — voir firestore.rules. La sous-collection publicProfiles/{uid}/photos a sa
// propre règle de suppression admin, voir firestore.rules.
window.adminDeleteProfilePhoto = async function (ownerUid, photoId) {
    const user = auth.currentUser;
    if (!user || !ownerUid || !photoId) return { success: false, code: 'not-authenticated' };
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        if (await _profilePhotoLivesInSubcollection(ownerUid, photoId)) {
            await deleteDoc(doc(db, 'publicProfiles', ownerUid, 'photos', photoId));
        } else {
            await setDoc(doc(db, 'publicProfiles', ownerUid), { photos: { [photoId]: deleteField() } }, { merge: true });
        }
        // La règle feedPosts autorise un admin à supprimer le document de n'importe qui
        // (pas seulement le sien) — voir firestore.rules.
        await _deleteFeedPost(ownerUid, photoId);
        return { success: true };
    } catch (e) {
        console.warn('Suppression admin de la photo échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Contenu éditorial des pages "Explore Destinations"/"Explore Artists" (demande du
// 13/09/2026) — map-destinations.html/map-artists.html sont, comme celebLocations dans
// script.js, du contenu codé en dur dans le HTML plutôt qu'en base. Un document
// {photo, text} par pays/groupe dans destinationOverrides/artistOverrides (voir
// firestore.rules) remplace, quand il existe, la valeur codée en dur côté client — voir
// applyDestinationOverrides()/applyArtistOverrides() dans les fichiers respectifs.
// Toute la collection est chargée en une fois (une poignée de documents, comme
// loadAllUsernamesCached() plus bas), jamais un getDoc() par entrée.
window.getDestinationOverrides = async function () {
    try {
        const snap = await getDocs(collection(db, 'destinationOverrides'));
        const out = {};
        snap.forEach(d => { out[d.id] = d.data(); });
        return out;
    } catch (e) {
        console.warn('Lecture des surcharges de destinations échouée :', e);
        return {};
    }
};
window.adminSetDestinationOverride = async function (key, { photo, text, credit, title, sections } = {}) {
    if (!key) return { success: false, code: 'missing-key' };
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        const fields = {};
        if (photo !== undefined) fields.photo = photo;
        if (text !== undefined) fields.text = text;
        // Crédit photo (demande du 01/11/2026, "ajoute une case où on peut rédiger les
        // crédits") — même champ/convention que loc.imgCredit (script.js), affiché via
        // la même icône copyright que la fiche d'un lieu (voir renderDestinationDetailHtml).
        if (credit !== undefined) fields.credit = credit;
        // title/sections (demande du 06/11/2026, "ajoute un bouton crayon [dans la fenêtre
        // 'Explore X'] qui permet de modifier la page (texte, photo, titre, etc.)") :
        // title remplace COUNTRIES[lang][key].name (identique dans les deux langues —
        // pas de version bilingue séparée, comme le reste de cette collection) ; sections
        // remplace ENTIÈREMENT COUNTRY_DETAILS[key].sections (tableau de [heading, text])
        // quand non vide — voir renderDestinationDetailHtml() dans destinations-content.js.
        // Pas de nouvelle règle Firestore nécessaire : destinationOverrides/{key} n'a aucune
        // liste blanche de champs côté firestore.rules (seul le statut admin est vérifié).
        if (title !== undefined) fields.title = title;
        if (sections !== undefined) fields.sections = sections;
        await setDoc(doc(db, 'destinationOverrides', key), fields, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Écriture de la surcharge de destination échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};
window.getArtistOverrides = async function () {
    try {
        const snap = await getDocs(collection(db, 'artistOverrides'));
        const out = {};
        snap.forEach(d => { out[d.id] = d.data(); });
        return out;
    } catch (e) {
        console.warn('Lecture des surcharges d\'artistes échouée :', e);
        return {};
    }
};
window.adminSetArtistOverride = async function (key, { photo, text, credit } = {}) {
    if (!key) return { success: false, code: 'missing-key' };
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        const fields = {};
        if (photo !== undefined) fields.photo = photo;
        if (text !== undefined) fields.text = text;
        // Crédit photo — même principe que adminSetDestinationOverride ci-dessus.
        if (credit !== undefined) fields.credit = credit;
        await setDoc(doc(db, 'artistOverrides', key), fields, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Écriture de la surcharge d\'artiste échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Groupes ajoutés depuis le site (demande du 18/10/2026, "en mode admin on puisse
// ajouter de nouveaux groupes et nouveaux membres") — un document {name, color,
// members: []} par groupe dans customGroups (voir firestore.rules), fusionné dans
// window.GROUPS/groupColors/filterData par window.applyCustomGroups() (script.js) au
// chargement de chaque page, pour que ces groupes se comportent comme n'importe quel
// groupe déjà codé en dur (filtres, "+ Add a group"...). Toute la collection chargée en
// une fois, comme getArtistOverrides() ci-dessus (une poignée de documents).
window.getCustomGroups = async function () {
    try {
        const snap = await getDocs(collection(db, 'customGroups'));
        const out = {};
        snap.forEach(d => { out[d.id] = d.data(); });
        return out;
    } catch (e) {
        console.warn('Lecture des groupes personnalisés échouée :', e);
        return {};
    }
};
window.adminAddCustomGroup = async function (name, color) {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    const cleanName = (name || '').toString().trim();
    const key = cleanName.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!key) return { success: false, code: 'missing-name' };
    try {
        const ref = doc(db, 'customGroups', key);
        const existing = await getDoc(ref);
        if (existing.exists()) return { success: false, code: 'already-exists' };
        await setDoc(ref, { name: cleanName, color: color || '#D42759', members: [] });
        return { success: true, key };
    } catch (e) {
        console.warn('Création du groupe personnalisé échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};
window.adminAddCustomGroupMember = async function (key, memberName) {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    const name = (memberName || '').toString().trim();
    if (!key || !name) return { success: false, code: 'missing-member' };
    try {
        const ref = doc(db, 'customGroups', key);
        const snap = await getDoc(ref);
        if (!snap.exists()) return { success: false, code: 'not-found' };
        const members = Array.isArray(snap.data().members) ? snap.data().members.slice() : [];
        if (!members.includes(name)) members.push(name);
        await setDoc(ref, { members }, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Ajout du membre au groupe personnalisé échoué :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Biographie éditable du profil public (demande du 08/09/2026) : simple champ texte sur
// publicProfiles/{uid}, déjà en écriture libre pour son propriétaire (allow write ci-dessous,
// voir firestore.rules) — pas de règle dédiée nécessaire.
window.updateMyBio = async function (bio) {
    const user = auth.currentUser;
    if (!user) return false;
    try {
        await setDoc(doc(db, 'publicProfiles', user.uid), { bio: (bio || '').slice(0, 280) }, { merge: true });
        return true;
    } catch (e) {
        console.warn('Mise à jour de la biographie échouée :', e);
        return false;
    }
};

// Photo de profil PUBLIQUE (demande du 11/09/2026, édition en ligne sur profile.html) :
// syncUserData({photo}) (script.js/account.html) n'écrit que users/{uid}, un document
// privé (lisible seulement par son propriétaire) — insuffisant pour l'afficher sur la
// page de profil publique, consultable par n'importe qui. Même champ/même collection que
// updateMyBio() ci-dessus (publicProfiles/{uid}), déjà en écriture libre pour son
// propriétaire.
window.updateMyProfilePhoto = async function (photoDataUrl) {
    const user = auth.currentUser;
    if (!user) return false;
    try {
        await setDoc(doc(db, 'publicProfiles', user.uid), { photo: photoDataUrl || '' }, { merge: true });
        return true;
    } catch (e) {
        console.warn('Mise à jour de la photo de profil publique échouée :', e);
        return false;
    }
};

// Dégradé d'avatar (demande du 03/12/2026) : même champ public, même règle d'écriture déjà
// libre pour le propriétaire que ci-dessus — un compte en reçoit un au hasard à la création
// (voir welcome-script.js) et peut le changer ici depuis les réglages (settings.html). La
// clé doit faire partie de window.AVATAR_GRADIENTS (script.js) ; aucune validation stricte
// nécessaire côté Firestore puisque seul le propriétaire peut écrire ce champ.
window.setMyAvatarGradient = async function (gradientKey) {
    const user = auth.currentUser;
    if (!user) return false;
    try {
        await setDoc(doc(db, 'publicProfiles', user.uid), { avatarGradient: gradientKey || '' }, { merge: true });
        return true;
    } catch (e) {
        console.warn('Mise à jour du dégradé d\'avatar échouée :', e);
        return false;
    }
};

// Fil d'actualité public façon Instagram (feed.html, demande du 08/09/2026) : agrège les
// photos publiées par TOUS les comptes. Optimisé le 13/09/2026 (voir la grande note
// au-dessus de setLocationReview()) : UNE SEULE requête sur l'index dénormalisé
// feedPosts/, au lieu d'un getDoc() par compte du site.
// AJOUT SITE (demande du 02/11/2026, "Community met plus de 5s à charger") : chaque photo
// est encore stockée en base64 DANS le document feedPosts (~100-300 Ko chacune, voir les
// notes plus haut dans ce fichier — les sortir vers Firebase Storage est un chantier séparé,
// pas encore fait) — mais rien n'empêchait cette requête de télécharger TOUT le fil (chaque
// photo jamais publiée sur le site) avant de pouvoir afficher la moindre tuile. `opts.
// firstPageOnly` fait gagner le temps jusqu'au premier rendu : une PAGE de
// FEED_PAGE_SIZE docs suffit à peindre la grille, le reste continue de se charger derrière
// en tâche de fond (_continueLoadingFullFeed) et remplit `_globalPhotoFeedCache` au fur et
// à mesure — `opts.onMore(photosDeCettePage, estTerminé)` laisse l'appelant ajouter les
// tuiles au fur et à mesure plutôt que d'attendre la fin. Un appel SANS opts (tous les
// appelants existants : map.html via script.js, Saved/recherche dans feed.html) garde le
// comportement historique inchangé — il attend le fil COMPLET, en réutilisant le
// chargement en tâche de fond déjà en cours s'il y en a un plutôt que de relancer une
// deuxième requête complète en double.
const FEED_PAGE_SIZE = 24;
let _globalPhotoFeedCache = null;
let _globalPhotoFeedCachePromise = null;
let _globalPhotoFeedFirstPagePromise = null;
let _globalPhotoFeedBackgroundPromise = null;
function _photoFromFeedPostDoc(d) {
    const p = d.data();
    if (!p.photo) return null;
    return {
        id: p.itemId,
        uid: p.uid,
        username: p.username || '',
        locationId: p.locationId,
        locationName: p.locationName || '',
        photo: p.photo,
        caption: p.caption || '',
        date: p.date || null,
        taggedFriends: Array.isArray(p.taggedFriends) ? p.taggedFriends : [],
        updatedAt: (p.updatedAt && p.updatedAt.seconds) || 0,
        standalone: !!p.standalone,
        likeCount: p.likeCount || 0
    };
}
// Poursuit le chargement après la première page, `startAfter` le dernier document déjà lu —
// jamais attendue par le premier appelant (firstPageOnly), seulement par un éventuel appel
// SANS opts arrivant pendant qu'elle tourne encore (voir plus bas).
async function _continueLoadingFullFeed(firstSnap, firstPagePhotos, onMore) {
    if (_globalPhotoFeedBackgroundPromise) return _globalPhotoFeedBackgroundPromise;
    _globalPhotoFeedBackgroundPromise = (async () => {
        const all = firstPagePhotos.slice();
        let lastDoc = firstSnap.docs[firstSnap.docs.length - 1];
        let keepGoing = firstSnap.docs.length === FEED_PAGE_SIZE; // page incomplète = déjà tout lu
        while (keepGoing && lastDoc) {
            try {
                const snap = await getDocs(query(collection(db, 'feedPosts'), orderBy('updatedAt', 'desc'), startAfter(lastDoc), limit(FEED_PAGE_SIZE)));
                if (snap.empty) break;
                const pagePhotos = [];
                snap.forEach(d => { const photo = _photoFromFeedPostDoc(d); if (photo) pagePhotos.push(photo); });
                all.push(...pagePhotos);
                if (onMore) onMore(pagePhotos, false);
                lastDoc = snap.docs[snap.docs.length - 1];
                keepGoing = snap.docs.length === FEED_PAGE_SIZE;
            } catch (e) {
                console.warn('Chargement de la suite du fil (arrière-plan) échoué :', e);
                break;
            }
        }
        _globalPhotoFeedCache = all;
        if (onMore) onMore([], true);
    })();
    try { await _globalPhotoFeedBackgroundPromise; } finally { _globalPhotoFeedBackgroundPromise = null; }
}
window.fetchGlobalPhotoFeed = async function (opts) {
    if (_globalPhotoFeedCache) return _globalPhotoFeedCache;
    const firstPageOnly = !!(opts && opts.firstPageOnly);
    const onMore = (opts && typeof opts.onMore === 'function') ? opts.onMore : null;

    if (firstPageOnly) {
        if (_globalPhotoFeedFirstPagePromise) return _globalPhotoFeedFirstPagePromise;
        _globalPhotoFeedFirstPagePromise = (async () => {
            try {
                const firstSnap = await getDocs(query(collection(db, 'feedPosts'), orderBy('updatedAt', 'desc'), limit(FEED_PAGE_SIZE)));
                const firstPage = [];
                firstSnap.forEach(d => { const photo = _photoFromFeedPostDoc(d); if (photo) firstPage.push(photo); });
                _continueLoadingFullFeed(firstSnap, firstPage, onMore); // jamais attendue ici, exprès
                return firstPage;
            } catch (e) {
                console.warn('Chargement de la première page du fil échoué :', e);
                return [];
            } finally {
                _globalPhotoFeedFirstPagePromise = null;
            }
        })();
        return _globalPhotoFeedFirstPagePromise;
    }

    // Comportement historique (inchangé pour tout appelant sans opts) : attend le fil
    // COMPLET — mais réutilise un chargement en tâche de fond déjà en cours s'il y en a
    // un, au lieu de lancer une deuxième requête complète en double.
    if (_globalPhotoFeedBackgroundPromise) { await _globalPhotoFeedBackgroundPromise; return _globalPhotoFeedCache || []; }
    if (_globalPhotoFeedCachePromise) return _globalPhotoFeedCachePromise;
    _globalPhotoFeedCachePromise = (async () => {
        try {
            const snap = await getDocs(query(collection(db, 'feedPosts'), orderBy('updatedAt', 'desc')));
            const photos = [];
            snap.forEach(d => { const photo = _photoFromFeedPostDoc(d); if (photo) photos.push(photo); });
            _globalPhotoFeedCache = photos;
            return photos;
        } catch (e) {
            console.warn('Chargement du fil de photos échoué :', e);
            return [];
        } finally {
            _globalPhotoFeedCachePromise = null;
        }
    })();
    return _globalPhotoFeedCachePromise;
};

// "J'aime" d'une photo du fil (photoLikes/{photoKey}/items/{uid}, voir firestore.rules) :
// chaque compte écrit/efface SON PROPRE document, jamais celui d'un autre — même schéma que
// friendIndex/friendShares. photoKey est une clé déterministe "<uid propriétaire>_<id>",
// identique à l'id du document feedPosts correspondant (voir feedPostKey() plus haut).
// Optimisé le 13/09/2026 (deuxième symptôme signalé, "le compteur de J'aime télécharge
// les documents au lieu d'un compteur côté serveur") : le NOMBRE de likes vient
// maintenant de feedPosts/{photoKey}.likeCount (dénormalisé, tenu à jour par
// togglePhotoLike() ci-dessous), pas d'un décompte de toute la sous-collection items/.
// likedByMe reste une lecture dédiée (un seul document, pas toute la sous-collection).
window.getPhotoLikeState = async function (photoKey) {
    const user = auth.currentUser;
    try {
        const [postSnap, mySnap] = await Promise.all([
            getDoc(doc(db, 'feedPosts', photoKey)),
            user ? getDoc(doc(db, 'photoLikes', photoKey, 'items', user.uid)) : Promise.resolve(null)
        ]);
        const count = (postSnap.exists() && postSnap.data().likeCount) || 0;
        const likedByMe = !!(mySnap && mySnap.exists());
        return { count, likedByMe };
    } catch (e) {
        console.warn('Lecture des likes échouée :', e);
        return { count: 0, likedByMe: false };
    }
};
window.togglePhotoLike = async function (photoKey, liked) {
    const user = auth.currentUser;
    if (!user) return false;
    try {
        if (liked) {
            await setDoc(doc(db, 'photoLikes', photoKey, 'items', user.uid), { at: serverTimestamp() });
        } else {
            await deleteDoc(doc(db, 'photoLikes', photoKey, 'items', user.uid));
        }
        // Compteur dénormalisé (voir la note au-dessus) — n'échoue jamais l'action de
        // like elle-même si cette partie échoue (ex: le document feedPosts n'existe pas
        // encore, migration pas encore lancée, voir adminBackfillFeedPosts() plus bas).
        try {
            await setDoc(doc(db, 'feedPosts', photoKey), { likeCount: increment(liked ? 1 : -1) }, { merge: true });
        } catch (counterErr) {
            console.warn('Mise à jour du compteur de likes échouée :', counterErr);
        }
        // Miroir sur users/{uid} (même schéma que savedPostKeys ci-dessous) : permet à
        // feed.html de savoir en UNE lecture quelles tuiles visibles j'ai aimées, plutôt
        // qu'un getPhotoLikeState() par tuile juste pour l'état "likedByMe" — voir
        // listMyLikedPhotoKeys() plus bas.
        try {
            await setDoc(doc(db, 'users', user.uid), {
                likedPostKeys: liked ? arrayUnion(photoKey) : arrayRemove(photoKey)
            }, { merge: true });
        } catch (mirrorErr) {
            console.warn('Mise à jour du miroir des likes échouée :', mirrorErr);
        }
        return true;
    } catch (e) {
        console.warn('Mise à jour du like échouée :', e);
        return false;
    }
};
window.listMyLikedPhotoKeys = async function () {
    const user = auth.currentUser;
    if (!user) return [];
    try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        return (snap.exists() && snap.data().likedPostKeys) || [];
    } catch (e) {
        console.warn('Lecture des publications aimées échouée :', e);
        return [];
    }
};

// Reconstruction ponctuelle de l'index (demande du 13/09/2026) : feedPosts/ ne couvre que
// les écritures FAITES APRÈS ce correctif (voir la grande note plus haut) — les
// publications déjà existantes n'y ont pas de document tant qu'un admin n'a pas lancé
// cette fonction une fois (bouton dédié dans admin.html). Fait volontairement le même
// scan complet que l'ancien fetchGlobalPhotoFeed() (un getDoc() par compte) : coûteux,
// mais UNE SEULE FOIS pour un admin plutôt qu'à CHAQUE chargement de feed.html par
// N'IMPORTE QUEL visiteur — exactement le problème que cette optimisation corrige.
// BUG corrigé (demande du 26/09/2026, "je n'arrive pas à 'Rebuild feed index now'") : ce
// backfill utilisait _upsertFeedPost() ci-dessus, qui AVALE volontairement ses propres
// erreurs (ne doit jamais bloquer la publication normale d'un avis/d'une photo). Réutilisé
// tel quel ici, ça masquait complètement un vrai échec d'écriture (ex: règle Firestore pas
// encore publiée pour feedPosts, ou write refusé) : la boucle continuait sans lever
// d'erreur, `written` comptait les écritures TENTÉES (pas réussies), et le bouton finissait
// par afficher "Done — N posts indexed" alors qu'AUCUN document n'avait réellement été
// écrit — impossible à distinguer d'un vrai succès depuis l'écran Maintenance. Écrit donc
// directement ici (même doc/même merge:true que _upsertFeedPost) SANS avaler les erreurs,
// pour qu'un vrai échec remonte jusqu'au catch ci-dessous et s'affiche comme tel.
window.adminBackfillFeedPosts = async function () {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        const users = await loadAllUsernamesCached();
        let written = 0;
        for (const u of users) {
            let snap;
            try { snap = await getDoc(doc(db, 'publicProfiles', u.uid)); } catch (e) { continue; }
            if (!snap.exists()) continue;
            const data = snap.data();
            if (data.isPrivate) continue;
            const writes = [];
            Object.values(data.reviews || {}).forEach(r => {
                if (!r.photo) return;
                writes.push(setDoc(doc(db, 'feedPosts', feedPostKey(u.uid, String(r.locationId))), {
                    uid: u.uid, itemId: String(r.locationId), username: u.username, locationId: r.locationId, locationName: r.locationName || '',
                    photo: r.photo, caption: r.notes || '', updatedAt: r.updatedAt || serverTimestamp(), standalone: false
                }, { merge: true }));
            });
            Object.entries(data.photos || {}).forEach(([photoId, p]) => {
                if (!p.photo) return;
                writes.push(setDoc(doc(db, 'feedPosts', feedPostKey(u.uid, photoId)), {
                    uid: u.uid, itemId: photoId, username: u.username, locationId: p.locationId || null, locationName: p.locationName || '',
                    photo: p.photo, caption: p.caption || '', updatedAt: p.updatedAt || serverTimestamp(), standalone: true
                }, { merge: true }));
            });
            await Promise.all(writes);
            written += writes.length;
        }
        _globalPhotoFeedCache = null; // force un rechargement au prochain fetchGlobalPhotoFeed()
        return { success: true, written };
    } catch (e) {
        console.warn('Reconstruction de l\'index du fil échouée :', e);
        // message (même raison que adminUpdateLocationContent() plus bas) : "Failed:
        // permission-denied" seul ne dit pas QUELLE règle Firestore bloque l'écriture —
        // utile ici en particulier, puisque cette action réécrit des documents au nom
        // d'AUTRES comptes (voir la règle feedPosts dans firestore.rules, qui exige que
        // l'appelant soit listé dans admins/{uid}).
        return { success: false, code: e && e.code || 'unknown', message: e && e.message };
    }
};

// Publications enregistrées (demande du 13/09/2026, onglet "Saved" de feed.html) : simple
// liste de clés (photoKey, même format "<uid propriétaire>_<id>" que les likes) sur le
// document PRIVÉ users/{uid} — déjà utilisé de la même façon pour wishlistLocs/visitedLocs,
// donc AUCUNE nouvelle règle Firestore n'est nécessaire ici (déjà `allow read, write: if
// request.auth.uid == uid`), contrairement à photoLikes qui a sa propre collection/règle.
// Volontairement pas de collection séparée ni de requête collectionGroup pour lister "mes
// publications enregistrées" : feed.html reconstruit cette liste en filtrant
// fetchGlobalPhotoFeed() (déjà chargé pour l'onglet Explore) sur ces clés.
window.isPhotoSaved = async function (photoKey) {
    const user = auth.currentUser;
    if (!user) return false;
    try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        const saved = (snap.exists() && snap.data().savedPostKeys) || [];
        return saved.includes(photoKey);
    } catch (e) {
        console.warn('Lecture des publications enregistrées échouée :', e);
        return false;
    }
};
window.togglePhotoSave = async function (photoKey, saved) {
    const user = auth.currentUser;
    if (!user) return false;
    try {
        await setDoc(doc(db, 'users', user.uid), {
            savedPostKeys: saved ? arrayUnion(photoKey) : arrayRemove(photoKey)
        }, { merge: true });
        return true;
    } catch (e) {
        console.warn('Mise à jour de l\'enregistrement échouée :', e);
        return false;
    }
};
window.listMySavedPhotoKeys = async function () {
    const user = auth.currentUser;
    if (!user) return [];
    try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        return (snap.exists() && snap.data().savedPostKeys) || [];
    } catch (e) {
        console.warn('Lecture des publications enregistrées échouée :', e);
        return [];
    }
};

// Retrouve le pseudo d'un compte à partir de son uid (sens inverse de
// lookupUserByUsername ci-dessus) : nécessaire pour afficher l'en-tête d'un profil
// public ouvert depuis un uid (avatar ami, "a visité ce lieu"...) plutôt qu'un pseudo.
// Même collection publique usernames/ que lookupUserByUsername (allow read: if true).
// Ne ravale plus l'erreur en `null` (même bug/raison que fetchPublicProfile ci-dessus) —
// `null` voulait déjà dire "aucun pseudo trouvé pour ce uid" pour l'appelant principal
// (profile.html), rendant un vrai échec réseau indiscernable d'un compte sans pseudo
// indexé, et empêchant son retry automatique de jamais se déclencher.
window.lookupUsernameByUid = async function (uid) {
    if (!uid) return null;
    const q = query(collection(db, 'usernames'), where('uid', '==', uid), limit(1));
    const snap = await getDocs(q);
    let username = null;
    snap.forEach(d => { username = d.data().username || d.id; });
    return username;
};

window.fetchLocationReviews = async function (locationId) {
    try {
        const snap = await getDocs(collection(db, 'locationReviews', String(locationId), 'items'));
        const result = [];
        snap.forEach(d => result.push(d.data()));
        return result;
    } catch (e) {
        console.warn('Lecture des avis échouée :', e);
        return [];
    }
};

// ==========================================
// FILE DE RELECTURE DES NOUVEAUX LIEUX ("locationSubmissions")
// ==========================================
// Permet à un agent (IA ou humain) de PROPOSER un nouveau lieu ou une correction sans
// jamais publier directement : la proposition atterrit dans locationSubmissions avec
// status:'pending', et reste invisible sur le site tant qu'un administrateur (voir
// isCurrentUserAdmin() ci-dessous) ne l'a pas approuvée d'un clic. Volontairement séparé
// de locationContent (étape 1 de la migration Firestore, voir plus haut) : cette file
// est la porte d'entrée AVANT publication, locationContent est ce qui est réellement
// affiché sur le site.
//
// Politique du site (rappel) : ne jamais publier de faits non sourcés — un agent IA doit
// remplir `sourceNote`/`episodeLink` avec une vraie source vérifiable, jamais inventer une
// date de tournée ou une adresse. L'écran de relecture affiche ces sources pour que la
// personne qui approuve puisse les vérifier avant de publier.
//
// Comment devenir administrateur (aucune interface ne le permet, volontairement — un
// document dans `admins` ne peut être créé QUE depuis la console Firebase, jamais depuis
// le site) :
//   1. Firebase Console > Authentication : copiez votre UID (visible dans la liste des
//      utilisateurs, colonne "User UID").
//   2. Firebase Console > Firestore Database > Start collection > id "admins" >
//      Document ID = VOTRE UID, avec un champ quelconque (ex: role: "owner").
//
// IMPORTANT — nécessite ces règles Firestore (non déployables depuis ce fichier, à
// ajouter dans la console Firebase, onglet Firestore > Rules) :
//   match /admins/{uid} {
//     allow read: if request.auth != null && request.auth.uid == uid;
//     allow write: if false;  // jamais depuis le site, uniquement via la console Firebase
//   }
//   match /locationSubmissions/{submissionId} {
//     allow create: if true;  // n'importe qui (y compris un agent non authentifié) peut proposer
//     allow read, update, delete: if request.auth != null
//       && exists(/databases/$(database)/documents/admins/$(request.auth.uid));
//   }
//   match /newLocations/{locationId} {
//     allow read: if true;  // lu par tout le monde au chargement de la carte (voir map.html)
//     allow write: if request.auth != null
//       && exists(/databases/$(database)/documents/admins/$(request.auth.uid));
//   }
// Mis en cache PAR uid (pas juste un booléen global) : onAuthStateChanged (voir plus bas)
// appelle son callback une première fois de façon synchrone, souvent avant que la vraie
// session ne soit résolue — un premier appel avec !user renverrait alors false, et un
// simple cache global aurait figé ce false pour de bon même une fois la vraie session (et
// son éventuel statut administrateur) connue. Ne jamais mettre en cache le cas "personne
// connectée" évite ce piège ; mettre en cache par uid réutilise quand même le résultat une
// fois qu'une session réelle est là, sans relire Firestore à chaque appel.
let _adminCheckCache = null; // { uid, isAdmin }
window.isCurrentUserAdmin = async function () {
    const user = auth.currentUser;
    if (!user) return false;
    if (_adminCheckCache && _adminCheckCache.uid === user.uid) return _adminCheckCache.isAdmin;
    let isAdmin = false;
    try {
        const snap = await getDoc(doc(db, 'admins', user.uid));
        isAdmin = snap.exists();
    } catch (e) {
        isAdmin = false;
    }
    _adminCheckCache = { uid: user.uid, isAdmin };
    return isAdmin;
};

// `data` attend la même forme qu'un objet de celebLocations (name, group, member,
// country, city, category, year, episode, episodeLink, ytId, address, lat, lng, img,
// fullDescription, practicalInfo, tipsList) — plus `matchedLocId` (optionnel) si la
// proposition est une CORRECTION d'un lieu déjà publié plutôt qu'un nouveau lieu, et
// `sourceNote` (recommandé) expliquant d'où vient l'information.
window.submitLocationForReview = async function (data, submittedBy) {
    try {
        const ref = doc(collection(db, 'locationSubmissions'));
        await setDoc(ref, Object.assign({}, data, {
            status: 'pending',
            submittedBy: submittedBy || 'unknown',
            submittedAt: serverTimestamp()
        }));
        return { success: true, id: ref.id };
    } catch (e) {
        console.warn('Soumission d\'un lieu échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Réservé aux administrateurs (voir isCurrentUserAdmin) — la règle Firestore ci-dessus
// refuse la lecture à tout autre compte, cette fonction renvoie donc [] pour eux plutôt
// que de planter.
window.listPendingSubmissions = async function () {
    try {
        const q = query(collection(db, 'locationSubmissions'), where('status', '==', 'pending'));
        const snap = await getDocs(q);
        const result = [];
        snap.forEach(d => result.push(Object.assign({ id: d.id }, d.data())));
        return result;
    } catch (e) {
        console.warn('Lecture des propositions en attente échouée :', e);
        return [];
    }
};

// Nettoyage "doublons déjà publiés" (demande du 20/12/2026, "supprime les lieux de
// 'Location submissions' qui sont déjà vérifiés dans mon site") — même principe que
// admin-scripts/duplicate-check.js (distance ≤ 50m OU nom strictement identique une fois
// les mots réordonnés, voir normalizedNameKeyForDupCheck() ci-dessous), réécrit ici en
// pur JS navigateur plutôt que require()-é (ce fichier est un module ES, duplicate-check.js
// un module CommonJS Node) — admin.html charge déjà locations-data.min.js
// (window.STATIC_LOCATIONS) et a un accès Firestore authentifié en tant qu'admin pour
// newLocations, donc pas besoin d'un compte de service ni d'un script à part : l'admin
// clique un bouton dans l'onglet "Maintenance" et ça tourne immédiatement avec sa propre
// session. Ne touche JAMAIS une soumission qui a `matchedLocId` renseigné — c'est une
// CORRECTION volontaire d'un lieu déjà publié (voir submitLocationForReview() plus haut),
// jamais un doublon accidentel à rejeter.
function haversineMetersForDupCheck(lat1, lng1, lat2, lng2) {
    const toRad = (d) => (d * Math.PI) / 180;
    const R = 6371000;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
function normalizedNameKeyForDupCheck(name) {
    if (!name) return '';
    return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
}
window.rejectDuplicateLocationSubmissions = async function () {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        const pending = await window.listPendingSubmissions();
        const newLocsSnap = await getDocs(collection(db, 'newLocations'));
        const newLocs = [];
        newLocsSnap.forEach(d => newLocs.push(d.data()));
        const existing = (window.STATIC_LOCATIONS || []).concat(newLocs)
            .filter(l => typeof l.lat === 'number' && typeof l.lng === 'number');

        const rejected = [];
        for (const sub of pending) {
            if (sub.matchedLocId) continue;
            let match = null;
            if (typeof sub.lat === 'number' && typeof sub.lng === 'number') {
                let closest = null;
                for (const loc of existing) {
                    const d = haversineMetersForDupCheck(sub.lat, sub.lng, loc.lat, loc.lng);
                    if (d <= 50 && (!closest || d < closest.distanceMeters)) closest = { location: loc, distanceMeters: Math.round(d) };
                }
                if (closest) match = Object.assign({ reason: 'distance' }, closest);
            }
            if (!match) {
                const key = normalizedNameKeyForDupCheck(sub.name);
                if (key) {
                    const nameMatch = existing.find(loc => normalizedNameKeyForDupCheck(loc.name) === key);
                    if (nameMatch) match = { location: nameMatch, reason: 'name' };
                }
            }
            if (match) {
                const note = match.reason === 'distance'
                    ? `Automatically rejected: already on the site as "${match.location.name}" (${match.distanceMeters}m away).`
                    : `Automatically rejected: already on the site as "${match.location.name}" (same name).`;
                await setDoc(doc(db, 'locationSubmissions', sub.id), {
                    status: 'rejected', reviewedAt: serverTimestamp(), reviewNote: note
                }, { merge: true });
                rejected.push({ id: sub.id, name: sub.name, matchedName: match.location.name, reason: match.reason, distanceMeters: match.distanceMeters });
            }
        }
        return { success: true, rejected, totalPending: pending.length };
    } catch (e) {
        console.warn('Nettoyage des doublons Location submissions échoué :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Import depuis la carte Google My Maps "ARMYS WORLD MAP (BTSMAP1)" (demande du
// 29/12/2026, "ajoute tous les lieux non présents dans mon site en vérifiant qu'ils
// n'existent pas déjà dans location submission") — window.BTS_MYMAP_CANDIDATES (voir
// admin-import-bts-mymap-data.js, chargé uniquement par admin.html) contient 407 lieux
// extraits du fichier KML exporté depuis My Maps par l'utilisatrice, déjà filtrés une
// première fois (hors de ce navigateur, lors de la préparation de cet import) contre les
// lieux PUBLIÉS au moment de la génération du fichier. Cette fonction refait le contrôle
// ICI, dans le navigateur, avec l'état PUBLIÉ actuel (peut avoir changé depuis) ET surtout
// contre les soumissions déjà EN ATTENTE — lecture réservée à l'admin (voir
// firestore.rules), impossible à vérifier autrement que depuis une session admin déjà
// connectée comme celle-ci. Contenu volontairement minimal (choix explicite de
// l'utilisatrice vu le volume) : nom/membre/pays/ville/catégorie déduits du texte brut de
// la carte, sans adresse ni description rédigée — à compléter lors de la relecture comme
// n'importe quelle soumission.
window.importBtsMyMapCandidates = async function (onProgress) {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    const candidates = window.BTS_MYMAP_CANDIDATES || [];
    if (!candidates.length) return { success: false, code: 'no-data' };
    try {
        const newLocsSnap = await getDocs(collection(db, 'newLocations'));
        const newLocs = [];
        newLocsSnap.forEach(d => newLocs.push(d.data()));
        const published = (window.STATIC_LOCATIONS || []).concat(newLocs)
            .filter(l => typeof l.lat === 'number' && typeof l.lng === 'number');

        const pendingQ = query(collection(db, 'locationSubmissions'), where('status', '==', 'pending'));
        const pendingSnap = await getDocs(pendingQ);
        const pending = [];
        pendingSnap.forEach(d => { const data = d.data(); if (typeof data.lat === 'number' && typeof data.lng === 'number') pending.push(data); });

        // Un seul tableau de référence, complété au fur et à mesure (voir plus bas) pour
        // qu'un candidat ne fasse pas non plus doublon avec un AUTRE candidat de cette
        // même liste déjà soumis un peu plus tôt dans cette même exécution.
        const existingAll = published.concat(pending);

        let submitted = 0, skippedDup = 0, failed = 0;
        for (let i = 0; i < candidates.length; i++) {
            const c = candidates[i];
            const isDup = existingAll.some(e => haversineMetersForDupCheck(c.lat, c.lng, e.lat, e.lng) <= 75);
            if (isDup) {
                skippedDup++;
            } else {
                const res = await window.submitLocationForReview({
                    name: c.name, group: c.group, member: c.member, country: c.country,
                    city: c.city, category: c.category, lat: c.lat, lng: c.lng, sourceNote: c.sourceNote
                }, 'BTSMAP1-import');
                if (res.success) {
                    submitted++;
                    existingAll.push({ lat: c.lat, lng: c.lng });
                } else {
                    failed++;
                }
            }
            if (typeof onProgress === 'function') onProgress(i + 1, candidates.length, submitted, skippedDup, failed);
        }
        return { success: true, total: candidates.length, submitted, skippedDup, failed };
    } catch (e) {
        console.warn('Import carte BTSMAP1 échoué :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Publie la proposition : les champs "contenu" (Story/infos pratiques/conseils/vidéo)
// vont dans locationContent/{id} (lu par TOUT visiteur via fetchLocationContent, voir
// plus haut) ; s'il s'agit d'un NOUVEAU lieu (pas de matchedLocId), les champs "légers"
// nécessaires à son affichage sur la carte (nom, coordonnées, catégorie...) vont EN PLUS
// dans newLocations/{id}, que script.js fusionne dans celebLocations au chargement de la
// carte (voir map.html) — un nouveau lieu approuvé devient donc visible sans jamais
// toucher à script.js.
window.approveLocationSubmission = async function (submission) {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        const targetId = submission.matchedLocId ? String(submission.matchedLocId) : 'new-' + submission.id;
        // recreatedPhoto (demande du 16/09/2026, "Recreate the Photo" ajoutée à l'onglet
        // "Location submissions" — voir renderCard() dans admin.html) manquait ici : la
        // carte pouvait déjà écrire sub.recreatedPhoto, mais Approve ne le republiait
        // jamais faute d'être dans cette liste.
        // BUG corrigé (demande du 20/09/2026, trouvé en corrigeant le même symptôme pour
        // YouTube) : pinterestUrl/pinterestUrls manquaient ici alors que tous les autres
        // réseaux (tweet/instagram/facebook/tiktok, principal + "en plus") y sont bien —
        // une épingle Pinterest saisie sur une NOUVELLE soumission (pas une correction d'un
        // lieu déjà publié, qui passe par adminUpdateLocationContent() sans cette liste
        // fixe) était donc silencieusement ignorée à l'Approve, jamais republiée.
        // "Add a group" (demande du 15/10/2026, "il faut que la première page créée soit
        // la page de référence : on garde exactement les mêmes informations... Puis quand
        // je clique sur 'add a group', ça ne me permet de modifier que la partie Group,
        // members, Date, link, Mei's Pictures, et toute la section Story. Ca permet de ne
        // pas rédiger 2 fois la même chose et d'optimiser le stockage") — remplace le
        // comportement précédent (tout copier depuis sourceLoc dans le nouveau document,
        // demande du 16/10/2026) : submission.referenceLocId (posé par
        // window.openAddGroupModal() dans script.js) marque ce lieu comme un "variant de
        // groupe" plutôt qu'un lieu physique indépendant — SEULS les champs qu'on garde
        // réellement propres à CE groupe sont écrits ici ; tout le reste (nom, adresse,
        // pays, ville, catégorie, photo d'en-tête, infos pratiques, tips, liens...) est lu
        // en direct depuis le lieu de référence à l'affichage (voir
        // hydrateGroupVariantLocations() dans script.js), jamais dupliqué en base.
        const isGroupVariant = !!submission.referenceLocId;
        const contentFields = isGroupVariant
            ? ['fullDescription', 'episodeLink', 'recreatedPhoto', 'recreatedPhotos']
            : ['fullDescription', 'practicalInfo', 'tipsList', 'tip', 'directions', 'videoEmbeds', 'ytId', 'episodeLink', 'officialLink', 'naverLink', 'imgCredit', 'recreatedPhoto', 'recreatedPhotos', 'tweetUrl', 'instagramUrl', 'facebookUrl', 'tiktokUrl', 'pinterestUrl', 'tweetUrls', 'instagramUrls', 'facebookUrls', 'tiktokUrls', 'pinterestUrls', 'youtubeUrls'];
        const contentDoc = {};
        contentFields.forEach(f => { if (submission[f] !== undefined) contentDoc[f] = submission[f]; });
        await setDoc(doc(db, 'locationContent', targetId), resolveDeleteMarkers(stripUndefinedDeep(contentDoc)), { merge: true });
        // Index "Mei's Pictures" (voir syncLocationPhotosIndex() plus bas dans ce fichier,
        // demande du 20/09/2026) : une soumission approuvée peut déjà porter des photos
        // recréées (voir le commentaire ci-dessus sur recreatedPhoto), qui doivent donc
        // apparaître dans cet index léger comme n'importe quelle autre écriture de
        // recreatedPhoto(s).
        if ('recreatedPhotos' in contentDoc || 'recreatedPhoto' in contentDoc) await syncLocationPhotosIndex(targetId, contentDoc);

        // Champs "squelette" (Groupe/Membre/Pays/Ville/Catégorie/Année, demande du
        // 13/09/2026, "je veux également pouvoir modifier la partie Group, member,
        // country, city, etc.") : pour un NOUVEAU lieu ils vont dans newLocations/{id}
        // (comme avant) ; pour une CORRECTION (matchedLocId posé) le lieu existe déjà
        // ailleurs (squelette historique ou newLocations), donc on passe par
        // locationSkeletonOverrides/{id} — le même mécanisme que l'icône crayon
        // d'"Existing locations" (voir adminUpdateLocationSkeleton() plus bas), plutôt
        // que d'écraser un document qui n'est peut-être pas le sien.
        // linkedGroupLocIds (demande du 16/10/2026, "+ Add a group" dans admin.html) :
        // ids des autres lieux représentant le MÊME endroit physique pour un autre groupe
        // — voir findLinkedGroupLocations()/openLocationOrPickGroup() dans script.js, qui
        // affichent un choix de groupe sur la carte quand plusieurs lieux y sont ainsi
        // reliés. export-locations.js copie ce champ (comme tout autre) sans liste à tenir
        // à jour là-bas (Object.assign générique, pas un filtre par nom de champ).
        // skeletonFields : même restriction que contentFields juste au-dessus pour un
        // variant de groupe — referenceLocId est la seule nouveauté, lue par
        // hydrateGroupVariantLocations() (script.js) pour retrouver le lieu de référence.
        const skeletonFields = isGroupVariant
            ? ['group', 'member', 'year', 'referenceLocId', 'linkedGroupLocIds']
            : ['name', 'group', 'member', 'country', 'city', 'category', 'year', 'episode', 'address', 'lat', 'lng', 'img', 'linkedGroupLocIds'];
        if (!submission.matchedLocId) {
            const lightDoc = { id: targetId };
            skeletonFields.forEach(f => { if (submission[f] !== undefined) lightDoc[f] = submission[f]; });
            await setDoc(doc(db, 'newLocations', targetId), lightDoc);
            // Annonce "nouveaux lieux ajoutés" (demande du 01/12/2026) — uniquement pour un
            // VRAI nouveau lieu (cette branche), jamais pour une correction d'un lieu déjà
            // publié (submission.matchedLocId défini, branche else ci-dessous) ni pour une
            // variante de groupe (isGroupVariant, pas de nouveau pin sur la carte). Best
            // effort : une erreur ici ne doit jamais faire échouer l'approbation elle-même.
            if (!isGroupVariant && typeof window.postSiteAnnouncement === 'function') {
                try { await window.postSiteAnnouncement('newLocation', { locationId: targetId, locationName: submission.name || '' }); }
                catch (e) { console.warn('Annonce "nouveau lieu" échouée :', e); }
            }
        } else {
            const overrideDoc = {};
            skeletonFields.forEach(f => { if (submission[f] !== undefined) overrideDoc[f] = submission[f]; });
            if (Object.keys(overrideDoc).length > 0) {
                await setDoc(doc(db, 'locationSkeletonOverrides', targetId), overrideDoc, { merge: true });
            }
        }

        // Lieu créé à la main via le bouton "Add" (admin.html, demande du 19/09/2026) :
        // submission.id (préfixé "manual-") ne correspond à aucun document
        // locationSubmissions réel — l'écrire quand même créerait un document orphelin
        // à cet id, jamais lu ni nettoyé nulle part.
        if (!String(submission.id).startsWith('manual-')) {
            await setDoc(doc(db, 'locationSubmissions', submission.id), { status: 'approved', reviewedAt: serverTimestamp() }, { merge: true });
        }
        return { success: true, publishedId: targetId };
    } catch (e) {
        console.warn('Approbation de la proposition échouée :', e);
        // message (demande du 19/09/2026) — voir la note dans adminUpdateLocationContent()
        // plus bas : nomme le champ Firestore fautif, sans quoi "invalid-argument" seul ne
        // donne aucune piste.
        return { success: false, code: e && e.code || 'unknown', message: e && e.message };
    }
};

window.rejectLocationSubmission = async function (submissionId, note) {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        await setDoc(doc(db, 'locationSubmissions', submissionId), { status: 'rejected', reviewedAt: serverTimestamp(), reviewNote: note || '' }, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Rejet de la proposition échoué :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Onglet admin "Live & Upcoming" (demande du 11/09/2026) : même principe que la file
// locationSubmissions ci-dessus (relecture avant publication), pour les prochains
// évènements BTS — groupe (kind:'group') ou membre seul (kind:'solo', member renseigné).
// `data` attend { kind, member, title, eventName, city, country, lat, lng, dateStart,
// dateEnd } — voir getLiveTimelineEntries() dans script.js pour la forme exacte attendue
// une fois approuvé. Réservée à l'admin des deux côtés (pas de proposition publique pour
// l'instant, contrairement aux lieux) : c'est l'admin lui-même qui saisit l'évènement
// depuis admin.html, puis l'approuve — deux étapes distinctes malgré tout, pour rester
// cohérent avec le principe "rien n'est visible sur le site avant validation explicite"
// déjà en place pour les lieux.
window.submitLiveEvent = async function (data) {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        const ref = doc(collection(db, 'liveEventSubmissions'));
        await setDoc(ref, Object.assign({}, data, {
            status: 'pending',
            submittedAt: serverTimestamp()
        }));
        return { success: true, id: ref.id };
    } catch (e) {
        console.warn('Soumission d\'un évènement Live échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

window.listPendingLiveEventSubmissions = async function () {
    try {
        const q = query(collection(db, 'liveEventSubmissions'), where('status', '==', 'pending'));
        const snap = await getDocs(q);
        const result = [];
        snap.forEach(d => result.push(Object.assign({ id: d.id }, d.data())));
        return result;
    } catch (e) {
        console.warn('Lecture des évènements Live en attente échouée :', e);
        return [];
    }
};

// Publie l'évènement : liveEvents/{id}, bulk-fetché UNE fois par visite dans map.html (même
// principe que newLocations pour les lieux) et fusionné dans getLiveTimelineEntries() —
// jamais republié dans script.js lui-même, ni republication du site nécessaire.
window.approveLiveEventSubmission = async function (submission) {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        const fields = ['kind', 'member', 'title', 'eventName', 'city', 'country', 'lat', 'lng', 'dateStart', 'dateEnd'];
        const eventDoc = { id: submission.id };
        fields.forEach(f => { if (submission[f] !== undefined) eventDoc[f] = submission[f]; });
        await setDoc(doc(db, 'liveEvents', submission.id), eventDoc);
        await setDoc(doc(db, 'liveEventSubmissions', submission.id), { status: 'approved', reviewedAt: serverTimestamp() }, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Approbation de l\'évènement Live échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

window.rejectLiveEventSubmission = async function (submissionId) {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        await setDoc(doc(db, 'liveEventSubmissions', submissionId), { status: 'rejected', reviewedAt: serverTimestamp() }, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Rejet de l\'évènement Live échoué :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Lu par TOUT visiteur (voir map.html, bulk-fetch au chargement) — jamais par lieu/évènement,
// une seule lecture Firestore par visite pour toute la liste.
window.fetchLiveEvents = async function () {
    try {
        const snap = await getDocs(collection(db, 'liveEvents'));
        const result = [];
        snap.forEach(d => result.push(Object.assign({ id: d.id }, d.data())));
        return result;
    } catch (e) {
        console.warn('Lecture des évènements Live approuvés échouée :', e);
        return [];
    }
};

// ==========================================
// Onglet admin "Tour nights" (demande du 05/10/2026, "chaque fin de concert, qu'un
// agent IA ajoute automatiquement les informations... chansons surprises et iconic
// moment") — même principe de relecture que l'onglet "Agenda" ci-dessus :
// admin-scripts/tour-night-agent.js (Admin SDK, contourne ces règles) propose une fiche
// par soir de concert déjà passé dans `tourNightSubmissions`, l'admin relit/corrige sur
// admin.html puis approuve → copiée dans `tourNightOverrides` (lu par tour-mode.js,
// fusionné par-dessus les nuits codées en dur de ARIRANG_TOUR — jamais besoin de
// republier script.js). admin-scripts/send-tour-push.js envoie ensuite la notification
// push à tous les abonnés une fois `tourNightOverrides` écrit (voir pushSent plus bas).
window.listPendingTourNightSubmissions = async function () {
    try {
        const q = query(collection(db, 'tourNightSubmissions'), where('status', '==', 'pending'));
        const snap = await getDocs(q);
        const result = [];
        snap.forEach(d => result.push(Object.assign({ id: d.id }, d.data())));
        return result;
    } catch (e) {
        console.warn('Lecture des soumissions Tour nights en attente échouée :', e);
        return [];
    }
};

window.approveTourNightSubmission = async function (submission) {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        const overrideId = `${submission.tourId}_${submission.stopId}_${submission.date}`;
        await setDoc(doc(db, 'tourNightOverrides', overrideId), {
            tourId: submission.tourId,
            stopId: submission.stopId,
            date: submission.date,
            surpriseSongs: submission.surpriseSongs || [],
            highlights: submission.highlights || { en: [] },
            publishedAt: serverTimestamp(),
            pushSent: false // envoyée par admin-scripts/send-tour-push.js (voir sa note), pas ici
        });
        await setDoc(doc(db, 'tourNightSubmissions', submission.id), { status: 'approved', reviewedAt: serverTimestamp() }, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Approbation de la soumission Tour nights échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

window.rejectTourNightSubmission = async function (submissionId) {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        await setDoc(doc(db, 'tourNightSubmissions', submissionId), { status: 'rejected', reviewedAt: serverTimestamp() }, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Rejet de la soumission Tour nights échoué :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Bouton "Refresh now" de l'onglet "Tour nights" (demande du 05/12/2026, "j'aimerai qu'il y
// ait un bouton... afin que je puisse refresh la liste") — ce site n'a aucun moyen de
// déclencher un workflow GitHub directement depuis le navigateur (il faudrait exposer un
// jeton GitHub côté client, impossible à sécuriser) : on pose plutôt un simple drapeau ici,
// que .github/workflows/tour-night-agent.yml vérifie toutes les ~15 minutes (cron
// '*/15 * * * *', voir ce fichier et admin-scripts/tour-night-agent.js/shouldRunNow()) — même
// principe de "file d'attente par Firestore" que send-tour-push.js, aucune nouvelle
// infrastructure. Un seul document (siteConfig/tourNightAgentTrigger), déjà couvert par la
// règle générique `match /siteConfig/{configId}` (lecture publique, écriture admin
// uniquement) — aucune règle à modifier.
// Anti-spam (demande du 18/12/2026, "Tour nights ne fonctionne pas" — l'agent se heurtait en
// fait à un quota Gemini Free Tier entièrement épuisé depuis plus de 24h, voir
// admin-scripts/tour-night-agent.js) : chaque clic sur "Refresh now" redéclenche un passage
// complet de l'agent (jusqu'à plusieurs appels Gemini), qui échoue pour la MÊME raison tant
// que ce quota n'est pas revenu — cliquer plusieurs fois par jour dans ces cas-là ne fait que
// cumuler des tentatives vouées à échouer, sans aider à rien. Un cooldown de 2h (lu depuis
// lastHandledAtMs, posé par l'agent lui-même dès qu'il traite une demande, voir
// shouldRunNow() côté script) empêche ce gaspillage — le drapeau peut toujours être relu/
// retraité normalement par le cron quotidien entre-temps.
const TOUR_NIGHT_REFRESH_COOLDOWN_MS = 2 * 60 * 60 * 1000;
window.requestTourNightAgentRefresh = async function () {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        const ref = doc(db, 'siteConfig', 'tourNightAgentTrigger');
        const snap = await getDoc(ref);
        const data = snap.exists() ? snap.data() : {};
        const requestedAtMs = data.requestedAtMs || 0;
        const lastHandledAtMs = data.lastHandledAtMs || 0;
        const nowMs = Date.now();
        // Une demande précédente n'a pas encore été traitée (le poll de 15 min n'est pas
        // encore passé) — inutile d'en reposer une deuxième par-dessus.
        if (requestedAtMs > lastHandledAtMs) return { success: false, code: 'already-pending' };
        const elapsed = nowMs - lastHandledAtMs;
        if (lastHandledAtMs && elapsed < TOUR_NIGHT_REFRESH_COOLDOWN_MS) {
            return { success: false, code: 'too-soon', retryAfterMs: TOUR_NIGHT_REFRESH_COOLDOWN_MS - elapsed };
        }
        await setDoc(ref, { requestedAtMs: nowMs }, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Demande de rafraîchissement Tour nights échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};
// Affiche "Last checked: ..." dans l'onglet (voir admin.html) — lastRunAtMs est mis à jour
// par tour-night-agent.js à CHAQUE passage (quotidien, poll de 15 min ou manuel), que la
// demande ait trouvé quelque chose ou non, pour que l'admin sache que l'agent tourne bien
// plutôt que de se demander si son clic "Refresh now" a été pris en compte.
window.fetchTourNightAgentStatus = async function () {
    try {
        const snap = await getDoc(doc(db, 'siteConfig', 'tourNightAgentTrigger'));
        return snap.exists() ? snap.data() : {};
    } catch (e) {
        console.warn('Lecture du statut Tour nights échouée :', e);
        return {};
    }
};

// Lu par TOUT visiteur (voir renderNightsHTML() dans tour-mode.js, bulk-fetch une fois par
// chargement de la carte) — jamais nuit par nuit, même principe que fetchLiveEvents ci-dessus.
window.fetchTourNightOverrides = async function () {
    try {
        const snap = await getDocs(collection(db, 'tourNightOverrides'));
        const result = [];
        snap.forEach(d => result.push(Object.assign({ id: d.id }, d.data())));
        return result;
    } catch (e) {
        console.warn('Lecture des nuits de tournée approuvées échouée :', e);
        return [];
    }
};

// ==========================================
// "Health check" — photos et liens cassés (demande du 19/12/2026, "je veux que tu m'aides à
// vérifier si des photos ont sauté ou si des liens ne fonctionnent plus")
// ==========================================
// Écrit par admin-scripts/check-broken-links.js (Admin SDK, voir
// .github/workflows/check-broken-links.yml pour le lancer depuis GitHub, ou "node
// check-broken-links.js" en local) — un document par photo/lien cassé(e) dans
// `brokenLinksReport`, entièrement régénéré à chaque passage (ce qui a été corrigé entre
// deux passages disparaît naturellement de la liste). Lu ici pour l'onglet "Health check"
// de admin.html, réservé à l'admin (voir firestore.rules).
window.listBrokenLinksReport = async function () {
    try {
        const snap = await getDocs(collection(db, 'brokenLinksReport'));
        const result = [];
        snap.forEach(d => result.push(Object.assign({ id: d.id }, d.data())));
        return result;
    } catch (e) {
        console.warn('Lecture du rapport Health check échouée :', e);
        return [];
    }
};

// "Dismiss" sur une ligne (demande implicite : une fois le lien/la photo corrigé(e) à la
// main, plus la peine de l'afficher avant le prochain passage) — supprime juste CE document,
// jamais tout le rapport. Si ce n'était pas réellement corrigé, le prochain passage le
// réajoutera (un nouveau document, même id de lieu/champ n'existe pas puisque regénérés à
// chaque fois — voir check-broken-links.js).
window.dismissBrokenLinksItem = async function (itemId) {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        await deleteDoc(doc(db, 'brokenLinksReport', itemId));
        return { success: true };
    } catch (e) {
        console.warn('Suppression d\'une ligne Health check échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// "Refresh now" (même principe que Tour nights ci-dessus, voir sa note détaillée) : pose un
// drapeau Firestore que .github/workflows/check-broken-links.yml vérifie toutes les ~15
// minutes. Cooldown plus court que Tour nights (30 min, pas de quota API ici à ménager) —
// surtout pour éviter de redéclencher un passage (~plusieurs minutes de vérifications HTTP)
// alors qu'un autre vient déjà de tourner.
const BROKEN_LINKS_REFRESH_COOLDOWN_MS = 30 * 60 * 1000;
window.requestBrokenLinksRefresh = async function () {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        const ref = doc(db, 'siteConfig', 'brokenLinksCheckerTrigger');
        const snap = await getDoc(ref);
        const data = snap.exists() ? snap.data() : {};
        const requestedAtMs = data.requestedAtMs || 0;
        const lastHandledAtMs = data.lastHandledAtMs || 0;
        const nowMs = Date.now();
        if (requestedAtMs > lastHandledAtMs) return { success: false, code: 'already-pending' };
        const elapsed = nowMs - lastHandledAtMs;
        if (lastHandledAtMs && elapsed < BROKEN_LINKS_REFRESH_COOLDOWN_MS) {
            return { success: false, code: 'too-soon', retryAfterMs: BROKEN_LINKS_REFRESH_COOLDOWN_MS - elapsed };
        }
        await setDoc(ref, { requestedAtMs: nowMs }, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Demande de rafraîchissement Health check échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};
window.fetchBrokenLinksStatus = async function () {
    try {
        const snap = await getDoc(doc(db, 'siteConfig', 'brokenLinksCheckerStatus'));
        return snap.exists() ? snap.data() : {};
    } catch (e) {
        console.warn('Lecture du statut Health check échouée :', e);
        return {};
    }
};

// ==========================================
// NOTIFICATIONS PUSH (demande du 05/10/2026) — construites de zéro, rien n'existait avant
// (le bouton #push-notif-toggle de settings.html n'avait encore aucune logique derrière).
// Pas de Cloud Function ici (site 100% statique) : l'ENVOI se fait depuis
// admin-scripts/send-tour-push.js (Admin SDK + firebase-admin.messaging(), tourné en
// cron GitHub Actions) — ce bloc ne gère QUE l'abonnement de CET appareil (demande du
// jeton FCM + son enregistrement dans Firestore), jamais l'envoi lui-même.
let _messagingInstance = null;
async function _getMessagingSafe() {
    if (!(await isMessagingSupported())) return null;
    if (!VAPID_PUBLIC_KEY) {
        console.warn('Notifications push : VAPID_PUBLIC_KEY vide dans firebase-init.js — voir le commentaire au-dessus de sa déclaration pour l\'étape manuelle (Console Firebase > Cloud Messaging).');
        return null;
    }
    if (!_messagingInstance) _messagingInstance = getMessaging(firebaseApp);
    return _messagingInstance;
}

// Appelé quand la personne active le toggle dans settings.html. Demande la permission du
// navigateur (jamais redemandée si déjà accordée/refusée — comportement natif du
// navigateur, hors de notre contrôle), récupère le jeton FCM de CET appareil via le
// Service Worker déjà enregistré (sw.js — voir son écouteur 'push' pour l'affichage),
// l'enregistre dans pushTokens/{token} avec son propre uid (isAdminDevice utilisé par
// admin-scripts/tour-night-agent.js pour cibler l'admin spécifiquement, en plus de la
// diffusion générale faite par send-tour-push.js).
window.initPushNotifications = async function () {
    const user = auth.currentUser;
    if (!user) return { success: false, code: 'not-signed-in' };
    try {
        const messaging = await _getMessagingSafe();
        if (!messaging) return { success: false, code: 'unsupported-or-unconfigured' };
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') return { success: false, code: 'permission-denied' };
        const registration = await navigator.serviceWorker.ready;
        const token = await getToken(messaging, { vapidKey: VAPID_PUBLIC_KEY, serviceWorkerRegistration: registration });
        if (!token) return { success: false, code: 'no-token' };
        const isAdmin = await window.isCurrentUserAdmin();
        await setDoc(doc(db, 'pushTokens', token), {
            uid: user.uid,
            isAdminDevice: isAdmin,
            createdAt: serverTimestamp()
        });
        localStorage.setItem('pushNotifToken', token);
        return { success: true };
    } catch (e) {
        console.warn('Activation des notifications push échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

window.disablePushNotifications = async function () {
    const user = auth.currentUser;
    const token = localStorage.getItem('pushNotifToken');
    try {
        const messaging = await _getMessagingSafe();
        if (messaging && token) { try { await deleteToken(messaging); } catch (e) { /* jeton déjà invalide, pas bloquant */ } }
        if (token && user) await deleteDoc(doc(db, 'pushTokens', token));
        localStorage.removeItem('pushNotifToken');
        return { success: true };
    } catch (e) {
        console.warn('Désactivation des notifications push échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Reflète l'état réel du toggle de settings.html au chargement de la page (demande du
// jeton déjà enregistré + permission navigateur toujours accordée) plutôt qu'un simple
// drapeau localStorage qui pourrait désynchroniser (permission révoquée depuis les
// réglages du navigateur, par exemple).
window.getPushNotificationStatus = function () {
    const token = localStorage.getItem('pushNotifToken');
    return !!token && typeof Notification !== 'undefined' && Notification.permission === 'granted';
};

// Édition directe d'un lieu déjà publié, par un admin, depuis l'icône crayon de sa fiche
// sur la carte (voir openLocationEditModal() dans script.js — demande du 06/09/2026) :
// contourne la file de soumissions/approbation ci-dessus, réservée aux propositions de
// non-admins ou aux nouveaux lieux — un admin qui modifie un lieu qu'il vient de relire
// n'a pas besoin de se re-approuver lui-même. N'écrit QUE dans locationContent/{id},
// jamais les champs "squelette" (nom, coordonnées...) qui restent dans
// script.js/celebLocations (stratégie hybride : squelette gratuit sur GitHub, contenu
// riche chargé à la demande depuis Firestore, pour ne jamais épuiser le quota gratuit de
// lectures/jour en rechargeant les 200 lieux à chaque visite). La vraie protection reste
// la règle Firestore de locationContent (write : admin uniquement) — ce isCurrentUserAdmin()
// côté client n'est qu'un raccourci UX pour éviter un aller-retour réseau inutile.
// Retire récursivement toute valeur `undefined` d'un objet/tableau avant écriture Firestore
// (demande du 19/09/2026, "quand je veux supprimer le lien ça dit 'Failed: invalid-argument'")
// — le SDK Firestore rejette `undefined` n'importe où dans un payload (contrairement à
// `null` ou une chaîne vide), erreur qu'il remonte précisément sous ce code "invalid-argument".
// Plutôt que de traquer laquelle des nombreuses cases (champ social vidé, lien "en plus"
// supprimé, section retirée...) laisse encore passer un `undefined` quelque part côté
// admin.html/script.js, ce filet de sécurité générique s'applique à toute écriture faite via
// adminUpdateLocationContent()/adminUpdateLocationSkeleton() ci-dessous : plus jamais bloquée
// pour cette raison, quelle que soit la fonction appelante.
function stripUndefinedDeep(value) {
    if (Array.isArray(value)) return value.map(stripUndefinedDeep).filter(v => v !== undefined);
    if (value && typeof value === 'object' && typeof value.toDate !== 'function') {
        const out = {};
        Object.keys(value).forEach(k => {
            const cleaned = stripUndefinedDeep(value[k]);
            if (cleaned !== undefined) out[k] = cleaned;
        });
        return out;
    }
    return value;
}

// Marqueur "supprimer ce champ" (demande du 19/09/2026, cause RÉELLE enfin identifiée :
// "Document ... cannot be written because its size (1,062,639 bytes) exceeds the maximum
// allowed size of 1,048,576 bytes" — RIEN à voir avec l'URL Facebook ni avec un champ
// undefined : ce lieu précis (recreatedPhoto(s) en base64, voir plus bas) avait simplement
// dépassé la limite de 1 Mo par document Firestore, donc TOUTE écriture dessus — y compris
// vider un champ texte sans rapport — échouait avec exactement ce code générique
// "invalid-argument", d'où la fausse piste). script.js/admin.html n'importent pas le SDK
// Firestore et ne peuvent donc pas construire un vrai deleteField() eux-mêmes ; ils passent
// cette chaîne à la place, remplacée ici par le vrai deleteField() juste avant l'écriture —
// seul moyen de RÉDUIRE la taille d'un document déjà trop gros (contrairement à une chaîne
// vide '', qui laisse le champ en place avec son ancien contenu si la valeur n'est jamais
// réécrite par merge:true).
const DELETE_FIELD_MARKER = window.FIRESTORE_DELETE_FIELD_MARKER = '__DELETE_FIELD__';
function resolveDeleteMarkers(value) {
    if (Array.isArray(value)) return value.map(resolveDeleteMarkers);
    if (value === DELETE_FIELD_MARKER) return deleteField();
    if (value && typeof value === 'object' && typeof value.toDate !== 'function') {
        const out = {};
        Object.keys(value).forEach(k => { out[k] = resolveDeleteMarkers(value[k]); });
        return out;
    }
    return value;
}

// Index dénormalisé "Mei's Pictures" (locationPhotos/{locationId}, voir firestore.rules) —
// demande du 20/09/2026, "la page feed charge à l'infini sur mobile... je veux pouvoir voir
// les photos de Community et de Mei's picture". Cause du symptôme : feed.html lisait
// jusqu'ici fetchAllLocationContent() (plus bas, maintenant retirée) pour cet onglet — un
// getDocs() sur TOUTE la collection locationContent, donc les descriptions multilingues,
// tips, liens sociaux etc. de CHAQUE lieu du site, rien que pour en extraire
// recreatedPhoto(s). Combiné aux photos elles-mêmes (base64, jusqu'à ~1 Mo par lieu selon le
// commentaire de resolveDeleteMarkers ci-dessus), ce téléchargement pouvait peser plusieurs
// dizaines de Mo sur un site avec ne serait-ce qu'une quarantaine de lieux illustrés — sans
// aucun timeout côté feed.html pour ce téléchargement précis (contrairement à
// loadFeed()/loadSavedFeed(), déjà protégés), d'où un "Loading..." qui ne se résolvait
// jamais sur mobile. Cette fonction ne renvoie QUE {photos: [...]} par lieu — même principe
// que feedPosts pour le fil "Community" juste au-dessus dans ce fichier — tenu à jour en
// fan-out par syncLocationPhotosIndex() ci-dessous à chaque écriture de recreatedPhoto(s).
async function syncLocationPhotosIndex(locationId, fields) {
    try {
        const ref = doc(db, 'locationPhotos', String(locationId));
        const photos = Array.isArray(fields.recreatedPhotos) && fields.recreatedPhotos.length
            ? fields.recreatedPhotos
            : (fields.recreatedPhoto && fields.recreatedPhoto !== DELETE_FIELD_MARKER ? [fields.recreatedPhoto] : []);
        if (photos.length) await setDoc(ref, { photos });
        else await deleteDoc(ref);
    } catch (e) {
        console.warn('Synchronisation de l\'index "Mei\'s Pictures" échouée :', e);
    }
}
window.fetchAllRecreatedPhotos = async function () {
    try {
        const snap = await getDocs(collection(db, 'locationPhotos'));
        const result = {};
        snap.forEach(d => { result[d.id] = d.data(); });
        return result;
    } catch (e) {
        console.warn('Lecture groupée des photos "Mei\'s Pictures" échouée :', e);
        return {};
    }
};

// Reconstruction ponctuelle de l'index (demande du 20/09/2026, "Mei's pictures n'apparaissent
// ni sur ordinateur ni sur mobile") — même symptôme, même cause que
// window.adminBackfillFeedPosts() plus haut : locationPhotos/ ne couvre que les écritures
// FAITES APRÈS le correctif précédent (syncLocationPhotosIndex() ci-dessus), donc TOUT lieu
// dont la photo avait été enregistrée avant cette date n'y a encore aucun document — feed.html
// (window.fetchAllRecreatedPhotos()) ne les trouvait donc plus du tout. Le repli sur
// celebLocations (locations-data.js) dans feed.html ne suffisait pas : le script d'export
// statique référence des fichiers images/admin-upload-*-recreated*.jpg qui, pour la plupart
// des lieux, n'ont jamais été réellement committés (bug séparé, préexistant, dans
// export-locations.js — hors du périmètre de ce correctif) — ces chemins statiques 404ent
// silencieusement, laissant la tuile sans photo visible. locationContent/ (la vraie base64,
// déjà utilisée avec succès par la fiche lieu elle-même) reste donc la seule source fiable
// pour ce backfill.
window.adminBackfillLocationPhotos = async function () {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        const snap = await getDocs(collection(db, 'locationContent'));
        const writes = [];
        let written = 0;
        snap.forEach(d => {
            const data = d.data();
            const photos = Array.isArray(data.recreatedPhotos) && data.recreatedPhotos.length
                ? data.recreatedPhotos
                : (data.recreatedPhoto ? [data.recreatedPhoto] : []);
            if (photos.length) {
                writes.push(setDoc(doc(db, 'locationPhotos', d.id), { photos }));
                written++;
            }
        });
        await Promise.all(writes);
        return { success: true, written };
    } catch (e) {
        console.warn('Reconstruction de l\'index "Mei\'s Pictures" échouée :', e);
        // message (même raison que ci-dessus pour adminBackfillFeedPosts) — utile en
        // particulier si la règle locationPhotos de firestore.rules (ajoutée le 20/09/2026,
        // voir le commentaire au-dessus de ce match block) n'a jamais été republiée dans la
        // console Firebase : "Failed: permission-denied" sans message ne le laisserait pas
        // deviner.
        return { success: false, code: e && e.code || 'unknown', message: e && e.message };
    }
};

window.adminUpdateLocationContent = async function (locationId, fields) {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        await setDoc(doc(db, 'locationContent', String(locationId)), resolveDeleteMarkers(stripUndefinedDeep(fields)), { merge: true });
        if ('recreatedPhotos' in fields || 'recreatedPhoto' in fields) await syncLocationPhotosIndex(locationId, fields);
        return { success: true };
    } catch (e) {
        console.warn('Édition directe du lieu échouée :', e);
        // message (demande du 19/09/2026, "l'URL Facebook... invalid-argument" persistant
        // malgré stripUndefinedDeep ci-dessus) : Firestore inclut normalement le CHEMIN DU
        // CHAMP fautif dans e.message (ex: "Unsupported field value: undefined (found in
        // field practicalInfo.2.text)") — jusqu'ici perdu, ne laissant que le code générique
        // "invalid-argument" sans indice exploitable. Affiché par admin.html/script.js à
        // côté du code pour rendre la cause réelle diagnosticable sans accès direct à la
        // console du navigateur de l'admin.
        return { success: false, code: e && e.code || 'unknown', message: e && e.message };
    }
};

// Champs "squelette" (Group/Members/Country/City/Date) d'un lieu DÉJÀ publié (demande du
// 11/09/2026, même modale "crayon" que ci-dessus) : contrairement à locationContent
// ci-dessus, ces champs vivent normalement en dur dans script.js/celebLocations (stratégie
// hybride documentée plus haut), jamais réécrits pour un lieu existant. Plutôt que
// d'inventer un nouveau mécanisme, on réutilise exactement le même principe déjà en place
// pour newLocations (une collection entière lue UNE SEULE FOIS par visite, voir map.html) :
// un document ici par lieu MODIFIÉ, fusionné dans celebLocations au chargement — pas de
// lecture supplémentaire par lieu affiché. Collection séparée de newLocations (qui, elle,
// ne concerne que les tout nouveaux lieux) pour ne jamais mélanger les deux sémantiques.
window.fetchLocationSkeletonOverrides = async function () {
    try {
        const snap = await getDocs(collection(db, 'locationSkeletonOverrides'));
        const result = {};
        snap.forEach(d => { result[d.id] = d.data(); });
        return result;
    } catch (e) {
        console.warn('Lecture des corrections de fiches échouée :', e);
        return {};
    }
};
window.adminUpdateLocationSkeleton = async function (locationId, fields) {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        await setDoc(doc(db, 'locationSkeletonOverrides', String(locationId)), resolveDeleteMarkers(stripUndefinedDeep(fields)), { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Correction de la fiche échouée :', e);
        return { success: false, code: e && e.code || 'unknown', message: e && e.message };
    }
};

// "Supprimer" un lieu depuis l'onglet admin "Existing locations" (demande du 06/09/2026) :
// pour un lieu du squelette (celebLocations, codé en dur dans script.js), une vraie
// suppression nécessiterait de modifier ET publier le code du site — impossible depuis un
// panneau d'administration d'un site 100% statique sans backend. On masque donc le lieu à
// la place : un seul document public (siteConfig/hiddenLocations, { ids: [...] }) listant
// les ids à ne jamais afficher, LU UNE SEULE FOIS par visite (voir map.html, juste après
// la fusion de newLocations) — une seule lecture Firestore de plus par visiteur, pas une
// par lieu masqué. Équivalent pratique d'une suppression côté visiteurs du site.
window.fetchHiddenLocationIds = async function () {
    try {
        const snap = await getDoc(doc(db, 'siteConfig', 'hiddenLocations'));
        return snap.exists() && Array.isArray(snap.data().ids) ? snap.data().ids : [];
    } catch (e) {
        console.warn('Lecture des lieux masqués échouée :', e);
        return [];
    }
};
window.adminSetLocationHidden = async function (locationId, hidden) {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        const idStr = String(locationId);
        await setDoc(doc(db, 'siteConfig', 'hiddenLocations'), {
            ids: hidden ? arrayUnion(idStr) : arrayRemove(idStr)
        }, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Masquage du lieu échoué :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Pastille "lieu vérifié" (demande du 13/09/2026, "bouton de validation... c'est juste
// pour moi, pour que je sache ce que j'ai vérifié") — purement un pense-bête personnel
// pour l'admin, aucun effet sur ce que voient les visiteurs. Même mécanisme qu'un lieu
// masqué juste au-dessus (siteConfig/verifiedLocations, { ids: [...] }) : un seul
// document, déjà couvert par la règle générique `match /siteConfig/{configId}`
// (firestore.rules) — lecture publique, écriture admin uniquement — donc aucune
// modification des règles n'est nécessaire pour cette fonctionnalité.
window.fetchVerifiedLocationIds = async function () {
    try {
        const snap = await getDoc(doc(db, 'siteConfig', 'verifiedLocations'));
        return snap.exists() && Array.isArray(snap.data().ids) ? snap.data().ids : [];
    } catch (e) {
        console.warn('Lecture des lieux vérifiés échouée :', e);
        return [];
    }
};
window.adminSetLocationVerified = async function (locationId, verified) {
    const isAdmin = await window.isCurrentUserAdmin();
    if (!isAdmin) return { success: false, code: 'not-admin' };
    try {
        const idStr = String(locationId);
        await setDoc(doc(db, 'siteConfig', 'verifiedLocations'), {
            ids: verified ? arrayUnion(idStr) : arrayRemove(idStr)
        }, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Marquage du lieu comme vérifié échoué :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Lu par map.html au chargement (voir firebase-ready) : les nouveaux lieux déjà approuvés
// (voir approveLocationSubmission ci-dessus) sont fusionnés dans celebLocations à la
// volée, jamais écrits dans script.js.
window.fetchNewLocations = async function () {
    try {
        const snap = await getDocs(collection(db, 'newLocations'));
        const result = [];
        snap.forEach(d => result.push(d.data()));
        return result;
    } catch (e) {
        console.warn('Lecture des nouveaux lieux échouée :', e);
        return [];
    }
};

// ==========================================
// PARTAGE DE VOYAGES ENTRE UTILISATEURS ("travel buddies", trips.html)
// ==========================================
// Un voyage privé vit dans users/{uid}.myTrips (voir plus haut) — invisible aux autres
// comptes par construction. Le partager nécessite donc une VRAIE collection séparée
// trips/{tripId}, lisible/modifiable par le propriétaire ET chaque collaborateur ajouté
// (members: {uid: 'edit'|'view'}). Retrouver un compte à partir du pseudo tapé dans la
// case "Their username or email" nécessite à son tour un index public séparé
// (usernames/{pseudo} -> uid) : sans lui, impossible de résoudre un pseudo en uid sans
// élargir dangereusement les droits de lecture sur la collection privée users/.
// Limite connue : la recherche ne fonctionne que par PSEUDO exact (pas par email — cela
// nécessiterait une Cloud Function avec les droits admin, hors de portée d'un site 100%
// statique comme celui-ci).
//
// IMPORTANT — nécessite ces règles Firestore (non déployables depuis ce fichier, à
// ajouter dans la console Firebase, onglet Firestore > Rules) :
//   match /usernames/{username} {
//     allow read: if true;
//     allow create, update: if request.auth != null && request.resource.data.uid == request.auth.uid;
//     allow delete: if request.auth != null && resource.data.uid == request.auth.uid;
//   }
//   match /trips/{tripId} {
//     allow read: if request.auth != null
//       && (resource.data.ownerUid == request.auth.uid || request.auth.uid in resource.data.members);
//     allow create: if request.auth != null && request.resource.data.ownerUid == request.auth.uid;
//     allow update: if request.auth != null
//       && (resource.data.ownerUid == request.auth.uid || resource.data.members[request.auth.uid] == 'edit');
//     allow delete: if request.auth != null && resource.data.ownerUid == request.auth.uid;
//   }
// Réserve un pseudo dans l'index public usernames/{pseudo} -> uid. Vérifie D'ABORD que
// le pseudo n'appartient pas déjà à un AUTRE compte avant d'écrire — sans ça, deux
// comptes choisissant le même pseudo pouvaient silencieusement se voler l'index l'un
// l'autre (le dernier à sauvegarder "gagnait"), rendant les invitations "travel buddy"
// imprévisibles. Renvoie {success, code} comme setLocationReview()/setDoc() plus haut,
// pour que l'appelant (account.html) puisse bloquer et prévenir la personne si le
// pseudo est déjà pris ailleurs.
window.claimUsername = async function (username) {
    const user = auth.currentUser;
    if (!user || !username) return { success: false, code: 'invalid' };
    const key = username.toLowerCase().trim();
    try {
        const existing = await getDoc(doc(db, 'usernames', key));
        if (existing.exists() && existing.data().uid !== user.uid) {
            // Pris par un AUTRE compte — mais seulement "réellement" pris si ce compte
            // existe encore. Un compte supprimé libère normalement son pseudo lui-même
            // (voir cleanupFirestoreBeforeAccountDeletion ci-dessus), mais un compte
            // supprimé par une autre voie (avant ce correctif, ou directement depuis la
            // console Firebase) laisse une entrée usernames/ orpheline qui bloquerait ce
            // pseudo pour toujours sans jamais pouvoir être réclamé — demande du
            // 06/09/2026 ("j'ai recréé un compte avec le même pseudo et j'ai 2x le même
            // pseudo"). On vérifie donc que le détenteur actuel a encore un compte avant
            // de refuser la réclamation.
            const holderSnap = await getDoc(doc(db, 'users', existing.data().uid));
            if (holderSnap.exists()) return { success: false, code: 'taken' };
        }
        // `username` (comme la clé du document) est toujours en minuscules — règle du
        // 06/09/2026, jamais de majuscule dans un pseudo — peu importe la casse tapée par
        // l'appelant.
        await setDoc(doc(db, 'usernames', key), { uid: user.uid, username: key }, { merge: true });
        // Index séparé pour la connexion par pseudo (voir resolveLoginEmail dans
        // welcome-script.js) — jamais fusionné dans `usernames` (public en lecture pour la
        // recherche d'amis) pour ne pas exposer les e-mails en liste : sa règle Firestore
        // n'autorise que la lecture d'UN document précis, jamais une requête sur toute la
        // collection.
        await setDoc(doc(db, 'usernameLogin', key), { email: user.email }, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Réservation du pseudo échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Libère l'ANCIEN pseudo après un renommage réussi (account.html) : sans ça,
// usernames/{ancien-pseudo} restait indéfiniment dans l'index public une fois le nouveau
// pseudo réclamé, et continuait à apparaître dans les suggestions d'ajout d'ami
// (searchUsernamesByPrefix/searchUsernamesContaining) alors que ce pseudo n'est plus
// utilisé par personne (bug rapporté le 06/09/2026 : "Marie" renommée "mahihie"
// continuait à s'afficher). Ne supprime que si le document appartient bien au compte
// courant (la règle `allow delete` l'exige de toute façon).
window.releaseUsername = async function (oldUsername) {
    const user = auth.currentUser;
    if (!user || !oldUsername) return;
    const key = oldUsername.toLowerCase().trim();
    try {
        const snap = await getDoc(doc(db, 'usernames', key));
        if (snap.exists() && snap.data().uid === user.uid) {
            await deleteDoc(doc(db, 'usernames', key));
        }
        await deleteDoc(doc(db, 'usernameLogin', key));
    } catch (e) {
        console.warn('Libération de l\'ancien pseudo échouée :', e);
    }
};

window.lookupUserByUsername = async function (username) {
    if (!username) return null;
    try {
        const snap = await getDoc(doc(db, 'usernames', username.toLowerCase().trim()));
        return snap.exists() ? snap.data().uid : null;
    } catch (e) {
        console.warn('Recherche du pseudo échouée :', e);
        return null;
    }
};

// Auto-complétion par pseudo (partage de voyage, friends.html) : requête par PRÉFIXE sur
// l'id du document (toujours en minuscules) via une plage [prefix, prefix+'') — la
// seule forme de recherche texte que Firestore sait faire nativement, pas une vraie
// recherche "contient" (ça nécessiterait un service de recherche externe, hors de portée
// d'un site statique sans backend). "Perrine" retrouve donc "Perrine4058" (préfixe), mais
// pas un pseudo où "Perrine" apparaîtrait au milieu — limite acceptée pour ce site.
window.searchUsernamesByPrefix = async function (prefix, maxResults) {
    const key = (prefix || '').toLowerCase().trim();
    if (!key) return [];
    try {
        const q = query(collection(db, 'usernames'),
            orderBy(documentId()),
            where(documentId(), '>=', key),
            where(documentId(), '<', key + ''),
            limit(maxResults || 6));
        const snap = await getDocs(q);
        const results = [];
        snap.forEach(d => results.push({ uid: d.data().uid, username: d.data().username || d.id }));
        return results;
    } catch (e) {
        console.warn('Recherche de pseudos échouée :', e);
        return [];
    }
};

// Recherche "contient" (friends.html, ajout d'ami — demande du 06/09/2026) : contrairement
// à searchUsernamesByPrefix() ci-dessus, retrouve un pseudo où le texte tapé apparaît
// n'importe où, pas seulement en préfixe ("Perrine" retrouve aussi "xPerrine99"). Firestore
// ne sait pas faire ça nativement (il faudrait un service de recherche externe payant, hors
// de portée d'un site 100% statique) : on charge donc TOUTE la collection usernames/ une
// seule fois (mise en cache en mémoire pour la session — `allow read: if true` l'autorise
// déjà, c'est le même index public utilisé pour le partage de voyage) et on filtre côté
// client. Ne pose pas de problème d'échelle ni de vie privée particulier ici : la
// collection ne contient que pseudo->uid, déjà entièrement publique/lisible par tous.
let _allUsernamesCache = null;
let _allUsernamesCachePromise = null;
async function loadAllUsernamesCached() {
    if (_allUsernamesCache) return _allUsernamesCache;
    if (_allUsernamesCachePromise) return _allUsernamesCachePromise;
    _allUsernamesCachePromise = (async () => {
        try {
            const snap = await getDocs(collection(db, 'usernames'));
            const list = [];
            snap.forEach(d => list.push({ uid: d.data().uid, username: d.data().username || d.id }));
            _allUsernamesCache = list;
            return list;
        } catch (e) {
            console.warn('Chargement de la liste des pseudos échoué :', e);
            return [];
        } finally {
            _allUsernamesCachePromise = null;
        }
    })();
    return _allUsernamesCachePromise;
}
window.searchUsernamesContaining = async function (text, maxResults) {
    const q = (text || '').toLowerCase().trim();
    if (!q) return [];
    const all = await loadAllUsernamesCached();
    const matches = all.filter(u => u.username.toLowerCase().includes(q));
    // Un pseudo qui COMMENCE par le texte tapé est plus pertinent qu'un pseudo où le
    // texte apparaît seulement au milieu/à la fin — trié en premier, sinon alphabétique.
    matches.sort((a, b) => {
        const aStarts = a.username.toLowerCase().startsWith(q);
        const bStarts = b.username.toLowerCase().startsWith(q);
        if (aStarts !== bStarts) return aStarts ? -1 : 1;
        return a.username.localeCompare(b.username);
    });
    return matches.slice(0, maxResults || 8);
};

// Idempotent (merge:true, jamais members/memberNames dans le payload) : peut être
// rappelée sans risque sur un voyage déjà partagé — appelée à chaque partage/invitation
// (voir sendTripInvite() plus bas), ça auto-répare aussi bien un document jamais créé
// qu'un document créé de façon incomplète par l'ancien bug de ce nom, sans jamais écraser
// les collaborateurs déjà présents (bug rapporté le 06/09/2026 : un voyage partagé
// affichait "undefined" et "Shared by ARMY").
window.createSharedTrip = async function (trip) {
    const user = auth.currentUser;
    if (!user) return { error: 'not-signed-in' };
    try {
        await setDoc(doc(db, 'trips', trip.id), Object.assign({}, trip, {
            ownerUid: user.uid,
            ownerName: (localStorage.getItem('userFirstName') || localStorage.getItem('userName') || 'ARMY').trim(),
        }), { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Création du voyage partagé échouée :', e);
        return { error: 'failed' };
    }
};

window.saveSharedTrip = async function (tripId, fields) {
    try {
        await setDoc(doc(db, 'trips', tripId), fields, { merge: true });
    } catch (e) {
        console.warn('Sauvegarde du voyage partagé échouée :', e);
    }
};

window.loadSharedTrip = async function (tripId) {
    try {
        const snap = await getDoc(doc(db, 'trips', tripId));
        return snap.exists() ? snap.data() : null;
    } catch (e) {
        console.warn('Lecture du voyage partagé échouée :', e);
        return null;
    }
};

window.setTripCollaboratorRole = async function (tripId, uid, role) {
    try {
        await setDoc(doc(db, 'trips', tripId), { members: { [uid]: role } }, { merge: true });
    } catch (e) {
        console.warn('Changement de permission échoué :', e);
    }
};

window.removeTripCollaborator = async function (tripId, uid) {
    try {
        await setDoc(doc(db, 'trips', tripId), {
            members: { [uid]: deleteField() },
            memberNames: { [uid]: deleteField() }
        }, { merge: true });
    } catch (e) {
        console.warn('Retrait du collaborateur échoué :', e);
    }
};

// Invitation à rejoindre un voyage partagé (demande du 06/09/2026) : remplace l'ancien
// inviteTripCollaborator(), qui ajoutait directement à trips/{id}.members — désormais,
// la personne invitée n'apparaît dans le voyage (donc dans My Itinerary/Explore côté
// carte, et la liste "Trip groups" de friends.html, qui lisent tous cette même source)
// qu'après avoir accepté elle-même (voir acceptTripInvite ci-dessous), comme pour une
// demande d'ami. `tripName`/`tripCoverImage` sont dupliqués sur l'invitation elle-même
// (plutôt que relus depuis trips/{id} au moment de l'affichage) pour que la personne
// invitée puisse voir de quel voyage il s'agit sans avoir encore accès en lecture au
// document trips/{id} lui-même (la règle de lecture exige d'être déjà membre).
window.sendTripInvite = async function (tripId, tripName, tripCoverImage, username, role) {
    const user = auth.currentUser;
    if (!user) return { error: 'not-signed-in' };
    const cleanUsername = (username || '').trim();
    if (!cleanUsername) return { error: 'empty' };
    const uid = await window.lookupUserByUsername(cleanUsername);
    if (!uid) return { error: 'not-found' };
    if (uid === user.uid) return { error: 'self' };
    // Vérification "déjà membre" à part, dans son propre try/catch : un échec ici (ex.
    // règles Firestore pas encore republiées côté console après un changement, voir
    // firestore.rules) ne doit jamais faire échouer l'invitation entière — au pire on saute
    // cette vérification et on laisse la règle de création de tripInvites/{id} (toujours
    // valide, elle, tant que fromUid == soi-même) et la déduplication "already-invited"
    // ci-dessous protéger contre les doublons (demande du 07/09/2026 : "Failed to send the
    // invite" pour un compte non-admin alors que le compte admin y arrivait).
    try {
        const tripSnap = await getDoc(doc(db, 'trips', tripId));
        if (tripSnap.exists() && tripSnap.data().members && tripSnap.data().members[uid]) {
            return { error: 'already-member' };
        }
    } catch (e) {
        console.warn('Vérification "déjà membre" ignorée (voyage pas encore synchronisé ou règles à republier) :', e);
    }
    // Auto-réparation GARANTIE du document trips/{id} avant de créer l'invitation (demande
    // du 07/09/2026 : "il faut régler ce problème une bonne fois pour toute") — jusqu'ici,
    // chaque écran qui envoie une invitation devait PENSER À appeler createSharedTrip()
    // séparément avant, et un seul oubli (ex: la création d'un voyage avec invités en une
    // étape, dans createNewTripAdvanced()) suffisait à laisser trips/{id} sans ownerUid/name
    // — l'invitation partait quand même (sendTripInvite ne dépend pas de ce document), mais
    // acceptTripInvite() échouait ensuite en silence : sa clause d'auto-ajout dans les
    // règles Firestore exige que le document existe déjà AVEC un ownerUid valide, donc
    // Firestore la traite comme une création interdite (payload sans ownerUid) plutôt
    // qu'une mise à jour. En centralisant ici, dans la SEULE fonction par laquelle toute
    // invitation transite, ce oubli devient impossible. `name`/`coverImage` ne sont écrits
    // que s'ils sont fournis (jamais une chaîne vide qui écraserait une vraie valeur déjà
    // en place) ; un échec ici (ex: appelant qui n'est ni propriétaire ni éditeur du voyage)
    // est ignoré sans bloquer l'envoi de l'invitation elle-même.
    try {
        const heal = {
            ownerUid: user.uid,
            ownerName: (localStorage.getItem('userFirstName') || localStorage.getItem('userName') || 'ARMY').trim(),
        };
        if (tripName) heal.name = tripName;
        if (tripCoverImage) heal.coverImage = tripCoverImage;
        await setDoc(doc(db, 'trips', tripId), heal, { merge: true });
    } catch (e) {
        console.warn('Auto-réparation du voyage avant invitation ignorée :', e);
    }
    try {
        const existingSnap = await getDocs(query(collection(db, 'tripInvites'), where('fromUid', '==', user.uid)));
        let alreadyInvited = false;
        existingSnap.forEach(d => { if (d.data().toUid === uid && d.data().tripId === String(tripId)) alreadyInvited = true; });
        if (alreadyInvited) return { error: 'already-invited' };
        const myUsername = (localStorage.getItem('userName') || '').trim();
        const ref = doc(collection(db, 'tripInvites'));
        await setDoc(ref, {
            tripId: String(tripId), tripName: tripName || '', tripCoverImage: tripCoverImage || '',
            fromUid: user.uid, fromUsername: myUsername,
            toUid: uid, toUsername: cleanUsername,
            role: role || 'view',
            createdAt: serverTimestamp()
        });
        return { success: true, uid, username: cleanUsername, role: role || 'view' };
    } catch (e) {
        console.warn('Invitation au voyage échouée :', e);
        return { error: 'failed' };
    }
};

// Reçues ET envoyées, même schéma que listMyFriendRequests() (deux where() séparés).
window.listMyTripInvites = async function () {
    const user = auth.currentUser;
    if (!user) return { incoming: [], outgoing: [] };
    try {
        const [incomingSnap, outgoingSnap] = await Promise.all([
            getDocs(query(collection(db, 'tripInvites'), where('toUid', '==', user.uid))),
            getDocs(query(collection(db, 'tripInvites'), where('fromUid', '==', user.uid)))
        ]);
        const incoming = [], outgoing = [];
        incomingSnap.forEach(d => incoming.push(Object.assign({ id: d.id }, d.data())));
        outgoingSnap.forEach(d => outgoing.push(Object.assign({ id: d.id }, d.data())));
        return { incoming, outgoing };
    } catch (e) {
        console.warn('Lecture des invitations de voyage échouée :', e);
        return { incoming: [], outgoing: [] };
    }
};

window.acceptTripInvite = async function (inviteId, tripId, role) {
    const user = auth.currentUser;
    if (!user) return { error: 'not-signed-in' };
    const myUsername = (localStorage.getItem('userName') || '').trim();
    try {
        // Un voyage invité AVANT le correctif d'auto-réparation de sendTripInvite() (voir
        // plus haut) peut encore, malgré tout, ne pas avoir de document trips/{id} : dans ce
        // cas, la simple fusion members/memberNames ci-dessous serait traitée comme une
        // CRÉATION par Firestore (le document n'existe pas), refusée puisqu'elle ne fournit
        // aucun ownerUid — d'où "Failed to accept" en silence malgré le correctif précédent
        // (bug rapporté à nouveau le 07/09/2026, cette fois pour une invitation antérieure au
        // premier correctif). On construit ici nous-mêmes un document complet à partir des
        // informations déjà stockées sur l'invitation elle-même (tripName/tripCoverImage/
        // fromUid/fromUsername, voir sendTripInvite()) — la personne qui accepte devient un
        // simple membre, jamais propriétaire (voir la règle `create` élargie dans
        // firestore.rules, qui l'autorise explicitement). Si le document existe déjà
        // (immense majorité des cas), ceci reste une simple fusion sans aucun effet de bord :
        // ownerUid/name/coverImage sont réécrits avec les mêmes valeurs qu'avant (self-heal
        // habituel), members/memberNames s'ajoutent normalement.
        let heal = { members: { [user.uid]: role || 'view' }, memberNames: { [user.uid]: myUsername } };
        try {
            const tripSnap = await getDoc(doc(db, 'trips', tripId));
            if (!tripSnap.exists()) {
                const inviteSnap = await getDoc(doc(db, 'tripInvites', inviteId));
                const inv = inviteSnap.exists() ? inviteSnap.data() : {};
                heal = Object.assign({
                    ownerUid: inv.fromUid || '',
                    ownerName: inv.fromUsername || 'ARMY',
                    name: inv.tripName || '',
                    coverImage: inv.tripCoverImage || '',
                }, heal);
            }
        } catch (e) {
            console.warn('Vérification du voyage avant acceptation ignorée :', e);
        }
        await setDoc(doc(db, 'trips', tripId), heal, { merge: true });
        await deleteDoc(doc(db, 'tripInvites', inviteId));
        return { success: true };
    } catch (e) {
        console.warn('Acceptation de l\'invitation au voyage échouée :', e);
        // Distingue 'permission-denied' (demande du 13/09/2026, "j'accepte et ça affiche
        // failed") du reste, même schéma que sendFriendRequest()/syncUserData() : la règle
        // firestore.rules elle-même (trips/{id}, clause d'auto-ajout dans `update`) est déjà
        // correcte dans CE fichier, donc un refus serveur ici pointe très probablement vers
        // les règles réellement PUBLIÉES dans la console Firebase, en retard sur ce fichier
        // (jamais déployées automatiquement, voir CLAUDE.md) — pas un vrai bug de logique.
        if (e && e.code === 'permission-denied') return { error: 'permission-denied' };
        return { error: 'failed' };
    }
};

window.declineTripInvite = async function (inviteId) {
    try {
        await deleteDoc(doc(db, 'tripInvites', inviteId));
    } catch (e) {
        console.warn('Refus de l\'invitation au voyage échoué :', e);
    }
};

window.listSharedTripsForMe = async function () {
    const user = auth.currentUser;
    if (!user) return [];
    try {
        const q = query(collection(db, 'trips'), where(`members.${user.uid}`, 'in', ['edit', 'view']));
        const snap = await getDocs(q);
        const result = [];
        snap.forEach(d => result.push(Object.assign({ _sharedTripId: d.id, _myRole: d.data().members[user.uid] }, d.data())));
        return result;
    } catch (e) {
        console.warn('Lecture des voyages partagés échouée :', e);
        return [];
    }
};

// AJOUT SITE (demande du 01/11/2026, défis "Trip Completed"/"Road Trip"/"Squad Goals" de
// la page badges) : rassemble en une seule liste plate tous les voyages du compte — privés
// (users/{uid}.myTrips, jamais partagés), possédés et partagés (trips/ avec ownerUid ==
// moi, voir createSharedTrip() plus haut) ET partagés AVEC moi par quelqu'un d'autre
// (listSharedTripsForMe() ci-dessus) — pour que badges.html calcule ces défis sans
// dupliquer la logique de lecture déjà éclatée entre ces trois sources. `owned` distingue
// les voyages que J'AI créés (seuls comptés pour "Squad Goals", qui mesure le fait d'avoir
// SOI-MÊME partagé un trip, pas d'avoir simplement été invité sur celui d'un ami) des
// autres (comptés quand même pour "Trip Completed"/"Road Trip", qui ne regardent que les
// lieux du trip, peu importe qui l'a créé).
window.fetchMyTripsForChallenges = async function () {
    const user = auth.currentUser;
    if (!user) return [];
    const trips = [];
    try {
        const userSnap = await getDoc(doc(db, 'users', user.uid));
        const myTrips = (userSnap.exists() && userSnap.data().myTrips) || [];
        myTrips.forEach(t => trips.push({ id: t.id, days: t.days || [], owned: true, memberCount: 0 }));
    } catch (e) {
        console.warn('Lecture de mes voyages privés (défis) échouée :', e);
    }
    try {
        const q = query(collection(db, 'trips'), where('ownerUid', '==', user.uid));
        const snap = await getDocs(q);
        snap.forEach(d => {
            const data = d.data();
            trips.push({ id: d.id, days: data.days || [], owned: true, memberCount: Object.keys(data.members || {}).length });
        });
    } catch (e) {
        console.warn('Lecture de mes voyages partagés (défis) échouée :', e);
    }
    try {
        const shared = await window.listSharedTripsForMe();
        shared.forEach(data => trips.push({ id: data._sharedTripId, days: data.days || [], owned: false, memberCount: 0 }));
    } catch (e) {
        console.warn('Lecture des voyages partagés avec moi (défis) échouée :', e);
    }
    return trips;
};

// AJOUT SITE (demande du 01/11/2026, défis "Recreate the Shot"/"Helpful Fan") : feedPosts/
// (voir le commentaire au-dessus de feedPostKey()) porte déjà `uid`, `locationId`,
// `standalone` (true = photo de profil façon Mei, false = avis republié avec photo) et
// `likeCount` sur CHAQUE publication — une seule requête donne donc tout ce qu'il faut
// pour ces deux défis sans nouvelle structure de données.
window.fetchMyFeedPostsForChallenges = async function () {
    const user = auth.currentUser;
    if (!user) return [];
    try {
        const q = query(collection(db, 'feedPosts'), where('uid', '==', user.uid));
        const snap = await getDocs(q);
        const result = [];
        snap.forEach(d => result.push(d.data()));
        return result;
    } catch (e) {
        console.warn('Lecture de mes publications (défis) échouée :', e);
        return [];
    }
};

// ==========================================
// AMIS (ajout d'amis, partage de lieux, "quels amis ont visité ce lieu")
// ==========================================
// Réutilise l'index public usernames/{pseudo}->uid déjà en place pour le partage de
// voyages (voir lookupUserByUsername ci-dessus) pour retrouver un compte par pseudo.
//
// Une demande d'ami est un document à PART (friendRequests/{id}), supprimé dès qu'il
// est traité (accepté ou refusé) — pas de champ "status" à faire vivre indéfiniment.
// Une fois acceptée, l'amitié elle-même est stockée en DOUBLE, une fois de chaque côté,
// dans une sous-collection privée à chaque compte : users/{uid}/friendIndex/{friendUid}.
// Ce doublon (plutôt qu'un unique document partagé comme pour les voyages) est
// nécessaire ici : la règle ci-dessous n'autorise QUE deux personnes à écrire dans
// users/{uid}/friendIndex/{friendUid} — le propriétaire de la liste, ou la personne
// qui y est ajoutée — ce qui permet à la personne qui ACCEPTE la demande d'écrire les
// deux côtés en une fois (dans sa propre liste, et dans celle de l'autre) sans jamais
// avoir besoin d'un accès en écriture plus large sur le compte d'autrui.
// BUG corrigé le 06/09/2026 : la règle publiée référençait `ownerUid`, une variable
// jamais déclarée dans ce match imbriqué (seul `uid`, du match /users/{uid} englobant,
// existe ici) — ce qui faisait échouer toute lecture/écriture de friendIndex avec
// permission-denied, empêchant purement et simplement d'ajouter des amis.
//
// friendVisits/{uid} est un MIROIR minimal et volontairement pauvre de users/{uid}.visitedLocs
// (uniquement la liste des ids de lieux, jamais les dates/notes/photos) : une collection
// séparée exprès, pour ne JAMAIS avoir à assouplir la règle du document users/{uid}
// complet (qui contient l'email et d'autres informations privées) juste pour permettre
// à un·e ami·e de voir "as-tu visité ce lieu ?".
//
// IMPORTANT — nécessite ces règles Firestore (non déployables depuis ce fichier, à
// ajouter dans la console Firebase, onglet Firestore > Rules) :
//   match /friendRequests/{requestId} {
//     allow read: if request.auth != null
//       && (resource.data.toUid == request.auth.uid || resource.data.fromUid == request.auth.uid);
//     allow create: if request.auth != null && request.resource.data.fromUid == request.auth.uid;
//     allow delete: if request.auth != null
//       && (resource.data.toUid == request.auth.uid || resource.data.fromUid == request.auth.uid);
//   }
//   match /users/{ownerUid}/friendIndex/{friendUid} {
//     allow read: if request.auth != null && request.auth.uid == ownerUid;
//     allow write: if request.auth != null
//       && (request.auth.uid == ownerUid || request.auth.uid == friendUid);
//   }
//   match /friendVisits/{uid} {
//     allow read: if true;
//     allow write: if request.auth != null && request.auth.uid == uid
//       && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['locationIds']);
//   }
//   match /publicProfiles/{uid} {
//     allow read: if true;
//     allow write: if request.auth != null && request.auth.uid == uid;
//     allow update: if request.auth != null
//       && exists(/databases/$(database)/documents/users/$(uid)/friendIndex/$(request.auth.uid))
//       && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['friendCount']);
//     allow create: if request.auth != null
//       && exists(/databases/$(database)/documents/users/$(uid)/friendIndex/$(request.auth.uid))
//       && request.resource.data.keys().hasOnly(['friendCount']);
//   }
// friendVisits/{uid} est désormais public en lecture (demande du 07/09/2026, page de
// profil public façon Instagram) — voir firestore.rules pour le détail de ce
// changement. publicProfiles/{uid} est un miroir des avis publics d'un compte (voir
// setLocationReview() plus bas), pour afficher "ses avis"/"ses photos" sur son profil
// sans avoir besoin d'une requête collection group sur locationReviews/*/items.
// Le champ friendCount (demande du 08/09/2026, "followers" du profil public) est le SEUL
// champ qu'un autre compte que le propriétaire peut modifier — et seulement s'il est
// réellement dans la liste d'amis de {uid} (friendIndex), pour empêcher n'importe qui
// d'incrémenter arbitrairement le compteur de n'importe quel profil.
// Limite connue, même famille que celle documentée plus haut pour usernames/trips :
// pas de vérification serveur qu'un uid "ami" existe vraiment avant l'écriture d'une
// demande — au pire, une demande fantôme vers un uid inexistant, sans conséquence
// (jamais acceptée puisque personne ne peut la lire).

window.sendFriendRequest = async function (username) {
    const user = auth.currentUser;
    if (!user) return { error: 'not-signed-in' };
    const cleanUsername = (username || '').trim();
    if (!cleanUsername) return { error: 'empty' };
    const myUsername = (localStorage.getItem('userName') || '').trim();
    if (cleanUsername.toLowerCase() === myUsername.toLowerCase()) return { error: 'self' };
    const toUid = await window.lookupUserByUsername(cleanUsername);
    if (!toUid) return { error: 'not-found' };
    if (toUid === user.uid) return { error: 'self' };
    try {
        const alreadyFriend = await getDoc(doc(db, 'users', user.uid, 'friendIndex', toUid));
        if (alreadyFriend.exists()) return { error: 'already-friends' };
        // Filtrée sur fromUid==moi (jamais un scan complet de la collection, voir la
        // règle Firestore ci-dessus et le commentaire de listMyFriendRequests()) : évite
        // d'envoyer deux fois la même demande tant que la précédente est en attente.
        const existingSnap = await getDocs(query(collection(db, 'friendRequests'), where('fromUid', '==', user.uid)));
        let alreadySent = false;
        existingSnap.forEach(d => { if (d.data().toUid === toUid) alreadySent = true; });
        if (alreadySent) return { error: 'already-sent' };
        const ref = doc(collection(db, 'friendRequests'));
        await setDoc(ref, {
            fromUid: user.uid, fromUsername: myUsername,
            toUid, toUsername: cleanUsername,
            createdAt: serverTimestamp()
        });
        return { success: true };
    } catch (e) {
        console.warn('Envoi de la demande d\'ami échoué :', e);
        // BUG rapporté le 11/09/2026 ("j'ai envoyé une demande d'ami, mais le destinataire
        // ne la reçoit pas") : le code d'écriture/lecture ci-dessus et la règle Firestore
        // correspondante (voir le commentaire plus haut) sont corrects dans CE fichier —
        // mais ce dépôt ne déploie jamais firestore.rules automatiquement (voir
        // CLAUDE.md/admin-scripts/README.md), donc les règles réellement en ligne dans la
        // console Firebase peuvent avoir pris du retard sur ce fichier. Un code
        // 'permission-denied' ici en est le symptôme direct — distingué de 'failed' pour
        // que l'UI puisse pointer vers la cause probable plutôt qu'un message générique.
        if (e && e.code === 'permission-denied') return { error: 'permission-denied' };
        return { error: 'failed' };
    }
};

// Demandes reçues ET envoyées, via DEUX requêtes filtrées séparément (jamais un scan
// non filtré de toute la collection) : une règle Firestore de type "toUid==moi OU
// fromUid==moi" ne peut être vérifiée par le serveur sur un getDocs() SANS where() -
// Firestore refuse alors la requête entière (elle ne "filtre" pas silencieusement les
// documents non lisibles pour une liste non contrainte). Chaque where() ci-dessous est
// en revanche trivialement valide pour la règle, puisque TOUS ses résultats possibles
// la respectent par construction.
window.listMyFriendRequests = async function () {
    const user = auth.currentUser;
    if (!user) return { incoming: [], outgoing: [] };
    try {
        const [incomingSnap, outgoingSnap] = await Promise.all([
            getDocs(query(collection(db, 'friendRequests'), where('toUid', '==', user.uid))),
            getDocs(query(collection(db, 'friendRequests'), where('fromUid', '==', user.uid)))
        ]);
        const incoming = [], outgoing = [];
        incomingSnap.forEach(d => incoming.push(Object.assign({ id: d.id }, d.data())));
        outgoingSnap.forEach(d => outgoing.push(Object.assign({ id: d.id }, d.data())));
        return { incoming, outgoing };
    } catch (e) {
        // BUG rapporté le 11/09/2026 ("demande d'ami envoyée mais jamais reçue côté
        // destinataire") : si cette lecture échoue avec 'permission-denied' (règles
        // Firestore en ligne pas à jour avec ce dépôt, voir le commentaire de
        // sendFriendRequest() ci-dessus), l'appelant recevait jusqu'ici un simple tableau
        // vide, indiscernable d'un "vraiment aucune demande" — _error permet à
        // friends.html de distinguer les deux et d'avertir plutôt que de rester
        // silencieusement à zéro pour toujours.
        console.warn('Lecture des demandes d\'ami échouée :', e);
        return { incoming: [], outgoing: [], _error: (e && e.code) || 'failed' };
    }
};

window.acceptFriendRequest = async function (requestId, fromUid, fromUsername) {
    const user = auth.currentUser;
    if (!user) return;
    const myUsername = (localStorage.getItem('userName') || '').trim();
    try {
        await Promise.all([
            setDoc(doc(db, 'users', user.uid, 'friendIndex', fromUid), { username: fromUsername, since: serverTimestamp() }),
            setDoc(doc(db, 'users', fromUid, 'friendIndex', user.uid), { username: myUsername, since: serverTimestamp() }),
            deleteDoc(doc(db, 'friendRequests', requestId))
        ]);
        // Compteur "followers" public de profile.html (publicProfiles/{uid}.friendCount) :
        // incrémenté des DEUX côtés maintenant que la relation existe réellement dans
        // friendIndex des deux comptes — la règle Firestore de publicProfiles/{uid} exige
        // justement cette existence pour autoriser une écriture par quelqu'un d'autre que
        // le propriétaire du document, restreinte au seul champ friendCount. Ne bloque
        // jamais l'acceptation elle-même si ce miroir échoue.
        try {
            await Promise.all([
                setDoc(doc(db, 'publicProfiles', user.uid), { friendCount: increment(1) }, { merge: true }),
                setDoc(doc(db, 'publicProfiles', fromUid), { friendCount: increment(1) }, { merge: true })
            ]);
        } catch (countErr) {
            console.warn('Mise à jour du compteur de followers échouée :', countErr);
        }
    } catch (e) {
        console.warn('Acceptation de la demande d\'ami échouée :', e);
    }
};

// Sert aussi bien à refuser une demande reçue qu'à annuler une demande qu'on a
// soi-même envoyée — dans les deux cas, il suffit de supprimer le document.
window.declineFriendRequest = async function (requestId) {
    try {
        await deleteDoc(doc(db, 'friendRequests', requestId));
    } catch (e) {
        console.warn('Suppression de la demande d\'ami échouée :', e);
    }
};

window.listMyFriends = async function () {
    const user = auth.currentUser;
    if (!user) return [];
    try {
        const snap = await getDocs(collection(db, 'users', user.uid, 'friendIndex'));
        const result = [];
        snap.forEach(d => result.push({ uid: d.id, username: d.data().username }));
        return result;
    } catch (e) {
        console.warn('Lecture de la liste d\'amis échouée :', e);
        return [];
    }
};

// Compte privé (demande du 11/09/2026) : profile.html a besoin de savoir "suis-je ami
// avec le propriétaire de ce profil" pour décider s'il faut afficher photos/carte/avis
// ou les masquer derrière l'avatar+bio. On ne lit QUE friendIndex/{moi}/... du visiteur
// (jamais celui du propriétaire, illisible pour un tiers par la règle Firestore), ce qui
// suffit : la relation est écrite des deux côtés à l'acceptation (voir acceptFriendRequest
// ci-dessus), donc mon propre friendIndex contient déjà l'entrée si on est amis.
window.isFriendWith = async function (targetUid) {
    const user = auth.currentUser;
    if (!user || !targetUid) return false;
    try {
        const snap = await getDoc(doc(db, 'users', user.uid, 'friendIndex', targetUid));
        return snap.exists();
    } catch (e) {
        console.warn('Vérification du statut ami échouée :', e);
        return false;
    }
};

// État de la relation avec UN compte donné (pas la liste complète) : utilisé par le
// bouton "Ajouter en ami" du profil public d'un compte privé (remplace le bouton Follow
// pour ces comptes-là, voir profile.html). Retourne aussi l'id de la demande en attente
// pour permettre de l'accepter/annuler directement depuis le bouton.
window.getFriendRequestStatusWith = async function (targetUid) {
    const user = auth.currentUser;
    if (!user || !targetUid) return { status: 'none' };
    if (user.uid === targetUid) return { status: 'self' };
    try {
        const friendSnap = await getDoc(doc(db, 'users', user.uid, 'friendIndex', targetUid));
        if (friendSnap.exists()) return { status: 'friends' };
    } catch (e) { /* ignore, on retombe sur "none" */ }
    try {
        const outgoingSnap = await getDocs(query(collection(db, 'friendRequests'), where('fromUid', '==', user.uid), where('toUid', '==', targetUid)));
        if (!outgoingSnap.empty) return { status: 'pending-outgoing', requestId: outgoingSnap.docs[0].id };
    } catch (e) { /* ignore */ }
    try {
        const incomingSnap = await getDocs(query(collection(db, 'friendRequests'), where('fromUid', '==', targetUid), where('toUid', '==', user.uid)));
        if (!incomingSnap.empty) {
            const reqDoc = incomingSnap.docs[0];
            return { status: 'pending-incoming', requestId: reqDoc.id, fromUsername: reqDoc.data().fromUsername };
        }
    } catch (e) { /* ignore */ }
    return { status: 'none' };
};

// Bascule Public/Privé (demande du 11/09/2026, création de compte + account.html) : écrit
// sur les DEUX documents — users/{uid} (privé, lu par le propriétaire uniquement) ET
// publicProfiles/{uid} (public en lecture), puisque c'est CE dernier que consultent
// fetchGlobalPhotoFeed() et profile.html pour décider si le contenu doit être masqué.
window.setAccountPrivacy = async function (isPrivate) {
    const user = auth.currentUser;
    if (!user) return false;
    try {
        await Promise.all([
            setDoc(doc(db, 'users', user.uid), { isPrivate: !!isPrivate }, { merge: true }),
            setDoc(doc(db, 'publicProfiles', user.uid), { isPrivate: !!isPrivate }, { merge: true })
        ]);
        // BUG corrigé (demande du 01/11/2026) : ce commentaire affirmait que
        // "publicProfiles.isPrivate est déjà filtré par fetchGlobalPhotoFeed()" — faux,
        // cette fonction (plus haut dans ce fichier) ne vérifie jamais isPrivate, elle lit
        // feedPosts/ tel quel. _isMyAccountPrivateCached() serait périmé sans ça :
        // invalidé ici pour qu'une publication faite juste après ce changement (voir
        // addProfilePhoto()/setLocationReview()/updateProfilePhoto() plus haut) utilise
        // tout de suite la nouvelle valeur plutôt que l'ancienne, mise en cache.
        _invalidateMyUsernameCache(user.uid);
        // Index du fil global (feedPosts/, voir la grande note au-dessus de
        // setLocationReview()) : lisible par TOUT LE MONDE — passer un compte en privé
        // doit donc RETIRER ses documents feedPosts déjà existants (sinon ses publications
        // passées restent visibles dans le fil public malgré le compte privé ; les
        // nouvelles sont déjà couvertes par le garde ajouté plus haut), et les restaurer
        // si le compte redevient public. N'échoue jamais le changement de confidentialité
        // lui-même si cette partie échoue.
        try {
            if (isPrivate) {
                const snap = await getDoc(doc(db, 'publicProfiles', user.uid));
                if (snap.exists()) {
                    const data = snap.data();
                    const deletes = [];
                    Object.keys(data.reviews || {}).forEach(locId => deletes.push(_deleteFeedPost(user.uid, locId)));
                    Object.keys(data.photos || {}).forEach(photoId => deletes.push(_deleteFeedPost(user.uid, photoId)));
                    await Promise.all(deletes);
                }
            } else {
                localStorage.removeItem('feedPostsSynced_' + user.uid);
                await ensureFeedPostsSynced(user);
            }
        } catch (feedErr) {
            console.warn('Synchronisation de l\'index du fil (confidentialité) échouée :', feedErr);
        }
        return true;
    } catch (e) {
        console.warn('Mise à jour de la confidentialité du compte échouée :', e);
        return false;
    }
};

window.removeFriend = async function (friendUid) {
    const user = auth.currentUser;
    if (!user) return;
    try {
        // Décrémente le compteur "followers" public AVANT de supprimer les entrées
        // friendIndex ci-dessous : la règle Firestore de publicProfiles/{uid} exige que la
        // relation existe encore au moment de l'écriture pour autoriser quelqu'un d'autre
        // que le propriétaire à modifier son friendCount.
        try {
            await Promise.all([
                setDoc(doc(db, 'publicProfiles', user.uid), { friendCount: increment(-1) }, { merge: true }),
                setDoc(doc(db, 'publicProfiles', friendUid), { friendCount: increment(-1) }, { merge: true })
            ]);
        } catch (countErr) {
            console.warn('Mise à jour du compteur de followers échouée :', countErr);
        }
        await Promise.all([
            deleteDoc(doc(db, 'users', user.uid, 'friendIndex', friendUid)),
            deleteDoc(doc(db, 'users', friendUid, 'friendIndex', user.uid))
        ]);
    } catch (e) {
        console.warn('Retrait de l\'ami échoué :', e);
    }
};

// Miroir minimal (juste les ids) de la liste des lieux visités, voir le commentaire
// d'en-tête de cette section. Appelé depuis syncVisited() dans script.js à chaque
// changement de la liste des visites.
window.syncFriendVisits = async function (locationIds) {
    const user = auth.currentUser;
    if (!user) return;
    try {
        await setDoc(doc(db, 'friendVisits', user.uid), { locationIds: locationIds || [] }, { merge: true });
    } catch (e) {
        console.warn('Synchronisation des visites (amis) échouée :', e);
    }
};

// Charge en un seul aller-retour les lieux visités de chaque ami donné — appelé une
// fois au chargement (voir firebase-ready de map.html), pas par fiche lieu ouverte.
window.loadFriendVisits = async function (friendUids) {
    if (!friendUids || friendUids.length === 0) return {};
    try {
        const snaps = await Promise.all(friendUids.map(uid => getDoc(doc(db, 'friendVisits', uid))));
        const result = {};
        snaps.forEach((snap, i) => { result[friendUids[i]] = (snap.exists() && snap.data().locationIds) || []; });
        return result;
    } catch (e) {
        console.warn('Lecture des visites des amis échouée :', e);
        return {};
    }
};

// Page de profil public (profile.html) : lieux visités d'UN compte quelconque, pas
// nécessairement un ami (friendVisits/{uid} est public en lecture, voir plus haut). Ne
// ravale plus l'erreur (même raison que fetchPublicProfile/lookupUsernameByUid
// ci-dessus) — seul appelant restant (profile.html, dans le même Promise.all qu'eux).
window.fetchUserVisitedIds = async function (uid) {
    if (!uid) return [];
    const snap = await getDoc(doc(db, 'friendVisits', uid));
    return (snap.exists() && snap.data().locationIds) || [];
};

// Partage d'un lieu précis à un ami (suite du système d'amis ci-dessus) : un simple
// document par partage, jamais modifié après coup sauf pour son champ `seen` (marqué
// par le destinataire une fois consulté). Pas de collection à part pour "mes partages
// envoyés" : listSharesForMe() de chacun suffit, et fromUid reste dans le document pour
// l'affichage ("Alice a partagé...").
//
// IMPORTANT — nécessite cette règle Firestore (non déployable depuis ce fichier, à
// ajouter dans la console Firebase, onglet Firestore > Rules) :
//   match /friendShares/{shareId} {
//     allow read: if request.auth != null
//       && (resource.data.toUid == request.auth.uid || resource.data.fromUid == request.auth.uid);
//     allow create: if request.auth != null && request.resource.data.fromUid == request.auth.uid
//       && exists(/databases/$(database)/documents/users/$(request.auth.uid)/friendIndex/$(request.resource.data.toUid));
//     allow update: if request.auth != null && resource.data.toUid == request.auth.uid
//       && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['seen']);
//   }
// La condition exists(...) dans allow create empêche de partager un lieu à quelqu'un
// qui n'est pas (encore) un ami — cohérent avec le reste du système d'amis.

window.shareLocationWithFriend = async function (toUid, locationId, locationName) {
    const user = auth.currentUser;
    if (!user) return { error: 'not-signed-in' };
    const myUsername = (localStorage.getItem('userName') || '').trim();
    try {
        const ref = doc(collection(db, 'friendShares'));
        await setDoc(ref, {
            fromUid: user.uid, fromUsername: myUsername,
            toUid, type: 'location', locationId, locationName: locationName || '',
            seen: false, createdAt: serverTimestamp()
        });
        return { success: true };
    } catch (e) {
        console.warn('Partage du lieu échoué :', e);
        return { error: 'failed' };
    }
};

// Filtrée sur toUid==moi (même raison que listMyFriendRequests() plus haut : un
// getDocs() sans where() sur toute la collection serait refusé par la règle ci-dessus).
window.listSharesForMe = async function () {
    const user = auth.currentUser;
    if (!user) return [];
    try {
        const snap = await getDocs(query(collection(db, 'friendShares'), where('toUid', '==', user.uid)));
        const result = [];
        snap.forEach(d => result.push(Object.assign({ id: d.id }, d.data())));
        return result;
    } catch (e) {
        console.warn('Lecture des lieux partagés échouée :', e);
        return [];
    }
};

window.markShareSeen = async function (shareId) {
    try {
        await setDoc(doc(db, 'friendShares', shareId), { seen: true }, { merge: true });
    } catch (e) {
        console.warn('Marquage du partage comme lu échoué :', e);
    }
};

// ==========================================
// ANNONCES DIFFUSÉES (demande du 01/12/2026, notification "nouveaux lieux ajoutés") —
// contrairement à friendShares ci-dessus (un seul destinataire par document, un simple
// champ `seen` dessus suffit), un siteAnnouncements/{id} est lu par TOUT LE MONDE : son
// état "vu" ne peut donc pas vivre sur le document lui-même (un `seen` partagé écraserait
// l'état des uns par les autres) — chaque personne écrit sa propre lecture dans sa propre
// sous-collection reads/{monUid}, même principe que conversations/{id}/reads/{uid}
// (voir firestore.rules). Écrit uniquement par un admin (voir approveLocationSubmission()
// plus bas) — aucun compte normal n'appelle postSiteAnnouncement().
// ==========================================
window.postSiteAnnouncement = async function (type, data) {
    try {
        const ref = doc(collection(db, 'siteAnnouncements'));
        await setDoc(ref, Object.assign({ type, createdAt: serverTimestamp() }, data || {}));
        return { success: true, id: ref.id };
    } catch (e) {
        console.warn('Publication de l\'annonce échouée :', e);
        return { success: false };
    }
};

// Les plus récentes d'abord, nombre volontairement limité (par défaut 10) — ce ne sont que
// des annonces diffusées, pas un flux à faire défiler indéfiniment dans friends.html.
window.listRecentSiteAnnouncements = async function (maxCount) {
    try {
        const snap = await getDocs(query(collection(db, 'siteAnnouncements'), orderBy('createdAt', 'desc'), limit(maxCount || 10)));
        const result = [];
        snap.forEach(d => result.push(Object.assign({ id: d.id }, d.data())));
        return result;
    } catch (e) {
        console.warn('Lecture des annonces échouée :', e);
        return [];
    }
};

window.isAnnouncementSeenByMe = async function (announcementId) {
    const user = auth.currentUser;
    if (!user) return true;
    try {
        const snap = await getDoc(doc(db, 'siteAnnouncements', announcementId, 'reads', user.uid));
        return snap.exists();
    } catch (e) {
        return true;
    }
};

window.markAnnouncementSeen = async function (announcementId) {
    const user = auth.currentUser;
    if (!user) return;
    try {
        await setDoc(doc(db, 'siteAnnouncements', announcementId, 'reads', user.uid), { seenAt: serverTimestamp() });
    } catch (e) {
        console.warn('Marquage de l\'annonce comme lue échoué :', e);
    }
};

// ==========================================
// MESSAGERIE (friends.html) — messages directs entre deux amis, et discussion de
// groupe pour chaque voyage partagé ("un groupe = un trip", voir friends.html).
// ==========================================
// Une conversation DM a pour id "dm_<uidA>_<uidB>" (uids triés pour être déterministe
// des deux côtés) et porte directement members:[uidA,uidB] — jamais amené à changer.
// Une conversation de groupe a pour id "trip_<tripId>" et NE duplique PAS la liste des
// membres : sa règle de lecture/écriture consulte directement trips/{tripId} (déjà la
// source de vérité pour "qui est dans ce voyage"), pour ne jamais risquer une
// désynchronisation entre deux listes de membres qui devraient toujours être identiques.
//
// IMPORTANT — nécessite ces règles Firestore (non déployables depuis ce fichier, à
// ajouter dans la console Firebase, onglet Firestore > Rules) :
//   function isConvoMember(convoData) {
//     return convoData.type == 'dm'
//       ? request.auth.uid in convoData.members
//       : (get(/databases/$(database)/documents/trips/$(convoData.tripId)).data.ownerUid == request.auth.uid
//          || request.auth.uid in get(/databases/$(database)/documents/trips/$(convoData.tripId)).data.members);
//   }
//   match /conversations/{convoId} {
//     allow read: if request.auth != null && isConvoMember(resource.data);
//     allow create: if request.auth != null && isConvoMember(request.resource.data);
//     allow update: if request.auth != null && isConvoMember(resource.data)
//       && request.resource.data.diff(resource.data).affectedKeys()
//            .hasOnly(['lastMessageAt', 'lastMessageText', 'lastMessageFromUid', 'unreadCount']);
//     allow delete: if request.auth != null && isConvoMember(resource.data);
//     match /messages/{messageId} {
//       allow read: if request.auth != null
//         && isConvoMember(get(/databases/$(database)/documents/conversations/$(convoId)).data);
//       allow create: if request.auth != null && request.resource.data.fromUid == request.auth.uid
//         && isConvoMember(get(/databases/$(database)/documents/conversations/$(convoId)).data);
//       allow update: if request.auth != null
//         && isConvoMember(get(/databases/$(database)/documents/conversations/$(convoId)).data)
//         && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['votes']);
//       allow delete: if request.auth != null && resource.data.fromUid == request.auth.uid
//         && request.time < resource.data.createdAt + duration.value(10, 'm');
//     }
//     match /reads/{uid} {
//       allow read, write: if request.auth != null && request.auth.uid == uid;
//     }
//   }
// Limite connue : n'importe quel membre d'une conversation peut la lire/écrire des
// messages en son propre nom — comme pour le reste du site, aucune Cloud Function ne
// vérifie le CONTENU d'un message (longueur, spam...).

function dmConversationId(uidA, uidB) { return uidA < uidB ? `dm_${uidA}_${uidB}` : `dm_${uidB}_${uidA}`; }
function tripConversationId(tripId) { return `trip_${tripId}`; }
window.dmConversationId = dmConversationId;
window.tripConversationId = tripConversationId;
// Groupe indépendant d'un voyage (demande du 01/12/2026, "créer un groupe avec des amis" +
// "+ New group" dans friends.html) : même principe que trip_<tripId> ci-dessus, la
// conversation elle-même ne stocke jamais les membres — customGroups/{groupId} en est la
// SEULE source de vérité (voir isConvoMember() dans firestore.rules), exactement comme
// trips/{tripId} pour un groupe de voyage.
function customGroupConversationId(groupId) { return `group_${groupId}`; }
window.customGroupConversationId = customGroupConversationId;

// N'écrit type/members/memberNames QUE si le document n'existe pas encore : un simple
// setDoc(..., {merge:true}) sur un document déjà existant est classé "update" par les
// règles Firestore, qui n'autorisent la modification que de lastMessageAt/lastMessageText/
// lastMessageFromUid sur une conversation existante (voir firestore.rules) — si le
// pseudo affiché a changé depuis la création (renommage, ancien compte recréé...),
// re-fusionner memberNames avec la nouvelle valeur violait cette règle et faisait
// échouer silencieusement TOUTE ouverture ultérieure de cette conversation (donc l'envoi
// de messages) — bug confirmé le 06/09/2026.
window.ensureDmConversation = async function (friendUid, friendUsername) {
    const user = auth.currentUser;
    if (!user) return null;
    const convoId = dmConversationId(user.uid, friendUid);
    const myUsername = (localStorage.getItem('userName') || '').trim();
    try {
        const ref = doc(db, 'conversations', convoId);
        const existing = await getDoc(ref);
        if (!existing.exists()) {
            await setDoc(ref, {
                type: 'dm', members: [user.uid, friendUid],
                memberNames: { [user.uid]: myUsername, [friendUid]: friendUsername },
            });
        }
        return convoId;
    } catch (e) {
        console.warn('Création de la conversation échouée :', e);
        return null;
    }
};

window.ensureTripConversation = async function (tripId, tripName) {
    const convoId = tripConversationId(tripId);
    try {
        const ref = doc(db, 'conversations', convoId);
        const existing = await getDoc(ref);
        if (!existing.exists()) {
            await setDoc(ref, { type: 'trip', tripId: String(tripId), tripName: tripName || '' });
        }
        return convoId;
    } catch (e) {
        console.warn('Création de la conversation de groupe échouée :', e);
        return null;
    }
};

// ==========================================
// GROUPE INDÉPENDANT D'UN VOYAGE (demande du 01/12/2026, voir le "+ New group" de
// friends.html) — même schéma que ensureTripConversation() ci-dessus : le type/l'identité
// de la conversation ne sont écrits qu'à la toute première création (un setDoc avec merge
// sur un document déjà existant serait classé "update" par les règles Firestore, qui
// n'autorisent de mettre à jour qu'un sous-ensemble précis de champs — voir le commentaire
// sur ensureDmConversation() plus haut pour ce même détail).
// ==========================================
window.ensureCustomGroupConversation = async function (groupId, groupName) {
    const convoId = customGroupConversationId(groupId);
    try {
        const ref = doc(db, 'conversations', convoId);
        const existing = await getDoc(ref);
        if (!existing.exists()) {
            await setDoc(ref, { type: 'custom', groupId: String(groupId), groupName: groupName || '' });
        }
        return convoId;
    } catch (e) {
        console.warn('Création de la conversation du groupe échouée :', e);
        return null;
    }
};

// customGroups/{groupId}.members est un objet {uid: true, ...} — la propriétaire y figure
// dès la création (pas traitée à part comme un cas spécial), ce qui permet une seule
// requête where('members.<monUid>','==',true) pour lister "mes groupes" (voir
// listMyCustomGroups() plus bas), contrairement à listMyTripGroups() (script.js) qui doit
// combiner deux sources (voyages possédés + voyages partagés) parce que trips/{tripId}
// sépare ownerUid des rôles 'view'/'edit' de members. Pas de rôles ici (demande
// explicite : "Nom + ajout/retrait de membres", rien sur des permissions différenciées) —
// n'importe quel membre peut renommer le groupe ou gérer ses membres, voir la règle
// Firestore correspondante.
window.createCustomGroup = async function (name, members) {
    const user = auth.currentUser;
    if (!user) return { success: false, code: 'not-signed-in' };
    const myUsername = (localStorage.getItem('userName') || '').trim();
    try {
        const membersMap = { [user.uid]: true };
        const memberNames = { [user.uid]: myUsername };
        (members || []).forEach(m => { membersMap[m.uid] = true; memberNames[m.uid] = m.username; });
        const ref = doc(collection(db, 'friendGroups'));
        await setDoc(ref, { ownerUid: user.uid, name: name || '', members: membersMap, memberNames, createdAt: serverTimestamp() });
        await window.ensureCustomGroupConversation(ref.id, name);
        return { success: true, groupId: ref.id };
    } catch (e) {
        console.warn('Création du groupe échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

window.listMyCustomGroups = async function () {
    const user = auth.currentUser;
    if (!user) return [];
    try {
        const snap = await getDocs(query(collection(db, 'friendGroups'), where(`members.${user.uid}`, '==', true)));
        const result = [];
        snap.forEach(d => result.push(Object.assign({ id: d.id }, d.data())));
        return result;
    } catch (e) {
        console.warn('Lecture des groupes échouée :', e);
        return [];
    }
};

window.renameCustomGroup = async function (groupId, newName) {
    try {
        await setDoc(doc(db, 'friendGroups', groupId), { name: newName }, { merge: true });
        await setDoc(doc(db, 'conversations', customGroupConversationId(groupId)), { groupName: newName }, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Renommage du groupe échoué :', e);
        return { success: false };
    }
};

window.addCustomGroupMember = async function (groupId, uid, username) {
    try {
        await setDoc(doc(db, 'friendGroups', groupId), { members: { [uid]: true }, memberNames: { [uid]: username } }, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Ajout d\'un membre au groupe échoué :', e);
        return { success: false };
    }
};

// La propriétaire ne peut pas se retirer elle-même (même limite que removeTripCollaborator
// pour un voyage) : un groupe sans aucun membre serait inaccessible (plus personne ne
// validerait isConvoMember()) — la suppression DU GROUPE ENTIER reste le seul moyen pour
// la propriétaire d'arrêter d'y figurer, pas une suppression de membre ciblée.
window.removeCustomGroupMember = async function (groupId, uid) {
    try {
        await setDoc(doc(db, 'friendGroups', groupId), { members: { [uid]: deleteField() }, memberNames: { [uid]: deleteField() } }, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Retrait d\'un membre du groupe échoué :', e);
        return { success: false };
    }
};

// Supprime une conversation (DM ou groupe de voyage — bouton "×" de friends.html, demande
// du 06/09/2026) : efface uniquement l'HISTORIQUE de messages (le document
// conversations/{id} lui-même), jamais l'amitié ni l'appartenance au voyage — rouvrir la
// conversation en recréera une nouvelle, vide, via ensureDmConversation()/
// ensureTripConversation() ci-dessus. Ne supprime pas la sous-collection messages/ (pas de
// Cloud Function pour le faire proprement sur un site 100% statique) : ces documents
// orphelins restent invisibles/inaccessibles une fois le parent supprimé (la règle de
// messages/{id} exige de résoudre isConvoMember() sur le document conversations/{id}
// parent, qui échoue une fois celui-ci supprimé).
window.deleteConversation = async function (convoId) {
    try {
        await deleteDoc(doc(db, 'conversations', convoId));
        return { success: true };
    } catch (e) {
        console.warn('Suppression de la conversation échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

window.sendMessage = async function (convoId, text) {
    const trimmed = (text || '').trim();
    if (!trimmed) return { error: 'empty' };
    return window.sendRichMessage(convoId, { text: trimmed }, trimmed);
};

// Version générique derrière sendMessage() (texte simple) ET le menu "+" de friends.html
// (partager un lieu, partager un voyage, créer un sondage) : `extraFields` porte les
// champs propres à chaque type (voir les 3 fonctions ci-dessous), `previewText` est ce
// qui s'affiche dans la sidebar (ex: "Shared a location" plutôt que le texte brut d'un
// sondage). Aucune restriction de champs côté règles Firestore sur la création d'un
// message — seule la mise à jour ultérieure de `votes` (vote dans un sondage) est
// contrainte.
// Destinataires d'une conversation, hors moi-même — utilisé UNIQUEMENT à l'ENVOI d'un
// message (voir sendRichMessage() ci-dessous) pour incrémenter le compteur de non-lus de
// chacun (optimisation perf du 13/09/2026, voir la note plus haut) : un getDoc() de plus
// par MESSAGE ENVOYÉ (rare) est un coût négligeable comparé à ce qu'il évite à CHAQUE
// CHARGEMENT de la sidebar par CHAQUE participant (voir countUnreadMessagesInConversation(),
// qui téléchargeait les messages eux-mêmes juste pour les compter).
async function _getOtherConvoMemberUids(convoId, myUid) {
    try {
        const snap = await getDoc(doc(db, 'conversations', convoId));
        if (!snap.exists()) return [];
        const data = snap.data();
        if (data.type === 'dm') {
            return (data.members || []).filter(u => u !== myUid);
        }
        if (data.type === 'trip' && data.tripId) {
            const tripSnap = await getDoc(doc(db, 'trips', data.tripId));
            if (!tripSnap.exists()) return [];
            const t = tripSnap.data();
            const uids = new Set();
            if (t.ownerUid) uids.add(t.ownerUid);
            Object.keys(t.members || {}).forEach(u => uids.add(u));
            uids.delete(myUid);
            return Array.from(uids);
        }
        return [];
    } catch (e) {
        return [];
    }
}
window.sendRichMessage = async function (convoId, extraFields, previewText) {
    const user = auth.currentUser;
    if (!user) return { error: 'not-signed-in' };
    const myUsername = (localStorage.getItem('userFirstName') || localStorage.getItem('userName') || 'ARMY').trim();
    try {
        const msgRef = doc(collection(db, 'conversations', convoId, 'messages'));
        await setDoc(msgRef, Object.assign({ fromUid: user.uid, fromUsername: myUsername, createdAt: serverTimestamp() }, extraFields));
        const convoUpdate = {
            lastMessageAt: serverTimestamp(), lastMessageText: (previewText || '').slice(0, 140), lastMessageFromUid: user.uid,
        };
        // Compteur de non-lus dénormalisé PAR DESTINATAIRE (unreadCount.{uid}, voir la
        // note dans getConversationPreview() plus bas) — remis à zéro pour le lecteur
        // dans markConversationRead() ci-dessous. {merge:true} sur setDoc() fusionne les
        // champs imbriqués (déjà le comportement utilisé pour publicProfiles.photos plus
        // haut dans ce fichier) : seules LES CLÉS listées ici sont touchées, jamais tout
        // le reste de la carte unreadCount.
        const otherUids = await _getOtherConvoMemberUids(convoId, user.uid);
        if (otherUids.length) {
            const unreadUpdates = {};
            otherUids.forEach(uid => { unreadUpdates[uid] = increment(1); });
            convoUpdate.unreadCount = unreadUpdates;
        }
        await setDoc(doc(db, 'conversations', convoId), convoUpdate, { merge: true });
        return { success: true, id: msgRef.id };
    } catch (e) {
        console.warn('Envoi du message échoué :', e);
        return { error: 'failed' };
    }
};

// Partager un lieu précis DANS une conversation (menu "+", différent de
// shareLocationWithFriend() ci-dessus qui alimente les notifications de la sidebar sans
// passer par une conversation) — locationId/locationName suffisent, le rendu ressort les
// détails (image, lien) depuis celebLocations côté client, jamais dupliqués ici.
window.sendLocationShareMessage = async function (convoId, locationId, locationName) {
    return window.sendRichMessage(convoId,
        { type: 'location', locationId: String(locationId), locationName: locationName || '' },
        locationName || 'Shared a location');
};

// Partager un voyage DANS une conversation (menu "+", simple carte de chat — indépendant
// de sendTripInvite() qui gère l'invitation à rejoindre le voyage lui-même).
window.sendTripShareMessage = async function (convoId, tripId, tripName) {
    return window.sendRichMessage(convoId,
        { type: 'trip', sharedTripId: String(tripId), sharedTripName: tripName || '' },
        tripName || 'Shared a trip');
};

// Sondage simple : question + jusqu'à 4 options, votes stockés comme {uid: optionIndex}
// directement sur le message (pas de sous-collection — un sondage de conversation reste
// de taille modeste). Pas de mise à jour en temps réel (comme le reste de la messagerie
// de ce site, qui n'utilise jamais onSnapshot) : les votes des autres n'apparaissent
// qu'au prochain rafraîchissement de la conversation.
window.sendPollMessage = async function (convoId, question, options) {
    const cleanOptions = (options || []).map(o => (o || '').trim()).filter(Boolean).slice(0, 4);
    if (!question || !question.trim() || cleanOptions.length < 2) return { error: 'invalid' };
    return window.sendRichMessage(convoId,
        { type: 'poll', pollQuestion: question.trim(), pollOptions: cleanOptions, votes: {} },
        question.trim());
};

// Voter (ou changer son vote) dans un sondage — un seul choix par personne, la ré-écriture
// du même uid remplace simplement son vote précédent (merge sur `votes.<uid>`).
window.voteInPoll = async function (convoId, messageId, optionIndex) {
    const user = auth.currentUser;
    if (!user) return { error: 'not-signed-in' };
    try {
        await setDoc(doc(db, 'conversations', convoId, 'messages', messageId),
            { votes: { [user.uid]: optionIndex } }, { merge: true });
        return { success: true };
    } catch (e) {
        console.warn('Vote dans le sondage échoué :', e);
        return { error: 'failed' };
    }
};

// Optimisé le 13/09/2026 (perf, troisième symptôme signalé : "si tu ouvres une
// conversation qui contient 500 messages ... Firestore télécharge les 500 d'un coup") —
// limité aux MAX_MESSAGES_LOADED plus récents via limitToLast(), au lieu de la collection
// entière. orderBy('createdAt','asc') + limitToLast() (plutôt que
// orderBy('createdAt','desc') + limit() puis inverser côté client) renvoie déjà les
// messages dans l'ordre chronologique attendu par renderMessagesList().
const MAX_MESSAGES_LOADED = 50;
window.loadMessages = async function (convoId) {
    try {
        const q = query(collection(db, 'conversations', convoId, 'messages'), orderBy('createdAt', 'asc'), limitToLast(MAX_MESSAGES_LOADED));
        const snap = await getDocs(q);
        const msgs = [];
        snap.forEach(d => msgs.push(Object.assign({ id: d.id }, d.data())));
        return msgs;
    } catch (e) {
        console.warn('Lecture des messages échouée :', e);
        return [];
    }
};

// Écoute en temps réel les messages d'UNE conversation ouverte (demande du 07/09/2026 :
// "je veux recevoir les messages sans devoir recharger la page") — seul endroit du site à
// utiliser onSnapshot (voir la note plus haut sur sendPollMessage : jusqu'ici, toute la
// messagerie se contentait de charger une fois à l'ouverture). Volontairement limité à LA
// conversation actuellement ouverte plutôt qu'un onSnapshot par ligne de la sidebar — un
// abonnement par ami/voyage resterait actif en permanence même en arrière-plan, ce qui
// multiplierait les lectures Firestore facturées pour un gain surtout utile pendant qu'on
// regarde activement une conversation. `callback(msgs)` est rappelé à chaque changement
// (même tri par createdAt que loadMessages ci-dessus) ; la fonction retournée se désabonne
// (à appeler quand on change de conversation ou qu'on ferme le panneau).
// Même limite que loadMessages() ci-dessus (voir MAX_MESSAGES_LOADED) — un abonnement
// temps réel sans limite téléchargeait, lui aussi, la collection entière au premier
// déclenchement (et à chaque changement, puisque le callback reconstruit `msgs` en
// entier à partir de `snap` — voir le commentaire au-dessus de cette fonction).
window.listenForMessages = function (convoId, callback) {
    try {
        const q = query(collection(db, 'conversations', convoId, 'messages'), orderBy('createdAt', 'asc'), limitToLast(MAX_MESSAGES_LOADED));
        return onSnapshot(q, (snap) => {
            const msgs = [];
            snap.forEach(d => msgs.push(Object.assign({ id: d.id }, d.data())));
            callback(msgs);
        }, (e) => {
            console.warn('Écoute des messages échouée :', e);
        });
    } catch (e) {
        console.warn('Abonnement aux messages échoué :', e);
        return () => {};
    }
};

// Supprime un message qu'on a soi-même envoyé, si les 10 minutes autorisées ne sont pas
// encore écoulées (voir la règle Firestore ci-dessus, seule autorité réelle sur ce délai —
// cette fonction se contente de relayer un 'permission-denied' clair si le client a laissé
// le bouton visible trop longtemps, ex: horloge locale décalée).
window.deleteMessage = async function (convoId, messageId) {
    try {
        await deleteDoc(doc(db, 'conversations', convoId, 'messages', messageId));
        return { success: true };
    } catch (e) {
        console.warn('Suppression du message échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

window.markConversationRead = async function (convoId) {
    const user = auth.currentUser;
    if (!user) return;
    try {
        await setDoc(doc(db, 'conversations', convoId, 'reads', user.uid), { lastReadAt: serverTimestamp() }, { merge: true });
        // Remet à zéro MON compteur de non-lus dénormalisé (voir sendRichMessage() plus
        // haut) — ne bloque jamais le marquage "lu" lui-même si ça échoue.
        try {
            await setDoc(doc(db, 'conversations', convoId), { unreadCount: { [user.uid]: 0 } }, { merge: true });
        } catch (counterErr) {
            console.warn('Remise à zéro du compteur de non-lus échouée :', counterErr);
        }
    } catch (e) {
        console.warn('Marquage de la conversation comme lue échoué :', e);
    }
};

// Utilisé pour l'aperçu (nom du voyage, dernier message...) dans la sidebar de
// friends.html avant même d'avoir ouvert la conversation.
window.loadConversationMeta = async function (convoId) {
    try {
        const snap = await getDoc(doc(db, 'conversations', convoId));
        return snap.exists() ? snap.data() : null;
    } catch (e) {
        return null;
    }
};

// Aperçu d'UNE conversation pour la sidebar de friends.html (demande du 06/09/2026, liste
// façon messagerie mobile : dernier message + heure relative + "non lu") — regroupe en un
// seul appel ce que loadConversationMeta() (aperçu) et countUnreadConversations() (juste
// un compteur global) faisaient séparément, pour ne pas dupliquer la logique de
// comparaison lastMessageAt/lastReadAt à chaque ligne de la liste.
//
// Optimisé le 13/09/2026 (perf) : le nombre de non-lus vient maintenant du compteur
// dénormalisé unreadCount.{monUid} sur le document conversations/{id} lui-même (tenu à
// jour par sendRichMessage()/markConversationRead() plus haut), au lieu de comparer
// lastMessageAt à reads/{uid}.lastReadAt (nécessitait une DEUXIÈME lecture par
// conversation, ici comme dans countUnreadConversations() ci-dessous) — et surtout au
// lieu de countUnreadMessagesInConversation() (retiré), qui téléchargeait les messages
// eux-mêmes juste pour les compter (deuxième symptôme signalé : "le compteur de J'aime
// télécharge les documents au lieu d'un compteur côté serveur", même défaut ici pour les
// messages non lus).
window.getConversationPreview = async function (convoId) {
    const user = auth.currentUser;
    if (!user) return null;
    try {
        const convoSnap = await getDoc(doc(db, 'conversations', convoId));
        if (!convoSnap.exists()) return null;
        const data = convoSnap.data();
        const lastMsgSeconds = (data.lastMessageAt && data.lastMessageAt.seconds) || 0;
        const mine = data.lastMessageFromUid === user.uid;
        // mine -> jamais "non lu" (voir la même garde dans countUnreadConversations()
        // ci-dessous) : mon propre dernier message ne peut pas être un message non lu pour
        // moi, quoi que dise unreadCount.
        const count = mine ? 0 : ((data.unreadCount && data.unreadCount[user.uid]) || 0);
        return {
            lastMessageText: data.lastMessageText || '',
            lastMessageAt: lastMsgSeconds || null,
            mine,
            unread: count > 0,
            count
        };
    } catch (e) {
        return null;
    }
};

// Aperçus de TOUTES mes conversations DM en UNE SEULE requête (demande du 13/09/2026,
// optimisation perf) — remplace le "getConversationPreview() par ami" de
// refreshDmListUI() (friends.html), qui lisait une conversation par AMI même pour ceux
// n'ayant jamais échangé le moindre message. Les conversations DM portent directement
// members:[uidA,uidB] (voir la note plus haut) : requête query()+where('array-contains')
// possible, contrairement aux conversations de groupe (trip_*, qui consultent
// trips/{tripId} plutôt que de dupliquer une liste de membres — voir isConvoMember() dans
// firestore.rules) — la liste des voyages elle vient déjà de listMyTripGroups() côté
// script.js, un nombre de groupes généralement bien plus petit que le nombre d'amis.
// Volontairement PAS de where('type','==','dm') en plus de l'array-contains : seules les
// conversations DM ont jamais un champ `members`, ce filtre serait donc redondant — mais
// combiner égalité + array-contains sur deux champs différents exigerait un INDEX
// COMPOSITE Firestore (à créer manuellement dans la console, ce site n'ayant pas de
// Firebase CLI/CI pour le déployer, voir l'en-tête de firestore.rules) ; l'éviter permet
// à cette requête de fonctionner avec les index automatiques du site, sans étape
// supplémentaire pour l'utilisateur.
// Renvoie un objet {otherUid: preview}, indexé par le CORRESPONDANT (pas l'id de la
// conversation) pour un lookup direct depuis myFriendsList côté friends.html.
window.listMyDmConversationPreviews = async function () {
    const user = auth.currentUser;
    if (!user) return {};
    try {
        const q = query(collection(db, 'conversations'), where('members', 'array-contains', user.uid));
        const snap = await getDocs(q);
        const out = {};
        snap.forEach(d => {
            const data = d.data();
            const otherUid = (data.members || []).find(u => u !== user.uid);
            if (!otherUid) return;
            const lastMsgSeconds = (data.lastMessageAt && data.lastMessageAt.seconds) || 0;
            const mine = data.lastMessageFromUid === user.uid;
            // mine -> jamais "non lu" (voir la même garde dans getConversationPreview()
            // et countUnreadConversations() ci-dessus/dessous).
            const count = mine ? 0 : ((data.unreadCount && data.unreadCount[user.uid]) || 0);
            out[otherUid] = {
                lastMessageText: data.lastMessageText || '',
                lastMessageAt: lastMsgSeconds || null,
                mine,
                unread: count > 0,
                count
            };
        });
        return out;
    } catch (e) {
        console.warn('Chargement des aperçus de conversations échoué :', e);
        return {};
    }
};

// Compte les CONVERSATIONS ayant au moins un message non lu (pas le nombre total de
// messages non lus) parmi la liste d'ids donnée — convoIds construite côté script.js à
// partir de myFriendsList (une conversation DM potentielle par ami) et des voyages
// partagés (une conversation de groupe potentielle par voyage), plutôt qu'une requête
// sur toute la collection `conversations` (que la règle ci-dessus refuserait de toute
// façon sans where(), voir le commentaire de listMyFriendRequests()).
// Optimisé le 13/09/2026 (perf) : UNE requête where(documentId(),'in',...) (limite
// Firestore : 30 ids par requête, donc traité par lots) au lieu d'un getDoc() PAR
// CONVERSATION dans une boucle séquentielle — et le compteur dénormalisé unreadCount
// (voir getConversationPreview() plus haut) évite la deuxième lecture reads/{uid} par
// conversation qu'il fallait avant.
window.countUnreadConversations = async function (convoIds) {
    const user = auth.currentUser;
    if (!user || !convoIds || convoIds.length === 0) return 0;
    const candidates = [];
    try {
        for (let i = 0; i < convoIds.length; i += 30) {
            const batch = convoIds.slice(i, i + 30);
            const q = query(collection(db, 'conversations'), where(documentId(), 'in', batch));
            const snap = await getDocs(q);
            snap.forEach(d => {
                const data = d.data();
                // Garde-fou (demande du 13/09/2026, "le badge affiche une notification alors
                // que je n'ai rien à lire") : ne compte jamais une conversation comme non lue
                // si le DERNIER message est le MIEN.
                if (data.lastMessageFromUid === user.uid) return;
                if ((data.unreadCount && data.unreadCount[user.uid]) > 0) {
                    candidates.push({ id: d.id, lastMessageAt: data.lastMessageAt });
                }
            });
        }
    } catch (e) {
        console.warn('Vérification des messages non lus échouée :', e);
        return 0;
    }
    if (!candidates.length) return 0;
    // Auto-réparation (demande du 16/09/2026, "notification sur l'icône alors que j'ai
    // aucune notification en attente", ENCORE — le garde-fou ci-dessus ne couvrait qu'UN
    // cas de dérive du compteur dénormalisé unreadCount) : sa remise à zéro
    // (markConversationRead()) peut échouer silencieusement (voir le commentaire à côté de
    // cet appel) et laisser le compteur bloqué à une valeur périmée pour toujours, alors
    // que reads/{uid}.lastReadAt — la source de vérité — a bien été mis à jour. Vérifiée ici
    // UNIQUEMENT pour les quelques conversations déjà repérées "non lues" par le compteur
    // (jamais pour toutes, pour ne pas perdre l'optimisation du 13/09/2026), et corrigée en
    // base au passage pour que les prochains appels n'aient plus besoin de cette vérification.
    let count = 0;
    await Promise.all(candidates.map(async (c) => {
        try {
            const readSnap = await getDoc(doc(db, 'conversations', c.id, 'reads', user.uid));
            const lastReadSeconds = (readSnap.exists() && readSnap.data().lastReadAt && readSnap.data().lastReadAt.seconds) || 0;
            const lastMsgSeconds = (c.lastMessageAt && c.lastMessageAt.seconds) || 0;
            if (lastReadSeconds >= lastMsgSeconds) {
                setDoc(doc(db, 'conversations', c.id), { unreadCount: { [user.uid]: 0 } }, { merge: true }).catch(() => {});
                return;
            }
            count++;
        } catch (e) {
            // Lecture de reads/{uid} impossible (offline, permission...) : mieux vaut faire
            // confiance au compteur dénormalisé que risquer de masquer un vrai message non lu.
            count++;
        }
    }));
    return count;
};

// Dès que l'état de connexion est connu (au chargement de la page, et à chaque
// connexion/déconnexion), on prévient le reste du site via un évènement custom —
// c'est le pont qui permet à script.js (non-module) de réagir sans avoir besoin
// d'imports ES.
// Auto-répare usernameLogin/{pseudo} (connexion par pseudo — voir resolveLoginEmail plus
// haut) pour un compte créé/renommé AVANT ce correctif. loadExistingProfileAndRedirect()
// dans welcome-script.js ne le fait qu'à une connexion FRAÎCHE par e-mail — un compte qui
// reste connecté (session Firebase persistée, jamais de nouvelle connexion depuis le
// correctif) ne passe jamais par là, laissant sa connexion par pseudo cassée
// indéfiniment (bug rapporté le 06/09/2026 : "josyine" existe bien mais la connexion par
// pseudo échoue). onAuthStateChanged ci-dessous se déclenche à CHAQUE chargement de page
// avec une session active, correctif ou pas — l'endroit idéal pour ce genre de réparation
// silencieuse. Ne réécrit rien si l'entrée existe déjà (un getDoc de plus par chargement
// de page reste négligeable pour un site à ce niveau de trafic).
async function ensureUsernameLoginIndexed(user) {
    try {
        const userSnap = await getDoc(doc(db, 'users', user.uid));
        if (!userSnap.exists() || !userSnap.data().username) return;
        const key = userSnap.data().username.toLowerCase().trim();
        const loginSnap = await getDoc(doc(db, 'usernameLogin', key));
        if (!loginSnap.exists()) {
            await setDoc(doc(db, 'usernameLogin', key), { email: user.email }, { merge: true });
        }
    } catch (e) {
        // Pas grave si ça échoue (règles pas encore republiées, etc.) : la connexion par
        // e-mail reste toujours disponible en secours.
    }
}

// Auto-répare l'index feedPosts/ (voir la grande note au-dessus de setLocationReview())
// pour LE PROPRE compte de la personne qui se connecte — complète
// adminBackfillFeedPosts() (qui couvre tous les comptes mais doit être lancé à la main
// par un admin) pour les comptes qui se reconnectent avant que ça arrive. Un compte ne
// peut écrire QUE ses propres documents feedPosts (voir firestore.rules), donc cette
// réparation-ci est la seule à pouvoir s'exécuter automatiquement, sans admin — mais ne
// couvre pas les comptes qui ne se reconnectent jamais (ex: les comptes de démonstration
// créés par script, voir adminBackfillFeedPosts()). Un drapeau localStorage évite de
// refaire ce travail à chaque chargement de page une fois fait une première fois.
async function ensureFeedPostsSynced(user) {
    const flagKey = 'feedPostsSynced_' + user.uid;
    if (localStorage.getItem(flagKey)) return;
    try {
        const snap = await getDoc(doc(db, 'publicProfiles', user.uid));
        if (snap.exists()) {
            const data = snap.data();
            if (!data.isPrivate) {
                const username = await _getMyUsernameCached(user.uid);
                const writes = [];
                Object.values(data.reviews || {}).forEach(r => {
                    if (!r.photo) return;
                    writes.push(_upsertFeedPost(user.uid, String(r.locationId), {
                        username, locationId: r.locationId, locationName: r.locationName || '',
                        photo: r.photo, caption: r.notes || '', updatedAt: r.updatedAt || serverTimestamp(), standalone: false
                    }));
                });
                Object.entries(data.photos || {}).forEach(([photoId, p]) => {
                    if (!p.photo) return;
                    writes.push(_upsertFeedPost(user.uid, photoId, {
                        username, locationId: p.locationId || null, locationName: p.locationName || '',
                        photo: p.photo, caption: p.caption || '', updatedAt: p.updatedAt || serverTimestamp(), standalone: true
                    }));
                });
                await Promise.all(writes);
            }
        }
        localStorage.setItem(flagKey, '1');
    } catch (e) {
        // Pas de drapeau posé si ça échoue : retentera à la prochaine connexion.
        console.warn('Synchronisation ponctuelle de l\'index du fil échouée :', e);
    }
}

// ==========================================
// CLASSEMENT "LEADERBOARD" / BATAILLE DES FANDOMS (demande du 12/12/2026)
// ==========================================
// Même principe que partout ailleurs dans ce fichier : leaderboard.js (script classique
// séparé, voir games.js/leaderboard.js) n'importe JAMAIS le SDK Firestore lui-même — il
// passe uniquement par les fonctions nommées ci-dessous, qui réutilisent `db`/`auth`
// déjà initialisés plus haut (aucune nouvelle connexion Firebase).
//
// Schéma (voir le corps de la PR pour les règles Firestore complètes à coller dans la
// Console — ce dépôt ne peut pas les déployer lui-même, voir CLAUDE.md) :
//   dailyScores/{dayKey}_{uid}   : { uid, dayKey, weekKey, username, avatarGradient,
//                                    fandom, country, spot, trip, near, total, createdAt }
//   weeklyScores/{weekKey}_{uid} : { uid, weekKey, username, avatarGradient, fandom,
//                                    country, d1..d7, total, updatedAt }
// `spot`/`trip`/`near`/`d1`..`d7` ne sont écrits QU'UNE SEULE FOIS chacun (immuables
// une fois posés, voir les règles) — chaque jeu ne peut contribuer qu'une fois par jour
// au total de la semaine. `total` (journalier ET hebdomadaire) est mis à jour par
// increment(pts) à chaque écriture plutôt que recalculé en relisant le document avant
// d'écrire (évite une lecture + une condition de concurrence) : puisque chaque champ de
// jeu n'est lui-même écrit qu'une fois, incrémenter le total par le score de CE jeu à
// CHAQUE écriture donne exactement la même valeur finale qu'une somme des champs.
//
// Pas de champ `country` pour l'instant : aucun champ existant du site ne représente le
// pays RÉEL du joueur (accCountryLabel/interestCountry dans account.html est "le pays
// qui vous intéresse" pour les notifications, pas le pays d'origine — l'utiliser ici
// afficherait une fausse information). Le badge pays reste donc absent pour tout le
// monde tant qu'un vrai champ "mon pays" n'existe pas ailleurs sur le site.

function isoWeekKey(date) {
    // Semaine ISO (lundi -> dimanche), locale (pas UTC) — cohérent avec dayKey ailleurs
    // dans ce fichier/games.js, qui utilisent tous la date LOCALE du visiteur.
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const day = (d.getDay() + 6) % 7; // lundi=0 ... dimanche=6
    d.setDate(d.getDate() - day + 3); // jeudi de la même semaine ISO
    const firstThursday = new Date(d.getFullYear(), 0, 4);
    const diffDays = Math.round((d - firstThursday) / 86400000);
    const week = 1 + Math.round(diffDays / 7);
    return `${d.getFullYear()}-W${String(week).padStart(2, '0')}`;
}
function localWeekdayIndex(date) { return (date.getDay() + 6) % 7; } // 0=lundi .. 6=dimanche

let _leaderboardProfileCache = null;
window.fetchMyLeaderboardProfile = async function () {
    const user = auth.currentUser;
    if (!user) return null;
    if (_leaderboardProfileCache && _leaderboardProfileCache.uid === user.uid) return _leaderboardProfileCache;
    try {
        const [userSnap, pubSnap] = await Promise.all([
            getDoc(doc(db, 'users', user.uid)),
            getDoc(doc(db, 'publicProfiles', user.uid))
        ]);
        const u = userSnap.exists() ? userSnap.data() : {};
        const p = pubSnap.exists() ? pubSnap.data() : {};
        _leaderboardProfileCache = {
            uid: user.uid,
            username: u.username || '',
            avatarGradient: p.avatarGradient || '',
            fandom: u.fandom || null,
            fandomChangedAt: u.fandomChangedAt || null,
            hideFromLeaderboards: !!u.hideFromLeaderboards
        };
        return _leaderboardProfileCache;
    } catch (e) {
        console.warn('Lecture du profil de classement échouée :', e);
        return null;
    }
};
function _invalidateLeaderboardProfileCache() { _leaderboardProfileCache = null; }

// BUG corrigé (demande du 12/12/2026, "fais en sorte qu'on puisse rechanger de fandom...
// ce n'est pas un choix définitif") : la limite "une fois par semaine" d'origine est
// retirée — changer de fandom est maintenant toujours possible. `fandomChangedAt` reste
// écrit ci-dessous (simple horodatage informatif, plus aucune logique n'en dépend) pour
// ne pas perdre cette donnée si un usage futur en a besoin.
window.setMyFandom = async function (fandom) {
    const user = auth.currentUser;
    if (!user) return { success: false, code: 'not-authenticated' };
    try {
        await setDoc(doc(db, 'users', user.uid), { fandom, fandomChangedAt: serverTimestamp() }, { merge: true });
        _invalidateLeaderboardProfileCache();
        return { success: true };
    } catch (e) {
        console.warn('Changement de fandom échoué :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Écrit le score d'UN jeu (appelé une fois par jeu terminé, voir games.js
// recordResult()) dans dailyScores ET weeklyScores en une fois. N'écrit RIEN si le
// compte a activé "Hide me from leaderboards" (demande explicite) — ni si le visiteur
// n'est pas connecté (le visiteur invité ne doit jamais apparaître, voir games.js, qui
// n'appelle d'ailleurs cette fonction que si window.firebaseCurrentUser existe).
window.writeGameScore = async function (gameId, pts, dayKey) {
    const user = auth.currentUser;
    if (!user) return { success: false, code: 'not-authenticated' };
    const profile = await window.fetchMyLeaderboardProfile();
    if (!profile || profile.hideFromLeaderboards) return { success: false, code: 'hidden' };
    const [y, m, d] = dayKey.split('-').map(Number);
    const dateObj = new Date(y, m - 1, d);
    const weekKey = isoWeekKey(dateObj);
    const dayField = 'd' + (localWeekdayIndex(dateObj) + 1);
    const clamped = Math.max(0, Math.min(1000, Math.round(pts)));
    const publicFields = { uid: user.uid, username: profile.username, avatarGradient: profile.avatarGradient, fandom: profile.fandom || null };
    try {
        await Promise.all([
            setDoc(doc(db, 'dailyScores', `${dayKey}_${user.uid}`), Object.assign({}, publicFields, {
                dayKey, weekKey, [gameId]: clamped, total: increment(clamped), createdAt: serverTimestamp()
            }), { merge: true }),
            setDoc(doc(db, 'weeklyScores', `${weekKey}_${user.uid}`), Object.assign({}, publicFields, {
                weekKey, [dayField]: increment(clamped), total: increment(clamped), updatedAt: serverTimestamp()
            }), { merge: true })
        ]);
        return { success: true };
    } catch (e) {
        console.warn('Écriture du score de classement échouée :', e);
        return { success: false, code: e && e.code || 'unknown' };
    }
};

// Page du classement (top N). `period` = 'day' | 'week'. `scope` = 'general' | 'fandom'
// | 'friends'. `friendUids` requis seulement pour scope='friends' (requêtes "in" par
// paquets de 30, même limite que countUnreadConversations() ailleurs dans ce fichier).
window.fetchLeaderboardPage = async function ({ period, key, scope, fandom, friendUids, limitN }) {
    const col = period === 'day' ? 'dailyScores' : 'weeklyScores';
    const keyField = period === 'day' ? 'dayKey' : 'weekKey';
    try {
        if (scope === 'friends') {
            const uids = (friendUids || []).slice(0, 30);
            if (!uids.length) return [];
            const snap = await getDocs(query(collection(db, col), where(keyField, '==', key), where('uid', 'in', uids)));
            const rows = []; snap.forEach(d => rows.push(d.data()));
            return rows.sort((a, b) => (b.total || 0) - (a.total || 0));
        }
        const clauses = [where(keyField, '==', key)];
        if (scope === 'fandom' && fandom) clauses.push(where('fandom', '==', fandom));
        const snap = await getDocs(query(collection(db, col), ...clauses, orderBy('total', 'desc'), limit(limitN || 50)));
        const rows = []; snap.forEach(d => rows.push(d.data()));
        return rows;
    } catch (e) {
        console.warn('Lecture du classement échouée :', e);
        return [];
    }
};

// Rang personnel via agrégation count() (pas de Cloud Function nécessaire) : compte les
// documents avec un total STRICTEMENT supérieur au mien, + 1.
window.fetchMyRank = async function ({ period, key, scope, fandom, myTotal }) {
    const col = period === 'day' ? 'dailyScores' : 'weeklyScores';
    const keyField = period === 'day' ? 'dayKey' : 'weekKey';
    try {
        const clauses = [where(keyField, '==', key), where('total', '>', myTotal || 0)];
        if (scope === 'fandom' && fandom) clauses.push(where('fandom', '==', fandom));
        const snap = await getCountFromServer(query(collection(db, col), ...clauses));
        return snap.data().count + 1;
    } catch (e) {
        console.warn('Calcul du rang échoué :', e);
        return null;
    }
};

// "Fandom battle" : score moyen par fandom sur la semaine — une requête average() par
// fandom (pas de GROUP BY natif Firestore), documenté comme choix assumé dans la PR.
window.fetchFandomBattleAverages = async function (weekKey, fandomList) {
    const result = {};
    await Promise.all((fandomList || []).map(async (fandom) => {
        try {
            const snap = await getAggregateFromServer(
                query(collection(db, 'weeklyScores'), where('weekKey', '==', weekKey), where('fandom', '==', fandom)),
                { avg: average('total') }
            );
            const avg = snap.data().avg;
            if (avg != null) result[fandom] = Math.round(avg);
        } catch (e) { /* fandom sans aucun joueur cette semaine, ou erreur réseau : absent du résultat */ }
    }));
    return result;
};

onAuthStateChanged(auth, (user) => {
    window.firebaseCurrentUser = user || null;
    window.dispatchEvent(new CustomEvent('firebase-ready', { detail: { user: user || null } }));
    if (user) { ensureUsernameLoginIndexed(user); ensureFeedPostsSynced(user); }
});
