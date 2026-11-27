/* ============================================
   GitBoat — Boat Animator
   Wave sync, sail billow, lantern flicker,
   entrance/exit animation, wake, highlights
   ============================================ */

import * as THREE from 'three';
import gsap from 'gsap';
import { getWaveHeightAt } from '../scene/OceanScene.js';

// Scratch objects reused every frame (no per-frame allocation)
const _worldPos = new THREE.Vector3();
const _stern = new THREE.Vector3();

function rippleSail(sail, time, phase, speed, freq) {
  const positions = sail.geometry.attributes.position;
  const original = sail.userData.originalPositions;
  for (let v = 0; v < positions.count; v++) {
    const x = original[v * 3];
    positions.setZ(v, original[v * 3 + 2] + Math.sin(time * speed + x * freq + phase) * 0.02);
  }
  positions.needsUpdate = true;
}

function applyWaveMotion(object, x, z, time, baseY = 0, offsetY = 0) {
  object.position.y = getWaveHeightAt(x, z, time) - baseY + offsetY;
  const left = getWaveHeightAt(x, z - 0.5, time);
  const right = getWaveHeightAt(x, z + 0.5, time);
  const front = getWaveHeightAt(x + 0.5, z, time);
  const back = getWaveHeightAt(x - 0.5, z, time);
  object.rotation.z = (left - right) * 0.3;
  object.rotation.x = (back - front) * 0.2;
}

/**
 * Animate the boat every frame (called from render loop)
 */
export function updateBoatAnimation(boat, time) {
  if (!boat || !boat.visible) return;
  const { parts, lanternLights, normalized } = boat.userData;

  // sinkOffset is tweened by entrance (−2 → 0) so the boat rises smoothly onto the waves
  applyWaveMotion(boat, boat.position.x, boat.position.z, time, 0, boat.userData.sinkOffset || 0);
  const boatY = boat.position.y;

  // Sails
  parts.sails.children.forEach((sail, index) => rippleSail(sail, time, index * 1.5, 2.5, 4));

  // Flag flutter: grows with distance from the hoist (local x = −FLAG_WIDTH/2)
  for (const flag of parts.flag.children) {
    const positions = flag.geometry.attributes.position;
    const original = flag.userData.originalPositions;
    for (let v = 0; v < positions.count; v++) {
      const origX = original[v * 3];
      const dist = Math.max((origX + 0.2) / 0.4, 0);
      positions.setZ(v, original[v * 3 + 2] + Math.sin(time * 5 + origX * 10) * 0.02 * dist);
    }
    positions.needsUpdate = true;
  }

  // Lantern flicker (skipped while highlighted, and when there are no lanterns)
  if (normalized.lanternCount > 0 && boat.userData.highlightedGroup !== parts.lanterns) {
    lanternLights.forEach((light, index) => {
      light.intensity = light.userData.baseIntensity * 0.85
        + Math.sin(time * 3 + index * 2.7) * 0.1
        + Math.sin(time * 7.1 + index * 1.3) * 0.05;
    });
  }

  // Crew sway
  parts.crew.children.forEach((member, index) => {
    member.rotation.z = Math.sin(time * 1.5 + index * 1.8) * 0.05;
  });

  // Fleet: each companion rides its own patch of ocean
  for (const fleetBoat of parts.fleet.children) {
    fleetBoat.getWorldPosition(_worldPos);
    // Parent is already at boatY, so subtract it out
    applyWaveMotion(fleetBoat, _worldPos.x, _worldPos.z, time, boatY);
    rippleSail(fleetBoat.userData.sail, time, fleetBoat.position.x, 3, 5);
  }
}

/**
 * Entrance — boat sails in from the horizon
 */
export function playEntranceAnimation(boat, { reducedMotion = false, target = { x: 0, z: 0 } } = {}) {
  gsap.killTweensOf([boat.position, boat.scale, boat.rotation, boat.userData]);
  boat.visible = true;

  if (reducedMotion) {
    boat.position.set(target.x, 0, target.z);
    boat.rotation.set(0, 0, 0);
    boat.scale.set(1, 1, 1);
    boat.userData.sinkOffset = 0;
    return gsap.timeline();
  }

  boat.position.set(target.x + 15, 0, target.z + 5);
  boat.rotation.y = -Math.PI * 0.15;
  boat.scale.set(0.01, 0.01, 0.01);
  boat.userData.sinkOffset = -2;

  const tl = gsap.timeline({ defaults: { ease: 'power2.out' } });
  tl.to(boat.scale, { x: 1, y: 1, z: 1, duration: 1.5, ease: 'back.out(1.2)' });
  tl.to(boat.position, { x: target.x, z: target.z, duration: 2.5, ease: 'power3.out' }, '-=1.2');
  tl.to(boat.userData, { sinkOffset: 0, duration: 1.0 }, '-=2.0');
  tl.to(boat.rotation, { y: 0, duration: 2.0 }, '-=2.0');

  return tl;
}

/**
 * Exit — boat sails away, then calls onDone
 */
export function playExitAnimation(boat, { reducedMotion = false, onDone } = {}) {
  gsap.killTweensOf([boat.position, boat.scale, boat.rotation, boat.userData]);
  if (reducedMotion) {
    boat.visible = false;
    onDone?.();
    return gsap.timeline();
  }

  const tl = gsap.timeline({ defaults: { ease: 'power2.in' } });
  tl.to(boat.position, { x: boat.position.x - 15, z: boat.position.z - 5, duration: 2.0 });
  tl.to(boat.scale, { x: 0.01, y: 0.01, z: 0.01, duration: 1.5 }, '-=1.5');
  tl.to(boat.rotation, { y: Math.PI * 0.2, duration: 1.5 }, '-=1.5');
  tl.call(() => {
    boat.visible = false;
    onDone?.();
  });
  return tl;
}

/**
 * Wake trail: particles emitted at the stern that drift astern, spread and fade.
 * The boat is anchored, so the wake streams backwards to sell forward motion.
 */
export function createWake(scene) {
  const COUNT = 220;
  const LIFETIME = 3.5; // seconds
  const EMIT_INTERVAL = LIFETIME / COUNT;

  const positions = new Float32Array(COUNT * 3);
  const colors = new Float32Array(COUNT * 3);
  const velocities = new Float32Array(COUNT * 3);
  const ages = new Float32Array(COUNT).fill(LIFETIME); // start dead

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.PointsMaterial({
    size: 0.12,
    vertexColors: true,
    transparent: true,
    opacity: 0.5,
    blending: THREE.AdditiveBlending, // colour → black == fully faded
    depthWrite: false,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);

  const foam = new THREE.Color(0xc8e6f0);
  let head = 0;
  let lastTime = null;
  let emitAccumulator = 0;

  return {
    mesh: points,
    update(boat, time) {
      // Cap dt so a resumed background tab doesn't dump a burst of particles,
      // but keep it high enough that slow (<10 fps) devices still age the wake in real time
      const dt = lastTime === null ? 0 : Math.min(time - lastTime, 0.25);
      lastTime = time;

      // Emit from the stern in world space
      emitAccumulator += dt;
      const halfLength = boat.userData.dims.length / 2;
      while (emitAccumulator >= EMIT_INTERVAL) {
        emitAccumulator -= EMIT_INTERVAL;
        _stern.set(-halfLength, 0, (Math.random() - 0.5) * 0.4);
        boat.localToWorld(_stern);
        const i3 = head * 3;
        positions[i3] = _stern.x;
        positions[i3 + 1] = getWaveHeightAt(_stern.x, _stern.z, time) + 0.05;
        positions[i3 + 2] = _stern.z;
        velocities[i3] = -1.2; // stream astern
        velocities[i3 + 1] = 0;
        velocities[i3 + 2] = (_stern.z - boat.position.z) * 0.6; // fan outward
        ages[head] = 0;
        head = (head + 1) % COUNT;
      }

      for (let i = 0; i < COUNT; i++) {
        const i3 = i * 3;
        if (ages[i] >= LIFETIME) {
          colors[i3] = colors[i3 + 1] = colors[i3 + 2] = 0;
          continue;
        }
        ages[i] += dt;
        positions[i3] += velocities[i3] * dt;
        positions[i3 + 2] += velocities[i3 + 2] * dt;
        positions[i3 + 1] = getWaveHeightAt(positions[i3], positions[i3 + 2], time) + 0.05;
        const life = Math.max(0, 1 - ages[i] / LIFETIME);
        colors[i3] = foam.r * life;
        colors[i3 + 1] = foam.g * life;
        colors[i3 + 2] = foam.b * life;
      }

      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.color.needsUpdate = true;
    },
    dispose() {
      scene.remove(points);
      geometry.dispose();
      material.dispose();
    },
  };
}

/**
 * Highlight a part of the boat (stat hover/focus micro-interaction)
 * @param {string} partName - hull | sails | lanterns | crew | flag | fleet
 */
export function highlightPart(boat, partName) {
  if (!boat) return;
  const targetGroup = boat.userData.parts?.[partName];
  if (boat.userData.highlightedGroup === targetGroup) return;

  unhighlightPart(boat);
  if (!targetGroup || targetGroup.children.length === 0) return;

  boat.userData.highlightedGroup = targetGroup;
  gsap.to(targetGroup.scale, { x: 1.15, y: 1.15, z: 1.15, duration: 0.3, ease: 'back.out(2)', overwrite: true });

  targetGroup.traverse((child) => {
    if (child.isMesh && child.material?.emissive) {
      // Per-mesh clone so shared materials elsewhere aren't lit up too
      if (!child.userData.originalMaterial) {
        child.userData.originalMaterial = child.material;
        child.material = child.material.clone();
      }
      // Kill any pending restore so its onComplete can't swap the material back mid-highlight
      gsap.killTweensOf([child.material, child.material.emissive]);
      gsap.to(child.material.emissive, { r: 0.0, g: 0.8, b: 1.0, duration: 0.3 });
      gsap.to(child.material, { emissiveIntensity: 1.5, duration: 0.3 });
    }
    if (child.isPointLight) {
      gsap.to(child, { intensity: 2.0, distance: 6, duration: 0.3, overwrite: true });
    }
  });
}

/**
 * Restore highlighted parts back to normal
 */
export function unhighlightPart(boat) {
  if (!boat || !boat.userData.highlightedGroup) return;
  const targetGroup = boat.userData.highlightedGroup;
  boat.userData.highlightedGroup = null;

  gsap.to(targetGroup.scale, { x: 1, y: 1, z: 1, duration: 0.4, ease: 'power2.out', overwrite: true });

  targetGroup.traverse((child) => {
    if (child.isMesh && child.userData.originalMaterial) {
      const original = child.userData.originalMaterial;
      const highlighted = child.material;
      gsap.killTweensOf([highlighted, highlighted.emissive]);
      gsap.to(highlighted.emissive, { r: original.emissive.r, g: original.emissive.g, b: original.emissive.b, duration: 0.4 });
      gsap.to(highlighted, {
        emissiveIntensity: original.emissiveIntensity,
        duration: 0.4,
        onComplete: () => {
          highlighted.dispose();
          child.material = original;
          child.userData.originalMaterial = null;
        },
      });
    }
    if (child.isPointLight && child.userData.baseIntensity !== undefined) {
      gsap.to(child, {
        intensity: child.userData.baseIntensity,
        distance: child.userData.baseDistance,
        duration: 0.4,
        overwrite: true,
      });
    }
  });
}
