/** World-space phases keep shared leaf vertices and neighboring chunks coherent. */
export const FOLIAGE_WIND_STRENGTH=1.65;

export const WIND_VERTEX_HEADER=`
attribute float windWeight;
uniform float uTime;
uniform float uWindStrength;
vec3 fronteiraWind(vec3 point) {
  if (windWeight <= 0.0 || uWindStrength <= 0.0) return point;
  vec3 worldPoint = (modelMatrix * vec4(point, 1.0)).xyz;
  float phase = dot(worldPoint.xz, vec2(0.105, 0.075));
  float breeze = sin(phase + uTime * 0.95);
  float secondary = sin(phase * 0.61 - uTime * 0.57 + worldPoint.y * 0.13);
  float gust = 0.65 + 0.35 * sin(uTime * 0.23 + phase * 0.31);
  float flutter = sin(worldPoint.x * 0.8 + worldPoint.z * 0.7 + uTime * 2.1) * 0.012;
  float sway = (breeze * 0.075 + secondary * 0.04) * gust + flutter;
  vec3 offset = vec3(sway, sin(phase + uTime * 0.8) * 0.012, sway * 0.62);
  return point + offset * windWeight * uWindStrength;
}
`;
export function addFoliageWind(vertexShader:string):string {
  return WIND_VERTEX_HEADER+vertexShader.replace('#include <begin_vertex>',
    '#include <begin_vertex>\ntransformed = fronteiraWind(transformed);');
}
