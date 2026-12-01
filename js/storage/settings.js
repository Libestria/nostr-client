import { normalizeServerUrl, DEFAULT_SERVERS, MAX_SERVERS } from '../nostr/blossom.js';
import { validTemplate, DEFAULT_SERVICE, LEGACY_SERVICE } from '../nostr/linkpreview.js';
// Réglages locaux : JSON versionné dans localStorage.
const KEY = 'nostr-client:settings';
const VERSION = 1;
const THEMES = ['auto', 'light', 'dark'];
const LANGS = ['fr', 'en'];

export const defaults = () => ({
  version: VERSION,
  theme: 'dark',
  lang: (navigator.language || '').startsWith('fr') ? 'fr' : 'en',
  loadMedia: true,
  linkPreviews: true,
  shareClient: true,
  threadMode: 'flat',
  previewService: DEFAULT_SERVICE,
  browserNotify: false,
  mediaServers: [...DEFAULT_SERVERS],
  mediaServersSet: false,   // vrai dès que l'utilisateur a modifié ou importé la liste (sinon elle peut être reprise de sa liste Nostr)
  mirrorMedia: false,
  muted: { pubkeys: [], words: [], events: [] },
});

// Liste ordonnée de serveurs Blossom : adresses valides, sans doublon, 8 au plus ; null si rien d'utilisable (on garde alors la liste par défaut)
function cleanServers(v) {
  if (!Array.isArray(v)) return null;
  const out = [];
  for (const x of v) { const u = normalizeServerUrl(x); if (u && !out.includes(u) && out.length < MAX_SERVERS) out.push(u); }
  return out.length ? out : null;
}
export const mediaServers = (s) => cleanServers(s?.mediaServers) ?? [...DEFAULT_SERVERS];

function normalize(raw) {
  const d = defaults();
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    version: VERSION,
    theme: THEMES.includes(s.theme) ? s.theme : d.theme,
    lang: LANGS.includes(s.lang) ? s.lang : d.lang,
    loadMedia: typeof s.loadMedia === 'boolean' ? s.loadMedia : d.loadMedia,
    shareClient: typeof s.shareClient === 'boolean' ? s.shareClient : d.shareClient,
    threadMode: s.threadMode === 'nested' ? 'nested' : 'flat',
    linkPreviews: typeof s.linkPreviews === 'boolean' ? s.linkPreviews : d.linkPreviews,
    previewService: validTemplate(s.previewService) && s.previewService !== LEGACY_SERVICE ? s.previewService : d.previewService,
    browserNotify: typeof s.browserNotify === 'boolean' ? s.browserNotify : d.browserNotify,
    mediaServers: cleanServers(s.mediaServers) ?? d.mediaServers,
    mediaServersSet: s.mediaServersSet === true,
    mirrorMedia: s.mirrorMedia === true,
    muted: {
      pubkeys: Array.isArray(s.muted?.pubkeys) ? s.muted.pubkeys : [],
      words: Array.isArray(s.muted?.words) ? s.muted.words : [],
      events: Array.isArray(s.muted?.events) ? s.muted.events : [],
    },
  };
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    return normalize(raw ? JSON.parse(raw) : null);
  } catch {
    return defaults();
  }
}

export function updateSettings(patch) {
  const next = normalize({ ...loadSettings(), ...patch });
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* stockage indisponible */ }
  return next;
}
