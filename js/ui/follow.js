// Suivre / Retirer : logique partagée par la page de profil et les cartes de la recherche.
// Ta liste d'abonnements (kind 3) est chargée sur tes relais ET les relais d'amorçage ; tant que la recherche n'est pas finie,
// aucun bouton ne publie (une liste non retrouvée serait écrasée).
import { t } from '../i18n.js';
import { pool } from '../relays/pool.js';
import { putEvent } from '../storage/db.js';
import { parseContacts, buildContactsTemplate } from '../nostr/contacts.js';
import { getSigner } from '../auth.js';
import { loadReplaceable } from '../replaceable.js';
import { el } from './common.js';
import { icon } from './icons.js';

// Pastille d'action : icône SVG + libellé, largeur fixe identique pour toutes (css .p-abtn) ; pleine ou en contour selon l'état
export function setAbtn(b, name, label, { fill = false, title = label } = {}) {
  b.replaceChildren(icon(name, 15), el('span', {}, label));
  b.classList.toggle('p-abtn-fill', fill);
  b.title = title; b.setAttribute('aria-label', title);
}

// say(texte, genre) : retour affiché à l'utilisateur (genre : true = erreur, 'ok' = succès).
export function followController(me, say = () => {}) {
  let mine = null, mineReady = false, mineRelays = 0, confirmEmpty = false, busy = false;
  const watchers = new Set();
  const repaint = () => watchers.forEach((fn) => fn());
  const sub = me ? loadReplaceable(3, me, (ev) => { mine = ev; repaint(); }, (ev, open) => { mineReady = true; mineRelays = open; repaint(); }) : null;
  const isFollowing = (pk) => !!mine && parseContacts(mine).includes(pk);
  // État affichable d'un bouton pour le compte pk
  const view = (pk) => {
    const unavailable = mineReady && !mine && mineRelays === 0;
    const on = isFollowing(pk) && !confirmEmpty;
    return {
      disabled: busy || (!mine && !mineReady) || unavailable,
      on,
      short: busy ? '…' : confirmEmpty ? t('people.confirm') : on ? t('people.remove') : t('profile.follow'),
      full: busy ? t('state.loading') : unavailable ? t('profile.follow.unavailable') : confirmEmpty ? t('profile.follow.confirm') : on ? t('profile.unfollow') : t('profile.follow'),
    };
  };
  async function toggle(target) {
    const signer = getSigner();
    if (!signer || busy) return;
    if (!mine && !confirmEmpty) { confirmEmpty = true; say(t('profile.follow.empty'), true); repaint(); return; }
    confirmEmpty = false; busy = true; repaint(); say('');
    try {
      const tpl = buildContactsTemplate(mine, isFollowing(target) ? 'unfollow' : 'follow', target);
      if (!tpl) { say(t('profile.follow.nochange')); return; }
      const signed = await signer.signEvent(tpl);
      const results = await pool.publish(signed);
      const ok = results.filter((r) => r.ok).length;
      if (!ok) { say(t('profile.follow.failed', { reason: results[0]?.message || 'aucun relais' }), true); return; }
      mine = signed; putEvent(signed);
      say(t('profile.follow.done', { ok, total: results.length }), 'ok');
    } catch { say(t('profile.follow.signFail'), true); }
    finally { busy = false; repaint(); }
  }
  const watch = (fn) => { watchers.add(fn); return () => watchers.delete(fn); };
  // Petit bouton d'une ligne de liste (texte seul) ; absent sur ta ligne et sans application de signature
  const rowAction = (pk, label) => {
    if (!me || pk === me || !getSigner()) return null;
    const b = el('button', { type: 'button', class: 'btn-row' });
    const paint = () => {
      const v = view(pk);
      b.disabled = v.disabled;
      b.textContent = v.short;
      b.classList.toggle('btn-row-fill', !v.on);
      b.setAttribute('aria-label', `${v.short} ${label?.() ?? ''}`.trim());
    };
    paint();
    b.addEventListener('click', () => toggle(pk));
    return { node: b, dispose: watch(paint) };
  };
  // Bouton « pastille » identique à celui de la page de profil ; null sans signeur ni compte, ou sur ta propre carte
  const pillButton = (pk) => {
    if (!me || pk === me || !getSigner()) return null;
    const b = el('button', { type: 'button', class: 'p-abtn' });
    const paint = () => { const v = view(pk); b.disabled = v.disabled; setAbtn(b, v.on ? 'userminus' : 'userplus', v.short, { fill: !v.on, title: v.full }); };
    paint();
    b.addEventListener('click', () => toggle(pk));
    return { node: b, dispose: watch(paint) };
  };
  return { view, toggle, watch, rowAction, pillButton, isFollowing, close: () => { sub?.close(); watchers.clear(); } };
}
