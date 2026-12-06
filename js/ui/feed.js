import { t } from '../i18n.js';
import { state } from '../state.js';
import { pool } from '../relays/pool.js';
import { latest, getReplaceable } from '../storage/db.js';
import { parseContacts } from '../nostr/contacts.js';
import { onProfiles, requestProfile } from '../profiles.js';
import { saveData } from '../netinfo.js';
import { el, pageTitle, stateBlock, reconcile, scroller, scrollTopNow, scrollToTop } from './common.js';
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
import { createPrefetch } from './prefetch.js';
import { backNodes } from './backbutton.js';
import { signerReady } from '../auth.js';

const PAGE = 30;
const MAX_SHOWN = 300;
const FIRST_SHOWN = 14, SHOW_STEP = 16;   // construction par lots : les premières notes s'affichent tout de suite, la suite pendant les temps libres
const POLL_MS = 30000;     // vérification des nouvelles notes
const PAGE_RELAYS = 8;     // pages suivantes : au plus ce nombre de relais interrogés (tes relais d'abord, puis ceux qui couvrent le plus de comptes)
const NEW_CAP = 200;       // au-delà, la pastille affiche « 200+ »
const MAX_AUTHORS = 1000; // 10 filtres au maximum par abonnement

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
  const pre = createPrefetch();   // préparation des nouvelles notes du dessus (cartes construites et images chargées avant l'insertion)
  const subs = [];
  let alive = true, got = false, drawTimer = null;
  let oldest = Infinity;                 // mode global
  let groups = [], cursor = [], authorSet = null, planToken = 0, mineUrls = new Set(); // mode abonnements : groupes (relais, auteurs), curseur par groupe
  let contacts = null, followCount = 0, contactsDone = false, contactsSub = null;
  let ready = false, mark = Infinity, lastPoll = 0;   // mark : seules les notes plus anciennes sont affichées (les plus récentes attendent derrière la pastille)

  const holder = el('div');
  const list = el('div', { class: 'notes' });
  // Bouton caché : il reste la cible du tirer-pour-actualiser (rechargement complet)
  const reload = el('button', { type: 'button', class: 'btn', 'data-refresh': '', hidden: true }, t('feed.refresh'));
  const pill = el('button', { type: 'button', class: 'new-notes', hidden: true });
  const more = el('button', { type: 'button', class: 'btn' }, t('feed.more'));
  more.hidden = true;
  let renderLimit = FIRST_SHOWN, chunking = false;
  const auto = autoLoad(more, { load: () => fetchPage(false), count: () => notes.size + reposts.size, margin: saveData() ? 0 : 1500, hold: () => chunking });
  const extra = [];
  const articles = new Map();
  const reposts = new Map();   // id du repost -> { ev (note d'origine), by, at }
  if (!session) extra.push(el('p', {}, el('a', { class: 'btn', href: '#/login' }, t('login.cta'))));
  if (relayMode || tagMode) {
    // Bouton « Retour » flottant (10 px sous la barre du haut, 10 px du bord) ; un espace en haut de page garde la première note sous lui
    const heading = pageTitle(tagMode ? 'feed.tag.title' : 'feed.relay.title');
    main.replaceChildren(heading, ...backNodes('#/feed/global'), reload, pill, holder, list, pre.stash, auto.sentinel, auto.endNote, more);
    if (tagMode ? !tagValid : !relayUrl) { holder.replaceChildren(stateBlock('error', tagMode ? 'feed.tag.invalid' : 'feed.relay.invalid')); return undefined; }
    const label = tagMode ? `#${tag}` : relayUrl.replace(/^wss:\/\//, '');   // titre : adresse du relais sans wss://
    const bar = document.querySelector('.topbar-title');
    if (bar) bar.textContent = label;
    heading.textContent = label;
    document.title = `${label} · nostr`;
  } else {
    main.replaceChildren(pageTitle('nav.feed'),
      ...(session ? [] : [el('p', {}, t('feed.global'))]),
      reload, pill, holder, list, pre.stash, auto.sentinel, auto.endNote, more, ...extra);
    if (session) { list.classList.add('notes-top'); mountFeedSwitcher(FEEDS(), following ? 'following' : 'global'); }   // notes-top : la première note touche l'espace de la barre du haut (28 px de padding), sans marge de page en plus
  }
  // Abonnement du fil global : tous tes relais de lecture, ou le seul relais choisi
  const globalSub = (filter, handlers) => {
    const f = tagMode ? { ...filter, '#t': [tag] } : filter;
    const targets = tagMode ? tagUrls : relayUrl ? [relayUrl] : null;
    return pool.subscribe([f], { closeOnEose: true, ...(targets ? { relayFilters: new Map(targets.map((u) => [u, [f]])) } : {}), ...handlers });
  };

  const setHolder = (kind, key) => holder.replaceChildren(...(kind ? [stateBlock(kind, key)] : []));
  const cards = new Map();   // clé -> carte déjà construite (réutilisée à chaque affichage)
  const scheduleDraw = () => { drawTimer ||= setTimeout(draw, 150); };
  function draw() {
    drawTimer = null;
    if (!alive) return;
    const all = [...notes.values()].map((ev) => ({ ev, at: ev.created_at, by: null, key: ev.id }));
    reposts.forEach((r, key) => { if (r) all.push({ ...r, key }); });
    const build = (e) => {
      let card = cards.get(e.key);
      if (!card) { card = noteCard(e.ev, { via: via.get(e.ev.id), repostedBy: e.by, repostedAt: e.at, parent: true }); cards.set(e.key, card); }
      return card;
    };
    const entries = [], held = [];
    let pending = 0;
    for (const e of all) {
      if (e.at > mark) { held.push(e); continue; }
      if (pre.live(e.key) && !pre.ready(e.key, e.ev, build(e))) { pending++; continue; }   // note reçue en direct : elle s'insère quand elle est prête
      entries.push(e);
    }
    pill.hidden = held.length === 0;
    if (held.length) pill.textContent = t(held.length === 1 ? 'feed.newOne' : 'feed.newMany', { n: held.length >= NEW_CAP ? `${NEW_CAP}+` : String(held.length) });
    entries.sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1));
    const shown = entries.slice(0, Math.min(MAX_SHOWN, renderLimit));
    const nodes = shown.map(build);
    const waiting = [...held, ...all.filter((e) => e.at <= mark && pre.live(e.key))];   // retenues derrière la pastille ou en cours de préparation : cartes construites à l'avance
    const keep = new Set(shown.map((e) => e.key));
    waiting.forEach((e) => { keep.add(e.key); pre.stage(build(e)); });
    for (const [k, card] of cards) if (!keep.has(k)) { cards.delete(k); pre.release(card); }
    reconcile(list, nodes);
    updateAuthors(list);
    pre.refresh();
    // reste des notes à construire : lot suivant au prochain temps libre (le chargement de la page suivante attend la fin)
    const wasChunking = chunking;
    chunking = entries.length > shown.length && shown.length < MAX_SHOWN;
    if (chunking) { renderLimit += SHOW_STEP; drawTimer ||= setTimeout(draw, 40); }
    else if (wasChunking) auto.recheck();
    if (pending) scheduleDraw();
  }

  // Événement reçu par la vérification périodique : sa carte est préparée avant d'être affichée
  const addLive = (ev, relay) => {
    const fresh = !notes.has(ev.id) && !reposts.has(ev.id);
    if (fresh) pre.receive(ev.id);
    const r = add(ev, relay);
    if (fresh && !notes.has(ev.id) && !reposts.has(ev.id)) pre.drop(ev.id);   // événement écarté : rien à attendre
    return r;
  };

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
  const release = () => { if (mark !== Infinity) { mark = Infinity; scheduleDraw(); } };
  const atTop = () => list.isConnected && scrollTopNow() < 120;   // page mise de côté : jamais « en haut » (rien ne s'insère au-dessus de ta position)
  function pollNew() {
    if (!alive || !ready || document.hidden || (following && !groups.length)) return;
    lastPoll = Date.now();
    const since = newestAt();
    if (!since) return;
    if (mark === Infinity && !atTop()) mark = since;   // lecteur plus bas dans le fil : rien ne bouge, la pastille compte
    subs.splice(0, subs.length, ...subs.filter((x) => !x.closed));
    if (!following) {
      subs.push(globalSub({ kinds: [1], since, limit: 50 }, { onevent: addLive, oneose: () => { if (atTop()) release(); } }));
      return;
    }
    const byRelay = new Map();
    groups.forEach((g) => {
      if (!byRelay.has(g.url)) byRelay.set(g.url, []);
      byRelay.get(g.url).push({ kinds: [1, 6, ARTICLE_KIND], authors: [...g.authors], since, limit: 50 });
    });
    subs.push(pool.subscribe([{ kinds: [1, 6, ARTICLE_KIND] }], { closeOnEose: true, relayFilters: byRelay, onevent: addLive, oneose: () => { if (atTop()) release(); } }));
  }
  const pollTimer = setInterval(pollNew, POLL_MS);
  const onVisible = () => { if (!document.hidden && Date.now() - lastPoll > 10000) pollNew(); };
  document.addEventListener('visibilitychange', onVisible);
  // revenu tout en haut : les notes en attente s'insèrent
  const box = scroller();
  const onScroll = () => { if (mark !== Infinity && list.isConnected && scrollTopNow() < 20) release(); };
  box?.addEventListener('scroll', onScroll, { passive: true });
  pill.addEventListener('click', () => { release(); scrollToTop(false); });

  // Pages suivantes : tes relais de lecture d'abord, puis les relais temporaires qui couvrent le plus de comptes, 8 relais au plus
  function pageRelaySet() {
    const weight = new Map();
    groups.forEach((g) => weight.set(g.url, (weight.get(g.url) ?? 0) + g.authors.size));
    const ranked = [...weight].sort((a, b) => (Number(mineUrls.has(b[0])) - Number(mineUrls.has(a[0]))) || b[1] - a[1]).slice(0, PAGE_RELAYS);
    return new Set(ranked.map(([url]) => url));
  }

  function fetchPage(first, only = null) {
    reload.disabled = more.disabled = true;
    if (first) auto.reset();
    const done = () => {
      if (!got) setHolder('empty', tagMode ? 'feed.tag.empty' : relayMode ? 'feed.relay.empty' : following ? 'feed.followingEmpty' : 'feed.empty');
      reload.disabled = more.disabled = false;
      if (got) ready = true;
      auto.settled();
    };
    if (!following) {
      subs.push(globalSub({ kinds: [1], limit: PAGE, ...(first || !Number.isFinite(oldest) ? {} : { until: oldest - 1 }) }, { onevent: add, oneose: done }));
      return;
    }
    // modèle outbox : chaque relais n'interroge que les comptes qui y publient
    const byRelay = new Map();
    const pageRelays = first || only ? null : pageRelaySet();
    groups.forEach((g, i) => {
      if (only && !only.includes(i)) return;
      if (pageRelays && !pageRelays.has(g.url)) return;
      const f = { kinds: [1, 6, ARTICLE_KIND], authors: [...g.authors], limit: PAGE, ...(!first && cursor[i] != null ? { until: cursor[i] - 1 } : {}) };
      if (!byRelay.has(g.url)) byRelay.set(g.url, []);
      byRelay.get(g.url).push(f);
    });
    if (!byRelay.size) { reload.disabled = more.disabled = false; auto.cancel(); return; }
    subs.push(pool.subscribe([{ kinds: [1, 6, ARTICLE_KIND] }], { closeOnEose: true, relayFilters: byRelay, onevent: add, oneose: done }));
  }

  more.addEventListener('click', () => fetchPage(false));
  reload.addEventListener('click', () => { mark = Infinity; fetchPage(true); });

  const stopPublished = state.on('published', (ev) => { if (!relayMode && !tagMode && ev?.kind === 1 && ev.pubkey === session?.pubkey) { mark = Infinity; add(ev); auto.shown(); } });
  // Une page mise de côté (retirée du document) n'est pas mise à jour : le travail est refait une seule fois à son retour
  let stale = false;
  const stopProfiles = onProfiles(() => {
    if (!list.isConnected) { stale = true; setTimeout(onRestored, 400); return; }   // page de côté (ou pas encore affichée) : refait plus tard
    updateAuthors(list); pre.refresh(); if (pre.waiting) scheduleDraw();
  });
  function onRestored() { if (stale && list.isConnected) { stale = false; updateAuthors(list); pre.refresh(); if (pre.waiting) scheduleDraw(); } }
  document.addEventListener('page:restored', onRestored);

  // --- démarrage : « Chargement… » reste affiché jusqu'à ce que le signeur distant soit prêt (4 s au plus)
  function startFeed() {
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
      mineUrls = new Set(mine);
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
  }
  setHolder('loading', 'state.loading');
  signerReady(4000).then(() => { if (alive) startFeed(); });

  const noRelays = setTimeout(() => {
    if (relayMode || tagMode) { if (!got) setHolder('empty', tagMode ? 'feed.tag.empty' : 'feed.relay.empty'); return; }
    if (!got && pool.status().every((r) => r.state !== 'open')) setHolder('error', 'feed.noRelays');
  }, 10000);

  return () => {
    alive = false;
    stopPublished(); stopProfiles(); document.removeEventListener('page:restored', onRestored); clearTimeout(noRelays); clearTimeout(drawTimer);
    clearInterval(pollTimer); document.removeEventListener('visibilitychange', onVisible); box?.removeEventListener('scroll', onScroll);
    subs.forEach((s) => s.close());
    auto.destroy();
    contactsSub?.close();
  };
}

export function placeholder(titleKey) {
  return (main) => main.replaceChildren(pageTitle(titleKey), stateBlock('empty', 'state.soon'));
}
