// Point d'entrée : relie la scène 3D, la course (simulée pour l'instant) et l'interface.
import { Scene3D } from './scene3d.js';
import { creerCoureurs, etatCourse, horloge, compteARebours, minutesSecondes, tempsBoucle, BOUCLES_MAX } from './course.js';

const params = new URLSearchParams(location.search);
const vitesse = Number(params.get('vitesse') ?? 4);             // secondes de course par seconde réelle
let t = Number(params.get('t') ?? 6 * 3600 + 2830);              // secondes depuis 17:00 (23:47:10 par défaut)
// Ambiance : celle demandée dans l'adresse, sinon selon l'heure de course (soir de 20:00 à 22:00, nuit jusqu'à 5:00, aube jusqu'à 7:00)
const heure = (17 + Math.floor(t / 3600)) % 24;
const AMBIANCES = ['jour', 'soir', 'nuit'];
const ambianceSelonHeure = (h) => (h >= 22 || h < 5 ? 'nuit' : h >= 20 || h < 7 ? 'soir' : 'jour');
let ambiance = params.get('ambiance') ?? ambianceSelonHeure(heure);
const mobile = matchMedia('(max-width: 760px)').matches;
const $ = (id) => document.getElementById(id);

const COULEURS = { ok: [0.80, 0.93, 0.44], juste: [0.94, 0.70, 0.49], 'hors-delai': [1.0, 0.54, 0.48] };
const CSS = { ok: 'var(--accent)', juste: 'var(--juste)', 'hors-delai': 'var(--retard)', corral: 'var(--encre)', elimine: 'var(--encre-3)' };
const LIBELLES = { ok: "À l'heure", juste: 'Ça va être juste', 'hors-delai': 'Hors délai probable', corral: 'Au corral', elimine: 'Éliminé' };

const d = await fetch('data/scene.json').then((r) => r.json());
const L = d.trace.longueur_m;
const coureurs = creerCoureurs();
let etat = etatCourse(coureurs, t);
const enCourse = etat.coureurs.filter((c) => c.statut === 'ok' && c.progression > 0.6 && c.progression < 0.9);
let selection = (enCourse[0] ?? etat.coureurs[0]).id;
const suivis = [selection, ...etat.coureurs.filter((c) => c.statut !== 'elimine' && c.id !== selection).slice(3, 5).map((c) => c.id)];

const scene = new Scene3D($('scene'), d, { ambiance, mobile, rotation: !params.has('fixe'), surSelection: selectionner });
await scene.init();
// Point de vue de départ demandé dans l'adresse : « proche » du coureur suivi, ou x,z,distance,angle,azimut
const vue = params.get('camera')?.split(',').map(Number);
if (vue?.length === 5) scene.cadrer(vue[0], vue[1], vue[2], vue[3], vue[4]);
else if (params.get('camera') === 'proche') {
  const v = scene.pointTrace(etat.coureurs.find((x) => x.id === selection).progression * L);
  scene.cadrer(v.x, v.z, mobile ? 1300 : 1100, 0.9, -0.6);
}

// Repères posés sur la carte (corral, kilomètres, coureur suivi)
const etiquettes = $('etiquettes');
const repere = (classe, texte) => { const e = document.createElement('div'); e.className = `marqueur ${classe}`; e.textContent = texte; etiquettes.append(e); return e; };
const corral = { el: repere('corral', 'Corral'), distance: 0 };
const kms = [1, 2, 3, 4, 5].map((k) => ({ el: repere('km', `${k} km`), distance: k * 1000 * (L / 6231) }));
const etiquetteSelection = repere('selection', '');

// Profil d'altitude de la boucle
const pts = d.trace.points, altMin = Math.min(...pts.map((p) => p[2])), altMax = Math.max(...pts.map((p) => p[2]));
const yProfil = (alt) => 58 - ((alt - altMin) / (altMax - altMin)) * 50;
const cheminProfil = pts.map((p, i) => `${i ? 'L' : 'M'}${((p[3] / L) * 300).toFixed(1)} ${yProfil(p[2]).toFixed(1)}`).join(' ');
function altitudeA(distance) {
  for (let i = 1; i < pts.length; i++) if (pts[i][3] >= distance) { const f = (distance - pts[i - 1][3]) / (pts[i][3] - pts[i - 1][3] || 1); return pts[i - 1][2] + (pts[i][2] - pts[i - 1][2]) * f; }
  return pts[0][2];
}

function anneau(taille, part, couleur, epaisseur = 3) {
  const r = taille / 2 - epaisseur;
  return `<svg width="${taille}" height="${taille}" aria-hidden="true"><circle cx="${taille / 2}" cy="${taille / 2}" r="${r}" fill="none" stroke="rgba(255,255,255,.1)" stroke-width="${epaisseur}"/><circle cx="${taille / 2}" cy="${taille / 2}" r="${r}" fill="none" stroke="${couleur}" stroke-width="${epaisseur}" stroke-linecap="round" pathLength="100" stroke-dasharray="${(part * 100).toFixed(1)} 100"/></svg>`;
}

function jauge(taille, part) {
  const c = taille / 2, r = c - 8, traits = [];
  for (let i = 0; i <= 60; i++) {
    const a = ((135 + i * 4.5) * Math.PI) / 180, majeur = i % 5 === 0, allume = i / 60 <= part;
    const r1 = r - (majeur ? 7 : 4);
    traits.push(`<line x1="${(c + r1 * Math.cos(a)).toFixed(1)}" y1="${(c + r1 * Math.sin(a)).toFixed(1)}" x2="${(c + r * Math.cos(a)).toFixed(1)}" y2="${(c + r * Math.sin(a)).toFixed(1)}" stroke="${allume ? 'var(--accent)' : 'rgba(238,243,248,.18)'}" stroke-width="${majeur ? 1.6 : 1}" stroke-linecap="round"/>`);
  }
  return `<svg viewBox="0 0 ${taille} ${taille}" aria-hidden="true">${traits.join('')}</svg>`;
}

function selectionner(id) {
  selection = id;
  if (!suivis.includes(id)) { suivis.unshift(id); suivis.length = Math.min(suivis.length, 3); }
  const c = etat.coureurs.find((x) => x.id === id);
  if (c && c.statut !== 'elimine' && c.statut !== 'corral') scene.viser(scene.pointTrace(c.progression * L));
  if (mobile) basculer('carte');
  majInterface();
}

// Vues : carte ou classement
const boutons = [...document.querySelectorAll('.segment button')];
function basculer(vue) {
  boutons.forEach((b) => b.setAttribute('aria-selected', String(b.dataset.vue === vue)));
  const actif = boutons.find((b) => b.dataset.vue === vue);
  $('curseur').style.left = `${actif.offsetLeft}px`; $('curseur').style.width = `${actif.offsetWidth}px`;
  $('classement').classList.toggle('ouvert', vue === 'classement');
  $('fiche').style.opacity = vue === 'classement' && !mobile ? '0' : '1';
  $('fiche').style.pointerEvents = vue === 'classement' && !mobile ? 'none' : '';
  majClassement();
}
boutons.forEach((b) => b.addEventListener('click', () => basculer(b.dataset.vue)));
requestAnimationFrame(() => basculer('carte'));
$('recherche').addEventListener('input', majClassement);
$('ambiance').addEventListener('click', () => { ambiance = AMBIANCES[(AMBIANCES.indexOf(ambiance) + 1) % 3]; scene.appliquerLumiere(ambiance); });

function retourTexte(c) {
  if (c.statut === 'elimine') return c.raison === 'abandon' ? `Arrêt après ${c.boucles} boucles` : `Hors délai, boucle ${c.boucles + 1}`;
  if (c.statut === 'corral') return `Rentré en ${minutesSecondes(c.tempsBoucle)}`;
  return `Retour vers ${horloge(c.retour)}`;
}

function majClassement() {
  if (!$('classement').classList.contains('ouvert')) return;
  const q = $('recherche').value.trim().toLowerCase();
  $('liste').innerHTML = etat.coureurs
    .filter((c) => !q || c.nom.toLowerCase().includes(q) || String(c.dossard) === q)
    .map((c) => `<button class="ligne" data-id="${c.id}" aria-current="${c.id === selection}">
      <span class="rang num">${c.statut === 'elimine' ? '—' : c.rang}</span>
      <span class="avatar" style="width:38px;height:38px">${anneau(38, c.statut === 'corral' ? 1 : c.progression, CSS[c.statut], 2.5)}<span style="inset:5px;font-size:11.5px">${c.initiales}</span></span>
      <span class="qui"><b>${c.nom}</b><small>Dossard ${c.dossard} · ${LIBELLES[c.statut]}</small></span>
      <span class="quand num" style="--c:${CSS[c.statut]}">${retourTexte(c)}</span></button>`).join('');
  $('liste').querySelectorAll('.ligne').forEach((b) => b.addEventListener('click', () => selectionner(Number(b.dataset.id))));
}

function majInterface() {
  const c = etat.coureurs.find((x) => x.id === selection) ?? etat.coureurs[0];
  $('horloge').textContent = horloge(t);
  $('boucle').textContent = etat.boucle;
  $('resume').textContent = `${etat.enLice} coureurs en lice · ${etat.auCorral} au corral · ${coureurs.length - etat.enLice} éliminés`;
  $('compte').textContent = compteARebours(3600 - etat.dansHeure);
  $('prochain').textContent = etat.boucle < BOUCLES_MAX ? `Départ de la boucle ${etat.boucle + 1} à ${horloge(etat.boucle * 3600)}` : 'Dernière boucle';
  $('jauge').innerHTML = jauge(92, etat.dansHeure / 3600);

  // Fiche du coureur suivi
  const enRoute = c.statut !== 'corral' && c.statut !== 'elimine';
  $('fiche-avatar').innerHTML = `${anneau(52, c.statut === 'corral' ? 1 : c.progression, CSS[c.statut], 3)}<span>${c.initiales}</span>`;
  $('fiche-nom').textContent = c.nom;
  $('fiche-sous').textContent = `Dossard ${c.dossard}${c.statut !== 'elimine' ? ` · ${c.rang}${c.rang === 1 ? 'er' : 'e'}` : ''}`;
  $('fiche-statut').style.setProperty('--c', CSS[c.statut]);
  $('fiche-statut').lastElementChild.textContent = LIBELLES[c.statut];
  $('fiche-retour').textContent = enRoute ? horloge(c.retour) : c.statut === 'corral' ? minutesSecondes(c.tempsBoucle) : `${c.boucles}`;
  $('fiche-retour-libelle').textContent = enRoute ? 'retour estimé' : c.statut === 'corral' ? 'sur cette boucle' : 'boucles courues';
  const passes = Array.from({ length: Math.max(0, Math.min(c.boucles, etat.boucle - 1)) }, (_, i) => tempsBoucle(c, i + 1));
  const moyenne = passes.length ? passes.reduce((a, b) => a + b, 0) / passes.length : 0;
  const ecart = enRoute && moyenne ? Math.round((c.tempsBoucle - moyenne) / 60) : null;
  $('fiche-ecart').textContent = ecart === null ? '' : ecart === 0 ? 'Dans sa moyenne' : ecart < 0 ? `${Math.abs(ecart)} min plus vite que sa moyenne` : `${ecart} min plus lent que sa moyenne`;
  const dist = enRoute ? c.progression * L : 0;
  $('fiche-profil').innerHTML = `<path d="${cheminProfil} L300 64 L0 64 Z" fill="rgba(205,238,112,.08)"/><path d="${cheminProfil}" fill="none" stroke="rgba(238,243,248,.5)" stroke-width="1.2" vector-effect="non-scaling-stroke"/>`
    + (enRoute ? `<circle cx="${((dist / L) * 300).toFixed(1)}" cy="${yProfil(altitudeA(dist)).toFixed(1)}" r="4" fill="var(--accent)"/>` : '');
  $('fiche-boucles').textContent = c.boucles;
  $('fiche-km').textContent = ((c.boucles * L + dist) / 1000).toFixed(1).replace('.', ',');
  $('fiche-record').textContent = passes.length ? minutesSecondes(Math.min(...passes)) : '—';

  // Coureurs suivis
  $('suivis').innerHTML = suivis.map((id) => {
    const s = etat.coureurs.find((x) => x.id === id);
    return `<button aria-pressed="${id === selection}" data-id="${id}"><span class="mini">${anneau(40, s.statut === 'corral' ? 1 : s.progression, CSS[s.statut], 2.5)}<span>${s.initiales}</span></span><span class="nom"><b>${s.nom}</b><small class="num">${retourTexte(s)}</small></span></button>`;
  }).join('') + '<button class="ajouter" id="ajouter">+ Suivre</button>';
  $('suivis').querySelectorAll('[data-id]').forEach((b) => b.addEventListener('click', () => selectionner(Number(b.dataset.id))));
  $('ajouter').addEventListener('click', () => basculer('classement'));
  majClassement();
}

function majEtiquettes() {
  const placer = (el, v, visible = true) => {
    const s = scene.versEcran(v);
    el.style.display = visible && s.visible ? '' : 'none';
    el.style.left = `${s.x}px`; el.style.top = `${s.y}px`;
    return s;
  };
  placer(corral.el, scene.pointTrace(0));
  kms.forEach((k) => placer(k.el, scene.pointTrace(k.distance), !mobile || k.distance % 2000 < 1100));
  const c = etat.coureurs.find((x) => x.id === selection);
  const enRoute = c && c.statut !== 'corral' && c.statut !== 'elimine';
  etiquetteSelection.textContent = c ? c.nom : '';
  const p = scene.positionsCoureurs?.get(selection);
  const s = p ? placer(etiquetteSelection, p, enRoute) : null;
  const fiche = $('fiche').getBoundingClientRect();
  const liaison = !mobile && enRoute && s && s.visible && $('fiche').style.opacity !== '0';
  $('liaison').setAttribute('d', liaison ? `M${s.x} ${s.y} L${fiche.left - 40} ${fiche.top + 44} L${fiche.left} ${fiche.top + 44}` : '');
  $('liaison-bout').setAttribute('cx', liaison ? fiche.left : -10); $('liaison-bout').setAttribute('cy', fiche.top + 44);
}

let dernier = performance.now(), dernierUI = 0;
function boucle(maintenant) {
  const dt = Math.min(0.1, (maintenant - dernier) / 1000); dernier = maintenant;
  t = Math.min(BOUCLES_MAX * 3600 - 1, t + dt * vitesse);
  etat = etatCourse(coureurs, t);
  const visibles = etat.coureurs.filter((c) => COULEURS[c.statut]);
  scene.majCoureurs(visibles.map((c) => ({
    id: c.id, distance: c.progression * L,
    couleur: c.id === selection ? [1, 1, 1] : COULEURS[c.statut],
    taille: c.id === selection ? 34 : suivis.includes(c.id) ? 26 : 20,
    selection: c.id === selection,
  })));
  const sel = etat.coureurs.find((c) => c.id === selection);
  scene.uniformsTrace.uProgression.value = sel && COULEURS[sel.statut] ? sel.progression * L : 0;
  scene.rendre();
  majEtiquettes();
  if (maintenant - dernierUI > 250) { dernierUI = maintenant; majInterface(); }
  requestAnimationFrame(boucle);
}
majInterface();
requestAnimationFrame(boucle);
document.body.dataset.pret = '1';
