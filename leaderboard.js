// ==========================================
// LEADERBOARD / "FANDOM BATTLE" (demande du 12/12/2026)
// ==========================================
// Script classique séparé (voir games.js pour le hub/les 3 jeux) — partage la coquille
// (scrim/sheet/toast), les icônes et les utilitaires de games.js via `window.DailyGames`
// (voir la fin de games.js) plutôt que de les dupliquer. N'importe JAMAIS le SDK
// Firestore directement : passe uniquement par les fonctions nommées exposées par
// firebase-init.js (window.fetchLeaderboardPage/fetchMyRank/fetchFandomBattleAverages/
// fetchMyLeaderboardProfile/setMyFandom/writeGameScore), comme pour le reste du site.
//
// Maquette de référence fournie par l'utilisatrice (classement_v2.html, version
// "Fandom battle" retenue) — design/textes repris fidèlement, code adapté (vraies
// requêtes Firestore plutôt que des joueurs fictifs en mémoire).

(function () {
'use strict';

const DG = window.DailyGames;
if (!DG) return; // games.js doit être chargé avant ce fichier (voir map.html)

// ---------- Fandoms (liste officielle = groupColors de script.js, pas une liste inventée) ----------
function fandomList() {
    try { return Object.keys(groupColors || {}); } catch (e) { return []; }
}

let _state = { lg: 'gen', per: 'week' };
let _lbMounted = false;

function esc(s) { return DG.esc(s); }
function icon(name, size) { return DG.icon(name, size); }

// ---------- Rang précédent (flèches de progression, uniquement sur SA PROPRE ligne) ----------
function prevRankKey(scope, per) { return `s2s_lb_prevrank_${scope}_${per}`; }
function getPrevRank(scope, per) { try { const v = localStorage.getItem(prevRankKey(scope, per)); return v ? Number(v) : null; } catch (e) { return null; } }
function setPrevRank(scope, per, rank) { try { localStorage.setItem(prevRankKey(scope, per), String(rank)); } catch (e) {} }

function avatarHtml(row, size) {
    size = size || 36;
    const bg = (typeof window.avatarBackgroundFor === 'function') ? window.avatarBackgroundFor(row.username, row.avatarGradient) : '#D8D3E2';
    const initial = (row.username || '?').replace(/^@/, '').charAt(0).toUpperCase();
    return `<div style="width:${size}px;height:${size}px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:${Math.round(size * 0.4)}px;background:${bg}">${esc(initial)}</div>`;
}
function moveArrowHtml(delta) {
    if (delta == null) return '<span class="dg-lb-mv eq">–</span>';
    if (delta > 0) return `<span class="dg-lb-mv up">${icon('up', 12)}${delta}</span>`;
    if (delta < 0) return `<span class="dg-lb-mv dn">${icon('dn', 12)}${-delta}</span>`;
    return '<span class="dg-lb-mv eq">–</span>';
}
function rowHtml(row, opts) {
    opts = opts || {};
    const metaParts = [row.fandom || '', row.country || ''].filter(Boolean);
    return `<div class="dg-lb-row ${opts.me ? 'me' : ''}">
        <span class="dg-lb-rk">${opts.rank != null ? opts.rank : '—'}</span>
        ${avatarHtml(row, 34)}
        <div class="dg-lb-nm"><b>${esc(row.username || '?')}</b><span>${esc(metaParts.join(' · '))}</span></div>
        ${opts.me ? moveArrowHtml(opts.moveDelta) : ''}
        <span class="dg-lb-pts">${(row.total || 0).toLocaleString('en-US')}</span>
    </div>`;
}

function periodKey() {
    const now = new Date();
    if (_state.per === 'day') {
        return (typeof DG.currentDayKey === 'function') ? DG.currentDayKey() : '';
    }
    // Même semaine ISO que firebase-init.js (isoWeekKey) — recalculée ici côté lecture
    // pour ne pas dépendre d'un module Firestore ; un éventuel écart d'une unité en fin
    // d'année serait sans conséquence (juste une semaine affichée vide le temps que des
    // scores s'accumulent).
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const day = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - day + 3);
    const firstThursday = new Date(d.getFullYear(), 0, 4);
    const diffDays = Math.round((d - firstThursday) / 86400000);
    const week = 1 + Math.round(diffDays / 7);
    return `${d.getFullYear()}-W${String(week).padStart(2, '0')}`;
}
function periodLabel() {
    const now = new Date();
    if (_state.per === 'day') {
        return `${now.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })} · ${t ? t('gamesLbResetsMidnight') : 'resets at midnight'}`;
    }
    const monday = new Date(now);
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    return `${t ? t('gamesLbWeekOf') : 'Week of'} ${monday.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })} · ${t ? t('gamesLbResetsMonday') : 'resets Monday'}`;
}
function daysLeftInWeek() {
    const now = new Date();
    const dow = (now.getDay() + 6) % 7; // 0=lundi
    return Math.max(0, 6 - dow);
}

async function openLeaderboard() {
    DG.render(`<div class="dg-empty">…</div>`);
    DG.wireBack();
    const profile = await window.fetchMyLeaderboardProfile();
    if (!window.firebaseCurrentUser) return renderSignInCard();
    if (profile && !profile.fandom) return renderFandomPicker(() => renderMain(profile));
    renderMain(profile);
}

function renderSignInCard() {
    DG.render(`
        ${DG.gamePanelHeader('gamesLeaderboard', 'Leaderboard')}
        <div class="dg-lb-signin">
            <p class="dg-p">${esc(t ? t('gamesLbSignInBody') : 'Sign in to join the leaderboard and compete with other ARMY around the world.')}</p>
            <div class="social-btn" id="dg-lb-google-btn">
                <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3c-1.6 4.7-6 8-11.3 8-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.1 8 3l6-6C34.5 5.1 29.5 3 24 3 12.4 3 3 12.4 3 24s9.4 21 21 21 21-9.4 21-21c0-1.4-.1-2.7-.4-4.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.6 16 18.9 13 24 13c3.1 0 5.8 1.1 8 3l6-6C34.5 5.1 29.5 3 24 3 16.3 3 9.7 7.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 45c5.4 0 10.3-2.1 14-5.4l-6.5-5.5c-2 1.4-4.6 2.2-7.5 2.2-5.3 0-9.7-3.4-11.3-8.1l-6.6 5.1C9.6 40.5 16.2 45 24 45z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.2 4.3-4 5.7l6.5 5.5C41.3 36.6 45 31 45 24c0-1.4-.1-2.7-.4-3.5z"/></svg>
                <span>${esc(t ? t('gateGoogleBtn') : 'Continue with Google')}</span>
            </div>
        </div>
    `);
    DG.wireBack();
    const btn = document.getElementById('dg-lb-google-btn');
    if (btn) btn.addEventListener('click', async () => {
        try { await window.firebaseSignInGoogle(); window.location.reload(); } catch (e) { /* popup fermée ou refusée : on reste sur cet écran */ }
    });
}

function renderFandomPicker(onDone) {
    const fandoms = fandomList();
    DG.render(`
        ${DG.gamePanelHeader('gamesLbWhichFandom', 'Which fandom do you play for?')}
        <div class="dg-lb-fandoms">${fandoms.map(f => `<button type="button" class="dg-lb-fandom-opt" data-f="${esc(f)}">${esc(f)}</button>`).join('')}</div>
    `);
    DG.wireBack();
    document.querySelectorAll('.dg-lb-fandom-opt').forEach(b => b.addEventListener('click', async () => {
        b.disabled = true;
        const res = await window.setMyFandom(b.dataset.f);
        if (res && res.success) onDone();
        else { DG.dgToast(t ? t('gamesLbFandomChangeFailed') : "Couldn't update your fandom — try again."); b.disabled = false; }
    }));
}

async function renderMain(profile) {
    const scope = _state.lg === 'gen' ? 'general' : (_state.lg === 'fr' ? 'friends' : 'fandom');
    const key = periodKey();
    let friendUids = [];
    if (scope === 'friends' && typeof window.listMyFriends === 'function') {
        friendUids = (await window.listMyFriends()).map(f => f.uid);
    }
    const [rows, fandomAverages] = await Promise.all([
        window.fetchLeaderboardPage({ period: _state.per, key, scope, fandom: profile.fandom, friendUids, limitN: 50 }),
        _state.per === 'week' ? window.fetchFandomBattleAverages(key, fandomList()) : Promise.resolve(null)
    ]);

    const results = DG.todayResults();
    const myLocalTotal = DG.totalScoreOf(results); // approx du jour en cours tant que Firestore n'a pas encore ce jour dans son agrégat hebdo (délai réseau)
    const myRowFromServer = rows.find(r => r.uid === profile.uid);
    const myTotal = myRowFromServer ? myRowFromServer.total : myLocalTotal;
    const myRank = await window.fetchMyRank({ period: _state.per, key, scope, fandom: profile.fandom, myTotal });

    const prevRank = getPrevRank(scope, _state.per);
    const moveDelta = (prevRank != null && myRank != null) ? (prevRank - myRank) : null;
    if (myRank != null) setPrevRank(scope, _state.per, myRank);

    const meRow = Object.assign({}, myRowFromServer || { uid: profile.uid, username: profile.username, avatarGradient: profile.avatarGradient, fandom: profile.fandom, total: myTotal });

    const tabs = [['gen', t ? t('gamesLbGeneral') : 'General', 'globe'], ['fandom', profile.fandom || '—', 'heart'], ['fr', t ? t('gamesLbFriends') : 'Friends', 'users']];
    const tabsHtml = `<div class="dg-lb-tabs">${tabs.map(([k, l, ic]) => `<button type="button" class="dg-lb-tab ${_state.lg === k ? 'on' : ''}" data-lg="${k}">${icon(ic, 14)}${esc(l)}</button>`).join('')}</div>`;
    // BUG corrigé (demande du 12/12/2026, "fais en sorte qu'on puisse rechanger de fandom...
    // ce n'est pas un choix définitif") : renderFandomPicker() n'était appelée que la toute
    // première fois (profile.fandom encore vide) — aucune façon d'y revenir ensuite. Ce lien
    // rouvre le même écran à tout moment ; voir aussi setMyFandom() (firebase-init.js), dont
    // la limite "une fois par semaine" a été retirée pour la même demande.
    const changeFandomHtml = `<button type="button" class="dg-lb-changefandom" id="dg-lb-change-fandom">${esc(t ? t('gamesLbChangeFandom') : 'Change fandom')}</button>`;
    const segHtml = `<div class="dg-lb-seg"><button type="button" class="${_state.per === 'day' ? 'on' : ''}" data-per="day">${esc(t ? t('gamesLbToday') : 'Today')}</button><button type="button" class="${_state.per === 'week' ? 'on' : ''}" data-per="week">${esc(t ? t('gamesLbThisWeek') : 'This week')}</button></div>`;

    let battleHtml = '';
    if (_state.per === 'week' && fandomAverages) {
        const entries = Object.keys(fandomAverages).map(f => ({ f, v: fandomAverages[f] })).sort((a, b) => b.v - a.v);
        const max = entries.length ? entries[0].v : 1;
        battleHtml = `<div class="dg-lb-battle">
            <div class="h"><b>${esc(t ? t('gamesLbFandomBattle') : 'Fandom battle')}</b><span>${icon('clock', 12)} ${daysLeftInWeek()} ${esc(t ? t('gamesLbDaysLeft') : 'days left')}</span></div>
            ${entries.map(({ f, v }) => `<div class="dg-lb-bar ${f === profile.fandom ? 'mine' : ''}"><div class="l"><b>${esc(f)}</b><span>${v.toLocaleString('en-US')}</span></div><div class="tr"><i style="width:${Math.max(4, (v / max) * 100)}%"></i></div></div>`).join('')}
        </div>`;
    }

    DG.render(`
        ${DG.gamePanelHeader('gamesLeaderboard', 'Leaderboard', periodLabel())}
        ${battleHtml}
        ${tabsHtml}
        ${changeFandomHtml}
        ${segHtml}
        <div class="dg-lb-list">${rows.filter(r => r.uid !== profile.uid).map(r => rowHtml(r, {})).join('') || `<div class="dg-empty">${esc(t ? t('gamesLbEmpty') : 'No scores yet for this view — be the first!')}</div>`}</div>
        <div class="dg-lb-sticky">${rowHtml(meRow, { me: true, rank: myRank, moveDelta })}</div>
    `);
    DG.wireBack();
    document.querySelectorAll('[data-lg]').forEach(b => b.addEventListener('click', () => { _state.lg = b.dataset.lg; renderMain(profile); }));
    document.querySelectorAll('[data-per]').forEach(b => b.addEventListener('click', () => { _state.per = b.dataset.per; renderMain(profile); }));
    const changeFandomBtn = document.getElementById('dg-lb-change-fandom');
    if (changeFandomBtn) changeFandomBtn.addEventListener('click', () => renderFandomPicker(() => renderMain(profile)));
}
DG.openLeaderboard = openLeaderboard;

})();
