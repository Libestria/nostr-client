> **Organisation du code (depuis M126).** Le code distribué tient en un seul fichier, `app.js` (point d'entrée : démarrage du navigateur, `verify-worker.js` pour la vérification des signatures dans un worker). Il est organisé en sections délimitées par un commentaire `// js/<chemin>.js`, qui reprennent l'ancien découpage en modules décrit ci-dessous (un module = une responsabilité) : chaque section est modifiée directement dans `app.js`. Les styles sont dans `css/app.css`. Les tests chargent les sections par leur nom (`nostr_nip19`, `ui_note`…) exposé en fin de fichier.

# Architecture

- `index.html` : page unique, CSP en `<meta>`, routage par hash (`#/feed`, `#/profile/…`, `#/dm`, `#/settings`…).
- `js/main.js` : point d'entrée, routeur, initialisation des modules, badges.
- `js/nostr/` : couche protocole **pure** (aucun accès au DOM) : clés, NIP-19, événements, NIP-05, NIP-44/17 (`dm.js`), NIP-57, NIP-47, sourdine, notifications, recherche, sauvegarde.
- `js/relays/` : pool de relais (reconnexion à backoff exponentiel, déduplication, NIP-42), abonnements, requêtes ponctuelles, NWC, recherche.
- `js/*.js` (dms, zap, wallet, mute, notifications, queue, publish…) : logique applicative, état et événements.
- `js/ui/` : rendu en JavaScript natif. Le contenu externe passe **uniquement** par `textContent` via l'assistant `el()`.
- `js/storage/` : réglages (localStorage), cache et DM (IndexedDB v2), coffre chiffré (`vault.js`).
- `vendor/` : nostr-tools, version exacte épinglée, servie localement (pas de CDN).
- `data/` : relais, traductions FR / EN.
- `sw.js` : service worker (réseau d'abord, coque hors ligne). `manifest.json` : PWA.

Principes : un module = une responsabilité ; abonnements fermés dès qu'inutiles ; `limit`/`since`/`until` systématiques ; signatures vérifiées hors du fil principal.
