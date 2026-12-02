// Suggestions de comptes sous le champ de saisie : on tape « @cla », on choisit un compte ; le champ affiche « @Clara »,
// la mention nostr:npub… n'est écrite qu'à la publication (voir expand). Recherche locale (cache des profils) : aucune requête par lettre.
import { t } from '../i18n.js';
import { state } from '../state.js';
import { el } from './common.js';
import { cachedProfiles, requestProfile, onProfiles } from '../profiles.js';
import { getReplaceable } from '../storage/db.js';
import { parseContacts } from '../nostr/contacts.js';
import { MAX_NOTE_CHARS } from '../nostr/compose.js';
import { mentionQuery, rankProfiles, mentionLabel, expandMentions, profileName, profileSub } from '../nostr/mentions.js';

let follows = null, followsFor = null;   // comptes suivis (chargés une fois, à la première frappe de « @ »)
async function loadFollows(me) {
  if (followsFor === me) return;
  followsFor = me;
  try {
    const list = parseContacts(await getReplaceable(3, me));
    follows = new Set(list);
    list.slice(0, 300).forEach((pk) => requestProfile(pk));   // leurs profils arrivent par lots ; la liste se met à jour toute seule
  } catch { follows = new Set(); }
}

function rowAvatar(pk, profile) {
  const av = el('span', { class: 'avatar', 'aria-hidden': 'true', 'data-av': pk });
  if (profile?.picture && state.get('settings')?.loadMedia) {
    const img = el('img', { src: profile.picture, alt: '', width: 32, height: 32, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => img.remove());
    av.append(img);
  }
  return av;
}

export function attachMentions(area) {
  const labels = new Map();   // « @Nom » choisi → clé publique
  const list = el('ul', { class: 'mention-list', role: 'listbox', id: `${area.id}-mentions`, hidden: '' });
  let items = [], active = 0, token = null, stopProfiles = null;
  area.setAttribute('aria-controls', list.id); area.setAttribute('aria-autocomplete', 'list'); area.setAttribute('aria-expanded', 'false');

  const hide = () => { list.hidden = true; area.setAttribute('aria-expanded', 'false'); area.removeAttribute('aria-activedescendant'); };
  const stop = () => { stopProfiles?.(); stopProfiles = null; token = null; items = []; hide(); };
  const paint = () => {
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', i === active ? 'true' : 'false'));
    const cur = list.children[active];
    if (cur) { area.setAttribute('aria-activedescendant', cur.id); cur.scrollIntoView?.({ block: 'nearest' }); }
  };
  const render = () => {
    list.setAttribute('aria-label', `${t('mention.list')} (${items.length})`);
    list.replaceChildren(...items.map((it, i) => {
      const li = el('li', { role: 'option', class: 'mention-opt', id: `${list.id}-${i}`, 'aria-selected': 'false' }, rowAvatar(it.pk, it.profile),
        el('span', { class: 'mo-text' }, el('span', { class: 'mo-name' }, profileName(it.profile, it.pk)), el('span', { class: 'mo-sub' }, profileSub(it.profile, it.pk))));
      li.addEventListener('mousedown', (e) => e.preventDefault());   // le champ garde le focus : le clavier reste ouvert
      li.addEventListener('click', () => pick(i));
      return li;
    }));
    list.hidden = false; area.setAttribute('aria-expanded', 'true');
    paint();
  };

  function update() {
    const caret = area.selectionStart;
    const q = area.selectionEnd === caret ? mentionQuery(area.value, caret) : null;
    if (!q) { stop(); return; }
    const me = state.get('session')?.pubkey;
    if (me && followsFor !== me) loadFollows(me).then(() => { if (token) update(); });
    if (!token || token.start !== q.start || token.query !== q.query) active = 0;
    token = q;
    stopProfiles ||= onProfiles(update);
    items = rankProfiles(cachedProfiles(), q.query, follows ?? new Set());
    if (!items.length) { hide(); return; }
    active = Math.min(active, items.length - 1);
    render();
  }

  function pick(i) {
    const it = items[i];
    if (!it || !token) return;
    const label = mentionLabel(it.profile, it.pk, labels);
    const v = area.value, caret = area.selectionStart;
    const before = v.slice(0, token.start), after = v.slice(caret);
    const ins = label + (/^\s/.test(after) ? '' : ' ');
    if ([...(before + ins + after)].length > MAX_NOTE_CHARS) { stop(); return; }
    labels.set(label, it.pk);
    area.value = before + ins + after;
    const pos = before.length + ins.length;
    area.setSelectionRange(pos, pos);
    stop();
    area.dispatchEvent(new Event('input'));
    area.focus();
  }

  area.addEventListener('input', update);
  area.addEventListener('click', update);
  area.addEventListener('keyup', (e) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) update(); });
  area.addEventListener('blur', () => { setTimeout(stop, 120); });
  area.addEventListener('keydown', (e) => {
    if (list.hidden || e.isComposing) return;
    const n = items.length;
    if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % n; paint(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + n) % n; paint(); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(active); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); hide(); }
  });

  return { list, expand: (text) => expandMentions(text, labels), clear: () => { labels.clear(); stop(); } };
}
