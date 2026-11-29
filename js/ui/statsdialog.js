// Fenêtre (dialog natif, focus piégé et Échap gérés par le navigateur) listant le détail d'une statistique d'une note.
import { t } from '../i18n.js';
import { onProfiles } from '../profiles.js';
import { el, timeAgo, returnFocus, closeButton } from './common.js';
import { authorLink, updateAuthors } from './note.js';
import { compact } from '../nostr/stats.js';

const MAX_SHOWN = 200;
const lang = () => document.documentElement.lang || 'fr';

const row = (from, right, body) => el('li', { class: 'sd-item' },
  el('div', { class: 'sd-head' }, authorLink(from), right ? el('span', { class: 'sd-right' }, right) : null), body ?? null);

// Ligne cliquable en entier : avatar + nom, ancienneté dessous (le lien du nom couvre toute la ligne).
const linkRow = (from, at) => el('li', { class: 'sd-item sd-link sd-react' },
  el('div', { class: 'sd-who' }, authorLink(from), at ? el('span', { class: 'sd-age' }, timeAgo(at)) : null));

// Réactions : avatar + nom, ancienneté dessous, emoji à droite ; toute la ligne ouvre le profil.
const reactRow = (r) => el('li', { class: 'sd-item sd-link sd-react' },
  el('div', { class: 'sd-who' }, authorLink(r.from), el('span', { class: 'sd-age' }, timeAgo(r.at))),
  el('span', { class: 'sd-right', 'aria-label': r.emoji === '+' ? '♥' : r.emoji }, r.emoji === '+' ? '♥' : r.emoji));
// Zaps : avatar + nom + ancienneté à gauche, montant à droite, message dessous en texte simple.
const zapRow = (z) => el('li', { class: 'sd-item sd-link sd-zap' },
  el('div', { class: 'sd-react' },
    el('div', { class: 'sd-who' }, authorLink(z.from), z.at ? el('span', { class: 'sd-age' }, timeAgo(z.at)) : null),
    el('span', { class: 'sd-right' }, `⚡ ${compact(z.sats, lang()) || z.sats} sats`)),
  z.comment ? el('p', { class: 'sd-msg' }, z.comment) : null);
const recent = (list, at) => [...list].sort((a, b) => (at(b) || 0) - (at(a) || 0));

const BUILDERS = {
  replies: (d) => recent(d.repliers, (r) => r.at).map((r) => linkRow(r.from, r.at)),
  reactions: (d) => recent(d.reactors, (r) => r.at).map(reactRow),
  reposts: (d) => recent(d.reposters, (r) => r.at).map((r) => linkRow(r.from, r.at)),
  quotes: (d) => recent(d.quoted, (e) => e.created_at).map((e) => linkRow(e.pubkey, e.created_at)),
  zaps: (d) => recent(d.zaps, (z) => z.at).map(zapRow),
};

// key : 'reactions' | 'reposts' | 'quotes' | 'zaps' ; getData() → données à jour. Retourne { update } pour rafraîchir à l'arrivée de nouvelles données.
export function openStatsDialog(key, getData, opener) {
  const list = el('ul', { class: 'sd-list' });
  const title = el('h2', { id: `sd-title-${key}` }, t(`note.stat.${key}`));
  const close = closeButton(t('zap.close'));
  const dlg = el('dialog', { class: 'stats-dialog', 'aria-labelledby': title.id, tabindex: '-1', autofocus: '' }, el('div', { class: 'sd-bar' }, title, close), list);
  const fill = () => {
    const items = BUILDERS[key](getData()).slice(0, MAX_SHOWN);
    list.replaceChildren(...(items.length ? items : [el('li', { class: 'hint' }, t('stats.empty'))]));
    updateAuthors(list);
  };
  const stop = onProfiles(() => { if (dlg.isConnected) updateAuthors(list); });
  const done = () => { stop(); dlg.remove(); returnFocus(opener); };
  close.addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', done);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });   // clic sur le fond
  document.body.append(dlg);
  fill();
  if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
  dlg.focus();
  return { update: () => { if (dlg.isConnected) fill(); } };
}
