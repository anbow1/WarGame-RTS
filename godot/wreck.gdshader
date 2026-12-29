shader_type spatial;
render_mode cull_disabled, diffuse_burley;
// Burnt-out hulls: soot, rust where the paint burned off, and pale ash on the upper faces
// (the same sums as src/rts/render/wreckMaterial.ts).
global uniform float wet_g;
global uniform float heat_g;
varying vec3 at;
varying float up;
float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float noise(vec3 p) {
	vec3 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(
		mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
		mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
void vertex() {
	// metres in the world, taken from the corner of its square kilometre to stay exact
	vec3 w = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	at = w - floor(MODEL_MATRIX[3].xyz / 64.0) * 64.0;
	up = normalize(mat3(MODEL_MATRIX) * NORMAL).y;
}
void fragment() {
	float big = noise(at * 0.9), mid = noise(at * 3.1 + 7.0), fine = noise(at * 11.0 + 3.0);
	vec3 soot = vec3(0.022, 0.020, 0.018) * (0.8 + 0.5 * fine);
	vec3 rust = mix(vec3(0.115, 0.045, 0.018), vec3(0.20, 0.090, 0.040), fine);
	vec3 ash = vec3(0.27, 0.255, 0.235) * (0.75 + 0.4 * fine);
	float r = smoothstep(0.42, 0.66, big * 0.6 + mid * 0.4);
	float a = smoothstep(0.35, 0.95, up) * smoothstep(0.40, 0.72, mid * 0.55 + big * 0.25 + fine * 0.2);
	ALBEDO = mix(mix(soot, rust, r * 0.85), ash, a * 0.7);
	ALBEDO *= 1.0 - 0.3 * wet_g; ROUGHNESS = mix(0.95, 0.45, wet_g * (0.4 + 0.6 * max(up, 0.0))); SPECULAR = mix(0.2, 0.45, wet_g);
	if (heat_g > 0.0) { EMISSION = vec3(1.0, 0.0, 1.0) * (0.12 + 0.5 * r); ALBEDO = vec3(0.0); SPECULAR = 0.0; ROUGHNESS = 1.0; }
}
