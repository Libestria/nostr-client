// Économie de données : demandée par le navigateur (Save-Data) ou connexion très lente. Safari n'expose pas ces informations.
export function saveData() {
  const c = typeof navigator !== 'undefined' ? navigator.connection : null;
  return !!c && (c.saveData === true || /(^|-)2g$/.test(c.effectiveType || ''));
}

// Dimensions annoncées par l'auteur (NIP-92, étiquettes « imeta ») : url → { w, h }, pour réserver la place d'une image avant son chargement
export function imetaDims(tags) {
  const map = new Map();
  for (const tag of Array.isArray(tags) ? tags : []) {
    if (tag?.[0] !== 'imeta') continue;
    let url = null, dim = null;
    for (const part of tag.slice(1)) {
      if (typeof part !== 'string') continue;
      if (part.startsWith('url ')) url = part.slice(4).trim();
      else if (part.startsWith('dim ')) dim = /^(\d{1,5})x(\d{1,5})$/.exec(part.slice(4).trim());
    }
    if (url && dim && +dim[1] > 0 && +dim[2] > 0) map.set(url, { w: +dim[1], h: +dim[2] });
  }
  return map;
}
