// Charge un événement remplaçable d'un compte : cache d'abord, puis relais du compte, puis relais d'amorçage (recherche ponctuelle).
// onChange(ev) à chaque version plus récente ; onDone(ev, relaisOuverts) quand les relais du compte ET les relais d'amorçage ont répondu.
// Retourne { close() }.
import { pool } from './relays/pool.js';
import { getReplaceable, putEvent } from './storage/db.js';
import { lookupLatest } from './relays/lookup.js';

export function loadReplaceable(kind, pubkey, onChange, onDone) {
  let cur = null, alive = true, poolDone = false, bootDone = false, open = 0;
  const take = (ev) => {
    if (!alive || ev?.kind !== kind || ev.pubkey !== pubkey || (cur && ev.created_at <= cur.created_at)) return;
    cur = ev;
    onChange(ev);
  };
  const settle = () => { if (alive && poolDone && bootDone) onDone?.(cur, open); };
  getReplaceable(kind, pubkey).then(take);
  const sub = pool.subscribe([{ kinds: [kind], authors: [pubkey], limit: 1 }], {
    closeOnEose: true, onevent: take,
    oneose: () => { poolDone = true; open = pool.status().filter((r) => r.state === 'open').length; settle(); },
  });
  lookupLatest(kind, pubkey).then((ev) => { if (ev) { take(ev); putEvent(ev); } }).catch(() => {}).finally(() => { bootDone = true; settle(); });
  return { close() { alive = false; sub.close(); } };
}
