/* ============================================
   Ocean Vertex Shader
   Gerstner Wave Displacement (3 octaves)
   Wave parameters come from WAVES in OceanScene.js
   so CPU-side buoyancy matches the GPU surface.
   ============================================ */

#define WAVE_COUNT 3

uniform float uTime;
uniform float uWaveHeight;
uniform vec4 uWaves[WAVE_COUNT];        // (steepness, wavelength, dir.x, dir.y)
uniform float uWaveSpeeds[WAVE_COUNT];

varying vec2 vUv;
varying float vElevation;
varying vec3 vWorldPosition;
varying vec3 vNormal;

vec3 gerstnerWave(vec2 position, vec4 wave, float time) {
  float steepness = wave.x;
  float wavelength = wave.y;
  float k = 2.0 * 3.14159265 / wavelength;
  float c = sqrt(9.8 / k);
  vec2 d = normalize(wave.zw);
  float f = k * (dot(d, position) - c * time);
  float a = steepness / k;

  return vec3(
    d.x * (a * cos(f)),
    a * sin(f),
    d.y * (a * cos(f))
  );
}

vec3 displace(vec3 p) {
  vec3 offset = vec3(0.0);
  for (int i = 0; i < WAVE_COUNT; i++) {
    offset += gerstnerWave(p.xz, uWaves[i], uTime * uWaveSpeeds[i]);
  }
  return p + offset * uWaveHeight;
}

void main() {
  vUv = uv;
  vec3 pos = displace(position);

  vElevation = pos.y;
  vWorldPosition = (modelMatrix * vec4(pos, 1.0)).xyz;

  // Normal from neighbouring displaced points
  float delta = 0.1;
  vec3 posRight = displace(position + vec3(delta, 0.0, 0.0));
  vec3 posForward = displace(position + vec3(0.0, 0.0, delta));
  vec3 tangent = normalize(posRight - pos);
  vec3 bitangent = normalize(posForward - pos);
  vNormal = normalize(cross(bitangent, tangent));

  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}
