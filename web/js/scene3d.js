// Scène 3D du parcours : terrain IGN, tracé lumineux, coureurs, caméra « drone ».
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const AMBIANCES = {
  jour: {
    fond: 0x0b1115, brume: 0x1a242b, soleil: [0.55, 0.42, 0.72], couleurSoleil: [1.0, 0.92, 0.80], ciel: [0.42, 0.50, 0.58],
    saturation: 0.62, exposition: 1.2, trace: [1, 1, 1], nuit: 0,
  },
  nuit: {
    fond: 0x05080b, brume: 0x0a1016, soleil: [-0.45, 0.35, -0.55], couleurSoleil: [0.62, 0.72, 0.95], ciel: [0.10, 0.13, 0.18],
    saturation: 0.15, exposition: 1.0, trace: [1, 1, 1], nuit: 1,
  },
};

export class Scene3D {
  constructor(conteneur, donnees, options = {}) {
    this.conteneur = conteneur;
    this.d = donnees;              // scene.json
    this.exag = options.exageration ?? 2.6;
    this.mobile = options.mobile ?? false;
    this.ambiance = AMBIANCES[options.ambiance] ?? AMBIANCES.jour;
    this.base = options.base ?? 'data/';
    this.surSelection = options.surSelection ?? (() => {});
    this.rotation = options.rotation ?? true;
  }

  async init() {
    const { d } = this;
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.mobile ? 2 : 1.75));
    renderer.setSize(this.conteneur.clientWidth, this.conteneur.clientHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = this.ambiance.exposition;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.conteneur.appendChild(renderer.domElement);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(this.ambiance.fond);
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(32, this.conteneur.clientWidth / this.conteneur.clientHeight, 10, 30000);
    this.camera = camera;

    // Données
    const grille = d.grilles[this.mobile ? 'sd' : 'hd'];
    const [hauteurs, ortho, relief] = await Promise.all([
      fetch(this.base + grille.fichier).then((r) => r.arrayBuffer()).then((b) => new Float32Array(b)),
      this.texture(this.base + d.textures[this.mobile ? 'ortho_sd' : 'ortho_hd'], true),
      this.texture(this.base + d.textures.relief, false),
    ]);
    this.grille = { ...grille, hauteurs };

    this.creerTerrain(ortho, relief);
    this.creerTrace();
    this.creerCoureurs();

    // Caméra « drone » autour de la boucle
    const xs = d.trace.points.map((p) => p[0]), zs = d.trace.points.map((p) => p[1]);
    this.centre = new THREE.Vector3((Math.min(...xs) + Math.max(...xs)) / 2, this.altitude(0, 0), (Math.min(...zs) + Math.max(...zs)) / 2 + 120);
    const controles = new OrbitControls(camera, renderer.domElement);
    controles.target.copy(this.centre);
    controles.enableDamping = true; controles.dampingFactor = 0.06;
    controles.minDistance = 500; controles.maxDistance = 6500;
    controles.minPolarAngle = 0.25; controles.maxPolarAngle = 1.2;
    controles.autoRotate = this.rotation; controles.autoRotateSpeed = 0.12;
    controles.screenSpacePanning = false;
    this.controles = controles;
    this.placerCamera(this.mobile ? 5200 : 4300, 0.98, -0.25);

    // Post-traitement : halo sur les éléments lumineux
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), this.ambiance.nuit ? 0.75 : 0.38, 0.55, 0.86);
    composer.addPass(this.bloom);
    composer.addPass(new OutputPass());
    this.composer = composer;

    window.addEventListener('resize', () => this.redimensionner());
    renderer.domElement.addEventListener('pointerdown', (e) => { this.depart = [e.clientX, e.clientY]; });
    renderer.domElement.addEventListener('pointerup', (e) => this.choisir(e));
    this.redimensionner();
    this.precedent = performance.now();
  }

  texture(url, couleur) {
    return new Promise((ok, ko) => new THREE.TextureLoader().load(url, (t) => {
      t.colorSpace = couleur ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
      ok(t);
    }, undefined, ko));
  }

  // Altitude affichée (exagérée) en un point du plan, en mètres de scène
  altitude(x, z) {
    const { colonnes, lignes, hauteurs } = this.grille;
    const u = (x / this.d.largeur_m + 0.5) * (colonnes - 1), v = (z / this.d.hauteur_m + 0.5) * (lignes - 1);
    const i = Math.max(0, Math.min(colonnes - 2, Math.floor(u))), j = Math.max(0, Math.min(lignes - 2, Math.floor(v)));
    const fu = Math.min(1, Math.max(0, u - i)), fv = Math.min(1, Math.max(0, v - j));
    const h = (a, b) => hauteurs[b * colonnes + a];
    const alt = (h(i, j) * (1 - fu) + h(i + 1, j) * fu) * (1 - fv) + (h(i, j + 1) * (1 - fu) + h(i + 1, j + 1) * fu) * fv;
    return (alt - this.d.altitude_min) * this.exag;
  }

  creerTerrain(ortho, relief) {
    const { d } = this, { colonnes, lignes, hauteurs } = this.grille;
    const geo = new THREE.PlaneGeometry(d.largeur_m, d.hauteur_m, colonnes - 1, lignes - 1);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let k = 0; k < pos.count; k++) pos.setY(k, (hauteurs[k] - d.altitude_min) * this.exag);
    geo.computeVertexNormals();
    const a = this.ambiance;
    this.uniformsTerrain = {
      uOrtho: { value: ortho }, uRelief: { value: relief },
      uSoleil: { value: new THREE.Vector3(...a.soleil).normalize() },
      uCouleurSoleil: { value: new THREE.Vector3(...a.couleurSoleil) },
      uCiel: { value: new THREE.Vector3(...a.ciel) },
      uBrume: { value: new THREE.Color(a.brume) }, uFond: { value: new THREE.Color(a.fond) },
      uSaturation: { value: a.saturation }, uExag: { value: this.exag }, uNuit: { value: a.nuit },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniformsTerrain,
      vertexShader: /* glsl */`
        varying vec2 vUv; varying vec3 vMonde; varying float vDistance;
        void main() {
          vUv = uv;
          vec4 m = modelMatrix * vec4(position, 1.0);
          vMonde = m.xyz;
          vec4 v = viewMatrix * m; vDistance = -v.z;
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uOrtho, uRelief;
        uniform vec3 uSoleil, uCouleurSoleil, uCiel, uBrume, uFond;
        uniform float uSaturation, uExag, uNuit;
        varying vec2 vUv; varying vec3 vMonde; varying float vDistance;
        void main() {
          vec3 albedo = texture2D(uOrtho, vUv).rgb;
          vec4 rel = texture2D(uRelief, vUv);
          float nx = rel.r * 2.0 - 1.0, nz = rel.g * 2.0 - 1.0;
          float ny = sqrt(max(0.0, 1.0 - nx * nx - nz * nz));
          vec3 n = normalize(vec3(nx * uExag, ny, nz * uExag));
          float vegetation = rel.b;

          // Étalonnage : champs presque gris, forêt d'un vert profond, comme une vue aérienne retouchée
          float lum = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
          float sat = mix(uSaturation * 0.45, uSaturation, smoothstep(0.05, 0.35, vegetation));
          vec3 c = mix(vec3(lum), albedo, sat);
          c *= mix(vec3(1.0), vec3(0.86, 1.02, 0.90), smoothstep(0.1, 0.5, vegetation));

          // Lumière rasante + ciel, occlusion douce sous la canopée
          float diffus = max(dot(n, uSoleil), 0.0);
          vec3 lumiere = uCiel * (0.45 + 0.55 * n.y) + uCouleurSoleil * diffus * 1.35;
          c *= lumiere * (1.0 - 0.18 * vegetation);

          // Nuit : clair de lune, presque monochrome
          float lune = max(dot(n, uSoleil), 0.0);
          vec3 nuit = vec3(lum) * vec3(0.55, 0.66, 0.92) * (0.16 + 1.15 * lune);
          c = mix(c, nuit, uNuit);

          // Brume avec la distance, puis fondu de l'île vers le fond sur les bords des données
          float brume = 1.0 - exp(-vDistance * 0.00016);
          c = mix(c, uBrume, brume * 0.85);
          vec2 b = min(vUv, 1.0 - vUv);
          float bord = smoothstep(0.0, 0.16, min(b.x, b.y));
          c = mix(uFond, c, bord);
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.terrain = new THREE.Mesh(geo, mat);
    this.scene.add(this.terrain);
  }

  // Tracé : ruban posé sur le terrain, plein derrière le coureur suivi, en pointillés devant
  creerTrace() {
    const pts = this.d.trace.points;
    const courbe = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], 0, p[1])), false, 'centripetal', 0.3);
    const longueur = this.d.trace.longueur_m;
    const n = Math.round(longueur / 3);
    const echantillons = courbe.getSpacedPoints(n);
    this.echantillonsTrace = echantillons.map((p) => new THREE.Vector3(p.x, this.altitude(p.x, p.z) + 3 * this.exag, p.z));
    this.longueurTrace = longueur;

    const ruban = (largeur) => {
      const positions = [], distances = [], cotes = [], index = [];
      for (let i = 0; i <= n; i++) {
        const p = this.echantillonsTrace[i];
        const a = this.echantillonsTrace[Math.max(0, i - 1)], b = this.echantillonsTrace[Math.min(n, i + 1)];
        const t = new THREE.Vector3().subVectors(b, a).setY(0).normalize();
        const cote = new THREE.Vector3(-t.z, 0, t.x).multiplyScalar(largeur / 2);
        positions.push(p.x + cote.x, p.y, p.z + cote.z, p.x - cote.x, p.y, p.z - cote.z);
        const dist = (i / n) * longueur;
        distances.push(dist, dist); cotes.push(-1, 1);
        if (i < n) { const k = i * 2; index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute('aDistance', new THREE.Float32BufferAttribute(distances, 1));
      g.setAttribute('aCote', new THREE.Float32BufferAttribute(cotes, 1));
      g.setIndex(index);
      return g;
    };
    this.uniformsTrace = { uProgression: { value: 0 }, uTemps: { value: 0 }, uCouleur: { value: new THREE.Vector3(...this.ambiance.trace) } };
    const shader = (halo) => new THREE.ShaderMaterial({
      uniforms: this.uniformsTrace, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
      blending: halo ? THREE.AdditiveBlending : THREE.NormalBlending,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      vertexShader: /* glsl */`
        attribute float aDistance; attribute float aCote; varying float vDistance; varying float vCote;
        void main() { vDistance = aDistance; vCote = aCote; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        uniform float uProgression, uTemps; uniform vec3 uCouleur; varying float vDistance; varying float vCote;
        void main() {
          float derriere = step(vDistance, uProgression);
          float tiret = step(fract(vDistance / 22.0), 0.55);
          float visible = max(derriere, tiret * 0.85);
          ${halo
            ? 'float a = (1.0 - abs(vCote)) * 0.22 * (0.5 + 0.5 * derriere);'
            : 'float a = visible * smoothstep(1.0, 0.6, abs(vCote));'}
          gl_FragColor = vec4(uCouleur * ${halo ? '1.0' : '1.6'}, a);
        }`,
    });
    const halo = new THREE.Mesh(ruban(30), shader(true));
    const ligne = new THREE.Mesh(ruban(7), shader(false));
    halo.renderOrder = 2; ligne.renderOrder = 3;
    this.scene.add(halo, ligne);
  }

  pointTrace(distance) {
    const n = this.echantillonsTrace.length - 1;
    const f = Math.max(0, Math.min(1, distance / this.longueurTrace)) * n;
    const i = Math.min(n - 1, Math.floor(f));
    return new THREE.Vector3().lerpVectors(this.echantillonsTrace[i], this.echantillonsTrace[i + 1], f - i);
  }

  creerCoureurs() {
    const max = 128;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(max * 3), 3));
    g.setAttribute('aCouleur', new THREE.BufferAttribute(new Float32Array(max * 3), 3));
    g.setAttribute('aTaille', new THREE.BufferAttribute(new Float32Array(max), 1));
    g.setDrawRange(0, 0);
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false,
      uniforms: { uEchelle: { value: 1 } },
      vertexShader: /* glsl */`
        attribute vec3 aCouleur; attribute float aTaille; uniform float uEchelle; varying vec3 vCouleur;
        void main() { vCouleur = aCouleur; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = aTaille * uEchelle; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */`
        varying vec3 vCouleur;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float coeur = smoothstep(0.36, 0.28, d);
          float anneau = smoothstep(0.56, 0.46, d) * (1.0 - coeur);
          float halo = smoothstep(1.0, 0.5, d) * 0.28;
          vec3 c = vCouleur * 1.3 * coeur + vec3(0.04, 0.06, 0.07) * anneau + vCouleur * halo;
          gl_FragColor = vec4(c, max(coeur + anneau, halo));
        }`,
    });
    this.points = new THREE.Points(g, mat);
    this.points.renderOrder = 5;
    this.scene.add(this.points);
  }

  // Met à jour les coureurs : liste de { id, distance, couleur [r,g,b], taille }
  majCoureurs(liste) {
    const g = this.points.geometry, p = g.attributes.position, c = g.attributes.aCouleur, s = g.attributes.aTaille;
    this.positionsCoureurs = new Map();
    liste.forEach((r, i) => {
      const v = this.pointTrace(r.distance);
      v.y += 6 * this.exag;
      p.setXYZ(i, v.x, v.y, v.z); c.setXYZ(i, ...r.couleur); s.setX(i, r.taille);
      this.positionsCoureurs.set(r.id, v);
    });
    g.setDrawRange(0, liste.length);
    p.needsUpdate = c.needsUpdate = s.needsUpdate = true;
  }

  // Projette un point 3D en pixels écran (pour les étiquettes HTML)
  versEcran(v) {
    const p = v.clone().project(this.camera);
    return { x: (p.x * 0.5 + 0.5) * this.conteneur.clientWidth, y: (-p.y * 0.5 + 0.5) * this.conteneur.clientHeight, visible: p.z < 1 };
  }

  choisir(e) {
    if (!this.positionsCoureurs || (this.depart && Math.hypot(e.clientX - this.depart[0], e.clientY - this.depart[1]) > 6)) return;
    let meilleur = null, dmin = 26;
    for (const [id, v] of this.positionsCoureurs) {
      const s = this.versEcran(v), d = Math.hypot(s.x - e.offsetX, s.y - e.offsetY);
      if (d < dmin) { dmin = d; meilleur = id; }
    }
    if (meilleur !== null) this.surSelection(meilleur);
  }

  placerCamera(distance, polaire, azimut) {
    const c = this.centre;
    this.camera.position.set(
      c.x + distance * Math.sin(polaire) * Math.sin(azimut),
      c.y + distance * Math.cos(polaire),
      c.z + distance * Math.sin(polaire) * Math.cos(azimut));
    this.camera.lookAt(c);
  }

  changerAmbiance(nom) {
    const a = AMBIANCES[nom] ?? AMBIANCES.jour, u = this.uniformsTerrain;
    this.ambiance = a;
    u.uSoleil.value.set(...a.soleil).normalize(); u.uCouleurSoleil.value.set(...a.couleurSoleil); u.uCiel.value.set(...a.ciel);
    u.uBrume.value.set(a.brume); u.uFond.value.set(a.fond); u.uSaturation.value = a.saturation; u.uNuit.value = a.nuit;
    this.scene.background.set(a.fond);
    this.renderer.toneMappingExposure = a.exposition;
    this.bloom.strength = a.nuit ? 0.75 : 0.38;
  }

  // Centre doucement la caméra sur un point
  viser(v) { this.cible = v.clone(); }

  redimensionner() {
    const w = this.conteneur.clientWidth, h = this.conteneur.clientHeight;
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h); this.composer.setSize(w, h);
    this.points.material.uniforms.uEchelle.value = this.renderer.getPixelRatio();
  }

  rendre() {
    const maintenant = performance.now(), dt = Math.min(0.1, (maintenant - this.precedent) / 1000); this.precedent = maintenant;
    if (this.cible) {
      this.controles.target.lerp(this.cible, 1 - Math.pow(0.04, dt));
      if (this.controles.target.distanceTo(this.cible) < 1) this.cible = null;
    }
    this.controles.update(dt);
    this.uniformsTrace.uTemps.value += dt;
    this.composer.render();
  }
}
