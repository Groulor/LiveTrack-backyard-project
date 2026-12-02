// Simulation de la course, en attendant les vraies positions GPS.
// Une backyard : départ toutes les heures pile depuis 17:00, 20 boucles au maximum,
// un coureur qui n'est pas revenu au corral avant la cloche est éliminé.

const PRENOMS = ['Hugo', 'Léa', 'Camille', 'Tom', 'Inès', 'Jules', 'Manon', 'Arthur', 'Chloé', 'Nathan', 'Zoé', 'Théo',
  'Lucie', 'Paul', 'Emma', 'Maxime', 'Sarah', 'Antoine', 'Julie', 'Clément', 'Laura', 'Romain', 'Clara', 'Baptiste',
  'Anaïs', 'Victor', 'Margaux', 'Quentin', 'Elsa', 'Bastien', 'Juliette', 'Simon', 'Pauline', 'Adrien', 'Lisa', 'Louis'];
const INITIALES = 'ABCDEFGHJKLMNPRSTV';
export const HEURE_DEPART = 17;
export const BOUCLES_MAX = 20;

function aleatoire(graine) {
  let s = graine;
  return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

export function creerCoureurs(nombre = 72) {
  const r = aleatoire(42);
  return Array.from({ length: nombre }, (_, i) => {
    const lettre = INITIALES[Math.floor(r() * INITIALES.length)];
    return {
      id: i, dossard: i + 1,
      nom: `${PRENOMS[i % PRENOMS.length]} ${lettre}.`,
      initiales: PRENOMS[i % PRENOMS.length][0] + lettre,
      base: 40 + r() * 15.5,            // minutes par boucle au départ
      fatigue: 0.12 + r() * 0.55,       // minutes perdues par boucle
      abandon: r() < 0.12 ? 2 + Math.floor(r() * 9) : 99,
      graine: r() * 1000,
    };
  });
}

// Temps (en secondes) mis par un coureur sur une boucle donnée
export function tempsBoucle(c, boucle) {
  return Math.round((c.base + c.fatigue * (boucle - 1) + Math.sin(c.graine + boucle * 7.3) * 1.1) * 60);
}

function sort(c, boucle) {
  for (let b = 1; b <= boucle; b++) {
    if (b >= c.abandon) return { boucle: b, raison: 'abandon' };
    if (b < boucle && tempsBoucle(c, b) > 3600) return { boucle: b, raison: 'hors-delai' };
  }
  return null;
}

// État complet de la course à l'instant t (secondes écoulées depuis 17:00)
export function etatCourse(coureurs, t) {
  const boucle = Math.min(BOUCLES_MAX, Math.floor(t / 3600) + 1);
  const dansHeure = t - (boucle - 1) * 3600;
  const liste = coureurs.map((c) => {
    const s = sort(c, boucle);
    if (s) return { ...c, statut: 'elimine', boucles: s.boucle - 1, progression: 0, raison: s.raison };
    const tb = tempsBoucle(c, boucle);
    const p = Math.min(dansHeure / tb, 1);
    const statut = p >= 1 ? 'corral' : tb > 3600 ? 'hors-delai' : tb > 3300 ? 'juste' : 'ok';
    return { ...c, statut, boucles: boucle - 1 + (p >= 1 ? 1 : 0), progression: p, tempsBoucle: tb, retour: (boucle - 1) * 3600 + tb };
  });
  liste.sort((a, b) => cle(a) - cle(b));
  liste.forEach((c, i) => { c.rang = i + 1; });
  return {
    boucle, dansHeure, t,
    coureurs: liste,
    enLice: liste.filter((c) => c.statut !== 'elimine').length,
    auCorral: liste.filter((c) => c.statut === 'corral').length,
  };
}

function cle(c) {
  if (c.statut === 'elimine') return 3e6 - c.boucles * 1000 + c.dossard;
  if (c.statut === 'corral') return c.tempsBoucle;
  return 1e6 - c.progression * 1e5;
}

export function horloge(t, secondes = false) {
  const h = (HEURE_DEPART + Math.floor(t / 3600)) % 24, m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
  const p = (n) => String(n).padStart(2, '0');
  return secondes ? `${p(h)}:${p(m)}:${p(s)}` : `${p(h)}:${p(m)}`;
}

export function minutesSecondes(sec) {
  sec = Math.max(0, Math.round(sec));
  return `${Math.floor(sec / 60)}′${String(sec % 60).padStart(2, '0')}″`;
}

export function compteARebours(sec) {
  sec = Math.max(0, Math.round(sec));
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}
