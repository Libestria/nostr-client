import { t } from '../i18n.js';
import { state } from '../state.js';
import { pool } from '../relays/pool.js';
import { latest, getReplaceable } from '../storage/db.js';
import { parseContacts } from '../nostr/contacts.js';
import { onProfiles, requestProfile } from '../profiles.js';
import { saveData } from '../netinfo.js';
import { el, pageTitle, stateBlock, reconcile, scroller, scrollTopNow } from './common.js';
import { mountFeedSwitcher } from './feedmenu.js';
import { noteCard, updateAuthors } from './note.js';
import { icon } from './icons.js';
import { ARTICLE_KIND, addressKey } from '../nostr/article.js';
import { parseRepost } from '../nostr/noteinfo.js';
import { verifyEvent } from '../nostr/verifier.js';
import { lookupLatest } from '../relays/lookup.js';
import { planFor } from '../relays/outbox.js';
import { chunkAuthors } from '../nostr/outbox.js';
import { normalizeRelayUrl } from '../nostr/relayurl.js';
import { autoLoad } from './autoload.js';
import { backNodes } from './backbutton.js';
import { toast } from './toast.js';
import { readFeedPos, writeFeedPos } from './feedpos.js';
import { loadSettings } from '../storage/settings.js';

const PAGE = 30;
const MAX_SHOWN = 300;
const POLL_MS = 30000;     // vérification des nouvelles notes
const NEW_CAP = 200;       // au-delà, la pastille affiche « 200+ »
const LONG_PRESS_MS = 500; // appui long sur la pastille : remonter tout en haut
const MAX_AUTHORS = 1000; // 10 filtres au maximum par abonnement
const RESTORE_CAP = 200;   // reprise de la lecture : au-delà de 200 notes chargées sans retrouver la note repère, on part du haut
let restoreSpent = false;  // la position n'est reprise qu'au démarrage de l'application (premier affichage du fil des abonnements)

// Fils proposés dans la liste déroulante de la barre du haut
const FEEDS = () => [{ id: 'following', href: '#/feed', icon: 'users', label: t('feed.following') }, { id: 'global', href: '#/feed/global', icon: 'globe', label: t('feed.globalTab') }];

// Accueil : fil des comptes suivis (si connecté) ou flux global. Chargements ponctuels, jamais de flux continu.
export function renderFeed(main, params = []) {
  const session = state.get('session');
  // Flux d'un seul relais : #/feed/relay/<adresse> (connexion temporaire, rien n'est enregistré)
  const relayMode = params[0] === 'relay';
  const relayUrl = relayMode ? normalizeRelayUrl(params[1] ?? '') : null;
  // Flux d'un hashtag : #/feed/tag/<tag> (tes relais + relais d'amorçage, rien n'est enregistré)
  const tagMode = params[0] === 'tag';
  const tag = tagMode ? String(params[1] ?? '').toLowerCase() : '';
  const tagValid = tagMode && /^[\p{L}\p{N}_]{1,100}$/u.test(tag);
  const following = !!session && params[0] !== 'global' && !relayMode && !tagMode;
  let tagUrls = [];

  const notes = new Map();
  const via = new Map();
  const subs = [];
  let alive = true, got = false, drawTimer = null;
  let oldest = Infinity;                 // mode global
  let groups = [], cursor = [], authorSet = null, planToken = 0; // mode abonnements : groupes (relais, auteurs), curseur par groupe
  let contacts = null, followCount = 0, contactsDone = false, contactsSub = null;
  let restoring = false, target = null, restoreTimer = null;   // reprise de la position de lecture
  let ready = false, lastPoll = 0;
  // Nouvelles notes : celles plus récentes que baseAt sont dans le fil, au-dessus de l'écran, et comptées par la pastille tant qu'elles n'ont pas été vues
  let baseAt = Infinity;
  const seen = new Set();
  let anchor = null;   // carte en haut de l'écran et sa distance au bord haut : la lecture ne bouge pas quand des cartes s'insèrent ou changent de hauteur au-dessus

  const holder = el('div');
  const list = el('div', { class: 'notes' });
  // Bouton caché : il reste la cible du tirer-pour-actualiser (rechargement complet)
  const reload = el('button', { type: 'button', class: 'btn', 'data-refresh': '', hidden: true }, t('feed.refresh'));
  const pill = el('button', { type: 'button', class: 'new-notes', hidden: true });
  const more = el('button', { type: 'button', class: 'btn' }, t('feed.more'));
  more.hidden = true;
  const auto = autoLoad(more, { load: () => fetchPage(false), count: () => notes.size + reposts.size, margin: saveData() ? 0 : 1500 });
  const extra = [];
  const articles = new Map();
  const reposts = new Map();   // id du repost -> { ev (note d'origine), by, at }
  if (!session) extra.push(el('p', {}, el('a', { class: 'btn', href: '#/login' }, t('login.cta'))));
  if (relayMode || tagMode) {
    // Bouton « Retour » flottant (10 px sous la barre du haut, 10 px du bord) ; un espace en haut de page garde la première note sous lui
    const heading = pageTitle(tagMode ? 'feed.tag.title' : 'feed.relay.title');
    main.replaceChildren(heading, ...backNodes('#/feed/global'), reload, pill, holder, list, auto.sentinel, auto.endNote, more);
    if (tagMode ? !tagValid : !relayUrl) { holder.replaceChildren(stateBlock('error', tagMode ? 'feed.tag.invalid' : 'feed.relay.invalid')); return undefined; }
    const label = tagMode ? `#${tag}` : relayUrl.replace(/^wss:\/\//, '');   // titre : adresse du relais sans wss://
    const bar = document.querySelector('.topbar-title');
    if (bar) bar.textContent = label;
    heading.textContent = label;
    document.title = `${label} · nostr`;
  } else {
    main.replaceChildren(pageTitle('nav.feed'),
      ...(session ? [] : [el('p', {}, t('feed.global'))]),
      reload, pill, holder, list, auto.sentinel, auto.endNote, more, ...extra);
    if (session) mountFeedSwitcher(FEEDS(), following ? 'following' : 'global');
  }
  // Abonnement du fil global : tous tes relais de lecture, ou le seul relais choisi
  const globalSub = (filter, handlers) => {
    const f = tagMode ? { ...filter, '#t': [tag] } : filter;
    const targets = tagMode ? tagUrls : relayUrl ? [relayUrl] : null;
    return pool.subscribe([f], { closeOnEose: true, ...(targets ? { relayFilters: new Map(targets.map((u) => [u, [f]])) } : {}), ...handlers });
  };

  const setHolder = (kind, key) => {
    if (restoring && !kind) { kind = 'loading'; key = 'feed.restoring'; }   // la liste reste masquée tant que la note repère n'est pas retrouvée
    holder.replaceChildren(...(kind ? [stateBlock(kind, key)] : []));
  };
  const cards = new Map();   // clé -> carte déjà construite (réutilisée à chaque affichage)
  const scheduleDraw = () => { drawTimer ||= setTimeout(draw, 150); };
  function draw() {
    drawTimer = null;
    if (!alive) return;
    const all = [...notes.values()].map((ev) => ({ ev, at: ev.created_at, by: null, key: ev.id }));
    reposts.forEach((r, key) => { if (r) all.push({ ...r, key }); });
    const entries = all;
    entries.sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1));
    const shown = entries.slice(0, MAX_SHOWN);
    const nodes = shown.map((e) => {
      let card = cards.get(e.key);
      if (!card) { card = noteCard(e.ev, { via: via.get(e.ev.id), repostedBy: e.by, repostedAt: e.at, parent: true }); cards.set(e.key, card); }
      card.dataset.fk = e.key; card.dataset.fat = String(e.at);   // repère de lecture
      return card;
    });
    const keep = new Set(shown.map((e) => e.key));
    for (const k of cards.keys()) if (!keep.has(k)) cards.delete(k);
    reconcile(list, nodes);
    updateAuthors(list);
    if (restoring) tryRestore(shown); else { takeAnchorIfTop(); updatePill(); }
  }

  function add(ev, relay) {
    if (!alive) return;
    if (ev.kind === 6 && following) return addRepost(ev, relay);
    if (ev.kind !== 1 && !(following && ev.kind === ARTICLE_KIND)) return;
    if (following) {
      if (!authorSet?.has(ev.pubkey)) return;
      // le curseur de chaque groupe avance même pour un doublon reçu d'un autre relais
      if (relay) groups.forEach((g, i) => { if (g.url === relay && g.authors.has(ev.pubkey)) cursor[i] = cursor[i] == null ? ev.created_at : Math.min(cursor[i], ev.created_at); });
    }
    if (notes.has(ev.id)) return;
    if (ev.kind === ARTICLE_KIND) {   // version la plus récente d'un même article
      const key = addressKey(ev), old = articles.get(key);
      if (old && old.created_at >= ev.created_at) return;
      if (old) notes.delete(old.id);
      articles.set(key, ev);
    }
    if (!following) oldest = Math.min(oldest, ev.created_at);
    notes.set(ev.id, ev);
    requestProfile(ev.pubkey);   // dès la réception : l'auteur est demandé avec les autres de la page, avant l'affichage
    if (relay) via.set(ev.id, relay);
    got = true;
    setHolder(null);
    auto.shown();
    scheduleDraw();
  }

  // Repost (kind 6) d'un compte suivi : la note d'origine est vérifiée avant d'être affichée.
  async function addRepost(ev, relay) {
    if (!authorSet?.has(ev.pubkey) || reposts.has(ev.id)) return;
    const inner = parseRepost(ev);
    if (!inner) return;
    if (relay) groups.forEach((g, i) => { if (g.url === relay && g.authors.has(ev.pubkey)) cursor[i] = cursor[i] == null ? ev.created_at : Math.min(cursor[i], ev.created_at); });
    reposts.set(ev.id, null);   // réserve : évite un double traitement pendant la vérification
    const ok = await verifyEvent(inner).catch(() => false);
    if (!alive) return;
    if (!ok) { reposts.delete(ev.id); return; }
    reposts.set(ev.id, { ev: inner, by: ev.pubkey, at: ev.created_at });
    got = true;
    setHolder(null);
    auto.shown();
    scheduleDraw();
  }

  // --- nouvelles notes : vérification toutes les 30 s tant que le fil est visible
  const newestAt = () => {
    let m = 0;
    notes.forEach((ev) => { if (ev.created_at > m) m = ev.created_at; });
    reposts.forEach((r) => { if (r && r.at > m) m = r.at; });
    return m;
  };
  function pollNew() {
    if (!alive || !ready || document.hidden || (following && !groups.length)) return;
    lastPoll = Date.now();
    const since = newestAt();
    if (!since) return;
    subs.splice(0, subs.length, ...subs.filter((x) => !x.closed));
    if (!following) {
      subs.push(globalSub({ kinds: [1], since, limit: 50 }, { onevent: add }));
      return;
    }
    const byRelay = new Map();
    groups.forEach((g) => {
      if (!byRelay.has(g.url)) byRelay.set(g.url, []);
      byRelay.get(g.url).push({ kinds: [1, 6, ARTICLE_KIND], authors: [...g.authors], since, limit: 50 });
    });
    subs.push(pool.subscribe([{ kinds: [1, 6, ARTICLE_KIND] }], { closeOnEose: true, relayFilters: byRelay, onevent: add }));
  }
  const pollTimer = setInterval(pollNew, POLL_MS);
  const onVisible = () => { if (!document.hidden && Date.now() - lastPoll > 10000) pollNew(); };
  document.addEventListener('visibilitychange', onVisible);
  const box = scroller();
  // --- lecture : position, nouvelles notes, pastille
  const boxTop = () => box.getBoundingClientRect().top;
  const cardsOf = () => [...list.children];
  const isNew = (c) => Number(c.dataset.fat) > baseAt && !seen.has(c.dataset.fk);
  function takeAnchor() {
    if (!list.isConnected || list.style.display === 'none') return;
    const bt = boxTop();
    const c = cardsOf().find((x) => x.getBoundingClientRect().bottom > bt + 1);
    anchor = c ? { card: c, off: c.getBoundingClientRect().top - bt } : null;
  }
  function takeAnchorIfTop() { if (scrollTopNow() <= 2) takeAnchor(); }
  // Les cartes qui apparaissent ou changent de hauteur au-dessus de l'écran (nouvelles notes, auteurs, images) ne décalent pas la lecture
  function keepAnchor() {
    if (!alive || restoring || gliding) return;
    if (scrollTopNow() > 2 && anchor?.card.isConnected) {
      const d = anchor.card.getBoundingClientRect().top - boxTop() - anchor.off;
      if (Math.abs(d) >= 1) box.scrollTop += d;
    } else takeAnchor();
  }
  function updatePill() {
    if (!alive || restoring || list.style.display === 'none') return;
    const bt = boxTop();
    let n = 0;
    for (const c of cardsOf()) {
      if (!isNew(c)) continue;
      if (c.getBoundingClientRect().bottom > bt + 1) seen.add(c.dataset.fk);   // entrée dans l'écran (ou en dessous) : vue
      else n++;
    }
    pill.hidden = n === 0;
    if (n) pill.textContent = t(n === 1 ? 'feed.newOne' : 'feed.newMany', { n: n >= NEW_CAP ? `${NEW_CAP}+` : String(n) });
  }
  let frame = 0;
  const onScroll = () => { if (frame) return; frame = requestAnimationFrame(() => { frame = 0; if (restoring) return; takeAnchor(); updatePill(); }); };
  box?.addEventListener('scroll', onScroll, { passive: true });
  const sizeWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { keepAnchor(); updatePill(); }) : null;
  sizeWatch?.observe(list);
  // un clic : une note de plus vers le haut (la plus proche parmi les nouvelles, de la plus ancienne à la plus récente) ; un appui long : tout en haut
  const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Défilement animé (~0,3 s) vers une cible recalculée à chaque image : les cartes au-dessus changent de hauteur en s'affichant, une destination fixe serait manquée
  let gliding = false, glideId = 0;
  const stopGlide = () => { cancelAnimationFrame(glideId); if (gliding) { gliding = false; takeAnchor(); updatePill(); } };
  box?.addEventListener('touchstart', stopGlide, { passive: true });
  box?.addEventListener('wheel', stopGlide, { passive: true });
  function glide(delta) {   // delta() : distance restante à parcourir (px, négative vers le haut)
    cancelAnimationFrame(glideId);
    const end = () => { gliding = false; takeAnchor(); updatePill(); };
    gliding = true;
    if (reduceMotion()) { box.scrollTop += delta(); glideId = requestAnimationFrame(() => { box.scrollTop += delta(); end(); }); return; }
    const t0 = performance.now();
    let prev = 0;
    const frame = (now) => {
      const p = Math.min(1, (now - t0) / 300), e = 1 - (1 - p) ** 3;
      box.scrollTop += p >= 1 ? delta() : delta() * (e - prev) / (1 - prev);
      prev = e;
      if (p >= 1) end(); else glideId = requestAnimationFrame(frame);
    };
    glideId = requestAnimationFrame(frame);
  }
  const goTop = () => glide(() => -box.scrollTop);
  function stepUp() {
    const bt = boxTop();
    let near = null;
    for (const c of cardsOf()) if (isNew(c) && c.getBoundingClientRect().bottom <= bt + 1) near = c;
    if (!near) { goTop(); return; }
    glide(() => near.getBoundingClientRect().top - boxTop());
  }
  let pressTimer = null, longPressed = false;
  pill.addEventListener('pointerdown', () => { longPressed = false; clearTimeout(pressTimer); pressTimer = setTimeout(() => { longPressed = true; goTop(); }, LONG_PRESS_MS); });
  for (const n of ['pointerup', 'pointerleave', 'pointercancel']) pill.addEventListener(n, () => clearTimeout(pressTimer));
  pill.addEventListener('contextmenu', (e) => e.preventDefault());
  pill.addEventListener('click', () => { if (longPressed) { longPressed = false; return; } stepUp(); });

  // --- reprise de la lecture (fil des abonnements, au démarrage de l'application seulement)
  const resumeOn = () => loadSettings().resumeFeed !== false;
  let restoreCount = -1;
  function endRestore() {
    restoring = false; target = null; clearTimeout(restoreTimer);
    list.style.display = '';
    if (got) setHolder(null);
  }
  function giveUp(notFound) {
    if (!restoring) return;
    endRestore();
    baseAt = newestAt() || Infinity;
    if (notFound) toast(t('feed.restoreLost'), { kind: 'warning' });
    scheduleDraw();
  }
  function tryRestore(shown) {
    if (!restoring) return;
    const last = shown[shown.length - 1];
    let i = shown.findIndex((e) => e.key === target.key);
    if (i < 0 && last && last.at <= target.at) i = shown.findIndex((e) => e.at <= target.at);   // note repère disparue : la plus proche par la date
    if (i >= 0) {
      const card = cards.get(shown[i].key);
      endRestore();
      box.scrollTop += card.getBoundingClientRect().top - boxTop();
      takeAnchor();
      requestAnimationFrame(updatePill);
      return;
    }
    if (shown.length >= RESTORE_CAP || shown.length === restoreCount) return giveUp(true);
    restoreCount = shown.length;
    if (!more.disabled) fetchPage(false);
  }
  // Mémorise la note en haut de l'écran (même tout en haut du fil) et la date de la plus récente note déjà lue
  function savePos() {
    if (!following || restoring) return;
    if (!resumeOn()) { writeFeedPos(session.pubkey, null); return; }
    if (!list.isConnected || list.style.display === 'none') return;
    const bt = boxTop(), cs = cardsOf();
    const top = cs.find((c) => c.getBoundingClientRect().bottom > bt + 1);
    if (!top) return;
    const first = cs.find((c) => !isNew(c)) ?? top;
    const at = Number(top.dataset.fat);
    writeFeedPos(session.pubkey, { key: top.dataset.fk, at, topAt: Math.max(at, Number(first.dataset.fat)) });
  }
  const onHide = () => { if (document.hidden) savePos(); };
  document.addEventListener('visibilitychange', onHide);
  addEventListener('pagehide', savePos);
  if (following) {
    const rec = !restoreSpent && resumeOn() ? readFeedPos(session.pubkey) : null;
    restoreSpent = true;
    if (rec) {
      restoring = true; target = rec; baseAt = rec.topAt;
      list.style.display = 'none';
      restoreTimer = setTimeout(() => giveUp(false), 20000);
    }
  }

  function fetchPage(first, only = null) {
    reload.disabled = more.disabled = true;
    if (first) auto.reset();
    const done = () => {
      if (!got) setHolder('empty', tagMode ? 'feed.tag.empty' : relayMode ? 'feed.relay.empty' : following ? 'feed.followingEmpty' : 'feed.empty');
      reload.disabled = more.disabled = false;
      if (got) { ready = true; if (baseAt === Infinity) baseAt = newestAt(); }
      auto.settled();
      if (restoring) { if (got) scheduleDraw(); else giveUp(false); }
    };
    if (!following) {
      subs.push(globalSub({ kinds: [1], limit: PAGE, ...(first || !Number.isFinite(oldest) ? {} : { until: oldest - 1 }) }, { onevent: add, oneose: done }));
      return;
    }
    // modèle outbox : chaque relais n'interroge que les comptes qui y publient
    const byRelay = new Map();
    groups.forEach((g, i) => {
      if (only && !only.includes(i)) return;
      const f = { kinds: [1, 6, ARTICLE_KIND], authors: [...g.authors], limit: PAGE, ...(!first && cursor[i] != null ? { until: cursor[i] - 1 } : {}) };
      if (!byRelay.has(g.url)) byRelay.set(g.url, []);
      byRelay.get(g.url).push(f);
    });
    if (!byRelay.size) { reload.disabled = more.disabled = false; auto.cancel(); return; }
    subs.push(pool.subscribe([{ kinds: [1, 6, ARTICLE_KIND] }], { closeOnEose: true, relayFilters: byRelay, onevent: add, oneose: done }));
  }

  more.addEventListener('click', () => fetchPage(false));
  reload.addEventListener('click', () => { baseAt = Infinity; seen.clear(); fetchPage(true); });

  const stopPublished = state.on('published', (ev) => { if (!relayMode && !tagMode && ev?.kind === 1 && ev.pubkey === session?.pubkey) { if (Number.isFinite(baseAt)) baseAt = Math.max(baseAt, ev.created_at); add(ev); auto.shown(); } });
  const stopProfiles = onProfiles(() => updateAuthors(list));

  // --- démarrage
  if (!following) {
    setHolder('loading', 'state.loading');
    if (!relayMode && !tagMode) latest({ kinds: [1], limit: PAGE }).then((evs) => evs.forEach((ev) => add(ev)));   // cache : seulement hors flux d'un relais (son contenu propre)
    if (tagMode) latest({ kinds: [1], limit: 300 }).then((evs) => evs.filter((e) => e.tags.some((x) => x[0] === 't' && String(x[1]).toLowerCase() === tag)).slice(0, PAGE).forEach((ev) => add(ev)));   // cache : notes déjà vues avec ce hashtag
    if (tagMode) {
      // tes relais de lecture + relais d'amorçage (jamais affichés)
      const mine = pool.status().filter((r) => r.read && r.scope === 'account').map((r) => r.url);
      import('../account.js').then((m) => m.bootRelays()).catch(() => []).then((boot) => {
        if (!alive) return;
        tagUrls = [...new Set([...mine, ...boot].map(normalizeRelayUrl).filter(Boolean))];
        fetchPage(true);
      });
    } else fetchPage(true);
  } else {
    setHolder('loading', 'state.loading');
    const me = session.pubkey;
    const apply = (ev) => {
      if (!alive || ev.kind !== 3 || ev.pubkey !== me || (contacts && ev.created_at <= contacts.created_at)) return;
      const follows = parseContacts(ev);
      const authors = [...new Set([...follows, me])].slice(0, MAX_AUTHORS);
      const same = contacts && contacts.key === authors.join();
      contacts = { created_at: ev.created_at, key: authors.join() };
      followCount = follows.length;
      contactsDone = true;
      if (same) return;
      subs.splice(0).forEach((s) => s.close());
      groups = []; cursor = [];
      authorSet = new Set(authors);
      latest({ kinds: [1, 6, ARTICLE_KIND], limit: 300 }).then((evs) => evs.filter((e) => authorSet.has(e.pubkey)).slice(0, PAGE).forEach((e) => add(e)));
      const mine = pool.status().filter((r) => r.read && r.scope === 'account').map((r) => r.url);
      // 1) affichage immédiat : tes relais de lecture pour tous les comptes suivis (comme avant)
      for (const url of mine) chunkAuthors(authors).forEach((c) => groups.push({ url, authors: new Set(c) }));
      cursor = groups.map(() => null);
      fetchPage(true);
      // 2) puis, sans bloquer, les relais d'écriture des comptes suivis (modèle outbox)
      const my = ++planToken;
      planFor(authors, { mine }).then((plan) => {
        if (!alive || my !== planToken) return;
        const added = [];
        for (const [url, pks] of plan.byRelay) {
          if (mine.includes(url)) continue;   // déjà interrogé pour tous les comptes
          chunkAuthors(pks).forEach((c) => { groups.push({ url, authors: new Set(c) }); cursor.push(null); added.push(groups.length - 1); });
        }
        if (added.length) fetchPage(true, added);
      }).catch(() => {});
    };
    getReplaceable(3, me).then((ev) => ev && apply(ev));
    contactsSub = pool.subscribe([{ kinds: [3], authors: [me], limit: 1 }], {
      closeOnEose: true, onevent: apply,
      oneose: async () => {
        if (contacts) return;
        // Aucune liste trouvée sur tes relais : recherche sur les relais d'amorçage avant de conclure
        try { const b = await lookupLatest(3, me); if (b) apply(b); } catch { /* facultatif */ }
        if (!alive || contacts) return;
        // Aucune liste trouvée : on affiche au moins ses propres notes
        apply({ kind: 3, pubkey: me, created_at: 1, tags: [] });
        setHolder('empty', 'feed.noFollows');
      },
    });
  }

  const noRelays = setTimeout(() => {
    if (relayMode || tagMode) { if (!got) setHolder('empty', tagMode ? 'feed.tag.empty' : 'feed.relay.empty'); return; }
    if (!got && pool.status().every((r) => r.state !== 'open')) setHolder('error', 'feed.noRelays');
  }, 10000);

  return () => {
    savePos();
    document.removeEventListener('visibilitychange', onHide); removeEventListener('pagehide', savePos);
    clearTimeout(restoreTimer);
    alive = false;
    stopPublished(); stopProfiles(); clearTimeout(noRelays); clearTimeout(drawTimer);
    clearInterval(pollTimer); document.removeEventListener('visibilitychange', onVisible); box?.removeEventListener('scroll', onScroll); sizeWatch?.disconnect(); cancelAnimationFrame(glideId);
    subs.forEach((s) => s.close());
    auto.destroy();
    contactsSub?.close();
  };
}

export function placeholder(titleKey) {
  return (main) => main.replaceChildren(pageTitle(titleKey), stateBlock('empty', 'state.soon'));
}
