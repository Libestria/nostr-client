// Fenêtre Liquid de choix d'une réaction (NIP-25) : recherche, derniers emojis utilisés, emojis courants sur Nostr, puis le catalogue par catégories.
// Le ❤️ envoie le « + » classique, compris par tous les clients ; les autres envoient l'emoji lui-même.
// Le catalogue (data/emoji.json, ~44 Ko) n'est chargé qu'à la première ouverture.
import { t } from '../i18n.js';
import { el } from './common.js';
import { openSheet } from './listwindow.js';

export const REACTION_EMOJIS = [
  '❤️', '🧡', '💜', '💛', '💙', '🫶', '🙏', '🤝',
  '👍', '🤙', '👏', '🙌', '💪', '🫡', '🫂', '✅',
  '⚡', '🟠', '🚀', '🔥', '💯', '🎉', '🍻', '☕',
  '😂', '🤣', '😆', '😅', '😍', '🥰', '😎', '🤩',
  '😮', '🤯', '🤔', '👀', '😢', '🥹', '🤗', '🫠',
];
const RECENT_KEY = 'nostr-recent-emojis';
const RECENT_MAX = 16;
const isHeart = (e) => e.replace(/️/g, '') === '❤';

export function recentEmojis() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(list) ? list.filter((e) => typeof e === 'string' && e.length <= 16).slice(0, RECENT_MAX) : [];
  } catch { return []; }
}
function remember(e) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([e, ...recentEmojis().filter((x) => x !== e)].slice(0, RECENT_MAX))); } catch { /* stockage indisponible */ }
}

let catalog = null;   // { cats: [{ id, items: [{ e, k }] }] }
async function loadCatalog() {
  if (catalog) return catalog;
  const res = await fetch(new URL('../../data/emoji.json', import.meta.url));
  if (!res.ok) throw new Error('emoji');
  const data = await res.json();
  catalog = { cats: data.cats.map((c) => ({ id: c.id, items: c.e.map((s) => { const i = s.indexOf(' '); return { e: s.slice(0, i), k: s.slice(i + 1) }; }) })) };
  return catalog;
}

const btn = (e, label = null) => el('button', { type: 'button', class: 'emoji-btn', 'data-e': e, ...(label ? { 'aria-label': label } : {}) }, e);
const grid = (list, label) => el('div', { class: 'emoji-grid', role: 'group', ...(label ? { 'aria-label': label } : {}) }, ...list.map((e) => btn(e)));
const section = (title, content) => el('section', { class: 'emoji-sec' }, el('h3', { class: 'emoji-title' }, title), content);

// onPick(symbole) : '+' pour le cœur, sinon l'emoji ; la fenêtre se ferme avant l'appel.
export function openReactionPicker(opener, onPick) {
  let dlg = null;
  const search = el('input', { type: 'search', class: 'emoji-search', placeholder: t('react.search'), 'aria-label': t('react.search'), autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search' });
  const scroll = el('div', { class: 'emoji-scroll' });
  const browse = el('div', { class: 'emoji-browse' });
  const results = el('div', { class: 'emoji-results', hidden: '' });
  scroll.append(browse, results);

  const recent = recentEmojis();
  if (recent.length) browse.append(section(t('react.recent'), grid(recent)));
  browse.append(section(t('react.common'), grid(REACTION_EMOJIS)));
  const loading = el('p', { class: 'hint emoji-note', role: 'status' }, t('react.loading'));
  browse.append(loading);

  loadCatalog().then((cat) => {
    loading.remove();
    for (const c of cat.cats) browse.append(section(t(`react.cat.${c.id}`), grid(c.items.map((i) => i.e))));
  }).catch(() => { loading.textContent = t('react.error'); });

  const runSearch = async () => {
    const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    browse.hidden = words.length > 0; results.hidden = words.length === 0;
    if (!words.length) { results.replaceChildren(); return; }
    let cat;
    try { cat = await loadCatalog(); } catch { results.replaceChildren(el('p', { class: 'hint emoji-note' }, t('react.error'))); return; }
    if (search.value.trim().toLowerCase().split(/\s+/).join(' ') !== words.join(' ')) return;   // saisie dépassée
    const found = cat.cats.flatMap((c) => c.items).filter((i) => words.every((w) => i.k.includes(w))).slice(0, 120).map((i) => i.e);
    results.replaceChildren(found.length ? grid(found, t('react.results')) : el('p', { class: 'hint emoji-note', role: 'status' }, t('react.none')));
  };
  let timer = 0;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(runSearch, 120); });

  scroll.addEventListener('click', (ev) => {
    const b = ev.target.closest?.('.emoji-btn');
    if (!b) return;
    const e = b.dataset.e;
    remember(e);
    dlg.close();
    onPick(isHeart(e) ? '+' : e);
  });

  dlg = openSheet({ title: t('react.title'), body: el('div', { class: 'emoji-body' }, el('div', { class: 'emoji-bar' }, search), scroll), opener, cls: 'react-window', onClose: () => clearTimeout(timer) });
  return dlg;
}
