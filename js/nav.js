// Navigation dans l'application : permet à « Retour » de ne jamais quitter le site (arrivée directe par un lien)
let moves = 0;
export const noteNavigation = () => { moves += 1; };
export const hasInAppHistory = () => moves > 0;
