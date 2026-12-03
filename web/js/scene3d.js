// Scène 3D du parcours, rendue comme un monde miniature : relief LiDAR HD, photo IGN étalonnée,
// forêt plantée arbre par arbre, maisons, étangs, tracé lumineux, coureurs et caméra « drone ».
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

// Lumières selon l'heure de course. Le soleil est donné par une direction (vers lui) et une couleur.
const LUMIERES = {
  jour: { soleil: [-0.55, 0.62, 0.45], couleur: 0xfff0dc, force: 3.2, ciel: 0xbfd6ff, sol: 0x3a3326, forceCiel: 1.1, fond: 0x0d1013, exposition: 1.12, bloom: 0.3, eau: [0.09, 0.14, 0.19], fenetres: 0 },
  soir: { soleil: [-0.80, 0.24, -0.55], couleur: 0xffbe80, force: 3.8, ciel: 0x8f8ad0, sol: 0x2b1c12, forceCiel: 0.9, fond: 0x110d0f, exposition: 1.2, bloom: 0.4, eau: [0.16, 0.1, 0.09], fenetres: 0.45 },
  nuit: { soleil: [0.45, 0.75, 0.35], couleur: 0xa8bcff, force: 1.5, ciel: 0x3a5088, sol: 0x0a0c12, forceCiel: 0.95, fond: 0x05070a, exposition: 1.5, bloom: 0.7, eau: [0.05, 0.08, 0.14], fenetres: 1.4 },
};

export class Scene3D {
  constructor(conteneur, donnees, options = {}) {
    this.conteneur = conteneur;
    this.d = donnees;              // scene.json
    this.exag = options.exageration ?? 2.6;
    this.mobile = options.mobile ?? false;
    this.lumiere = LUMIERES[options.ambiance] ? options.ambiance : 'jour';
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
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.conteneur.appendChild(renderer.domElement);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color();
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(32, this.conteneur.clientWidth / this.conteneur.clientHeight, 10, 30000);
    this.camera = camera;

    // Données
    const grille = d.grilles[this.mobile ? 'sd' : 'hd'];
    const binaire = (fichier) => fetch(this.base + fichier).then((r) => r.arrayBuffer()).then((b) => new Float32Array(b));
    const [hauteurs, ortho, masques, arbres, maisons] = await Promise.all([
      binaire(grille.fichier),
      this.texture(this.base + d.textures[this.mobile ? 'ortho_sd' : 'ortho_hd'], true),
      this.texture(this.base + d.textures.masques, false),
      binaire(d.arbres.fichier),
      fetch(this.base + d.batiments.fichier).then((r) => r.json()),
    ]);
    this.grille = { ...grille, hauteurs };
    if (d.paysage) {
      const [solLarge, orthoLarge] = await Promise.all([binaire(d.paysage.fichier), this.texture(this.base + d.paysage.ortho, true)]);
      this.paysage = { ...d.paysage, hauteurs: solLarge, ortho: orthoLarge };
    }
    this.creerMonde(ortho, masques, arbres, maisons);
    this.creerTrace();
    this.creerCoureurs();

    // Caméra « drone » autour de la boucle
    const xs = d.trace.points.map((p) => p[0]), zs = d.trace.points.map((p) => p[1]);
    this.centre = new THREE.Vector3((Math.min(...xs) + Math.max(...xs)) / 2, this.altitude(0, 0), (Math.min(...zs) + Math.max(...zs)) / 2 + 120);
    const controles = new OrbitControls(camera, renderer.domElement);
    controles.target.copy(this.centre);
    controles.enableDamping = true; controles.dampingFactor = 0.06;
    controles.minDistance = 350; controles.maxDistance = 8000;
    controles.minPolarAngle = 0.25; controles.maxPolarAngle = 1.2;
    controles.autoRotate = this.rotation; controles.autoRotateSpeed = 0.12;
    controles.screenSpacePanning = false;
    this.controles = controles;
    this.placerCamera(this.mobile ? 5200 : 4300, 0.98, -0.25);

    // Post-traitement : halo sur les éléments lumineux, puis flou de maquette
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.55, 0.86);
    composer.addPass(this.bloom);
    composer.addPass(this.creerFlouMaquette());
    composer.addPass(new OutputPass());
    this.composer = composer;
    this.appliquerLumiere(this.lumiere);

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

  // Maillage du sol sur toute l'emprise, à partir de la grille d'altitude (sol nu, sans la végétation)
  maillageSol() {
    const { d } = this, { colonnes, lignes, hauteurs } = this.grille;
    const [i0, i1, j0, j1] = [0, colonnes - 1, 0, lignes - 1];
    const X = (i) => (i / (colonnes - 1) - 0.5) * d.largeur_m, Z = (j) => (j / (lignes - 1) - 0.5) * d.hauteur_m;
    const Y = (i, j) => (hauteurs[j * colonnes + i] - d.altitude_min) * this.exag;
    const nc = i1 - i0 + 1, nl = j1 - j0 + 1;
    const positions = new Float32Array(nc * nl * 3), uvs = new Float32Array(nc * nl * 2), index = [];
    for (let j = 0; j < nl; j++) for (let i = 0; i < nc; i++) {
      const k = j * nc + i;
      positions.set([X(i0 + i), Y(i0 + i, j0 + j), Z(j0 + j)], k * 3);
      uvs.set([(i0 + i) / (colonnes - 1), 1 - (j0 + j) / (lignes - 1)], k * 2);
      if (i < nc - 1 && j < nl - 1) index.push(k, k + nc, k + 1, k + 1, k + nc, k + nc + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(index);
    geo.computeVertexNormals();
    return { geo, limites: [X(i0), X(i1), Z(j0), Z(j1)] };
  }

  // Monde miniature : sol photo étalonné, forêt plantée arbre par arbre, maisons, eau, soleil et ombres portées
  creerMonde(ortho, masques, arbres, maisons) {
    const { d } = this, b = this.maillageSol();
    // Fondu des bords dans le fond, appliqué à tous les matériaux du monde : au bord du paysage élargi s'il existe
    const [bx0, bx1, bz0, bz1] = this.paysage
      ? [-this.paysage.largeur_m / 2, this.paysage.largeur_m / 2, -this.paysage.hauteur_m / 2, this.paysage.hauteur_m / 2] : b.limites;
    this.uniformsMonde = { uTemps: { value: 0 }, uCielEau: { value: new THREE.Vector3(0.09, 0.14, 0.19) } };
    this.uniformsBord = {
      uCentreBord: { value: new THREE.Vector2((bx0 + bx1) / 2, (bz0 + bz1) / 2) },
      uDemi: { value: new THREE.Vector2((bx1 - bx0) / 2 - 60, (bz1 - bz0) / 2 - 60) },
      uMarge: { value: this.paysage ? 2600 : 650 }, uFondBord: { value: new THREE.Color() },
    };
    const renderer = this.renderer;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const sol = new THREE.MeshStandardMaterial({ map: ortho, roughness: 1, metalness: 0 });
    sol.onBeforeCompile = (sh) => {
      this.fondreBords(sh);
      Object.assign(sh.uniforms, this.uniformsMonde);
      sh.uniforms.uMasques = { value: masques };
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', /* glsl */`
        vec3 o = texture2D(map, vMapUv).rgb;
        float veg = texture2D(uMasques, vMapUv).r;
        float l = dot(o, vec3(0.2126, 0.7152, 0.0722));
        vec3 c = max(mix(vec3(l), o, 1.25), 0.0);
        // Prairies et cultures : on tire les beiges vers des verts tendres de juin
        float paille = smoothstep(0.0, 0.08, o.r - o.g * 0.92) * (1.0 - smoothstep(0.05, 0.2, veg));
        c = mix(c * vec3(0.92, 1.06, 0.82), mix(c, vec3(l) * vec3(0.78, 1.08, 0.52), 0.6), paille);
        // Ombres déjà présentes sur la photo : on les éclaircit, les vraies ombres sont calculées en 3D
        float ombrePhoto = (1.0 - smoothstep(0.025, 0.09, l)) * (1.0 - smoothstep(0.05, 0.2, veg));
        c = mix(c, vec3(0.075, 0.12, 0.035), ombrePhoto * 0.8);
        // Sous-bois : vert très sombre entre les houppiers
        c = mix(c, vec3(0.018, 0.035, 0.014), smoothstep(0.08, 0.3, veg) * 0.9);
        // Routes et chemins de la BD TOPO : goudron, empierré, terre
        float route = texture2D(uMasques, vMapUv).b;
        vec3 teinteRoute = route > 0.8 ? vec3(0.11, 0.11, 0.115) : route > 0.45 ? vec3(0.40, 0.36, 0.29) : vec3(0.27, 0.21, 0.15);
        c = mix(c, teinteRoute, smoothstep(0.12, 0.3, route) * 0.85);
        // Eau libre : sombre, lisse, avec le reflet du ciel en incidence rasante
        eauMasque = texture2D(uMasques, vMapUv).g;
        c = mix(c, vec3(0.006, 0.022, 0.03), eauMasque);
        diffuseColor.rgb *= c * 1.25;`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor, 0.12, eauMasque);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += eauMasque * uCielEau * (0.2 + 1.6 * pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 3.0));')
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          if (eauMasque > 0.01) {                   // vaguelettes : deux houles croisées qui dérivent
            vec2 p = vMondeXZ * 0.07; float t = uTemps;
            vec2 dn = vec2(sin(p.x * 1.7 + t * 0.9 + sin(p.y * 1.3 + t * 0.5)), cos(p.y * 1.9 - t * 0.7 + sin(p.x * 1.1 - t * 0.3)))
                    + 0.5 * vec2(sin(p.x * 4.3 - t * 1.6 + p.y * 2.1), cos(p.y * 3.7 + t * 1.3 - p.x * 1.7));
            normal = normalize(normal + eauMasque * (viewMatrix * vec4(dn.x, 0.0, dn.y, 0.0)).xyz * 0.14 * (1.0 - smoothstep(1200.0, 3500.0, length(vViewPosition))));
          }`)
        .replace('void main() {', 'uniform sampler2D uMasques; uniform float uTemps; uniform vec3 uCielEau;\nvoid main() {\n float eauMasque = 0.0;');
    };
    const terrain = new THREE.Mesh(b.geo, sol);
    terrain.receiveShadow = true;
    this.terrain = terrain;
    this.scene.add(terrain);
    if (this.paysage) this.creerPaysage(b.limites);

    // Forêt : un houppier par arbre repéré dans le LiDAR, teinté avec sa vraie couleur sur la photo.
    // Feuillus en boule irrégulière, conifères en cône (zones de conifères de la BD TOPO).
    const [x0, x1, z0, z1] = b.limites, colonnes = d.arbres.colonnes.length, n = arbres.length / colonnes;
    const feuillus = [], coniferes = [];
    for (let k = 0; k < n; k++) {
      const a = arbres.subarray(k * colonnes, (k + 1) * colonnes);
      if (a[0] > x0 + 4 && a[0] < x1 - 4 && a[1] > z0 + 4 && a[1] < z1 - 4) (a[8] > 0.5 ? coniferes : feuillus).push(a);
    }
    const boule = new THREE.IcosahedronGeometry(1, 1);
    const pos = boule.attributes.position;
    for (let k = 0; k < pos.count; k++) {          // houppier un peu aplati et irrégulier
      const x = pos.getX(k), y = pos.getY(k), z = pos.getZ(k);
      const bosse = 1 + 0.12 * Math.sin(x * 5.1 + z * 3.7) * Math.cos(y * 4.3);
      pos.setXYZ(k, x * bosse, (y > 0 ? y * 0.85 : y * 0.45) * bosse, z * bosse);
    }
    boule.computeVertexNormals();
    const cone = new THREE.ConeGeometry(1, 1, 7, 1).translate(0, 0.5, 0);
    let graine = 1;
    const alea = () => ((graine = (graine * 16807) % 2147483647) / 2147483647);
    const planter = (liste, forme, placer, teinte) => {
      const mat = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0 });
      mat.onBeforeCompile = (sh) => this.fondreBords(sh);
      const instances = new THREE.InstancedMesh(forme, mat, liste.length);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3(), c = new THREE.Color();
      liste.forEach((a, idx) => {
        e.set(0, alea() * 6.28, 0); q.setFromEuler(e);
        placer(a, p, sc);
        instances.setMatrixAt(idx, m.compose(p, q, sc));
        // Couleur réelle, saturée et poussée vers des verts de fin de printemps
        c.setRGB(a[5], a[6], a[7], THREE.SRGBColorSpace);
        const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
        c.setRGB(Math.max(0, l + (c.r - l) * 1.6) * teinte[0], Math.max(0, l + (c.g - l) * 1.6) * teinte[1], Math.max(0, l + (c.b - l) * 1.6) * teinte[2]);
        c.multiplyScalar(1.5 * (0.85 + alea() * 0.3));
        instances.setColorAt(idx, c);
      });
      instances.castShadow = true; instances.receiveShadow = true;
      this.scene.add(instances);
      return instances;
    };
    const solY = (a) => (a[2] - d.altitude_min) * this.exag;
    planter(feuillus, boule, (a, p, sc) => {
      const h = a[3] * 1.35, r = a[4] * 1.1;
      p.set(a[0], solY(a) + h - r * 0.7, a[1]);
      sc.set(r * (0.9 + alea() * 0.2), r * (0.9 + alea() * 0.3), r * (0.9 + alea() * 0.2));
    }, [0.95, 1.12, 0.7]);
    planter(coniferes, cone, (a, p, sc) => {
      const h = a[3] * 1.35, r = a[4] * 0.62;
      p.set(a[0], solY(a) + h * 0.22, a[1]);
      sc.set(r, h * 0.82, r);
    }, [0.8, 1.0, 0.85]);

    this.creerMaisons(maisons);

    // Lumière : soleil (ou lune) avec ombres portées, et ciel
    const soleil = new THREE.DirectionalLight(0xffffff, 1);
    this.centreMonde = new THREE.Vector3((x0 + x1) / 2, 0, (z0 + z1) / 2);
    soleil.target.position.copy(this.centreMonde);
    soleil.castShadow = true;
    const cam = soleil.shadow.camera, demi = Math.hypot(x1 - x0, z1 - z0) / 2 + 50;
    cam.left = -demi; cam.right = demi; cam.top = demi; cam.bottom = -demi; cam.near = 100; cam.far = 9000;
    soleil.shadow.mapSize.set(this.mobile ? 2048 : 4096, this.mobile ? 2048 : 4096);
    soleil.shadow.bias = -0.0006; soleil.shadow.normalBias = 1.5;
    this.soleil = soleil;
    this.ciel = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
    this.scene.add(soleil, soleil.target, this.ciel);
  }

  // Paysage élargi autour de la zone : relief et photo en basse définition, troué là où la zone détaillée le recouvre
  creerPaysage([x0, x1, z0, z1]) {
    const { d } = this, p = this.paysage, { colonnes, lignes, hauteurs } = p;
    const pas = this.mobile ? 2 : 1, nc = Math.floor((colonnes - 1) / pas) + 1, nl = Math.floor((lignes - 1) / pas) + 1;
    const positions = new Float32Array(nc * nl * 3), uvs = new Float32Array(nc * nl * 2), index = [];
    const dedans = (x, z) => x > x0 + 30 && x < x1 - 30 && z > z0 + 30 && z < z1 - 30;
    for (let j = 0; j < nl; j++) for (let i = 0; i < nc; i++) {
      const ci = Math.min(colonnes - 1, i * pas), lj = Math.min(lignes - 1, j * pas), k = j * nc + i;
      const x = (ci / (colonnes - 1) - 0.5) * p.largeur_m, z = (lj / (lignes - 1) - 0.5) * p.hauteur_m;
      // Légèrement sous la zone détaillée, pour qu'elle passe toujours devant au raccord
      positions.set([x, (hauteurs[lj * colonnes + ci] - d.altitude_min) * this.exag - 4, z], k * 3);
      uvs.set([ci / (colonnes - 1), 1 - lj / (lignes - 1)], k * 2);
    }
    for (let j = 0; j < nl - 1; j++) for (let i = 0; i < nc - 1; i++) {
      const k = j * nc + i, coins = [k, k + 1, k + nc, k + nc + 1];
      if (coins.every((q) => dedans(positions[q * 3], positions[q * 3 + 2]))) continue;
      index.push(k, k + nc, k + 1, k + 1, k + nc, k + nc + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(index);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ map: p.ortho, roughness: 1, metalness: 0 });
    mat.onBeforeCompile = (sh) => {
      this.fondreBords(sh);
      // Même étalonnage que la zone détaillée ; la forêt prend la teinte des houppiers vus de dessus
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', /* glsl */`
        vec3 o = texture2D(map, vMapUv).rgb;
        float l = dot(o, vec3(0.2126, 0.7152, 0.0722));
        vec3 c = max(mix(vec3(l), o, 1.25), 0.0);
        float foret = (1.0 - smoothstep(0.035, 0.07, l)) * step(o.r, o.g);
        float paille = smoothstep(0.0, 0.08, o.r - o.g * 0.92) * (1.0 - foret);
        c = mix(c * vec3(0.92, 1.06, 0.82), mix(c, vec3(l) * vec3(0.78, 1.08, 0.52), 0.6), paille);
        vec3 houppiers = max(vec3(l) + (o - vec3(l)) * 1.6, 0.0) * vec3(0.95, 1.12, 0.7) * 1.5;
        c = mix(c * 1.25, houppiers, foret);
        diffuseColor.rgb *= c;`);
    };
    const paysage = new THREE.Mesh(geo, mat);
    this.scene.add(paysage);
  }

  // Applique une lumière de la vue « monde » : jour, soir ou nuit
  appliquerLumiere(nom) {
    const l = LUMIERES[nom] ?? LUMIERES.jour;
    this.lumiere = nom;
    const dir = new THREE.Vector3(...l.soleil).normalize().multiplyScalar(4000);
    this.soleil.position.copy(this.centreMonde).add(dir);
    this.soleil.color.set(l.couleur); this.soleil.intensity = l.force;
    this.soleil.shadow.bias = nom === 'soir' ? -0.0012 : -0.0006;
    this.ciel.color.set(l.ciel); this.ciel.groundColor.set(l.sol); this.ciel.intensity = l.forceCiel;
    this.scene.background.set(l.fond); this.uniformsBord.uFondBord.value.set(l.fond);
    this.renderer.toneMappingExposure = l.exposition;
    if (this.bloom) this.bloom.strength = l.bloom * (this.mobile ? 0.6 : 1);
    this.uniformsMonde.uCielEau.value.set(...l.eau);
    if (this.fenetres) this.fenetres.material.uniforms.uForce.value = l.fenetres;
  }

  // Ajoute le fondu des bords (rectangle arrondi) à un matériau standard
  fondreBords(sh) {
    Object.assign(sh.uniforms, this.uniformsBord);
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'varying vec2 vMondeXZ;\nvoid main() {')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 pMonde = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          pMonde = instanceMatrix * pMonde;
        #endif
        vMondeXZ = (modelMatrix * pMonde).xz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'varying vec2 vMondeXZ; uniform vec2 uCentreBord, uDemi; uniform float uMarge; uniform vec3 uFondBord;\nvoid main() {')
      .replace('#include <opaque_fragment>', `
        vec2 dehors = max(abs(vMondeXZ - uCentreBord) - uDemi + uMarge, 0.0);
        outgoingLight = mix(uFondBord, outgoingLight, 1.0 - smoothstep(0.0, uMarge, length(dehors)));
        #include <opaque_fragment>`);
  }

  // Maisons : murs clairs ; toit à deux pans sur les emprises rectangulaires, toit plat sinon, dans la couleur de la photo
  creerMaisons(liste) {
    const positions = [], couleurs = [], index = [];
    const ajouter = (sommets, faces, couleur) => {
      const k0 = positions.length / 3;
      sommets.forEach((p) => { positions.push(...p); couleurs.push(...couleur); });
      faces.forEach((f) => index.push(...f.map((i) => i + k0)));
    };
    const ECHELLE = 1.25;                            // un peu plus hautes que nature, pour se lire dans la maquette
    const c = new THREE.Color();
    const teinte = (r, v, b) => { c.setRGB(r, v, b, THREE.SRGBColorSpace); return [c.r, c.g, c.b]; };
    const MURS = { 'Eglise': teinte(0.82, 0.78, 0.70), 'Château': teinte(0.84, 0.80, 0.72), 'Industriel, agricole ou commercial': teinte(0.62, 0.58, 0.52), 'Serre': teinte(0.85, 0.9, 0.92) };
    const murDefaut = teinte(0.80, 0.74, 0.64);
    for (const bat of liste) {
      const mur = MURS[bat.nature] ?? murDefaut;
      const toitPhoto = teinte(...bat.toit), lt = 0.2126 * toitPhoto[0] + 0.7152 * toitPhoto[1] + 0.0722 * toitPhoto[2];
      const toit = toitPhoto.map((v) => Math.max(0, lt + (v - lt) * 1.5) * 1.1);
      const y0 = Math.min(...bat.contour.map(([x, z]) => this.altitude(x, z))) - 2;
      const base = y0 + 2, y1 = base + bat.mur * ECHELLE, yf = base + bat.faite * ECHELLE;
      if (bat.rectangle && yf > y1 + 0.5) {
        const [x, z, L, l, angle] = bat.rectangle, ax = Math.cos(angle), az = Math.sin(angle);
        const P = (u, w, y) => [x + u * ax - w * az, y, z + u * az + w * ax];
        const a = L / 2, w = l / 2, deborde = 0.6;
        ajouter([P(-a, -w, y0), P(a, -w, y0), P(a, -w, y1), P(-a, -w, y1), P(a, w, y0), P(-a, w, y0), P(-a, w, y1), P(a, w, y1)],
          [[0, 2, 1], [0, 3, 2], [4, 6, 5], [4, 7, 6], [1, 7, 4], [1, 2, 7], [5, 3, 0], [5, 6, 3]], mur);
        ajouter([P(a, -w, y1), P(a, w, y1), P(a, 0, yf), P(-a, w, y1), P(-a, -w, y1), P(-a, 0, yf)], [[0, 2, 1], [3, 5, 4]], mur);
        const A = a + deborde, W = w + deborde, yb = y1 - deborde * (yf - y1) / w;
        ajouter([P(-A, -W, yb), P(A, -W, yb), P(A, 0, yf), P(-A, 0, yf), P(A, W, yb), P(-A, W, yb)], [[0, 2, 1], [0, 3, 2], [4, 2, 3], [4, 3, 5]], toit);
      } else {
        // Emprise quelconque : murs le long du contour, toit plat triangulé
        const pts = bat.contour, nb = pts.length;
        pts.forEach(([xa, za], k) => {
          const [xb, zb] = pts[(k + 1) % nb];
          ajouter([[xa, y0, za], [xb, y0, zb], [xb, y1, zb], [xa, y1, za]], [[0, 2, 1], [0, 3, 2]], mur);
        });
        const faces = THREE.ShapeUtils.triangulateShape(pts.map(([x, z]) => new THREE.Vector2(x, z)), []);
        ajouter(pts.map(([x, z]) => [x, y1, z]), faces, toit);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(couleurs, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => this.fondreBords(sh);
    const maisons = new THREE.Mesh(g, mat);
    maisons.castShadow = true; maisons.receiveShadow = true;
    this.scene.add(maisons);

    // Fenêtres allumées le soir et la nuit : une ou deux lueurs chaudes par maison, plus le corral
    const lueurs = [], tailles = [];
    let graine = 3;
    const alea = () => ((graine = (graine * 16807) % 2147483647) / 2147483647);
    for (const bat of liste) {
      if (!bat.rectangle || (bat.nature && bat.nature !== 'Indifférenciée')) continue;   // seulement les maisons
      const [x, z, L, l, angle] = bat.rectangle;
      const ax = Math.cos(angle), az = Math.sin(angle), y = this.altitude(x, z) + 4;
      const nb = L > 14 ? 2 : 1;
      for (let k = 0; k < nb; k++) {
        if (alea() < 0.25) continue;                    // toutes les maisons ne sont pas éveillées
        const u = (alea() - 0.5) * L * 0.7, w = (alea() < 0.5 ? -1 : 1) * (l / 2 + 0.6);
        lueurs.push(x + u * ax - w * az, y, z + u * az + w * ax); tailles.push(18 + alea() * 12);
      }
    }
    const depart = this.d.trace.points[0];
    lueurs.push(depart[0], this.altitude(depart[0], depart[1]) + 12, depart[1]); tailles.push(260);
    const gl = new THREE.BufferGeometry();
    gl.setAttribute('position', new THREE.Float32BufferAttribute(lueurs, 3));
    gl.setAttribute('aTaille', new THREE.Float32BufferAttribute(tailles, 1));
    this.fenetres = new THREE.Points(gl, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uForce: { value: 0 }, uEchelle: { value: this.renderer.getPixelRatio() } },
      vertexShader: /* glsl */`
        attribute float aTaille; uniform float uEchelle; varying float vTaille;
        void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vTaille = aTaille;
          gl_PointSize = clamp(aTaille * 900.0 / -mv.z, 3.0, 220.0) * uEchelle; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */`
        uniform float uForce; varying float vTaille;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = pow(max(0.0, 1.0 - d), 2.2) * uForce * (vTaille > 100.0 ? 0.45 : 1.0);
          gl_FragColor = vec4(vec3(1.0, 0.62, 0.28) * a * 1.6, a);
        }`,
    }));
    this.fenetres.renderOrder = 4;
    this.scene.add(this.fenetres);
  }

  // Flou de maquette : net au centre, doux en haut et en bas de l'image (effet tilt-shift)
  creerFlouMaquette() {
    return new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uPixel: { value: new THREE.Vector2(1 / 1440, 1 / 900) } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */`
        uniform sampler2D tDiffuse; uniform vec2 uPixel; varying vec2 vUv;
        void main() {
          float f = smoothstep(0.18, 0.5, abs(vUv.y - 0.48)) * 3.5;
          vec4 s = vec4(0.0); float t = 0.0;
          for (int i = -3; i <= 3; i++) for (int j = -3; j <= 3; j++) {
            float w = exp(-float(i * i + j * j) / 6.0);
            s += texture2D(tDiffuse, vUv + vec2(float(i), float(j)) * uPixel * f) * w; t += w;
          }
          gl_FragColor = s / t;
        }`,
    });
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
    this.uniformsTrace = { uProgression: { value: 0 }, uTemps: { value: 0 }, uCouleur: { value: new THREE.Vector3(1, 1, 1) } };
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

    // Balises : un fin faisceau lumineux au-dessus de chaque coureur, visible même au-dessus des arbres
    const faisceau = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true).translate(0, 0.5, 0);
    faisceau.setAttribute('aCouleur', new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3));
    this.balises = new THREE.InstancedMesh(faisceau, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`
        attribute vec3 aCouleur; varying vec3 vCouleur; varying float vH;
        void main() { vCouleur = aCouleur; vH = position.y; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        varying vec3 vCouleur; varying float vH;
        void main() { float a = pow(1.0 - vH, 2.4) * 0.55; gl_FragColor = vec4(vCouleur * a, a); }`,
    }), max);
    this.balises.count = 0;
    this.balises.frustumCulled = false;
    this.balises.renderOrder = 4;
    this.scene.add(this.balises);

    // Onde au sol autour du coureur suivi
    this.onde = new THREE.Mesh(new THREE.RingGeometry(0.7, 1, 64).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      uniforms: { uPhase: { value: 0 }, uCouleur: { value: new THREE.Color(1, 1, 1) } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform float uPhase; uniform vec3 uCouleur; void main() { float a = (1.0 - uPhase) * 0.8; gl_FragColor = vec4(uCouleur * a, a); }',
    }));
    this.onde.visible = false; this.onde.renderOrder = 4;
    this.scene.add(this.onde);
  }

  // Met à jour les coureurs : liste de { id, distance, couleur [r,g,b], taille, selection }
  majCoureurs(liste) {
    const g = this.points.geometry, p = g.attributes.position, c = g.attributes.aCouleur, s = g.attributes.aTaille;
    const cb = this.balises.geometry.attributes.aCouleur, m = new THREE.Matrix4();
    // Faisceaux plus hauts quand la caméra est loin, pour rester lisibles en vue d'ensemble
    const recul = this.camera.position.distanceTo(this.controles.target), hBase = THREE.MathUtils.clamp(recul * 0.035, 25, 160);
    this.positionsCoureurs = new Map();
    this.onde.visible = false;
    liste.forEach((r, i) => {
      const v = this.pointTrace(r.distance);
      v.y += 6 * this.exag;
      p.setXYZ(i, v.x, v.y, v.z); c.setXYZ(i, ...r.couleur); s.setX(i, r.taille);
      const h = hBase * (r.selection ? 1.8 : 1), rayon = (r.selection ? 3.5 : 2.2) * hBase / 40;
      m.makeScale(rayon, h, rayon).setPosition(v.x, v.y, v.z);
      this.balises.setMatrixAt(i, m); cb.setXYZ(i, ...r.couleur);
      if (r.selection) {
        const phase = (performance.now() / 1600) % 1, taille = (12 + phase * 55) * hBase / 40;
        this.onde.position.set(v.x, v.y - 3 * this.exag, v.z); this.onde.scale.setScalar(taille);
        this.onde.material.uniforms.uPhase.value = phase; this.onde.material.uniforms.uCouleur.value.setRGB(...r.couleur);
        this.onde.visible = true;
      }
      this.positionsCoureurs.set(r.id, v);
    });
    g.setDrawRange(0, liste.length);
    this.balises.count = liste.length;
    this.balises.instanceMatrix.needsUpdate = true; cb.needsUpdate = true;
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

  // Place la caméra sur un point du terrain (x, z en mètres), à une distance et sous des angles donnés
  cadrer(x, z, distance, polaire, azimut) {
    this.centre = new THREE.Vector3(x, this.altitude(x, z), z);
    this.controles.target.copy(this.centre);
    this.placerCamera(distance, polaire, azimut);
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
    this.uniformsMonde.uTemps.value += dt;
    this.composer.render();
  }
}
