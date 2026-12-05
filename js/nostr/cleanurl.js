// Nettoyage des liens collés : retire les paramètres de suivi connus, laisse tous les autres intacts (v=, q=, t= d'une vidéo…).
// Le lien n'est pas réécrit par URL() : seule la chaîne est modifiée, pour ne rien changer d'autre (pas de « / » ajouté, pas de ré-encodage).
const EXACT = new Set(['fbclid', 'gclid', 'gclsrc', 'dclid', 'wbraid', 'gbraid', 'msclkid', 'yclid', 'twclid', 'ttclid', 'mc_eid', 'mc_cid', 'igshid', 'igsh', 'ref_src', 'ref_url', '_ga', '_gl', '_hsenc', '_hsmi', 'mkt_tok', 'vero_id', 'oly_enc_id', 'oly_anon_id', 'trk', 'trkcampaign', 'fb_action_ids', 'fb_action_types', 'fb_source', 's_cid']);
const PREFIX = ['utm_', 'mtm_', 'pk_', 'hsa_'];
// Paramètres de suivi propres à certains sites : « si » (YouTube, Spotify), « s » et « t » des liens de messages X
const SITE = [
  { host: /(^|\.)(youtube\.com|youtu\.be|spotify\.com)$/i, keys: ['si'] },
  { host: /(^|\.)(x\.com|twitter\.com)$/i, keys: ['s', 't'], path: /\/status\//i },
];

const decode = (k) => { try { return decodeURIComponent(k.replace(/\+/g, ' ')); } catch { return k; } };

function isTracking(key, host, path) {
  const k = decode(key).toLowerCase();
  if (EXACT.has(k) || PREFIX.some((p) => k.startsWith(p))) return true;
  return SITE.some((s) => s.host.test(host) && s.keys.includes(k) && (!s.path || s.path.test(path)));
}

// Nettoie une adresse http(s) ; renvoie la chaîne d'origine si elle n'en est pas une ou s'il n'y a rien à retirer.
export function cleanUrl(url) {
  const m = /^(https?:\/\/)([^/?#\s]+)([^?#\s]*)(\?[^#\s]*)?(#\S*)?$/i.exec(url);
  if (!m || !m[4]) return url;
  const [, scheme, authority, path, query, hash = ''] = m;
  const host = authority.replace(/^.*@/, '').replace(/:\d+$/, '');
  const kept = query.slice(1).split('&').filter((p) => p && !isTracking(p.split('=')[0], host, path));
  return `${scheme}${authority}${path}${kept.length ? `?${kept.join('&')}` : ''}${hash}`;
}

// Nettoie tous les liens d'un texte (ponctuation finale « . , ; : ! ? ) » laissée en place).
export function cleanText(text) {
  return String(text).replace(/https?:\/\/[^\s<>"]+/gi, (u) => {
    const tail = /[.,;:!?)\]}'»]+$/.exec(u)?.[0] ?? '';
    return cleanUrl(tail ? u.slice(0, -tail.length) : u) + tail;
  });
}
