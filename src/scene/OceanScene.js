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
  },
  sun: {
    direction: new THREE.Vector3(0.5, 0.4, 0.3),
    color: 0xfff4e6,
    intensity: 1.5,
  },
  colors: {
    deep: new THREE.Color(0x030810),
    surface: new THREE.Color(0x0a4a6e),
    foam: new THREE.Color(0xc8e6f0),
    sky: new THREE.Color(0x0d1b2a),
    fog: new THREE.Color(0x070d17),
    ambient: new THREE.Color(0x1a3050),
  },
};

let scene, camera, renderer, controls;
let oceanMaterial;
let particles;
let clock;
let onUpdateCallbacks = [];
let hemiLight, sunLight, skyMat;
let reducedMotion = false;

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
  renderer.toneMappingExposure = 0.8;

  // Scene
  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(CONFIG.colors.fog.clone(), 0.012);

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
export function setCameraForProfile() {
  if (controls) controls.autoRotateSpeed = 0.15;
  moveCamera(CONFIG.camera.profilePosition, CONFIG.camera.profileTarget, 2.5);
}

/**
 * Camera for landing view: back to the wide establishing shot
 */
export function setCameraForLanding() {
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
 * Toggle Night/Day Mode
 * Adjusts lighting, sky color, and fog density to simulate moonlit ocean
 */
export function toggleNightMode(isNight) {
  if (!scene) return;

  const duration = reducedMotion ? 0 : 2.0;
  const tween = (target, vars) =>
    gsap.to(target, { ...vars, duration, ease: 'power2.inOut', overwrite: 'auto' });
  const tweenColor = (color, hex) => {
    const c = new THREE.Color(hex);
    tween(color, { r: c.r, g: c.g, b: c.b });
  };

  // overwrite:'auto' means a fast re-toggle smoothly retargets instead of fighting
  if (oceanMaterial) {
    tweenColor(oceanMaterial.uniforms.uDeepColor.value, isNight ? 0x010308 : CONFIG.colors.deep);
    tweenColor(oceanMaterial.uniforms.uSurfaceColor.value, isNight ? 0x042035 : CONFIG.colors.surface);
  }
  if (skyMat) tween(skyMat.uniforms.uNightMode, { value: isNight ? 1 : 0 });
  if (scene.fog) tweenColor(scene.fog.color, isNight ? 0x02050a : CONFIG.colors.fog);
  if (hemiLight) tween(hemiLight, { intensity: isNight ? 0.1 : 0.4 });
  if (sunLight) {
    tween(sunLight, { intensity: isNight ? 0.3 : CONFIG.sun.intensity });
    tweenColor(sunLight.color, isNight ? 0xb0d0ff : CONFIG.sun.color);
  }
}

// ── Private Functions ──

function createLighting() {
  // Hemisphere light (sky + ground bounce)
  hemiLight = new THREE.HemisphereLight(
    CONFIG.colors.sky,
    CONFIG.colors.deep,
    0.4
  );
  scene.add(hemiLight);

  // Directional sun light
  sunLight = new THREE.DirectionalLight(
    CONFIG.sun.color,
    CONFIG.sun.intensity
  );
  sunLight.position.copy(CONFIG.sun.direction).multiplyScalar(50);
  scene.add(sunLight);

  // Ambient fill
  const ambientLight = new THREE.AmbientLight(CONFIG.colors.ambient, 0.2);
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
      // Cloned: these get tweened by night mode and CONFIG must stay the day target
      uDeepColor: { value: CONFIG.colors.deep.clone() },
      uSurfaceColor: { value: CONFIG.colors.surface.clone() },
      uFoamColor: { value: CONFIG.colors.foam },
      uSkyColor: { value: CONFIG.colors.sky },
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
      uNightMode: { value: 0.0 }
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
        vec3 bottomColorDay = vec3(0.04, 0.08, 0.14);
        vec3 topColorDay = vec3(0.01, 0.02, 0.06);
        vec3 horizonGlowDay = vec3(0.08, 0.15, 0.25);
        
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
          float starIntensity = mix(300.0, 1000.0, uNightMode);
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
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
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
