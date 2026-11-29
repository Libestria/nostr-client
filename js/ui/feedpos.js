// Position de lecture du fil des abonnements : identifiant et date de la note en haut de l'écran quand on a quitté l'application,
// et date de la note la plus récente alors affichée. Stockage local de l'appareil, par compte ; aucune donnée sensible.
const key = (pubkey) => `nostr-client:feedpos:${pubkey}`;

export function readFeedPos(pubkey) {
  try {
    const v = JSON.parse(localStorage.getItem(key(pubkey)) ?? 'null');
    if (!v || typeof v.key !== 'string' || !/^[0-9a-f]{64}$/.test(v.key) || !Number.isInteger(v.at) || v.at <= 0) return null;
    return { key: v.key, at: v.at, topAt: Number.isInteger(v.topAt) && v.topAt >= v.at ? v.topAt : Infinity };
  } catch { return null; }
}

// rec = null : lecteur en haut du fil, rien à reprendre
export function writeFeedPos(pubkey, rec) {
  try {
    if (!rec) localStorage.removeItem(key(pubkey));
    else localStorage.setItem(key(pubkey), JSON.stringify({ key: rec.key, at: rec.at, topAt: rec.topAt }));
  } catch { /* stockage indisponible */ }
}
