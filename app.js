import { makeApi } from './api.js?v=22';

const api = await makeApi();
function seenStart() { try { return localStorage.getItem('ig.seenStart') === '1'; } catch { return false; } }
function markSeen() { try { localStorage.setItem('ig.seenStart', '1'); } catch {} }
const S = {
  data: { profiles: [], categories: [], rounds: [], duels: [], predictions: [] },
  user: null, me: null, admin: false, loading: true,
  route: (location.hash.slice(2) || (seenStart() ? 'auto' : 'start')), modal: null, draft: null, catFilter: 'all', dirty: false,
};
const app = document.getElementById('app');

/* ---------- helpers ---------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const P = (id) => S.data.profiles.find((p) => p.id === id);
const C = (id) => S.data.categories.find((c) => c.id === id);
const R = (id) => S.data.rounds.find((r) => r.id === id);
const D = (id) => S.data.duels.find((d) => d.id === id);
const nm = (p) => (p ? p.nickname || p.full_name : 'TBA');
// Bez maila: login z nazwy -> techniczny adres (nigdy nie dostaje poczty, potwierdzanie maili jest wyłączone).
const LOGIN_DOMAIN = 'gracz.igrzyska.example.com';
const slug = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/Ł/g, 'L').toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '');
const toEmail = (id) => { id = id.trim(); if (id.includes('@')) return id.toLowerCase(); const s = slug(id); if (!s) throw new Error('Wpisz nazwę albo e-mail.'); return `${s}@${LOGIN_DOMAIN}`; };
const loginName = (email = '') => (email.endsWith('@' + LOGIN_DOMAIN) ? email.split('@')[0] : email);
const sub = (p) => (p?.nickname ? p.full_name : '');
// Typy zamykają się 2 dni przed końcem wyzwania. Koniec: ręcznie w walce (ends_at) albo odczytany z zasad kategorii (najpóźniejsza data dd.mm).
const TIP_CUTOFF_DAYS = 2;
function parseEndDate(text) {
  const now = new Date(); let best = null;
  for (const m of String(text || '').matchAll(/(?<![\d.])(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?(?![\d])/g)) {
    const dd = +m[1], mm = +m[2]; if (dd < 1 || dd > 31 || mm < 1 || mm > 12) continue;
    let y = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : now.getFullYear();
    if (!m[3] && mm < now.getMonth() + 1 - 6) y++;
    const t = new Date(y, mm - 1, dd, 23, 59); if (!best || t > best) best = t;
  }
  return best;
}
const catEnd = (cid) => { const c = S.data.categories.find((x) => x.id === cid); return c ? parseEndDate(`${c.name}\n${c.description || ''}`) : null; };
const duelEnd = (d) => (d?.ends_at ? new Date(d.ends_at) : null);
const tipDeadline = (d) => { const e = duelEnd(d); return e ? new Date(e.getTime() - TIP_CUTOFF_DAYS * 864e5) : null; };
const canTipOn = (d) => d && d.status !== 'done' && !d.tips_locked && d.p1 && d.p2 && !(tipDeadline(d) && Date.now() >= tipDeadline(d));
const fmtDay = (iso) => (iso ? new Date(iso).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'numeric' }) : '');
const fmtTime = (iso) => { if (!iso) return ''; const t = new Date(iso); return t.toLocaleString('pl-PL', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const toLocalInput = (iso) => { if (!iso) return ''; const t = new Date(iso); const z = (n) => String(n).padStart(2, '0'); return `${t.getFullYear()}-${z(t.getMonth() + 1)}-${z(t.getDate())}T${z(t.getHours())}:${z(t.getMinutes())}`; };
const firstTab = () => (showR1() ? 'runda1' : 'drabinka');
// Monety: każdy zaczyna z 1000. Trafiony typ = +stawka (wypłata x2), chybiony = -stawka, nierozstrzygnięty = stawka „w grze”.
const START_COINS = 1000;
function coinsOf(uid, excludeDuel) {
  let free = START_COINS, inPlay = 0, won = 0, lost = 0;
  for (const pr of S.data.predictions) {
    if (pr.user_id !== uid || pr.duel_id === excludeDuel) continue;
    const d = D(pr.duel_id), st = pr.stake || 0;
    if (d?.status === 'done' && d.winner) { if (d.winner === pr.pick) { free += st; won++; } else { free -= st; lost++; } }
    else { free -= st; inPlay += st; }
  }
  return { free, inPlay, total: free + inPlay, won, lost };
}
const coinFmt = (n) => `${Number(n).toLocaleString('pl-PL')} 💰`;
function tipRanking() {
  const ids = [...new Set(S.data.predictions.map((p) => p.user_id))];
  return ids.map((id) => ({ p: P(id), ...coinsOf(id) })).filter((r) => r.p).sort((a, b) => b.total - a.total || b.won - a.won);
}
// kto na kogo postawił
const backers = (d, pid) => predsOf(d.id).filter((p) => p.pick === pid).sort((a, b) => (b.stake || 0) - (a.stake || 0));
function backerStack(d, pid) {
  const bs = backers(d, pid);
  if (!bs.length) return '<span class="bk-none">—</span>';
  return `<span class="bk-stack" title="${esc(bs.map((b) => `${nm(P(b.user_id))}: ${b.stake || 0}`).join(', '))}">${bs.slice(0, 5).map((b) => av(P(b.user_id), 'xxs')).join('')}${bs.length > 5 ? `<span class="bk-more">+${bs.length - 5}</span>` : ''}</span><span class="bk-sum">${coinFmt(bs.reduce((x, b) => x + (b.stake || 0), 0))}</span>`;
}
const backerRow = (d) => (!predsOf(d.id).length ? '' : `<div class="bk-row"><div>${backerStack(d, d.p1)}</div><div>${backerStack(d, d.p2)}</div></div>`);
function backersBlock(d) {
  const col = (pid) => { const bs = backers(d, pid); return `<div class="bk-col"><div class="bk-head">${av(P(pid), 'xs')}<b>${esc(nm(P(pid)))}</b><span class="muted small">${plural(bs.length, 'osoba', 'osoby', 'osób')}</span></div>
    ${bs.length ? `<ul>${bs.map((b) => `<li class="${b.user_id === S.user?.id ? 'me' : ''}">${av(P(b.user_id), 'xxs')}<span>${esc(nm(P(b.user_id)))}</span><b>${coinFmt(b.stake || 0)}</b></li>`).join('')}</ul>` : '<p class="muted small">nikt jeszcze</p>'}</div>`; };
  return `<div class="bk-cols">${col(d.p1)}${col(d.p2)}</div>`;
}
// przyciski typowania ze stawką
function tipControls(d) {
  if (!S.user) return `${backerRow(d)}<button class="btn ghost full" data-act="login">Zaloguj się, żeby typować</button>`;
  const mine = predsOf(d.id).find((p) => p.user_id === S.user.id);
  const max = coinsOf(S.user.id, d.id).free;
  if (max < 1 && !mine) return '<p class="muted small">Nie masz wolnych monet — poczekaj na rozstrzygnięcie innych walk.</p>';
  const val = mine?.stake || Math.min(100, max);
  const btn = (pid) => `<button class="btn ${mine?.pick === pid ? 'btn-gold' : 'ghost'} tip-pick" data-act="tip" data-id="${d.id}" data-pick="${pid}">${av(P(pid), 'xs')}<span>${esc(nm(P(pid)))}</span></button>`;
  return `<div class="tip-ctl">
    <div class="stake-row"><label class="stake-in"><input type="number" name="stake" min="1" max="${max}" step="1" value="${val}" inputmode="numeric" aria-label="Stawka"><span>💰</span></label>
      <span class="chips">${[50, 100, 250].filter((v) => v <= max).map((v) => `<button type="button" class="chip" data-act="stake-set" data-v="${v}">${v}</button>`).join('')}<button type="button" class="chip" data-act="stake-set" data-v="${max}">Wszystko</button></span></div>
    <div class="tip-btns">${btn(d.p1)}${btn(d.p2)}</div>
    ${backerRow(d)}
    <span class="muted small">${mine ? `✓ ${coinFmt(mine.stake)} na ${esc(nm(P(mine.pick)))} → trafisz: +${coinFmt(mine.stake)}` : `Masz ${coinFmt(max)} do postawienia`}</span>
  </div>`;
}
const hue = (id = '') => [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
const initials = (p) => (p ? (p.nickname || p.full_name).split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() : '?');
const av = (p, cls = '') => `<span class="av ${cls}" style="--h:${p ? hue(p.id) : 0}">${p ? esc(initials(p)) : '?'}</span>`;
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const rounds = () => [...S.data.rounds].sort((a, b) => (!!a.bracket - !!b.bracket) || a.ord - b.ord || a.created_at.localeCompare(b.created_at));
const duelsOf = (rid) => S.data.duels.filter((d) => d.round_id === rid).sort((a, b) => a.ord - b.ord);
const players = () => S.data.profiles.filter((p) => p.is_player);
const isBye = (d) => !!d.p1 !== !!d.p2;
const loserOf = (d) => (d.status === 'done' && d.winner && d.p1 && d.p2 ? (d.winner === d.p1 ? d.p2 : d.p1) : null);
const usedCatIds = () => new Set(S.data.duels.map((d) => d.category_id).filter(Boolean));
const plural = (n, one, few, many) => `${n} ${n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many}`;
const predsOf = (did) => S.data.predictions.filter((p) => p.duel_id === did);

function record(pid) {
  let w = 0, l = 0;
  S.data.duels.forEach((d) => { if (d.status !== 'done' || isBye(d)) return; if (d.winner === pid) w++; else if (d.p1 === pid || d.p2 === pid) l++; });
  return { w, l };
}
function champion() {
  const rs = rounds(); if (!rs.length) return null;
  const ds = duelsOf(rs[rs.length - 1].id);
  return ds.length === 1 && ds[0].status === 'done' && !isBye(ds[0]) ? ds[0].winner : null;
}
function status(pid) {
  if (champion() === pid) return 'champ';
  const rs = rounds();
  for (let i = rs.length - 1; i >= 0; i--) {
    const d = duelsOf(rs[i].id).find((x) => x.p1 === pid || x.p2 === pid);
    if (d) return loserOf(d) === pid ? (i === 0 && !rs[0].bracket && bracketHasSpace() ? 'baraz' : 'out') : 'in';
  }
  return 'in';
}
// czy w 1. rundzie drabinki są jeszcze wolne miejsca (przegrani z 1. rundy mogą wrócić)
function bracketHasSpace() {
  const f = rounds().find((r) => r.bracket); if (!f) return true;
  return duelsOf(f.id).some((d) => !d.p1 || !d.p2);
}
const isPow2 = (n) => n >= 1 && (n & (n - 1)) === 0;
const bracketName = (duels) => (duels === 1 ? 'Finał' : duels === 2 ? 'Półfinały' : duels === 4 ? 'Ćwierćfinały' : duels === 8 ? '1/8 finału' : `Runda ${S.data.rounds.length + 1}`);
const bracketRounds = () => rounds().filter((r) => r.bracket);
// następna runda drabinki: gdy ostatnia runda drabinki jest skończona i ma ≥2 walki
function nextBracket() {
  const br = bracketRounds(); const last = br[br.length - 1]; if (!last) return null;
  const ds = duelsOf(last.id); if (ds.length < 2 || ds.some((d) => d.status !== 'done' || !d.winner)) return null;
  if (rounds().some((r) => rounds().indexOf(r) > rounds().indexOf(last) && r.bracket)) return null;
  const w = ds.map((d) => d.winner); const pairs = [];
  for (let i = 0; i < w.length; i += 2) pairs.push([w[i], w[i + 1] || null, null]);
  return { from: last, pairs, name: bracketName(pairs.length) };
}

function nextDuel() {
  const all = rounds().flatMap((r) => duelsOf(r.id));
  return all.find((d) => d.status === 'live') || all.find((d) => d.status === 'pending' && d.p1 && d.p2) || null;
}

/* ---------- data ---------- */
// walka „Oczekuje” z datą startu w przeszłości = „Trwa” (admin zapisuje to w bazie)
function autoStart() {
  let ch = false;
  for (const d of S.data.duels) if (d.status === 'pending' && d.starts_at && Date.now() >= new Date(d.starts_at).getTime()) { d.status = 'live'; d._autoLive = true; ch = true; }
  return ch;
}
function playerView() { try { return localStorage.getItem('ig.playerView') === '1'; } catch { return false; } }
async function refresh() {
  try {
    S.data = await api.load();
    autoStart();
    S.user = await api.session();
    S.realAdmin = S.user ? await api.isAdmin() : false;
    S.admin = S.realAdmin && !playerView();
    S.me = S.user ? P(S.user.id) || null : null;
    if (S.realAdmin) for (const d of S.data.duels.filter((x) => x._autoLive)) { delete d._autoLive; api.update('duels', { id: d.id }, { status: 'live' }).catch((e) => console.warn(e)); }
    if (S.realAdmin && !S.endsFilled) {
      S.endsFilled = true;
      const todo = S.data.duels.filter((d) => d.category_id && !d.ends_at && d.status !== 'done' && catEnd(d.category_id));
      for (const d of todo) { try { await api.update('duels', { id: d.id }, { ends_at: catEnd(d.category_id).toISOString() }); } catch (e) { console.warn(e); } }
      if (todo.length) S.data = await api.load();
    }
    if (S.user && !S.me && S.user.meta?.ig_full_name && !S.creatingProfile && !S.profileFailed) {
      S.creatingProfile = true;
      try {
        await api.insert('profiles', { id: S.user.id, full_name: S.user.meta.ig_full_name, nickname: S.user.meta.ig_nickname || null });
        try { const took = await api.claimPlaceholder(); if (took) setTimeout(() => toast(`Witaj! Przejmujesz miejsce „${took}” — jesteś zawodnikiem.`), 600); } catch (e) { console.warn(e); }
        S.data = await api.load(); S.me = P(S.user.id);
      } catch (e) { console.warn(e); S.profileFailed = true; } finally { S.creatingProfile = false; }
    }
  } catch (e) { toast('Nie udało się wczytać danych: ' + e.message, 'err'); }
  S.loading = false;
  // okienko „Jak mamy cię wyświetlać?” tylko gdy profilu naprawdę brak (nie w trakcie jego zapisu po rejestracji)
  if (S.user && !S.me && !S.modal && !S.creatingProfile && (!S.user.meta?.ig_full_name || S.profileFailed)) S.modal = { type: 'profile-setup' };
  if (S.me && S.modal?.type === 'profile-setup') S.modal = null;
  safeRender();
}
function safeRender() {
  const a = document.activeElement;
  if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && a.closest('#app')) { S.dirty = true; return; }
  render();
}
async function act(fn, okMsg) {
  try { await fn(); if (okMsg) toast(okMsg); await refresh(); } catch (e) { toast(e.message || String(e), 'err'); }
}

/* ---------- toast ---------- */
let toastT;
function toast(msg, kind = 'ok') {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  el.className = 'toast show ' + kind; el.textContent = msg;
  clearTimeout(toastT); toastT = setTimeout(() => (el.className = 'toast ' + kind), 2800);
}

/* ---------- views ---------- */
const NAV = [['arena', 'Arena'], ['drabinka', 'Drabinka'], ['zawodnicy', 'Zawodnicy'], ['typy', 'Typy'], ['kategorie', 'Kategorie']];

function header() {
  // 1. runda ↔ drabinka zamieniają się miejscami; kategorie tylko dla adminów
  const nav = [showR1() ? ['runda1', '1. runda'] : ['drabinka', 'Drabinka'], ['typy', 'Typy'], ['pojedynki', 'Pojedynki'], ['zawodnicy', 'Zawodnicy'], ...(S.admin ? [['kategorie', 'Kategorie'], ['admin', 'Panel']] : [])];
  return `<header class="top">
    <a class="brand" href="#/start" title="Strona startowa"><span class="brand-mark">◆</span><span class="brand-word">IGRZYSKA</span></a>
    <nav class="nav">${nav.map(([k, l]) => `<a href="#/${k}" class="${S.route === k ? 'on' : ''}">${l}${k === 'admin' ? ' <i class="dot-admin"></i>' : ''}</a>`).join('')}</nav>
    <div class="who">${S.user
      ? `${S.realAdmin ? `<button class="view-toggle ${S.admin ? 'adm' : ''}" data-act="view-toggle" title="Przełącz widok">${S.admin ? '🛠 Admin' : '👀 Gracz'}</button>` : ''}<a class="chip-me" href="#/profil">${av(S.me, 'sm')}<span>${esc(nm(S.me))}</span></a>`
      : `<button class="btn btn-gold sm" data-act="login">Zaloguj się</button>`}</div>
  </header>${api.mode === 'demo' ? `<div class="demo-bar">Tryb demo — dane zapisują się tylko w tej przeglądarce.</div>` : ''}`;
}

function duelMini(d, labels = []) {
  const a = P(d.p1), b = P(d.p2), c = C(d.category_id);
  const row = (p, pid, score, lab) => {
    const win = d.status === 'done' && d.winner && d.winner === pid, lose = d.status === 'done' && d.winner && pid && d.winner !== pid;
    return `<div class="dm-row ${win ? 'win' : ''} ${lose ? 'lose' : ''}">${av(p, 'xs')}<span class="dm-name">${pid ? esc(nm(p)) : `<em>${isBye(d) && d.status === 'done' ? 'wolny los' : esc(lab || 'do ustalenia')}</em>`}</span>${score ? `<span class="dm-score">${esc(score)}</span>` : ''}${win ? '<span class="crown">♛</span>' : ''}</div>`;
  };
  return `<button class="duel-mini spot ${d.status}" data-act="duel" data-id="${d.id}">
    ${row(a, d.p1, d.score1, labels[0])}${row(b, d.p2, d.score2, labels[1])}
    <div class="dm-foot">${isBye(d) && d.status === 'done' ? '<span class="muted">Awans bez walki</span>' : !d.p1 && !d.p2 ? `<span class="muted">${S.admin ? 'kliknij, żeby wpisać osoby' : 'czeka na zawodników'}</span>` : c ? `<span class="cat-chip">${esc(c.emoji || '•')} ${esc(c.name)}</span>` : '<span class="muted">Kategoria: ?</span>'}
    ${d.proof_url ? '<span title="jest zdjęcie">📷</span>' : ''}${d.status === 'live' ? '<span class="live-tag">TRWA</span>' : d.status === 'pending' && d.starts_at ? `<span class="muted">start ${esc(fmtDay(d.starts_at))}</span>` : d.status !== 'done' && d.ends_at ? `<span class="muted">do ${esc(fmtDay(d.ends_at))}</span>` : d.status === 'pending' && d.when_at ? `<span class="muted">${esc(d.when_at)}</span>` : ''}</div>
  </button>`;
}

function viewStart() {
  const ps = players(), ch = champion();
  const alive = ps.filter((p) => status(p.id) !== 'out').length;
  const played = S.data.duels.filter((d) => d.status === 'done' && !isBye(d)).length;
  const unused = S.data.categories.filter((c) => !usedCatIds().has(c.id));
  const live = rounds().flatMap((r) => duelsOf(r.id)).filter((d) => d.status === 'live');
  const champ = ch ? P(ch) : null;
  const tab = firstTab();
  const steps = [
    ['Załóż konto', 'Nazwa i hasło wystarczą, mail jest opcjonalny. Bez konta też możesz wszystko oglądać.'],
    ['1. runda', `${ps.length || 12} zawodników, pojedynki 1 na 1 w kategoriach wymyślonych przez organizatorów — od ciasta po liczbę kroków.`],
    ['Drabinka', 'Zwycięzcy 1. rundy i 2 osoby, które wrócą (jak? na razie tajemnica), grają puchar: ćwierćfinały, półfinały, finał. Przegrany odpada.'],
    ['Obstawiaj', `Każdy dostaje ${START_COINS} monet. Stawiasz ile chcesz: trafisz — stawka wraca podwójnie, nie trafisz — przepada. Typy zamykają się ${TIP_CUTOFF_DAYS} dni przed końcem wyzwania.`],
    ['Dwie korony', 'Na koniec ogłaszamy Mistrza Igrzysk i Mistrza Typowania.'],
  ];
  return `
  <section class="hero">
    <div class="hero-grid"></div>
    <p class="eyebrow">Edycja ${new Date().getFullYear()} · ${ps.length || 12} zawodników · 1 korona</p>
    <h1 class="shine">Kto jest<br>najlepszy?</h1>
    <p class="lead">Turniej ekipy: pojedynki 1 na 1 w losowych kategoriach, drabinka jak w pucharze i typowanie dla wszystkich.</p>
    <div class="row-gap hero-cta"><a class="btn btn-gold" href="#/${tab}">${tab === 'runda1' ? 'Zobacz 1. rundę' : 'Zobacz drabinkę'} →</a><a class="btn ghost" href="#/typy">Typuj</a>${S.user ? '' : '<button class="btn ghost" data-act="login">Zaloguj się</button>'}</div>
    <div class="stats">
      <div class="stat spot"><b>${alive}<small>/${ps.length}</small></b><span>w grze</span></div>
      <div class="stat spot"><b>${played}</b><span>rozegranych walk</span></div>
      ${S.admin ? `<div class="stat spot"><b>${unused.length}</b><span>kategorii w puli</span></div>` : `<div class="stat spot"><b>${S.data.predictions.length}</b><span>oddanych typów</span></div>`}
    </div>
  </section>
  ${champ ? finals(champ) : ''}
  ${live.length ? `<a class="live-strip spot" href="#/${tab}"><span class="live-tag">TRWA</span><span>${plural(live.length, 'walka trwa', 'walki trwają', 'walk trwa')} teraz</span><span class="muted">zobacz →</span></a>` : ''}
  <section class="block">
    <div class="block-head"><h2>Jak to działa</h2></div>
    <div class="grid steps">${steps.map(([t, x], i) => `<div class="step spot"><span class="step-n">${i + 1}</span><b>${t}</b><p>${x}</p></div>`).join('')}</div>
  </section>
  ${S.admin && unused.length ? `<section class="marquee" aria-label="Kategorie w puli"><div class="mq-track">${[...unused, ...unused].map((c) => `<span>${esc(c.emoji || '◆')} ${esc(c.name)}</span>`).join('')}</div></section>` : ''}`;
}

// zakładka „1. runda” jest tymczasowa: znika, gdy wszystkie walki 1. rundy mają wynik
const firstRound = () => rounds().find((r) => !r.bracket);
function showR1() {
  const r1 = firstRound(); if (!r1) return true;
  const ds = duelsOf(r1.id); return !ds.length || ds.some((d) => d.status !== 'done');
}
function viewRound1() {
  const r1 = firstRound(); const ds = r1 ? duelsOf(r1.id) : [];
  const done = ds.filter((d) => d.status === 'done').length;
  return `<section class="block">
    <div class="block-head"><h2>1. runda</h2>${ds.length ? `<span class="pill">${done}/${ds.length} rozegranych</span>` : ''}</div>
    <p class="lead small">Zwycięzcy trafią losowo do drabinki. Ta zakładka zniknie, gdy wszystkie walki będą rozegrane.</p>
    ${ds.length ? `${ds.some((d) => d.status !== 'done') ? `<h3 class="sub-h">Do rozegrania</h3><div class="live-grid">${ds.filter((d) => d.status !== 'done').map(featured).join('')}</div>` : ''}
      ${ds.some((d) => d.status === 'done') ? `<h3 class="sub-h">Zakończone</h3><div class="grid hist">${ds.filter((d) => d.status === 'done').map(histCard).join('')}</div>` : ''}`
    : `<div class="empty spot"><h3>Pary 1. rundy jeszcze nie są wpisane</h3><p class="muted">${S.admin ? 'Wpisz je w Panelu: „Ułóż pary ręcznie”.' : 'Pojawią się tu, gdy admini je wpiszą.'}</p>${S.admin ? '<a class="btn btn-gold" href="#/admin">Przejdź do Panelu</a>' : ''}</div>`}
  </section>`;
}

function viewBracketPage() {
  const br = bracketRounds(), r1 = rounds().find((r) => !r.bracket);
  const r1done = r1 && duelsOf(r1.id).length && duelsOf(r1.id).every((d) => d.status === 'done');
  return `${S.admin ? `<div class="admin-strip spot"><span class="dot-admin"></span><span class="muted small">Admin: kliknij dowolną walkę w drabince, żeby wpisać lub zmienić osoby, kategorię i wynik. Zwycięzca sam przechodzi dalej.</span>
      <span class="row-gap">${!br.length ? '<button class="btn btn-gold sm" data-act="bracket-create">Rozrysuj drabinkę (8 osób)</button>' : ''}${r1done ? '<button class="btn ghost sm" data-act="bracket-fill">🎲 Wpisz zwycięzców 1. rundy losowo</button>' : ''}<a class="btn ghost sm" href="#/admin">Rundy dodatkowe / baraże</a></span></div>` : ''}
  ${bracketView()}
  ${elimView()}`;
}

function elimView() {
  const el = rounds().filter((r) => !r.bracket); if (!el.length) return '';
  return `<section class="block">
    <div class="block-head"><h2>Eliminacje</h2><span class="muted small">1. runda i ewentualne rundy dodatkowe</span></div>
    <div class="rounds" id="rounds">${el.map((r) => {
      const ds = duelsOf(r.id), done = ds.filter((d) => d.status === 'done').length;
      return `<div class="round"><div class="round-head"><h3>${esc(r.name)}</h3><span class="pill">${done}/${ds.length}</span></div>${ds.map(duelMini).join('')}</div>`;
    }).join('')}</div>
  </section>`;
}

function bracketView() {
  const br = bracketRounds();
  const first = br.length ? duelsOf(br[0].id).length : 4;
  const cols = []; let n = first, k = 0;
  while (n >= 1) { cols.push({ r: br[k], n }); n = n / 2; k++; if (!isPow2(first)) break; }
  const ghost = (txt1, txt2) => `<div class="duel-mini ghost-card"><div class="dm-row"><span class="av xs ghost-av">?</span><span class="dm-name muted">${txt1}</span></div><div class="dm-row"><span class="av xs ghost-av">?</span><span class="dm-name muted">${txt2}</span></div></div>`;
  const ch = champion() && br.length && duelsOf(br[br.length - 1].id).length === 1 ? P(champion()) : null;
  return `<section class="block">
    <div class="block-head"><h2>Drabinka</h2><span class="muted small">${br.length ? 'puchar — przegrany odpada' : 'ósemka ustali się po 1. rundzie'}</span></div>
    <div class="bracket" id="bracket">${cols.map((c, ci) => {
      const ds = c.r ? duelsOf(c.r.id) : [];
      const labs = (j) => (ci === 0 ? ['Miejsce w ósemce', 'Miejsce w ósemce'] : [`Zwycięzca walki ${2 * j + 1}`, `Zwycięzca walki ${2 * j + 2}`]);
      const slots = Array.from({ length: Math.max(c.n, ds.length) }, (_, j) => ds[j]
        ? duelMini(ds[j], labs(j))
        : ci === 0 ? ghost('Miejsce w ósemce', 'Miejsce w ósemce') : ghost(`Zwycięzca walki ${2 * j + 1}`, `Zwycięzca walki ${2 * j + 2}`));
      return `<div class="br-col"><div class="round-head"><h3>${esc(c.r?.name || bracketName(c.n))}</h3>${c.r ? `<span class="pill">${ds.filter((d) => d.status === 'done').length}/${ds.length}</span>` : '<span class="pill">wkrótce</span>'}</div><div class="br-cards">${slots.map((h) => `<div class="br-slot">${h}</div>`).join('')}</div></div>`;
    }).join('')}
    <div class="br-col trophy-col"><div class="round-head"><h3>Mistrz</h3></div><div class="br-cards"><div class="br-slot"><div class="trophy spot ${ch ? 'won' : ''}">${ch ? `${av(ch, 'md')}<b>${esc(nm(ch))}</b>` : '<span class="trophy-ico">🏆</span><span class="muted small">kto zgarnie koronę?</span>'}</div></div></div></div>
    </div>
  </section>`;
}

function finals(champ) {
  const top = tipRanking()[0];
  return `<section class="finals">
    <div class="champ spot"><div class="champ-glow"></div><span class="eyebrow">Mistrz Igrzysk</span>${av(champ, 'xl')}<h2>${esc(nm(champ))}</h2><p class="muted">Najlepszy z najlepszych · ${plural(record(champ.id).w, 'wygrana', 'wygrane', 'wygranych')}</p></div>
    ${top ? `<div class="champ spot alt"><div class="champ-glow"></div><span class="eyebrow">Mistrz Typowania</span>${av(top.p, 'xl')}<h2>${esc(nm(top.p))}</h2><p class="muted">${coinFmt(top.total)} · ${top.won} z ${top.won + top.lost} trafionych</p></div>` : ''}
  </section>`;
}

function featured(d) {
  const a = P(d.p1), b = P(d.p2), c = C(d.category_id), r = R(d.round_id);
  return `<section class="featured spot ${d.status}" data-act="duel" data-id="${d.id}" role="button" tabindex="0">
    <div class="ft-top"><span class="eyebrow">${d.status === 'live' ? '<span class="live-tag">TRWA</span>' : 'Czeka'} · ${esc(r?.name || '')}</span><span class="muted small">${d.status === 'pending' && d.starts_at ? 'start ' + esc(fmtDay(d.starts_at)) : d.ends_at ? 'koniec ' + esc(fmtDay(d.ends_at)) : esc(d.when_at || '')}</span></div>
    <div class="vs">
      <div class="vs-side">${av(a, 'lg')}<b>${esc(nm(a))}</b><small>${esc(sub(a))}</small></div>
      <div class="vs-mid"><span>VS</span></div>
      <div class="vs-side">${av(b, 'lg')}<b>${esc(nm(b))}</b><small>${esc(sub(b))}</small></div>
    </div>
    <div class="ft-cat">${c ? `<span class="cat-big">${esc(c.emoji || '◆')}</span><span><b>${esc(c.name)}</b>${c.description ? `<small>${esc(c.description)}</small>` : ''}</span>` : '<span class="muted">Kategoria zostanie wylosowana</span>'}</div>
  </section>`;
}

function histCard(d) {
  const a = P(d.p1), b = P(d.p2), c = C(d.category_id), r = R(d.round_id);
  const side = (p, pid, sc) => `<div class="hc-side ${d.winner === pid ? 'win' : 'lose'}">${av(p, 'md')}<b>${esc(nm(p))}</b>${sc ? `<span class="score">${esc(sc)}</span>` : ''}${d.winner === pid ? '<span class="crown">♛</span>' : ''}</div>`;
  return `<button class="hcard spot" data-act="duel" data-id="${d.id}">
    <div class="hc-top"><span class="eyebrow">${esc(r?.name || '')}</span><span class="muted small">${esc(fmtTime(d.starts_at || d.updated_at))}</span></div>
    <div class="hc-vs">${side(a, d.p1, d.score1)}<span class="hc-mid">vs</span>${side(b, d.p2, d.score2)}</div>
    <div class="hc-foot">${c ? `<span class="cat-chip">${esc(c.emoji || '•')} ${esc(c.name)}</span>` : '<span class="muted">bez kategorii</span>'}${d.proof_url ? `<img class="hc-thumb" src="${esc(d.proof_url)}" alt="zdjęcie wyniku" loading="lazy">` : ''}</div>
  </button>`;
}
function viewHistory() {
  const ds = S.data.duels.filter((d) => d.status === 'done' && d.p1 && d.p2).sort((x, y) => (y.updated_at || '').localeCompare(x.updated_at || ''));
  return `<section class="block">
    <div class="block-head"><h2>Pojedynki <span class="muted">${ds.length}</span></h2></div>
    <p class="lead small">Historia rozegranych walk — od najnowszej. Kliknij, żeby zobaczyć szczegóły i zdjęcie.</p>
    ${ds.length ? `<div class="grid hist">${ds.map(histCard).join('')}</div>` : '<div class="empty spot"><p class="muted">Jeszcze żadna walka się nie skończyła.</p></div>'}
  </section>`;
}

function viewPlayers() {
  const ps = players().map((p) => ({ p, s: status(p.id), r: record(p.id) }))
    .sort((a, b) => (a.s === 'champ' ? -1 : 0) - (b.s === 'champ' ? -1 : 0) || (a.s === 'out') - (b.s === 'out') || b.r.w - a.r.w || nm(a.p).localeCompare(nm(b.p)));
  const fans = S.data.profiles.filter((p) => !p.is_player);
  const badge = { champ: '<span class="badge gold">♛ Mistrz</span>', in: '<span class="badge green">W grze</span>', baraz: '<span class="badge gold">Może wrócić</span>', out: '<span class="badge">Odpadł(a)</span>' };
  return `<section class="block">
    <div class="block-head"><h2>Zawodnicy <span class="muted">${ps.length}</span></h2></div>
    ${ps.length ? `<div class="grid players">${ps.map(({ p, s, r }) => `<div class="pcard spot ${s}">${av(p, 'md')}<div class="pc-txt"><b>${esc(nm(p))}</b>${p.placeholder ? '<small>jeszcze bez konta</small>' : sub(p) ? `<small>${esc(sub(p))}</small>` : ''}</div><div class="pc-side">${badge[s]}<span class="wl">${r.w}–${r.l}</span></div></div>`).join('')}</div>`
    : `<div class="empty spot"><h3>Brak zawodników</h3><p class="muted">Admin oznacza, kto bierze udział, w panelu.</p></div>`}
    ${S.user && S.me && !S.me.is_player ? `<p class="hint">Jesteś na liście kibiców. Zawodników dodają admini.</p>` : ''}
    ${fans.length ? `<h3 class="sub-h">Kibice</h3><div class="fans">${fans.map((p) => `<span class="fan">${av(p, 'xs')}${esc(nm(p))}</span>`).join('')}</div>` : ''}
  </section>`;
}

function viewCategories() {
  const used = usedCatIds();
  const f = S.catFilter;
  const list = S.data.categories.filter((c) => (f === 'all' ? true : f === 'free' ? !used.has(c.id) : used.has(c.id))).sort((a, b) => a.name.localeCompare(b.name, 'pl'));
  const usedIn = (cid) => S.data.duels.filter((d) => d.category_id === cid);
  return `<section class="block">
    <div class="block-head"><h2>Kategorie <span class="muted">${S.data.categories.length}</span></h2>
      ${S.admin ? `<div class="row-gap">${S.data.categories.some((c) => !usedCatIds().has(c.id)) ? `<button class="btn ghost sm danger" data-act="cat-clear">Usuń nieużyte (${S.data.categories.filter((c) => !usedCatIds().has(c.id)).length})</button>` : ''}<button class="btn ghost sm" data-act="cat-bulk">Wklej listę</button><button class="btn btn-gold sm" data-act="cat-new">+ Dodaj</button></div>` : ''}</div>
    <div class="seg">${[['all', 'Wszystkie'], ['free', 'Do wylosowania'], ['used', 'Rozegrane']].map(([k, l]) => `<button class="${f === k ? 'on' : ''}" data-act="cat-filter" data-f="${k}">${l}</button>`).join('')}</div>
    ${list.length ? `<div class="grid cats">${list.map((c) => {
      const ds = usedIn(c.id);
      return `<${S.admin ? 'button' : 'div'} class="ccard spot ${ds.length ? 'used' : ''}" ${S.admin ? `data-act="cat-edit" data-id="${c.id}"` : ''}>
        <span class="cc-emoji">${esc(c.emoji || '◆')}</span><b>${esc(c.name)}</b>${c.description ? `<p>${esc(c.description)}</p>` : ''}
        <span class="cc-foot">${ds.length ? ds.map((d) => `${esc(nm(P(d.p1)))} vs ${esc(nm(P(d.p2)))}`).join(' · ') : 'Czeka w puli'}</span>
      </${S.admin ? 'button' : 'div'}>`;
    }).join('')}</div>`
    : `<div class="empty spot"><h3>${S.data.categories.length ? 'Nic tu nie ma' : 'Kategorie są tajne… na razie'}</h3><p class="muted">${S.admin ? 'Dodaj je przyciskiem wyżej albo wklej całą listę.' : 'Zna je tylko pomysłodawca. Pojawią się tutaj.'}</p></div>`}
  </section>`;
}

function viewTips() {
  const rows = tipRanking();
  const open = rounds().flatMap((r) => duelsOf(r.id)).filter(canTipOn);
  return `<section class="block">
    <div class="block-head"><h2>Typy</h2></div>
    <p class="lead small">Każdy zaczyna z ${coinFmt(START_COINS)}. Wybierz stawkę i kliknij, kto wygra: trafisz — stawka wraca podwójnie, nie trafisz — przepada. Typy zamykają się ${TIP_CUTOFF_DAYS} dni przed końcem wyzwania (termin z zasad). Na koniec ten z największą liczbą monet zostaje Mistrzem Typowania.</p>
    ${S.user ? (() => { const c = coinsOf(S.user.id); return `<div class="wallet spot" data-act="bets" data-id="${S.user.id}" role="button" tabindex="0" title="Historia twoich typów"><div><span class="eyebrow">Twoje monety</span><b>${coinFmt(c.free)}</b></div><div><span class="eyebrow">W grze</span><b>${coinFmt(c.inPlay)}</b></div><div><span class="eyebrow">Razem</span><b>${coinFmt(c.total)}</b></div><span class="wallet-more">historia typów →</span></div>`; })() : ''}
    ${rows.length ? `<div class="typer-lead spot">${av(rows[0].p, 'md')}<div><span class="eyebrow">${champion() ? 'Mistrz Typowania' : 'Prowadzi w typowaniu'}</span><b>${esc(nm(rows[0].p))}</b></div><b class="tl-pts">${coinFmt(rows[0].total)}</b></div>` : ''}
    <h3 class="sub-h">Do obstawienia</h3>
    ${open.length ? `<div class="grid tips-list">${open.map((d) => {
      const mine = S.user && predsOf(d.id).find((p) => p.user_id === S.user.id);
      const c = C(d.category_id), dl = tipDeadline(d);
      return `<div class="tip-card spot">
        <div class="tc-top"><span class="eyebrow">${esc(R(d.round_id)?.name || '')}${c ? ' · ' + esc((c.emoji || '') + ' ' + c.name) : ''}</span><button class="link" data-act="duel" data-id="${d.id}">szczegóły</button></div>
        ${S.user ? '' : `<div class="tc-names"><b>${esc(nm(P(d.p1)))}</b><span class="muted">vs</span><b>${esc(nm(P(d.p2)))}</b></div>`}
        ${tipControls(d)}
        ${dl ? `<span class="muted small">typy do ${esc(fmtTime(dl.toISOString()))}</span>` : ''}
      </div>`;
    }).join('')}</div>` : '<div class="empty spot"><p class="muted">Teraz nie ma walk do obstawienia.</p></div>'}
    <h3 class="sub-h">Ranking typerów</h3>
    ${rows.length ? `<ol class="rank">${rows.map((r, i) => `<li class="spot ${S.user?.id === r.p.id ? 'me' : ''}" data-act="bets" data-id="${r.p.id}" role="button" tabindex="0"><span class="rk">${i + 1}</span>${av(r.p, 'sm')}<span class="rn">${esc(nm(r.p))}</span><span class="muted small">${r.won}/${r.won + r.lost} trafionych${r.inPlay ? ` · ${coinFmt(r.inPlay)} w grze` : ''}</span><b>${coinFmt(r.total)}</b></li>`).join('')}</ol>`
    : `<div class="empty spot"><p class="muted">Ranking pojawi się po pierwszych typach.</p></div>`}
  </section>`;
}

function viewProfile() {
  if (!S.user) return `<section class="block"><div class="empty spot"><h3>Nie jesteś zalogowany</h3><button class="btn btn-gold" data-act="login">Zaloguj się</button></div></section>`;
  const p = S.me || {};
  return `<section class="block narrow">
    <div class="block-head"><h2>Profil</h2></div>
    <div class="profile-card spot">${av(S.me, 'lg')}<div><b>${esc(nm(S.me))}</b><small class="muted">Logujesz się: ${S.user.email.endsWith('@' + LOGIN_DOMAIN) ? 'nazwą „' + esc(loginName(S.user.email)) + '”' : 'mailem ' + esc(S.user.email)}</small>${S.admin ? '<span class="badge gold">Admin</span>' : ''}${p.is_player ? '<span class="badge green">Zawodnik</span>' : '<span class="badge">Kibic</span>'}</div></div>
    <form class="form" data-form="profile">
      <label>Nazwa<input name="full_name" required maxlength="40" value="${esc(nm(S.me) === 'TBA' ? '' : nm(S.me))}"></label>
      <button class="btn btn-gold">Zapisz</button>
    </form>
    <form class="form" data-form="password"><label>Nowe hasło<input name="password" type="password" minlength="6" required autocomplete="new-password"></label><button class="btn ghost">Zmień hasło</button></form>
    <button class="btn ghost" data-act="bets" data-id="${S.user.id}">💰 Moje typy i monety</button>
    <button class="btn ghost danger" data-act="logout">Wyloguj się</button>
  </section>`;
}

/* ---------- admin ---------- */
function poolFor(source) {
  if (source === 'all') return players().map((p) => p.id);
  if (source === 'alive') return players().filter((p) => status(p.id) === 'in').map((p) => p.id);
  const [k, rid] = source.split(':');
  const ds = duelsOf(rid);
  return k === 'w' ? ds.filter((d) => d.status === 'done' && d.winner).map((d) => d.winner) : ds.map(loserOf).filter(Boolean);
}
function suggestName(source, n) {
  if (source.startsWith('l:')) return 'Runda dodatkowa';
  const pairs = Math.ceil(n / 2);
  if (isPow2(n) && n >= 2) return bracketName(n / 2);
  return S.data.rounds.length ? `Runda dodatkowa ${S.data.rounds.filter((r) => !r.bracket).length}` : 'Runda 1';
}
function defaultSource() {
  const rs = rounds(); const last = rs[rs.length - 1];
  return last ? 'alive' : 'all';
}
function ensureDraft() {
  if (S.draft) return S.draft;
  const source = defaultSource();
  const pool = new Set(poolFor(source));
  return (S.draft = { source, pool, name: suggestName(source, pool.size), named: false, randomCats: true, start: 'live', pairs: null, bracket: null });
}

function viewAdmin() {
  if (!S.admin) return `<section class="block"><div class="empty spot"><h3>Tylko dla adminów</h3></div></section>`;
  const dr = ensureDraft(), rs = rounds(), nb = nextBracket();
  if (!dr.custom && !dr.pairs && !dr.srcTouched) dr.source = defaultSource();
  if (!dr.custom && !dr.pairs) { dr.pool = new Set(poolFor(dr.source)); if (!dr.named) dr.name = suggestName(dr.source, dr.pool.size); }
  const isBr = dr.bracket ?? (!bracketRounds().length && isPow2(dr.pool.size) && dr.pool.size >= 2 && !dr.source.startsWith('l:'));
  const sources = [['alive', 'Wszyscy, którzy są jeszcze w grze'], ['all', 'Wszyscy zawodnicy'], ...rs.flatMap((r) => [['w:' + r.id, `Zwycięzcy: ${r.name}`], ['l:' + r.id, `Przegrani: ${r.name}`]])];
  const people = [...S.data.profiles].sort((a, b) => b.is_player - a.is_player || nm(a).localeCompare(nm(b), 'pl'));
  return `<section class="block">
    <div class="block-head"><h2>Panel admina</h2></div>
    <div class="admin-grid">
    <div class="panel spot">
      <h3>🎲 Nowa runda</h3>
      ${nb ? `<div class="next-br"><div><b>${esc(nb.name)} wg drabinki</b><span class="muted small">${nb.pairs.map((p) => `${esc(nm(P(p[0])))} vs ${esc(nm(P(p[1])))}`).join(' · ')}</span></div><button class="btn btn-gold sm" data-act="draft-bracket">Przygotuj →</button></div>` : ''}
      <p class="muted small fmt">Format: drabinka (puchar), przegrany odpada. Tu układacie 1. rundę i ewentualne rundy dodatkowe/baraże. Po 1. rundzie zwycięzcy same wpiszą się losowo do drabinki; 2 wolne miejsca uzupełniacie w zakładce Drabinka (kliknij walkę) — ręcznie albo po barażu.</p>
      <label class="lbl">Kto wchodzi do rundy<select data-act="draft-source">${sources.map(([v, l]) => `<option value="${v}" ${dr.source === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <div class="pool">${players().map((p) => `<label class="pool-item ${dr.pool.has(p.id) ? 'on' : ''} st-${status(p.id)}" title="${{ in: 'w grze', baraz: 'może wrócić', out: 'odpadł(a)', champ: 'mistrz' }[status(p.id)]}"><input type="checkbox" data-act="draft-pool" value="${p.id}" ${dr.pool.has(p.id) ? 'checked' : ''}>${av(p, 'xs')}${esc(nm(p))}</label>`).join('') || '<p class="muted">Najpierw oznacz zawodników w liście „Ludzie”.</p>'}</div>
      <p class="muted small">${plural(dr.pool.size, 'osoba', 'osoby', 'osób')} → ${plural(Math.floor(dr.pool.size / 2), 'pojedynek', 'pojedynki', 'pojedynków')}${dr.pool.size % 2 ? ' + 1 wolny los' : ''}</p>
      ${!bracketRounds().length && rs.length && !isPow2(dr.pool.size) && dr.pool.size < 8 && !dr.source.startsWith('l:') ? `<p class="small warn">Do pełnej ósemki brakuje ${8 - dr.pool.size}. Kliknij osoby oznaczone ↺ (mogą wrócić), żeby je dobrać.</p>` : ''}
      <label class="check"><input type="checkbox" data-act="draft-br" ${isBr ? 'checked' : ''}> Runda drabinki (ćwierćfinały, półfinały, finał)</label>
      <label class="lbl">Nazwa rundy<input data-act="draft-name" value="${esc(dr.name)}" maxlength="40"></label>
      <label class="check"><input type="checkbox" data-act="draft-cats" ${dr.randomCats ? 'checked' : ''}> Od razu losuj kategorie (można też później)</label>
      <label class="lbl">Start walk<select data-act="draft-start"><option value="live" ${dr.start !== 'pending' ? 'selected' : ''}>Wszystkie trwają od razu (równolegle)</option><option value="pending" ${dr.start === 'pending' ? 'selected' : ''}>Czekają — startujemy ręcznie</option></select></label>
      <div class="row-gap">${rs.length
        ? `<button class="btn btn-gold" data-act="draft-roll" ${dr.pool.size < 2 ? 'disabled' : ''}>${dr.pairs ? 'Losuj ponownie' : '🎲 Losuj pary'}</button><button class="btn ghost" data-act="draft-manual">Ułóż ręcznie</button>`
        : `<button class="btn ${dr.pairs ? 'ghost' : 'btn-gold'}" data-act="draft-manual">✍︎ Ułóż pary ręcznie</button><button class="btn ghost" data-act="draft-roll" ${dr.pool.size < 2 ? 'disabled' : ''}>🎲 Losuj</button>`}${dr.pairs ? `<button class="btn btn-gold" data-act="draft-save">Zatwierdź rundę ✓</button>` : ''}</div>
      ${!rs.length && !dr.pairs ? '<p class="muted small mt-s">Pierwsza runda jest już rozlosowana? Kliknij „Ułóż pary ręcznie” i wybierz w każdej parze, kto z kim gra. Konkurencje możecie dopisać później.</p>' : ''}
      ${dr.pairs ? (dr.rolling
        ? `<div class="pairs rolling">${dr.pairs.map((pr, i) => `<div class="pair"><span class="pn">${i + 1}</span>${av(P(pr[0]), 'xs')}<b>${esc(nm(P(pr[0])))}</b><span class="muted">vs</span>${pr[1] ? `<b>${esc(nm(P(pr[1])))}</b>${av(P(pr[1]), 'xs')}` : '<em class="muted">wolny los</em>'}</div>`).join('')}</div>`
        : `<p class="muted small mt-s">Możesz poprawić każdą parę i kategorię przed zatwierdzeniem.</p><div class="pairs">${dr.pairs.map((pr, i) => pairEditor(pr, i)).join('')}<button class="btn ghost sm" data-act="pair-add">+ Dodaj parę</button></div>`) : ''}
    </div>
    <div class="panel spot">
      <h3>Rundy</h3>
      ${rs.length ? rs.map((r) => `<div class="adm-row"><b>${esc(r.name)}</b><span class="muted">${plural(duelsOf(r.id).length, 'walka', 'walki', 'walk')}</span><span class="grow"></span><span class="row-gap"><button class="btn ghost xs" data-act="round-cats" data-id="${r.id}" title="Wylosuj kategorie walkom, które jeszcze ich nie mają">🎲 Kategorie</button><button class="btn ghost xs" data-act="round-start" data-id="${r.id}">▶ Start</button><button class="btn ghost xs" data-act="round-add" data-id="${r.id}">+ Walka</button><button class="btn ghost xs" data-act="round-rename" data-id="${r.id}">Nazwa</button><button class="btn ghost xs danger" data-act="round-del" data-id="${r.id}">Usuń</button></span></div>`).join('') : '<p class="muted">Brak rund.</p>'}
      <h3 class="mt">Ludzie <span class="muted">${S.data.profiles.length}</span></h3>
      <p class="muted small">Zaznacz, kto jest zawodnikiem. Reszta to kibice (mogą typować).</p>
      <form class="ph-form" data-form="placeholder"><input name="name" required maxlength="40" placeholder="Zawodnik bez konta, np. Arytmetyczny Antoni"><button class="btn ghost sm">+ Dodaj miejsce</button></form>
      <p class="muted small">Miejsce od razu jest zawodnikiem (można je wpisać do pary). Pierwsza osoba, która założy nowe konto, automatycznie je przejmie — razem z walkami i typami.</p>
      ${people.map((p) => `<div class="adm-row">${av(p, 'xs')}<b>${esc(nm(p))}</b>${p.placeholder ? '<span class="badge gold">czeka na konto</span>' : `<span class="muted small">${esc(sub(p))}</span>`}<span class="grow"></span><label class="switch"><input type="checkbox" data-act="toggle-player" data-id="${p.id}" ${p.is_player ? 'checked' : ''}><span></span></label><button class="btn ghost xs" data-act="person-rename" data-id="${p.id}" title="Zmień nazwę" aria-label="Zmień nazwę">✎</button><button class="btn ghost xs danger" data-act="person-del" data-id="${p.id}" title="Usuń profil">✕</button></div>`).join('')}
      ${api.mode === 'demo' ? `<h3 class="mt">Demo</h3><div class="row-gap"><button class="btn ghost sm" data-act="demo-seed">Wczytaj przykładowych ludzi i kategorie</button><button class="btn ghost sm danger" data-act="demo-reset">Wyczyść wszystko</button></div>` : ''}
    </div>
    </div>
  </section>`;
}

function pairEditor(pr, i) {
  const used = new Set(S.draft.pairs.flatMap((x, j) => (j === i ? [] : [x[0], x[1]])).filter(Boolean));
  const pOpts = (sel, empty) => `<option value="">${empty}</option>` + players().map((p) => `<option value="${p.id}" ${sel === p.id ? 'selected' : ''}>${used.has(p.id) && sel !== p.id ? '· ' : ''}${esc(nm(p))}</option>`).join('');
  const usedC = new Set([...usedCatIds(), ...S.draft.pairs.filter((x, j) => j !== i).map((x) => x[2]).filter(Boolean)]);
  const cOpts = `<option value="">— kategoria później —</option>` + S.data.categories.filter((c) => !usedC.has(c.id) || c.id === pr[2]).map((c) => `<option value="${c.id}" ${pr[2] === c.id ? 'selected' : ''}>${esc((c.emoji || '') + ' ' + c.name)}</option>`).join('');
  return `<div class="pair edit"><span class="pn">${i + 1}</span><select data-act="pair-sel" data-i="${i}" data-k="0">${pOpts(pr[0], '— wybierz —')}</select><span class="muted">vs</span><select data-act="pair-sel" data-i="${i}" data-k="1">${pOpts(pr[1], '— wolny los —')}</select><select class="pair-cat" data-act="pair-sel" data-i="${i}" data-k="2">${cOpts}</select><button class="btn ghost xs danger" data-act="pair-del" data-i="${i}" aria-label="Usuń parę">✕</button></div>`;
}

// historia typów jednej osoby: w grze + rozliczone z przepływem monet
function betsModal(uid) {
  const p = P(uid); if (!p) return '<p>Brak danych.</p>';
  const c = coinsOf(uid), mine = S.user?.id === uid;
  const list = S.data.predictions.filter((x) => x.user_id === uid).map((pr) => ({ pr, d: D(pr.duel_id) })).filter((x) => x.d);
  const done = list.filter((x) => x.d.status === 'done' && x.d.winner).sort((a, b) => (a.d.updated_at || '').localeCompare(b.d.updated_at || ''));
  const open = list.filter((x) => !(x.d.status === 'done' && x.d.winner));
  let bal = START_COINS;
  const hist = done.map(({ pr, d }) => { const st = pr.stake || 0, win = d.winner === pr.pick; bal += win ? st : -st; return { pr, d, win, delta: win ? st : -st, bal }; }).reverse();
  const title = (d) => `${esc(nm(P(d.p1)))} vs ${esc(nm(P(d.p2)))}`;
  const cat = (d) => { const k = C(d.category_id); return k ? `${esc(k.emoji || '')} ${esc(k.name)}` : esc(R(d.round_id)?.name || ''); };
  return `<h2>${mine ? 'Twoje typy' : 'Typy: ' + esc(nm(p))}</h2>
  <div class="wallet in-modal"><div><span class="eyebrow">Wolne</span><b>${coinFmt(c.free)}</b></div><div><span class="eyebrow">W grze</span><b>${coinFmt(c.inPlay)}</b></div><div><span class="eyebrow">Razem</span><b>${coinFmt(c.total)}</b></div></div>
  <p class="muted small">Start: ${coinFmt(START_COINS)} · trafione ${c.won} · chybione ${c.lost} · wynik ${c.total - START_COINS >= 0 ? '+' : '−'}${coinFmt(Math.abs(c.total - START_COINS))}</p>
  ${open.length ? `<h3 class="sub-h">W grze</h3><div class="bet-list">${open.map(({ pr, d }) => `<button class="bet-row" data-act="duel" data-id="${d.id}"><div><b>${title(d)}</b><span class="muted small">${cat(d)}</span></div><div class="bet-r"><span>${coinFmt(pr.stake || 0)} na ${esc(nm(P(pr.pick)))}</span><span class="muted small">${canTipOn(d) ? 'można jeszcze zmienić' : 'czeka na wynik'}</span></div></button>`).join('')}</div>` : ''}
  <h3 class="sub-h">Historia</h3>
  ${hist.length ? `<div class="bet-list">${hist.map(({ pr, d, win, delta, bal }) => `<button class="bet-row" data-act="duel" data-id="${d.id}"><div><b>${title(d)}</b><span class="muted small">${cat(d)} · na ${esc(nm(P(pr.pick)))}</span></div><div class="bet-r"><span class="delta ${win ? 'plus' : 'minus'}">${win ? '+' : '−'}${coinFmt(Math.abs(delta))}</span><span class="muted small">saldo ${coinFmt(bal)}</span></div></button>`).join('')}
    <div class="bet-row start"><div><b>Start</b></div><div class="bet-r"><span class="muted small">saldo ${coinFmt(START_COINS)}</span></div></div></div>`
  : '<p class="muted small">Jeszcze żaden typ nie został rozliczony.</p>'}`;
}

/* ---------- modals ---------- */
function modalHtml() {
  const m = S.modal; if (!m) return '';
  let body = '';
  if (m.type === 'login') body = loginModal(m);
  if (m.type === 'profile-setup') body = `<h2>Jeszcze jedno</h2><p class="muted">Jak mamy cię wyświetlać?</p><form class="form" data-form="profile"><label>Nazwa<input name="full_name" required maxlength="40"></label><button class="btn btn-gold">Gotowe</button></form>`;
  if (m.type === 'duel') body = duelModal(D(m.id));
  if (m.type === 'cat') body = catModal(m.id ? C(m.id) : null);
  if (m.type === 'bets') body = betsModal(m.id);
  if (m.type === 'cat-bulk') body = `<h2>Wklej listę kategorii</h2><p class="muted small">Każda kategoria zaczyna się od linii <code>NAZWA - opis</code> (nazwa wielkimi literami). Linijki pod nią to dalsze zasady. Możesz też oddzielać kategorie pustą linią.</p><form class="form" data-form="cat-bulk"><textarea name="txt" rows="12" data-act="bulk-preview" placeholder="KROKI - Liczymy kroki przez 3 dni.&#10;Wygrywa osoba z większą liczbą kroków.&#10;&#10;WIEŻA - Zbudujcie jak najwyższą wieżę."></textarea><div class="bulk-prev" id="bulk-prev"></div><button class="btn btn-gold">Dodaj</button></form>`;
  if (m.type === 'newpass') body = `<h2>Ustaw nowe hasło</h2><form class="form" data-form="password"><label>Nowe hasło<input name="password" type="password" minlength="6" required autocomplete="new-password"></label><button class="btn btn-gold">Zapisz</button></form>`;
  if (!body) return '';
  return `<div class="modal-bg" data-act="close-bg"><div class="modal ${m.type === 'duel' ? 'wide' : ''}" role="dialog" aria-modal="true"><button class="x" data-act="close" aria-label="Zamknij">✕</button>${body}</div></div>`;
}

function loginModal(m) {
  const tab = m.tab || 'in';
  return `<div class="seg full">${[['in', 'Logowanie'], ['up', 'Nowe konto']].map(([k, l]) => `<button class="${tab === k ? 'on' : ''}" data-act="login-tab" data-t="${k}">${l}</button>`).join('')}</div>
  ${tab === 'in'
    ? `<form class="form" data-form="signin"><label>Nazwa lub e-mail<input name="email" required autocomplete="username" autocapitalize="none" placeholder="to, co podałeś przy rejestracji"></label><label>Hasło<input name="password" type="password" required autocomplete="current-password"></label><button class="btn btn-gold">Wejdź na arenę</button>${api.mode === 'cloud' ? '<button type="button" class="link" data-act="forgot">Nie pamiętam hasła</button>' : ''}</form>`
    : `<form class="form" data-form="signup"><label>Nazwa <span class="muted">(tak będą cię widzieć inni)</span><input name="full_name" required maxlength="40" autocomplete="nickname" placeholder="np. Kowal"></label><label>E-mail <span class="muted">(opcjonalnie — jeśli podasz, logujesz się mailem i możesz odzyskać hasło)</span><input name="email" type="email" autocomplete="email"></label><label>Hasło <span class="muted">(min. 6 znaków)</span><input name="password" type="password" minlength="6" required autocomplete="new-password"></label><button class="btn btn-gold">Załóż konto</button></form>`}`;
}

function duelModal(d) {
  if (!d) return '<p>Pojedynek usunięty.</p>';
  const a = P(d.p1), b = P(d.p2), c = C(d.category_id), r = R(d.round_id);
  const preds = predsOf(d.id), mine = S.user && preds.find((p) => p.user_id === S.user.id);
  const n1 = preds.filter((p) => p.pick === d.p1).length, n2 = preds.filter((p) => p.pick === d.p2).length, tot = n1 + n2;
  const pct1 = tot ? Math.round((n1 / tot) * 100) : 50;
  const side = (p, pid, score) => `<div class="vs-side ${d.status === 'done' && d.winner === pid ? 'winner' : d.status === 'done' && d.winner ? 'loser' : ''}">${d.status === 'done' && d.winner === pid ? '<span class="crown big">♛</span>' : ''}${av(p, 'lg')}<b>${pid ? esc(nm(p)) : isBye(d) && d.status === 'done' ? 'wolny los' : 'do ustalenia'}</b><small>${esc(sub(p))}</small>${score ? `<span class="score">${esc(score)}</span>` : ''}</div>`;
  const canTip = S.user && canTipOn(d);
  return `<p class="eyebrow">${esc(r?.name || '')} · ${d.status === 'live' ? '<span class="live-tag">TRWA</span>' : d.status === 'done' ? 'Zakończony' : 'Oczekuje'}${d.ends_at ? ' · koniec ' + esc(fmtDay(d.ends_at)) : ''}${d.when_at ? ' · ' + esc(d.when_at) : ''}</p>
  <div class="vs modal-vs">${side(a, d.p1, d.score1)}<div class="vs-mid"><span>VS</span></div>${side(b, d.p2, d.score2)}</div>
  <div class="cat-box" id="cat-box">${c ? `<span class="cat-big">${esc(c.emoji || '◆')}</span><div><b>${esc(c.name)}</b>${c.description ? `<p>${esc(c.description)}</p>` : ''}</div>` : `<span class="cat-big">?</span><div><b>Kategoria jeszcze nie wylosowana</b></div>`}</div>
  ${d.note ? `<p class="note">${esc(d.note)}</p>` : ''}
  ${d.proof_url ? `<a class="proof" href="${esc(d.proof_url)}" target="_blank" rel="noopener"><img src="${esc(d.proof_url)}" alt="zdjęcie wyniku"></a>` : ''}
  ${d.p1 && d.p2 ? `<div class="tips">
    <div class="tips-head"><b>${canTipOn(d) ? 'Kto wygra?' : 'Typy'}</b>${!canTipOn(d) && d.status !== 'done' ? '<span class="muted small">typowanie zamknięte</span>' : canTipOn(d) && tipDeadline(d) ? `<span class="muted small">do ${esc(fmtTime(tipDeadline(d).toISOString()))}</span>` : ''}<span class="muted small">${plural(tot, 'typ', 'typy', 'typów')}</span></div>
    ${canTipOn(d) ? tipControls(d) : mine ? `<p class="muted small">Twój typ: ${coinFmt(mine.stake || 0)} na ${esc(nm(P(mine.pick)))}${d.status === 'done' && d.winner ? (d.winner === mine.pick ? ` — trafiony, +${coinFmt(mine.stake || 0)}` : ' — nietrafiony') : ''}</p>` : ''}
    <div class="bar"><span style="width:${pct1}%"></span></div><div class="bar-l"><span>${esc(nm(a))} ${tot ? pct1 + '%' : ''}</span><span>${tot ? 100 - pct1 + '% ' : ''}${esc(nm(b))}</span></div>
    ${tot ? backersBlock(d) : ''}
  </div>` : ''}
  ${S.admin ? duelAdmin(d) : ''}`;
}

function duelAdmin(d) {
  const opts = (sel) => `<option value="">— brak —</option>` + players().map((p) => `<option value="${p.id}" ${sel === p.id ? 'selected' : ''}>${esc(nm(p))}</option>`).join('');
  const used = usedCatIds();
  const catOpts = `<option value="">— brak —</option>` + [...S.data.categories].sort((x, y) => x.name.localeCompare(y.name, 'pl')).map((c) => `<option value="${c.id}" ${d.category_id === c.id ? 'selected' : ''}>${esc((c.emoji || '') + ' ' + c.name)}${used.has(c.id) && c.id !== d.category_id ? ' (użyta)' : ''}</option>`).join('');
  const needsSetup = !d.p1 || !d.p2 || !d.category_id;
  const a = P(d.p1), b = P(d.p2);
  const endVal = d.ends_at ? toLocalInput(d.ends_at).slice(0, 10) : catEnd(d.category_id) ? toLocalInput(catEnd(d.category_id).toISOString()).slice(0, 10) : '';
  return `<details class="adm" open><summary>Wynik i terminy <i class="dot-admin"></i></summary>
  <form class="form" data-form="duel" data-id="${d.id}">
    <div class="seg full">${[['pending', 'Oczekuje'], ['live', 'Trwa'], ['done', 'Zakończony']].map(([k, l]) => `<label class="${d.status === k ? 'on' : ''}"><input type="radio" name="status" value="${k}" ${d.status === k ? 'checked' : ''}>${l}</label>`).join('')}</div>
    ${d.p1 && d.p2 ? `<div class="lbl">Kto wygrał?<div class="seg full win-seg">${[['', '— jeszcze nie —'], [d.p1, nm(a)], [d.p2, nm(b)]].map(([v, l]) => `<label class="${(d.winner || '') === v ? 'on' : ''}"><input type="radio" name="winner" value="${v}" ${(d.winner || '') === v ? 'checked' : ''}>${esc(l)}</label>`).join('')}</div></div>
    <div class="two"><label>Wynik: ${esc(nm(a))}<input name="score1" maxlength="30" value="${esc(d.score1 || '')}" placeholder="np. 12 430 kroków"></label><label>Wynik: ${esc(nm(b))}<input name="score2" maxlength="30" value="${esc(d.score2 || '')}"></label></div>` : '<input type="hidden" name="winner" value=""><input type="hidden" name="score1" value=""><input type="hidden" name="score2" value="">'}
    <label>Dowód <span class="muted">(zdjęcie / screen, opcjonalnie)</span><input type="file" name="proof" accept="image/*"></label>
    ${d.proof_url ? `<div class="proof-row"><img src="${esc(d.proof_url)}" alt=""><label class="check"><input type="checkbox" name="remove_proof"> Usuń zdjęcie</label></div>` : ''}
    <label>Notatka<textarea name="note" rows="2" maxlength="300">${esc(d.note || '')}</textarea></label>
    <div class="two"><label>Start<input type="date" name="starts_at" value="${d.starts_at ? toLocalInput(d.starts_at).slice(0, 10) : ''}"></label><label>Koniec<input type="date" name="ends_at" value="${endVal}"></label></div>
    <details class="adm-sub" ${needsSetup ? 'open' : ''}><summary>⚙ Ustawienia walki</summary>
      <div class="two"><label>Zawodnik 1<select name="p1">${opts(d.p1)}</select></label><label>Zawodnik 2<select name="p2">${opts(d.p2)}</select></label></div>
      <div class="two cat-row"><label>Kategoria<select name="category_id" id="cat-sel">${catOpts}</select></label><button type="button" class="btn ghost" data-act="roll-cat">🎲 Losuj</button></div>
      <label>…albo wpisz konkurencję<input name="new_cat" maxlength="80" placeholder="np. 🎂 Kto upiecze lepsze ciasto"></label>
      <label>Gdzie / dopisek<input name="when_at" maxlength="40" value="${esc(d.when_at || '')}" placeholder="np. u Olka"></label>
      <label class="check"><input type="checkbox" name="tips_locked" ${d.tips_locked ? 'checked' : ''}> Zamknij typowanie</label>
      <button type="button" class="btn ghost danger sm" data-act="duel-del" data-id="${d.id}">Usuń pojedynek</button>
    </details>
    <button class="btn btn-gold">Zapisz</button>
  </form></details>`;
}

function catModal(c) {
  return `<h2>${c ? 'Edytuj kategorię' : 'Nowa kategoria'}</h2>
  <form class="form" data-form="cat" data-id="${c?.id || ''}">
    <div class="two narrow-first"><label>Emoji<input name="emoji" maxlength="8" value="${esc(c?.emoji || '')}" placeholder="🎂"></label><label>Nazwa<input name="name" required maxlength="80" value="${esc(c?.name || '')}" placeholder="Kto upiecze lepsze ciasto"></label></div>
    <label>Zasady / opis<textarea name="description" rows="3" maxlength="500">${esc(c?.description || '')}</textarea></label>
    <div class="row-gap"><button class="btn btn-gold">Zapisz</button>${c ? `<button type="button" class="btn ghost danger" data-act="cat-del" data-id="${c.id}">Usuń</button>` : ''}</div>
  </form>`;
}

/* ---------- render ---------- */
function render() {
  S.dirty = false;
  const sc = document.getElementById('rounds')?.scrollLeft || 0;
  const sb = document.getElementById('bracket')?.scrollLeft || 0;
  const views = { start: viewStart, pojedynki: viewHistory, runda1: viewRound1, drabinka: viewBracketPage, zawodnicy: viewPlayers, kategorie: viewCategories, typy: viewTips, admin: viewAdmin, profil: viewProfile };
  if (!S.loading) {
    const go = (r) => { S.route = r; history.replaceState(null, '', '#/' + r); };
    if (S.route === 'auto' || S.route === 'arena') go(S.route === 'arena' ? 'start' : firstTab());
    if (S.route !== 'start') markSeen();
    if (S.route === 'runda1' && !showR1()) go('drabinka');
    else if (S.route === 'drabinka' && showR1()) go('runda1');
    else if (S.route === 'kategorie' && !S.admin) go('start');
  }
  const v = views[S.route] || viewStart;
  app.innerHTML = header() + `<main>${S.loading ? '<div class="loader"><span></span></div>' : v()}</main><footer class="foot">Igrzyska · zrobione dla ekipy</footer>` + modalHtml();
  const rEl = document.getElementById('rounds'); if (rEl) rEl.scrollLeft = sc;
  const bEl = document.getElementById('bracket'); if (bEl) bEl.scrollLeft = sb;
  document.body.classList.toggle('modal-open', !!S.modal);
}

/* ---------- events ---------- */
window.addEventListener('hashchange', () => { S.route = location.hash.slice(2) || 'start'; S.modal = null; render(); scrollTo(0, 0); });
document.addEventListener('focusout', () => setTimeout(() => { if (S.dirty && !(document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName))) render(); }, 50));
document.addEventListener('pointermove', (e) => {
  const el = e.target.closest?.('.spot'); if (!el) return;
  const r = el.getBoundingClientRect(); el.style.setProperty('--x', e.clientX - r.left + 'px'); el.style.setProperty('--y', e.clientY - r.top + 'px');
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.modal && S.modal.type !== 'profile-setup') { S.modal = null; render(); }
  if (e.key === 'Enter' && e.target.matches?.('.featured')) e.target.click();
});

document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-act]'); if (!t) return;
  const a = t.dataset.act, id = t.dataset.id;
  if (['draft-pool', 'draft-cats', 'draft-br', 'toggle-player'].includes(a)) return; // obsługa w 'change'
  if (a === 'close-bg' && e.target !== t) return;
  if (a === 'close' || a === 'close-bg') { if (S.modal?.type === 'profile-setup') return; S.modal = null; return render(); }
  if (a === 'login') { S.modal = { type: 'login', tab: 'in' }; return render(); }
  if (a === 'login-tab') { S.modal.tab = t.dataset.t; return render(); }
  if (a === 'duel') { S.modal = { type: 'duel', id }; return render(); }
  if (a === 'cat-filter') { S.catFilter = t.dataset.f; return render(); }
  if (a === 'cat-new') { S.modal = { type: 'cat' }; return render(); }
  if (a === 'cat-edit') { S.modal = { type: 'cat', id }; return render(); }
  if (a === 'cat-bulk') { S.modal = { type: 'cat-bulk' }; return render(); }
  if (a === 'view-toggle') {
    const toPlayer = S.admin; try { localStorage.setItem('ig.playerView', toPlayer ? '1' : '0'); } catch {}
    S.admin = S.realAdmin && !toPlayer; S.draft = null; render();
    return toast(toPlayer ? 'Widok gracza — widzisz stronę jak inni' : 'Widok admina');
  }
  if (a === 'bets') { S.modal = { type: 'bets', id: id || S.user?.id }; return render(); }
  if (a === 'cat-clear') {
    const ids = S.data.categories.filter((c) => !usedCatIds().has(c.id)).map((c) => c.id);
    if (!ids.length || !confirm(`Usunąć ${plural(ids.length, 'kategorię', 'kategorie', 'kategorii')}, które nie są przypisane do żadnej walki? Tego nie da się cofnąć.`)) return;
    return act(async () => { for (const id of ids) await api.remove('categories', { id }); }, 'Usunięto nieużyte kategorie');
  }
  if (a === 'logout') { await api.signOut(); S.modal = null; location.hash = '#/arena'; return refresh(); }
  if (a === 'forgot') {
    const email = app.querySelector('[data-form="signin"] [name="email"]').value.trim();
    if (!email) return toast('Wpisz najpierw e-mail.', 'err');
    if (!email.includes('@')) return toast('Bez maila nie da się odzyskać hasła — napisz do Piotrka lub Olka.', 'err');
    return act(() => api.resetPassword(email), 'Wysłaliśmy link do zmiany hasła.');
  }
  if (a === 'stake-set') { const inp = t.closest('.tip-ctl')?.querySelector('input[name=stake]'); if (inp) inp.value = t.dataset.v; return; }
  if (a === 'tip') {
    e.preventDefault();
    const max = coinsOf(S.user.id, id).free;
    const stake = Math.floor(Number(t.closest('.tip-ctl')?.querySelector('input[name=stake]')?.value || 0));
    if (!(stake >= 1)) return toast('Wpisz stawkę (min. 1 monetę).', 'err');
    if (stake > max) return toast(`Masz tylko ${coinFmt(max)} do postawienia.`, 'err');
    return act(() => api.upsert('predictions', { duel_id: id, user_id: S.user.id, pick: t.dataset.pick, stake }), `Postawione: ${coinFmt(stake)} na ${nm(P(t.dataset.pick))}`);
  }
  if (a === 'duel-del') { if (!confirm('Usunąć ten pojedynek?')) return; S.modal = null; return act(() => api.remove('duels', { id }), 'Usunięto'); }
  if (a === 'cat-del') { if (!confirm('Usunąć kategorię?')) return; S.modal = null; return act(() => api.remove('categories', { id }), 'Usunięto'); }
  if (a === 'round-del') { if (!confirm('Usunąć rundę razem ze wszystkimi jej pojedynkami?')) return; S.draft = null; return act(() => api.remove('rounds', { id }), 'Runda usunięta'); }
  if (a === 'round-rename') { const n = prompt('Nowa nazwa rundy', R(id)?.name); if (n?.trim()) act(() => api.update('rounds', { id }, { name: n.trim() })); return; }
  if (a === 'person-rename') {
    const n = prompt(`Nowa nazwa dla „${nm(P(id))}” .\nUwaga: login tej osoby się nie zmienia.`, nm(P(id)));
    if (n == null) return; const v = n.trim().slice(0, 40);
    if (!v) return toast('Nazwa nie może być pusta.', 'err');
    return act(() => api.update('profiles', { id }, { full_name: v, nickname: null }), 'Nazwa zmieniona');
  }
  if (a === 'person-del') { if (!confirm(`Usunąć profil ${nm(P(id))}? (konto logowania zostaje, profil i typy znikną)`)) return; return act(() => api.remove('profiles', { id }), 'Usunięto'); }
  if (a === 'demo-seed') { api.seed(); S.draft = null; return refresh(); }
  if (a === 'demo-reset') { if (!confirm('Wyczyścić całe demo (też konta)?')) return; api.reset(); S.draft = null; S.modal = null; return refresh(); }
  if (a === 'roll-cat') return rollCategory();
  if (a === 'draft-roll') return rollPairs();
  if (a === 'draft-save') return saveDraft();
  if (a === 'bracket-create') return act(() => createBracket(), 'Drabinka rozrysowana');
  if (a === 'bracket-fill') { if (!confirm('Wpisać losowo zwycięzców 1. rundy do ćwierćfinałów? Obecne osoby w ćwierćfinałach zostaną zastąpione.')) return; return act(() => fillBracketFromR1(true), 'Zwycięzcy wpisani do drabinki'); }
  if (a === 'draft-bracket') { const nb = nextBracket(); if (!nb) return; S.draft = { source: 'w:' + nb.from.id, pool: new Set(nb.pairs.flat().filter(Boolean)), name: nb.name, named: true, randomCats: true, start: 'live', pairs: nb.pairs, bracket: true, custom: true, srcTouched: true }; assignCats(S.draft.pairs); return render(); }
  if (a === 'draft-manual') { const dr = ensureDraft(); const ids = [...dr.pool]; const pairs = []; for (let i = 0; i < Math.max(ids.length, 2); i += 2) pairs.push([ids[i] || null, ids[i + 1] || null, null]); if (dr.randomCats) assignCats(pairs); dr.pairs = pairs; return render(); }
  if (a === 'pair-add') { S.draft.pairs.push([null, null, null]); return render(); }
  if (a === 'pair-del') { S.draft.pairs.splice(+t.dataset.i, 1); if (!S.draft.pairs.length) S.draft.pairs = null; return render(); }
  if (a === 'round-cats') {
    const ds = duelsOf(id).filter((d) => d.p1 && d.p2 && !d.category_id); const pool = shuffle(freeCats());
    if (!ds.length) return toast('Wszystkie walki w tej rundzie mają już kategorię.');
    if (!pool.length) return toast('Brak wolnych kategorii — dodaj je w zakładce Kategorie.', 'err');
    return act(async () => { for (const d of ds) { const c = pool.shift(); if (!c) break; await api.update('duels', { id: d.id }, { category_id: c.id, ends_at: d.ends_at || catEnd(c.id)?.toISOString() || null }); } }, 'Kategorie wylosowane');
  }
  if (a === 'round-start') { const ds = duelsOf(id).filter((d) => d.status === 'pending' && d.p1 && d.p2); if (!ds.length) return toast('Nie ma walk do startu.'); return act(async () => { for (const d of ds) await api.update('duels', { id: d.id }, { status: 'live' }); }, `Wystartowało: ${ds.length}`); }
  if (a === 'round-add') { try { const [d] = await api.insert('duels', { round_id: id, ord: Math.max(-1, ...duelsOf(id).map((x) => x.ord)) + 1, status: 'pending' }); await refresh(); S.modal = { type: 'duel', id: d.id }; render(); } catch (err) { toast(err.message, 'err'); } return; }
});

document.addEventListener('change', (e) => {
  const t = e.target, a = t.dataset?.act;
  if (a === 'draft-source') { const dr = ensureDraft(); dr.source = t.value; dr.srcTouched = true; dr.custom = false; dr.pool = new Set(poolFor(t.value)); if (!dr.named) dr.name = suggestName(dr.source, dr.pool.size); dr.pairs = null; render(); }
  if (a === 'draft-pool') { const dr = ensureDraft(); dr.custom = true; t.checked ? dr.pool.add(t.value) : dr.pool.delete(t.value); if (!dr.named) dr.name = suggestName(dr.source, dr.pool.size); dr.pairs = null; render(); }
  if (a === 'draft-start') ensureDraft().start = t.value;
  if (a === 'draft-br') { ensureDraft().bracket = t.checked; render(); }
  if (a === 'pair-sel') { S.draft.pairs[+t.dataset.i][+t.dataset.k] = t.value || null; render(); }
  if (a === 'draft-cats') { ensureDraft().randomCats = t.checked; if (S.draft.pairs) assignCats(S.draft.pairs); render(); }
  if (a === 'toggle-player') act(() => api.update('profiles', { id: t.dataset.id }, { is_player: t.checked }), t.checked ? 'Dodano do zawodników' : 'Przeniesiono do kibiców').then(() => { if (S.draft) { S.draft.pool = new Set(poolFor(S.draft.source)); render(); } });
  if (t.closest?.('.seg') && t.type === 'radio') { t.closest('.seg').querySelectorAll('label').forEach((l) => l.classList.toggle('on', l.contains(t))); }
});
document.addEventListener('input', (e) => {
  if (e.target.dataset?.act === 'bulk-preview') {
    const rows = parseCatList(e.target.value), box = document.getElementById('bulk-prev');
    if (box) box.innerHTML = rows.length ? `<b>Rozpoznano: ${plural(rows.length, 'kategoria', 'kategorie', 'kategorii')}</b><ol>${rows.map((r) => `<li><b>${esc(r.name)}</b>${r.description ? `<span class="muted"> — ${plural(r.description.split('\n').length, 'linijka', 'linijki', 'linijek')} zasad</span>` : ''}</li>`).join('')}</ol>` : '';
    return;
  } if (e.target.dataset?.act === 'draft-name') { const dr = ensureDraft(); dr.name = e.target.value; dr.named = true; } });

document.addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-form]'); if (!f) return;
  e.preventDefault();
  const v = Object.fromEntries(new FormData(f).entries());
  const btn = f.querySelector('button:not([type="button"])'); if (btn) btn.disabled = true;
  const done = () => { if (btn) btn.disabled = false; };
  const k = f.dataset.form;
  try {
    if (k === 'signin') { try { await api.signIn({ email: toEmail(v.email), password: v.password }); } catch (err) { if (!v.email.includes('@') && /Zły e-mail lub hasło/.test(err.message)) throw new Error('Zła nazwa lub hasło. Jeśli przy rejestracji podałeś maila — zaloguj się mailem.'); throw err; } S.modal = null; toast('Witaj na arenie!'); await refresh(); }
    if (k === 'signup') {
      const name = v.full_name.trim(); if (!name) throw new Error('Wpisz nazwę.');
      const email = v.email.trim() ? v.email.trim().toLowerCase() : toEmail(name);
      let r;
      try { r = await api.signUp({ email, password: v.password, full_name: name, nickname: null }); }
      catch (err) { if (!v.email.trim() && /już konto/.test(err.message)) throw new Error('Ta nazwa jest już zajęta — dopisz coś (np. inicjał) albo zaloguj się.'); throw err; }
      if (!v.email.trim()) toast(`Zapamiętaj: logujesz się nazwą „${name}” i hasłem.`);
      S.modal = null;
      if (v.email.trim() || r.needsConfirm) toast(r.needsConfirm ? 'Sprawdź skrzynkę i kliknij link, żeby aktywować konto.' : 'Konto założone. Witaj!');
      await refresh();
    }
    if (k === 'profile') {
      const row = { full_name: v.full_name.trim(), nickname: null };
      if (!row.full_name) throw new Error('Wpisz nazwę.');
      if (S.me) await api.update('profiles', { id: S.user.id }, row); else await api.insert('profiles', { id: S.user.id, ...row });
      if (S.modal?.type === 'profile-setup') S.modal = null;
      toast('Zapisano'); await refresh();
    }
    if (k === 'password') { await api.setPassword(v.password); S.modal = null; toast('Hasło zmienione'); f.reset(); render(); }
    if (k === 'cat') {
      const row = { emoji: v.emoji.trim() || null, name: v.name.trim(), description: v.description.trim() || null };
      if (f.dataset.id) await api.update('categories', { id: f.dataset.id }, row); else await api.insert('categories', row);
      S.modal = null; toast('Zapisano'); await refresh();
    }
    if (k === 'placeholder') {
      const name = v.name.trim(); if (!name) throw new Error('Wpisz nazwę.');
      await api.insert('profiles', { id: crypto.randomUUID ? crypto.randomUUID() : undefined, full_name: name.slice(0, 40), is_player: true, placeholder: true });
      f.reset(); toast(`Dodano miejsce „${name}” — czeka na konto`); await refresh();
    }
    if (k === 'cat-bulk') {
      const rows = parseCatList(v.txt);
      if (!rows.length) throw new Error('Pusta lista.');
      await api.insert('categories', rows); S.modal = null; toast(`Dodano ${rows.length} kategorii`); await refresh();
    }
    if (k === 'duel') {
      const n = (x) => x || null;
      const patch = { status: v.status, p1: n(v.p1), p2: n(v.p2), score1: n(v.score1.trim()), score2: n(v.score2.trim()), winner: n(v.winner), category_id: n(v.category_id), when_at: n(v.when_at.trim()), ends_at: null, starts_at: v.starts_at ? new Date(v.starts_at + 'T00:00').toISOString() : null, note: n(v.note.trim()), tips_locked: !!v.tips_locked, updated_at: new Date().toISOString() };
      if (patch.winner && ![patch.p1, patch.p2].includes(patch.winner)) patch.winner = null;
      if (v.new_cat?.trim()) {
        const nc = parseCatLine(v.new_cat.trim());
        const ex = S.data.categories.find((c) => c.name.trim().toLowerCase() === nc.name.toLowerCase());
        patch.category_id = ex ? ex.id : (await api.insert('categories', nc))[0].id;
      }
      if (patch.winner && patch.status !== 'done' && patch.winner !== D(f.dataset.id)?.winner) patch.status = 'done'; // wybrany zwycięzca = koniec walki
      if (patch.status === 'done' && !patch.winner) throw new Error('Wybierz zwycięzcę, żeby zakończyć pojedynek.');
      { const e = v.ends_at ? new Date(v.ends_at + 'T23:59') : catEnd(patch.category_id); patch.ends_at = e ? e.toISOString() : null; }
      if (patch.status === 'pending' && patch.starts_at && Date.now() >= new Date(patch.starts_at).getTime()) patch.status = 'live';
      if (v.remove_proof) patch.proof_url = null;
      if (v.proof && v.proof.size) { toast('Wysyłam zdjęcie…'); patch.proof_url = await api.uploadProof(f.dataset.id, await shrinkImage(v.proof)); }
      const old = { ...D(f.dataset.id) };
      await api.update('duels', { id: f.dataset.id }, patch);
      await advance({ ...old, ...patch }, old);
      S.data = await api.load();
      const r1 = rounds().find((r) => !r.bracket);
      if (r1 && old.round_id === r1.id && duelsOf(r1.id).every((d) => d.status === 'done')) {
        const placed = await fillBracketFromR1(false);
        if (placed) toast(`Koniec 1. rundy — ${placed} zwycięzców wpisanych losowo do drabinki`); else toast('Zapisano');
      } else toast('Zapisano');
      await refresh();
    }
  } catch (err) { toast(err.message || String(err), 'err'); }
  done();
});

// Lista kategorii: nowa kategoria od linii „NAZWA - opis” (nazwa bez małych liter) albo po pustej linii.
function parseCatList(txt) {
  const lines = String(txt || '').replace(/\r/g, '').split('\n');
  const SEP = /\s+[—–-]\s+/;
  const isHead = (l) => { const m = l.split(SEP); return m.length > 1 && m[0].length <= 60 && /\p{Lu}/u.test(m[0]) && !/\p{Ll}/u.test(m[0]); };
  const headMode = lines.some((l) => isHead(l.trim()));
  const blankMode = !headMode && lines.some((l, i) => !l.trim() && i > 0 && i < lines.length - 1);
  const out = []; let cur = null, prevBlank = true;
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) { prevBlank = true; continue; }
    const start = headMode ? isHead(l) || !cur : blankMode ? prevBlank : true;
    if (start) { const c = parseCatLine(l); cur = { ...c, extra: [] }; out.push(cur); }
    else cur.extra.push(l);
    prevBlank = false;
  }
  return out.map((c) => {
    const name = c.name === c.name.toUpperCase() && /\p{Lu}/u.test(c.name) ? c.name.charAt(0) + c.name.slice(1).toLowerCase() : c.name;
    const desc = [c.description, ...c.extra].filter(Boolean).join('\n').slice(0, 2000) || null;
    return { emoji: c.emoji, name: name.slice(0, 80), description: desc };
  }).filter((c) => c.name);
}

function parseCatLine(l) {
  const m = l.match(/^(\p{Extended_Pictographic}[\p{Extended_Pictographic}‍️\p{Emoji_Modifier}]*)?\s*(.+)$/u);
  const emoji = m?.[1] || null; const rest = (m?.[2] || l).trim();
  const [name, ...desc] = rest.split(/\s+[—–-]\s+/);
  return { emoji, name: name.trim().slice(0, 80), description: desc.join(' — ').trim() || null };
}

/* ---------- zdjęcia ---------- */
async function shrinkImage(file, max = 1600) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob((b) => res(b || file), 'image/jpeg', 0.82));
  } catch { return file; }
}

/* ---------- drabinka ---------- */
async function createBracket(size = 8) {
  const ord0 = Math.max(1000, ...S.data.rounds.map((r) => r.ord)) + 1;
  for (let n = size / 2, k = 0; n >= 1; n /= 2, k++) {
    const [r] = await api.insert('rounds', { name: bracketName(n), ord: ord0 + k, bracket: true });
    await api.insert('duels', Array.from({ length: n }, (_, i) => ({ round_id: r.id, ord: i, status: 'pending' })));
  }
  S.data = await api.load();
}
// Zwycięzcy 1. rundy → losowo do ćwierćfinałów; wolne miejsca rozkładane po różnych walkach.
async function fillBracketFromR1(force) {
  const r1 = rounds().find((r) => !r.bracket); if (!r1) return 0;
  const winners = duelsOf(r1.id).filter((d) => d.status === 'done' && d.winner).map((d) => d.winner);
  if (!bracketRounds().length) await createBracket(8);
  const qf = duelsOf(bracketRounds()[0].id);
  if (!force && qf.some((d) => d.p1 || d.p2)) return 0; // już ktoś wpisany — nie ruszamy
  const w = shuffle(winners); const slots = [];
  qf.forEach((d) => slots.push([d, 'p1']));
  qf.forEach((d) => slots.push([d, 'p2'])); // najpierw po jednym w każdej walce, potem drugie miejsca
  const patches = new Map(qf.map((d) => [d.id, { p1: null, p2: null, winner: null }]));
  slots.slice(0, w.length).forEach(([d, k], i) => (patches.get(d.id)[k] = w[i]));
  for (const d of qf) if (d.status !== 'done') await api.update('duels', { id: d.id }, patches.get(d.id));
  return Math.min(w.length, slots.length);
}
// zwycięzca walki drabinki przechodzi na swoje miejsce w następnej rundzie
async function advance(d, old) {
  const r = R(d.round_id); if (!r?.bracket) return;
  const br = bracketRounds(); const i = br.findIndex((x) => x.id === r.id); const nxt = br[i + 1]; if (!nxt) return;
  const j = duelsOf(r.id).findIndex((x) => x.id === d.id); const t = duelsOf(nxt.id)[Math.floor(j / 2)];
  if (!t || t.status === 'done') return;
  const key = j % 2 === 0 ? 'p1' : 'p2';
  const val = d.status === 'done' ? d.winner : null;
  if (!val && t[key] !== old.winner) return;
  if (t[key] !== val) await api.update('duels', { id: t.id }, { [key]: val });
}

/* ---------- losowania ---------- */
function freeCats(excludeDuel) {
  const used = new Set(S.data.duels.filter((d) => d.id !== excludeDuel).map((d) => d.category_id).filter(Boolean));
  return S.data.categories.filter((c) => !used.has(c.id));
}
function assignCats(pairs) {
  const pool = shuffle(freeCats());
  pairs.forEach((p) => (p[2] = S.draft.randomCats && p[1] ? pool.shift()?.id || null : null));
}
function rollPairs() {
  const dr = ensureDraft(); const ids = [...dr.pool];
  let n = 0; dr.rolling = true;
  const tick = () => {
    const s = shuffle(ids), pairs = [];
    for (let i = 0; i < s.length; i += 2) pairs.push([s[i], s[i + 1] || null, null]);
    assignCats(pairs); dr.pairs = pairs;
    if (++n < 12) { render(); setTimeout(tick, 60 + n * 12); } else { dr.rolling = false; render(); }
  };
  tick();
}
async function saveDraft() {
  const dr = S.draft; if (!dr?.pairs) return;
  if (!dr.name.trim()) return toast('Nadaj nazwę rundy.', 'err');
  if (dr.pairs.some((p) => !p[0])) return toast('W każdej parze wybierz pierwszego zawodnika.', 'err');
  const ids = dr.pairs.flatMap((p) => [p[0], p[1]]).filter(Boolean);
  if (new Set(ids).size !== ids.length) return toast('Ktoś jest w dwóch parach naraz.', 'err');
  try {
    const ord = Math.max(0, ...S.data.rounds.map((r) => r.ord)) + 1;
    const isBr = dr.bracket ?? (!bracketRounds().length && isPow2(ids.length) && ids.length >= 2 && !dr.source.startsWith('l:'));
    const [round] = await api.insert('rounds', isBr ? { name: dr.name.trim(), ord, bracket: true } : { name: dr.name.trim(), ord });
    await api.insert('duels', dr.pairs.map((p, i) => p[1]
      ? { round_id: round.id, ord: i, p1: p[0], p2: p[1], category_id: p[2], ends_at: catEnd(p[2])?.toISOString() || null, status: dr.start === 'pending' ? 'pending' : 'live' }
      : { round_id: round.id, ord: i, p1: p[0], p2: null, status: 'done', winner: p[0], note: 'Wolny los — awans bez walki.' }));
    S.draft = null; toast(`${round.name} gotowa!`); location.hash = '#/arena'; await refresh();
  } catch (e) { toast(e.message, 'err'); }
}
function rollCategory() {
  const d = D(S.modal?.id); const sel = document.getElementById('cat-sel'); const box = document.getElementById('cat-box');
  const pool = freeCats(d?.id); if (!pool.length) return toast('Brak wolnych kategorii.', 'err');
  const pick = pool[Math.floor(Math.random() * pool.length)];
  let n = 0;
  box.classList.add('rolling');
  const tick = () => {
    const c = n < 14 ? pool[Math.floor(Math.random() * pool.length)] : pick;
    box.innerHTML = `<span class="cat-big">${esc(c.emoji || '◆')}</span><div><b>${esc(c.name)}</b>${n >= 14 && c.description ? `<p>${esc(c.description)}</p>` : ''}</div>`;
    if (n++ < 14) setTimeout(tick, 50 + n * 9); else { box.classList.remove('rolling'); sel.value = pick.id; toast('Wylosowano — kliknij Zapisz, żeby zatwierdzić'); }
  };
  tick();
}

/* ---------- start ---------- */
api.onChange(() => refresh());
setInterval(() => { if (S.loading) return; if (autoStart() && S.realAdmin) { refresh(); return; } if (!S.modal) safeRender(); }, 30000);
api.onAuth((ev) => { if (ev === 'PASSWORD_RECOVERY') { S.modal = { type: 'newpass' }; render(); } else if (ev === 'SIGNED_IN' || ev === 'SIGNED_OUT') refresh(); });
render();
refresh();
