/* ============================================
   GitBoat — Procedural Boat Builder
   Maps GitHub stats → 3D boat geometry
   ============================================ */

import * as THREE from 'three';

// Number of real point lights per boat. Kept constant so swapping boats never
// changes the scene's light count (which would force shader recompiles).
export const LANTERN_LIGHT_COUNT = 2;
const LANTERN_LIGHT_INTENSITY = 0.3;
const LANTERN_LIGHT_DISTANCE = 3;

// ── Shared materials (never disposed; per-boat materials are) ──
const MATERIALS = {
  hull: new THREE.MeshStandardMaterial({ color: 0x3a2518, roughness: 0.85, metalness: 0.05 }),
  hullDark: new THREE.MeshStandardMaterial({ color: 0x2a1a10, roughness: 0.9, metalness: 0.02 }),
  // Fleet hulls are open half-shells with no deck: render both sides so they don't vanish from above
  fleetHull: new THREE.MeshStandardMaterial({ color: 0x2a1a10, roughness: 0.9, metalness: 0.02, side: THREE.DoubleSide }),
  deck: new THREE.MeshStandardMaterial({ color: 0x6b4226, roughness: 0.75, metalness: 0.0 }),
  mast: new THREE.MeshStandardMaterial({ color: 0x4a3020, roughness: 0.8, metalness: 0.05 }),
  sail: new THREE.MeshStandardMaterial({
    color: 0xf0e6d2,
    roughness: 0.6,
    metalness: 0.0,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.92,
  }),
  // Standard (not Basic) so it has an emissive channel the hover highlight can drive
  lanternGlow: new THREE.MeshStandardMaterial({
    color: 0x000000,
    emissive: 0xffb347,
    emissiveIntensity: 1.0,
    transparent: true,
    opacity: 0.9,
  }),
  lanternPost: new THREE.MeshStandardMaterial({ color: 0x2a2015, roughness: 0.7, metalness: 0.3 }),
  crew: new THREE.MeshStandardMaterial({ color: 0x8899aa, roughness: 0.5, metalness: 0.1 }),
  flag: new THREE.MeshStandardMaterial({ color: 0x00d4ff, roughness: 0.4, metalness: 0.0, side: THREE.DoubleSide }),
  railing: new THREE.MeshStandardMaterial({ color: 0x4a3828, roughness: 0.7, metalness: 0.15 }),
};
const SHARED_MATERIALS = new Set(Object.values(MATERIALS));

// ── Seeded RNG: the same username always produces the same boat ──
export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function createRng(seed) {
  let a = seed >>> 0;
  return function mulberry32() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

// ── Stat normalization: raw GitHub stats → boat parameters ──
export function normalizeStats(stats) {
  // Root curve so average users still get a decent hull: 0.4 → 1.3
  const commitsRatio = Math.min((stats.totalCommits || 0) / 3000, 1.0);
  const hullScale = 0.4 + Math.pow(commitsRatio, 0.6) * 0.9;

  // 1 sail per 4 repos, 1–6
  const sailCount = clamp(Math.ceil((stats.publicRepos || 0) / 4), 1, 6);
  // 1 lantern per 10 stars, 0–10
  const stars = stats.totalStars || 0;
  const lanternCount = stars === 0 ? 0 : clamp(Math.ceil(stars / 10), 1, 10);
  // 1 crew per 2 followers, 0–8
  const followers = stats.followers || 0;
  const crewCount = followers === 0 ? 0 : clamp(Math.ceil(followers / 2), 1, 8);
  // 1 fleet boat per 2 following, 0–5
  const following = stats.following || 0;
  const fleetCount = following === 0 ? 0 : clamp(Math.ceil(following / 2), 1, 5);
  // Patina 0–1 over 10 years
  const patina = clamp((stats.accountAge || 0) / 10, 0.0, 1.0);

  return {
    hullScale,
    sailCount,
    lanternCount,
    crewCount,
    patina,
    fleetCount,
    avatarUrl: stats.avatarUrl,
    primaryLanguage: stats.primaryLanguage || 'Unknown',
    seed: hashString((stats.login || 'gitboat').toLowerCase()),
  };
}

// ── Language → hull profile ──
export function getHullProfile(language) {
  if (['JavaScript', 'TypeScript', 'Vue', 'React'].includes(language)) {
    return { shape: 'sleek', material: 'wood', lengthMult: 1.0, widthMult: 0.8, heightMult: 0.7 };
  }
  if (['Python', 'Jupyter Notebook'].includes(language)) {
    return { shape: 'rounded', material: 'darkMetal', lengthMult: 1.2, widthMult: 0.9, heightMult: 1.0 };
  }
  if (['Java', 'C#', 'PHP'].includes(language)) {
    return { shape: 'bulky', material: 'wood', lengthMult: 1.0, widthMult: 1.3, heightMult: 1.4 };
  }
  if (['C', 'C++', 'Rust', 'Go'].includes(language)) {
    return { shape: 'angular', material: 'metal', lengthMult: 1.1, widthMult: 1.0, heightMult: 1.0 };
  }
  return { shape: 'default', material: 'wood', lengthMult: 1.0, widthMult: 1.0, heightMult: 1.0 };
}

/** Single source of truth for boat dimensions — every component builds from this. */
export function getBoatDimensions(scale, profile) {
  return {
    length: (4 * scale + 2) * profile.lengthMult,
    width: (1.2 * scale + 0.6) * profile.widthMult,
    height: (0.8 * scale + 0.4) * profile.heightMult,
    mastHeight: 2.5 * scale + 1.5,
    yardLength: 1.0 * scale + 0.5,
  };
}

/**
 * Build a procedural 3D boat from GitHub stats
 * @param {Object} stats - Output of calculateBoatStats
 * @returns {THREE.Group}
 */
export function buildBoat(stats) {
  const normalized = normalizeStats(stats);
  const profile = getHullProfile(normalized.primaryLanguage);
  const dims = getBoatDimensions(normalized.hullScale, profile);
  const rng = createRng(normalized.seed);

  const boatGroup = new THREE.Group();
  boatGroup.name = 'boat';

  const hull = buildHull(dims, profile, normalized.patina);
  const deck = buildDeck(dims);
  const { masts, sails, mastPositions } = buildMastsAndSails(dims, normalized.sailCount);
  const lanterns = buildLanterns(dims, normalized.lanternCount);
  const crew = buildCrew(dims, normalized.crewCount, rng);
  const flag = buildFlag(mastPositions[0], normalized.avatarUrl);
  const railings = buildRailings(dims);
  const fleet = buildFleet(dims, normalized.fleetCount);

  boatGroup.add(hull, deck, masts, sails, lanterns, crew, flag, railings, fleet);

  // Cached references so the per-frame animator never traverses the graph
  boatGroup.userData = {
    normalized,
    dims,
    parts: { hull, deck, masts, sails, lanterns, crew, flag, railings, fleet },
    lanternLights: lanterns.children.filter((c) => c.isPointLight),
  };

  return boatGroup;
}

/**
 * Dispose all GPU resources owned by a boat (geometries, per-boat materials, textures).
 * Shared materials are left alone.
 */
export function disposeBoat(boatGroup) {
  const geometries = new Set();
  const materials = new Set();

  boatGroup.traverse((child) => {
    if (!child.isMesh) return;
    geometries.add(child.geometry);
    const mats = [child.material, child.userData.originalMaterial].flat().filter(Boolean);
    mats.forEach((m) => materials.add(m));
  });

  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => {
    if (SHARED_MATERIALS.has(m)) return;
    if (m.map) m.map.dispose();
    m.dispose();
  });
}

// ── Hull ──
function buildHull(dims, profile, patina) {
  const hullGroup = new THREE.Group();
  hullGroup.name = 'hull';

  const { length, width, height } = dims;

  // Hull body via LatheGeometry
  const hullPoints = [];
  const segments = 16;
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const x = t * length - length / 2;

    let bowFactor;
    if (profile.shape === 'sleek') {
      bowFactor = 1 - Math.pow(t, 2.0); // wide stern, sharp bow
    } else if (profile.shape === 'rounded') {
      bowFactor = Math.sin(Math.acos(Math.abs(2 * t - 1))); // fully rounded
    } else if (profile.shape === 'bulky') {
      bowFactor = 1 - Math.pow(Math.abs(2 * t - 1), 4); // boxy
    } else if (profile.shape === 'angular') {
      bowFactor = 1 - Math.abs(2 * t - 1); // diamond
    } else {
      bowFactor = 1 - Math.pow(Math.abs(2 * t - 1), 2.5);
    }

    hullPoints.push(new THREE.Vector2(Math.max(bowFactor * width, 0.05), x));
  }

  const hullGeometry = new THREE.LatheGeometry(hullPoints, 24, 0, Math.PI);
  hullGeometry.rotateX(Math.PI / 2);
  hullGeometry.rotateZ(Math.PI / 2);
  hullGeometry.scale(1, 0.5, 1);

  let hullMat;
  if (profile.material === 'metal') {
    hullMat = new THREE.MeshStandardMaterial({ color: 0x444a55, roughness: 0.4, metalness: 0.8 });
  } else if (profile.material === 'darkMetal') {
    hullMat = new THREE.MeshStandardMaterial({ color: 0x1a2a3a, roughness: 0.6, metalness: 0.6 });
  } else {
    hullMat = MATERIALS.hull.clone();
  }

  // Patina: weathered green on wood, rust on metal
  if (patina > 0.5) {
    if (profile.material === 'wood') {
      hullMat.color.lerp(new THREE.Color(0x2a3a2a), (patina - 0.5) * 0.6);
    } else {
      hullMat.color.lerp(new THREE.Color(0x8a3a1a), (patina - 0.5) * 0.8);
      hullMat.roughness = Math.min(1, hullMat.roughness + 0.2);
    }
  }

  const hullMesh = new THREE.Mesh(hullGeometry, hullMat);
  hullMesh.position.y = -height * 0.3;
  hullMesh.castShadow = true;
  hullGroup.add(hullMesh);

  // Keel
  const keel = new THREE.Mesh(new THREE.BoxGeometry(length * 0.9, 0.1, 0.08), MATERIALS.hullDark);
  keel.position.y = -height * 0.6;
  hullGroup.add(keel);

  // Bowsprit (bow is +X)
  const bowspritGeo = new THREE.CylinderGeometry(0.03, 0.02, length * 0.3, 6);
  bowspritGeo.rotateZ(Math.PI / 2);
  const bowsprit = new THREE.Mesh(bowspritGeo, MATERIALS.mast);
  bowsprit.position.set(length / 2 + length * 0.12, 0.1, 0);
  hullGroup.add(bowsprit);

  return hullGroup;
}

// ── Deck ──
function buildDeck({ length, width }) {
  const deckGroup = new THREE.Group();
  deckGroup.name = 'deck';

  const deckMesh = new THREE.Mesh(new THREE.BoxGeometry(length * 0.85, 0.06, width * 0.8), MATERIALS.deck);
  deckMesh.position.y = 0.05;
  deckGroup.add(deckMesh);

  // Cabin (rear quarter)
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(length * 0.22, 0.4, width * 0.5), MATERIALS.hullDark);
  cabin.position.set(-length * 0.3, 0.28, 0);
  cabin.castShadow = true;
  deckGroup.add(cabin);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(length * 0.24, 0.04, width * 0.55), MATERIALS.deck);
  roof.position.set(-length * 0.3, 0.5, 0);
  deckGroup.add(roof);

  return deckGroup;
}

// ── Masts & Sails ──
function buildMastsAndSails(dims, sailCount) {
  const mastsGroup = new THREE.Group();
  mastsGroup.name = 'masts';
  const sailsGroup = new THREE.Group();
  sailsGroup.name = 'sails';

  const { length, mastHeight, yardLength } = dims;
  const mastPositions = [];

  for (let index = 0; index < sailCount; index++) {
    // Evenly spaced; index 0 is nearest the stern (−X)
    const t = (index + 1) / (sailCount + 1);
    const xPos = length * (t - 0.5) * 0.7;
    // Tallest at the stern, slightly shorter toward the bow
    const currentMastHeight = mastHeight * (1 - index * 0.08);
    mastPositions.push({ x: xPos, height: currentMastHeight });

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.06, currentMastHeight, 8), MATERIALS.mast);
    mast.position.set(xPos, currentMastHeight / 2, 0);
    mast.castShadow = true;
    mastsGroup.add(mast);

    // Yardarm
    const yardGeo = new THREE.CylinderGeometry(0.025, 0.025, yardLength, 6);
    yardGeo.rotateZ(Math.PI / 2);
    const yard = new THREE.Mesh(yardGeo, MATERIALS.mast);
    yard.position.set(xPos, currentMastHeight * 0.75, 0);
    mastsGroup.add(yard);

    // Sail with baked belly curve
    const sailWidth = yardLength * 0.85;
    const sailHeight = currentMastHeight * 0.45;
    const sailGeo = createBellySailGeometry(sailWidth, sailHeight, 8, 4);
    const sail = new THREE.Mesh(sailGeo, MATERIALS.sail);
    sail.position.set(xPos, currentMastHeight * 0.5, 0.08);
    sail.castShadow = true;
    sail.userData.bellySail = true;
    sail.userData.originalPositions = new Float32Array(sailGeo.attributes.position.array);
    sailsGroup.add(sail);

    // Crow's nest on the tallest mast
    if (index === 0) {
      const nest = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.1, 0.15, 8, 1, true), MATERIALS.railing);
      nest.position.set(xPos, currentMastHeight * 0.85, 0);
      mastsGroup.add(nest);
    }
  }

  return { masts: mastsGroup, sails: sailsGroup, mastPositions };
}

function createBellySailGeometry(width, height, segX, segY) {
  const geo = new THREE.PlaneGeometry(width, height, segX, segY);
  const pos = geo.attributes.position;
  for (let v = 0; v < pos.count; v++) {
    const xFactor = 1 - Math.pow(pos.getX(v) / (width / 2), 2);
    const yFactor = 1 - Math.pow(pos.getY(v) / (height / 2), 2);
    pos.setZ(v, xFactor * yFactor * 0.15);
  }
  geo.computeVertexNormals();
  return geo;
}

// ── Lanterns ──
function buildLanterns({ length, width }, count) {
  const lanternGroup = new THREE.Group();
  lanternGroup.name = 'lanterns';

  const postGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.3, 6);
  const glowGeo = new THREE.SphereGeometry(0.06, 8, 8);
  const slots = [];

  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count;
    const xPos = length * (t - 0.5) * 0.7;
    const zPos = width * 0.35 * (i % 2 === 0 ? 1 : -1);
    slots.push([xPos, zPos]);

    const post = new THREE.Mesh(postGeo, MATERIALS.lanternPost);
    post.position.set(xPos, 0.22, zPos);
    lanternGroup.add(post);

    const glow = new THREE.Mesh(glowGeo, MATERIALS.lanternGlow);
    glow.position.set(xPos, 0.4, zPos);
    lanternGroup.add(glow);
  }

  // Always the same number of lights; dark when there are no lanterns
  for (let i = 0; i < LANTERN_LIGHT_COUNT; i++) {
    const intensity = count > 0 ? LANTERN_LIGHT_INTENSITY : 0;
    const light = new THREE.PointLight(0xffb347, intensity, LANTERN_LIGHT_DISTANCE);
    const slot = slots.length ? slots[Math.floor((i * slots.length) / LANTERN_LIGHT_COUNT)] : [0, 0];
    light.position.set(slot[0], 0.4, slot[1]);
    light.userData.baseIntensity = intensity;
    light.userData.baseDistance = LANTERN_LIGHT_DISTANCE;
    lanternGroup.add(light);
  }

  return lanternGroup;
}

// ── Crew ──
function buildCrew({ length, width }, count, rng) {
  const crewGroup = new THREE.Group();
  crewGroup.name = 'crew';

  const bodyGeo = new THREE.CylinderGeometry(0.04, 0.05, 0.2, 6);
  const headGeo = new THREE.SphereGeometry(0.04, 6, 6);

  for (let i = 0; i < count; i++) {
    const member = new THREE.Group();

    const body = new THREE.Mesh(bodyGeo, MATERIALS.crew);
    body.position.y = 0.15;
    member.add(body);

    const head = new THREE.Mesh(headGeo, MATERIALS.crew);
    head.position.y = 0.3;
    member.add(head);

    // Deterministic placement (seeded by username)
    member.position.set((rng() - 0.5) * length * 0.5, 0.05, (rng() - 0.5) * width * 0.4);
    crewGroup.add(member);
  }

  return crewGroup;
}

// ── Flag (flies from the top of the tallest mast) ──
const FLAG_WIDTH = 0.4;
const FLAG_HEIGHT = 0.25;

function buildFlag(mast, avatarUrl) {
  const flagGroup = new THREE.Group();
  flagGroup.name = 'flag';

  const flagGeo = new THREE.PlaneGeometry(FLAG_WIDTH, FLAG_HEIGHT, 6, 3);
  const pos = flagGeo.attributes.position;
  for (let v = 0; v < pos.count; v++) {
    pos.setZ(v, Math.sin(pos.getX(v) * 6) * 0.03);
  }
  flagGeo.computeVertexNormals();

  let flagMat = MATERIALS.flag;
  if (avatarUrl) {
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous'); // keep the canvas untainted for snapshots
    const texture = loader.load(avatarUrl);
    texture.colorSpace = THREE.SRGBColorSpace;
    flagMat = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.4, metalness: 0.0, side: THREE.DoubleSide });
  }

  const flagMesh = new THREE.Mesh(flagGeo, flagMat);
  // Plane is centred on its origin: shift by half its width so the hoist edge sits on the mast
  flagMesh.position.set(mast.x + FLAG_WIDTH / 2, mast.height - FLAG_HEIGHT / 2, 0);
  flagMesh.userData.isFlag = true;
  flagMesh.userData.originalPositions = new Float32Array(pos.array);
  flagGroup.add(flagMesh);

  return flagGroup;
}

// ── Railings ──
function buildRailings({ length, width }) {
  const railGroup = new THREE.Group();
  railGroup.name = 'railings';

  const postGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.25, 4);
  const railGeo = new THREE.CylinderGeometry(0.008, 0.008, length * 0.7, 4);
  railGeo.rotateZ(Math.PI / 2);

  const postCount = Math.floor(length * 1.5);
  for (let i = 0; i < postCount; i++) {
    const xPos = length * ((i + 0.5) / postCount - 0.5) * 0.7;
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, MATERIALS.railing);
      post.position.set(xPos, 0.18, width * 0.38 * side);
      railGroup.add(post);
    }
  }

  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(railGeo, MATERIALS.railing);
    rail.position.set(0, 0.28, width * 0.38 * side);
    railGroup.add(rail);
  }

  return railGroup;
}

// ── Fleet (companion boats) ──
function buildFleet(primaryDims, count) {
  const fleetGroup = new THREE.Group();
  fleetGroup.name = 'fleet';
  if (count <= 0) return fleetGroup;

  const length = 1.8;
  const width = 0.6;

  const hullPoints = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    hullPoints.push(new THREE.Vector2((1 - Math.pow(Math.abs(2 * t - 1), 2.5)) * width, t * length - length / 2));
  }
  const hullGeo = new THREE.LatheGeometry(hullPoints, 12, 0, Math.PI);
  hullGeo.rotateX(Math.PI / 2);
  hullGeo.rotateZ(Math.PI / 2);
  hullGeo.scale(1, 0.5, 1);

  const mastGeo = new THREE.CylinderGeometry(0.02, 0.03, 1.8);

  for (let i = 0; i < count; i++) {
    const boat = new THREE.Group();

    const hull = new THREE.Mesh(hullGeo, MATERIALS.fleetHull);
    hull.position.y = -0.2;
    boat.add(hull);

    const mast = new THREE.Mesh(mastGeo, MATERIALS.mast);
    mast.position.y = 0.9;
    boat.add(mast);

    // Each fleet sail owns its geometry: it is animated per-boat
    const sailGeo = createBellySailGeometry(1.0, 1.5, 4, 2);
    sailGeo.translate(0, 0.75, 0.05);
    const sail = new THREE.Mesh(sailGeo, MATERIALS.sail);
    sail.position.y = 0.2;
    sail.userData.bellySail = true;
    sail.userData.originalPositions = new Float32Array(sailGeo.attributes.position.array);
    boat.add(sail);
    boat.userData.sail = sail;

    // V-formation behind the main boat
    const row = Math.floor(i / 2) + 1;
    const side = i % 2 === 0 ? -1 : 1;
    boat.position.set(-(primaryDims.length / 2) - row * 2.5, 0, side * (row * 1.5 + 1.0));
    fleetGroup.add(boat);
  }

  return fleetGroup;
}
