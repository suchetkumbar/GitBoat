/* ============================================
   GitBoat — Ocean Scene
   Three.js scene with animated ocean, sky, fog
   ============================================ */

import * as THREE from 'three';
import { gsap } from 'gsap';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import oceanVertexShader from './shaders/oceanVertex.glsl';
import oceanFragmentShader from './shaders/oceanFragment.glsl';
import { createParticles, updateParticles } from './Particles.js';

// ── Wave definition: single source of truth for the shader and CPU buoyancy ──
export const WAVES = [
  { steepness: 0.15, wavelength: 12.0, dir: [1.0, 0.6], speed: 0.8 },  // primary swell
  { steepness: 0.1, wavelength: 8.0, dir: [-0.4, 1.0], speed: 1.2 },   // secondary chop
  { steepness: 0.06, wavelength: 4.0, dir: [0.7, -0.3], speed: 1.6 },  // small ripples
];

// Precomputed constants for getWaveHeightAt
const WAVE_CONSTANTS = WAVES.map((w) => {
  const k = (2 * Math.PI) / w.wavelength;
  const len = Math.hypot(w.dir[0], w.dir[1]);
  return { k, c: Math.sqrt(9.8 / k), dx: w.dir[0] / len, dz: w.dir[1] / len, a: w.steepness / k, speed: w.speed };
});

// ── Scene Configuration ──
const CONFIG = {
  ocean: {
    size: 120,
    segments: 256,
    waveHeight: 1.0,
  },
  camera: {
    fov: 55,
    near: 0.1,
    far: 200,
    position: new THREE.Vector3(0, 8, 20),
    lookAt: new THREE.Vector3(0, 0, 0),
    profilePosition: new THREE.Vector3(6, 5, 10),
    profileTarget: new THREE.Vector3(0, 0.8, 0),
    // Compare: wide, elevated shot of two boats in echelon. The target is nudged
    // right so the pair sits left of centre, clear of the stats card.
    comparePosition: new THREE.Vector3(3, 13, 30),
    compareTarget: new THREE.Vector3(3.5, 0.5, 0),
    // Portrait screens: the horizontal view is too narrow for two boats side by side,
    // so pull back and aim low so the pair sits in the top half, above the stats sheet.
    comparePortraitPosition: new THREE.Vector3(0, 34, 52),
    comparePortraitTarget: new THREE.Vector3(0, -9, 0),
  },
  sun: {
    direction: new THREE.Vector3(0.5, 0.4, 0.3),
  },
  foam: new THREE.Color(0xc8e6f0),
};

// ── Day / night themes: every colour, light and exposure value the toggle animates ──
export const THEMES = {
  day: {
    skyMix: 0, // 0 = day palette in the sky shader, 1 = night palette
    exposure: 0.95,
    oceanDeep: 0x0a3550,
    oceanSurface: 0x1b7a9e,
    oceanSkyReflect: 0x8fb8d6,
    oceanFade: 0x6f97b3, // distant water blends into the hazy horizon
    fog: 0x9ec3d9,
    hemiSky: 0xbfdcf0,
    hemiGround: 0x1b4d6b,
    hemiIntensity: 1.0,
    sunColor: 0xfff4e6,
    sunIntensity: 2.2,
    ambientIntensity: 0.35,
    cloudColor: 0x9aa3ad,
  },
  night: {
    skyMix: 1,
    exposure: 0.8,
    oceanDeep: 0x010308,
    oceanSurface: 0x042035,
    oceanSkyReflect: 0x0d1b2a,
    oceanFade: 0x01020a,
    fog: 0x02050a,
    hemiSky: 0x0d1b2a,
    hemiGround: 0x030810,
    hemiIntensity: 0.1,
    sunColor: 0xb0d0ff,
    sunIntensity: 0.3,
    ambientIntensity: 0.15,
    cloudColor: 0x26334d,
  },
};
const INITIAL_THEME = THEMES.day;

let scene, camera, renderer, controls;
let oceanMaterial;
let particles;
let clock;
let onUpdateCallbacks = [];
let hemiLight, sunLight, ambientLight, skyMat;
let reducedMotion = false;
let cameraMode = 'landing'; // landing | single | compare

// ── Public API ──

/**
 * Initialize the ocean scene and start rendering
 * @param {HTMLCanvasElement} canvas - The canvas element to render to
 */
export function initOceanScene(canvas, options = {}) {
  reducedMotion = !!options.reducedMotion;
  clock = new THREE.Clock();

  // Renderer
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); // Cap for performance
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = INITIAL_THEME.exposure;

  // Scene
  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(new THREE.Color(INITIAL_THEME.fog), 0.012);

  // Camera
  camera = new THREE.PerspectiveCamera(
    CONFIG.camera.fov,
    window.innerWidth / window.innerHeight,
    CONFIG.camera.near,
    CONFIG.camera.far
  );
  camera.position.copy(CONFIG.camera.position);
  camera.lookAt(CONFIG.camera.lookAt);

  // Controls
  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.05;
  controls.maxPolarAngle = Math.PI * 0.48; // Don't go below water
  controls.minDistance = 1.0; // Allow extreme close up
  controls.maxDistance = 250; // Allow extreme pull back
  controls.enableZoom = true;
  controls.zoomSpeed = 0.6; // Smoother zoom curve
  controls.enablePan = false;
  controls.autoRotate = !reducedMotion;
  controls.autoRotateSpeed = 0.3;
  controls.touches = {
    ONE: THREE.TOUCH.ROTATE,
    TWO: THREE.TOUCH.DOLLY_PAN
  };

  // Build scene elements
  createLighting();
  createOcean();
  createSkyDome();
  particles = createParticles(scene);
  particles.clouds.children.forEach((c) => c.material.color.set(INITIAL_THEME.cloudColor));

  // Resize handler
  window.addEventListener('resize', handleResize);

  // Start render loop
  renderer.setAnimationLoop(animate);

  return { scene, camera, renderer, controls };
}

/**
 * Get the scene objects for external modules (boat placement etc.)
 */
export function getScene() {
  return { scene, camera, renderer, controls };
}

/**
 * Get the ocean wave height at a given XZ position (for boat bobbing)
 */
export function getWaveHeightAt(x, z, time) {
  // Vertical component of the Gerstner waves in oceanVertex.glsl. (The shader also
  // displaces horizontally; ignoring that is a close-enough approximation for buoyancy.)
  let height = 0;
  for (const w of WAVE_CONSTANTS) {
    height += w.a * Math.sin(w.k * (w.dx * x + w.dz * z - w.c * time * w.speed));
  }
  return height * CONFIG.ocean.waveHeight;
}

/**
 * Pause/resume auto-rotate
 */
export function setAutoRotate(enabled) {
  if (controls) controls.autoRotate = enabled && !reducedMotion;
}

function moveCamera(position, target, duration) {
  if (!camera || !controls) return;
  const d = reducedMotion ? 0 : duration;
  gsap.to(camera.position, { x: position.x, y: position.y, z: position.z, duration: d, ease: 'power3.inOut', overwrite: true });
  gsap.to(controls.target, { x: target.x, y: target.y, z: target.z, duration: d, ease: 'power3.inOut', overwrite: true });
}

/**
 * Camera for profile view: closer, angled, focused on the boat
 */
export function setCameraForProfile(mode = 'single', duration = 2.5) {
  cameraMode = mode;
  if (controls) controls.autoRotateSpeed = mode === 'compare' ? 0.08 : 0.15;
  if (mode === 'compare') {
    const portrait = camera && camera.aspect < 1;
    moveCamera(
      portrait ? CONFIG.camera.comparePortraitPosition : CONFIG.camera.comparePosition,
      portrait ? CONFIG.camera.comparePortraitTarget : CONFIG.camera.compareTarget,
      duration
    );
  } else {
    moveCamera(CONFIG.camera.profilePosition, CONFIG.camera.profileTarget, duration);
  }
}

/**
 * Camera for landing view: back to the wide establishing shot
 */
export function setCameraForLanding() {
  cameraMode = 'landing';
  if (controls) controls.autoRotateSpeed = 0.3;
  moveCamera(CONFIG.camera.position, CONFIG.camera.lookAt, 2.0);
}

/**
 * Register a callback to be invoked each frame with (elapsed)
 */
export function onRenderUpdate(callback) {
  onUpdateCallbacks.push(callback);
}

/**
 * Remove a render update callback
 */
export function offRenderUpdate(callback) {
  onUpdateCallbacks = onUpdateCallbacks.filter(cb => cb !== callback);
}

/**
 * Toggle Night/Day Mode: animates every themed value to the target theme
 */
export function toggleNightMode(isNight) {
  if (!scene) return;
  const theme = isNight ? THEMES.night : THEMES.day;

  const duration = reducedMotion ? 0 : 2.0;
  // overwrite:'auto' means a fast re-toggle smoothly retargets instead of fighting
  const tween = (target, vars) =>
    gsap.to(target, { ...vars, duration, ease: 'power2.inOut', overwrite: 'auto' });
  const tweenColor = (color, hex) => {
    const c = new THREE.Color(hex);
    tween(color, { r: c.r, g: c.g, b: c.b });
  };

  tween(renderer, { toneMappingExposure: theme.exposure });
  tween(skyMat.uniforms.uNightMode, { value: theme.skyMix });

  const u = oceanMaterial.uniforms;
  tweenColor(u.uDeepColor.value, theme.oceanDeep);
  tweenColor(u.uSurfaceColor.value, theme.oceanSurface);
  tweenColor(u.uSkyColor.value, theme.oceanSkyReflect);
  tweenColor(u.uFadeColor.value, theme.oceanFade);

  tweenColor(scene.fog.color, theme.fog);
  tweenColor(hemiLight.color, theme.hemiSky);
  tweenColor(hemiLight.groundColor, theme.hemiGround);
  tween(hemiLight, { intensity: theme.hemiIntensity });
  tweenColor(sunLight.color, theme.sunColor);
  tween(sunLight, { intensity: theme.sunIntensity });
  tween(ambientLight, { intensity: theme.ambientIntensity });
  particles.clouds.children.forEach((c) => tweenColor(c.material.color, theme.cloudColor));
}

// ── Private Functions ──

function createLighting() {
  // Hemisphere light (sky + ground bounce)
  hemiLight = new THREE.HemisphereLight(
    INITIAL_THEME.hemiSky,
    INITIAL_THEME.hemiGround,
    INITIAL_THEME.hemiIntensity
  );
  scene.add(hemiLight);

  // Directional sun light
  sunLight = new THREE.DirectionalLight(
    INITIAL_THEME.sunColor,
    INITIAL_THEME.sunIntensity
  );
  sunLight.position.copy(CONFIG.sun.direction).multiplyScalar(50);
  scene.add(sunLight);

  // Ambient fill
  ambientLight = new THREE.AmbientLight(0x1a3050, INITIAL_THEME.ambientIntensity);
  scene.add(ambientLight);
}

function createOcean() {
  const geometry = new THREE.PlaneGeometry(
    CONFIG.ocean.size,
    CONFIG.ocean.size,
    CONFIG.ocean.segments,
    CONFIG.ocean.segments
  );
  geometry.rotateX(-Math.PI / 2); // Lay flat

  oceanMaterial = new THREE.ShaderMaterial({
    vertexShader: oceanVertexShader,
    fragmentShader: oceanFragmentShader,
    uniforms: {
      uTime: { value: 0 },
      uWaveHeight: { value: CONFIG.ocean.waveHeight },
      uWaves: { value: WAVES.map((w) => new THREE.Vector4(w.steepness, w.wavelength, w.dir[0], w.dir[1])) },
      uWaveSpeeds: { value: WAVES.map((w) => w.speed) },
      uSunDirection: { value: CONFIG.sun.direction },
      // Fresh Color objects: night mode tweens these in place, THEMES stays untouched
      uDeepColor: { value: new THREE.Color(INITIAL_THEME.oceanDeep) },
      uSurfaceColor: { value: new THREE.Color(INITIAL_THEME.oceanSurface) },
      uSkyColor: { value: new THREE.Color(INITIAL_THEME.oceanSkyReflect) },
      uFadeColor: { value: new THREE.Color(INITIAL_THEME.oceanFade) },
      uFoamColor: { value: CONFIG.foam },
    },
    // Opaque + front-face only: camera can't go below the surface (maxPolarAngle)
    side: THREE.FrontSide,
  });

  scene.add(new THREE.Mesh(geometry, oceanMaterial));
}

function createSkyDome() {
  // Large inverted sphere for the sky
  const skyGeo = new THREE.SphereGeometry(90, 32, 32);
  skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uNightMode: { value: INITIAL_THEME.skyMix }
    },
    vertexShader: `
      varying vec3 vWorldPosition;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPosition = worldPos.xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uNightMode;
      varying vec3 vWorldPosition;
      void main() {
        float height = normalize(vWorldPosition).y;
        
        // Day/Evening
        // Day: clear blue zenith fading to a pale, hazy horizon
        vec3 bottomColorDay = vec3(0.62, 0.76, 0.86);
        vec3 topColorDay = vec3(0.14, 0.36, 0.68);
        vec3 horizonGlowDay = vec3(0.40, 0.38, 0.32);
        
        // Night
        vec3 bottomColorNight = vec3(0.0, 0.02, 0.05);
        vec3 topColorNight = vec3(0.0, 0.0, 0.01);
        vec3 horizonGlowNight = vec3(0.02, 0.04, 0.1);
        
        vec3 bottomColor = mix(bottomColorDay, bottomColorNight, uNightMode);
        vec3 topColor = mix(topColorDay, topColorNight, uNightMode);
        vec3 horizonGlow = mix(horizonGlowDay, horizonGlowNight, uNightMode);
        
        float t = max(height, 0.0);
        vec3 color = mix(bottomColor, topColor, pow(t, 0.6));
        
        // Horizon glow band
        float horizonFactor = 1.0 - abs(height);
        horizonFactor = pow(horizonFactor, 8.0);
        color += horizonGlow * horizonFactor * 0.5;
        
        // Subtle stars (brighter at night)
        float starNoise = fract(sin(dot(normalize(vWorldPosition.xz) * 300.0, vec2(12.9898, 78.233))) * 43758.5453);
        if (starNoise > 0.997 && height > 0.15) {
          float starIntensity = mix(0.0, 1000.0, uNightMode); // no stars by day
          color += vec3(0.6, 0.7, 0.8) * (starNoise - 0.997) * starIntensity * smoothstep(0.15, 0.5, height);
        }
        
        gl_FragColor = vec4(color, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
  });

  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  scene.add(skyMesh);
}

function handleResize() {
  if (!camera || !renderer) return;
  const wasPortrait = camera.aspect < 1;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  // Rotating a phone in compare mode: switch to the framing that fits both boats
  if (cameraMode === 'compare' && wasPortrait !== camera.aspect < 1) {
    setCameraForProfile('compare', 1.0);
  }
}

function animate() {
  const elapsed = clock.getElapsedTime();

  // Update ocean shader time
  if (oceanMaterial) {
    oceanMaterial.uniforms.uTime.value = elapsed;
  }

  // Update particles
  if (particles) {
    updateParticles(particles, elapsed);
  }

  // Update controls
  if (controls) {
    controls.update();
  }

  // Run external update callbacks (boat animation etc.)
  for (const cb of onUpdateCallbacks) {
    cb(elapsed);
  }

  // Render
  renderer.render(scene, camera);
}
