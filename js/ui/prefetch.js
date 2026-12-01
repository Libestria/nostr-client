import { getCached } from '../profiles.js';
import { el } from './common.js';
import { updateAuthors } from './note.js';

// Préparation des nouvelles notes du fil (celles qui arrivent au-dessus) : leur carte est construite et leurs images sont chargées
// avant qu'elles soient insérées dans la liste, pour qu'elles apparaissent complètes et sans décalage.
// (Le préchargement des notes du dessous est dans autoload.js.)
const SETTLE_MS = 600;   // une note reçue en direct attend au plus ce délai que son profil et ses images soient prêts

export function createPrefetch() {
  // Réserve hors écran, gardée dans la page : les notes citées et les parentes se chargent normalement dans ces cartes
  const stash = el('div', { class: 'feed-stash', 'aria-hidden': 'true', inert: '' });
  const received = new Map();   // clé -> heure de réception des notes arrivées en direct, pas encore insérées

  // Prête : le profil de l'auteur est connu et les images de la carte sont chargées
  const cardReady = (ev, card) => !!getCached(ev.pubkey) && [...card.querySelectorAll('img')].every((i) => i.complete);
  // Images de la réserve : chargées tout de suite (et décodées) au lieu d'attendre l'entrée à l'écran
  const warm = () => stash.querySelectorAll('img').forEach((i) => { if (i.loading !== 'eager') { i.loading = 'eager'; i.decode?.().catch(() => {}); } });

  return {
    stash,
    receive: (key) => received.set(key, Date.now()),   // note reçue en direct
    drop: (key) => received.delete(key),               // note écartée : rien à attendre
    live: (key) => received.has(key),                  // en attente d'être insérée
    get waiting() { return received.size; },
    // La note peut-elle s'insérer ? Oui quand elle est prête ou après SETTLE_MS ; elle cesse alors d'être suivie.
    ready(key, ev, card) {
      const t0 = received.get(key);
      if (t0 === undefined) return true;
      if (Date.now() - t0 < SETTLE_MS && !cardReady(ev, card)) return false;
      received.delete(key);
      return true;
    },
    stage(card) { if (!card.isConnected) stash.append(card); },        // carte construite à l'avance, gardée hors écran
    release(card) { if (card.parentNode === stash) card.remove(); },   // carte devenue inutile
    refresh() { updateAuthors(stash); warm(); },                       // noms, avatars et images de la réserve
  };
}
