shader_type spatial;
render_mode cull_disabled, diffuse_burley;
// Walls of a collapsed house, broken off at a ragged height, sooty along the break and bare inside
// (the same sums as src/rts/render/ruinView.ts).
uniform sampler2D picture : source_color, filter_linear_mipmap_anisotropic, repeat_enable, hint_default_white;
uniform vec4 tint : source_color = vec4(1.0);
uniform float tall = 8.0;
varying vec3 at;
varying vec2 seed;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float cut() {
	// taller walls break into larger pieces
	float bit = clamp(tall * 0.05, 0.35, 0.9);
	vec2 off = fract(seed * 0.137) * 40.0;
	vec2 c = floor(at.xz / bit) * bit + off;
	float span = clamp(tall * 0.45, 3.2, 8.0);
	float n = noise((at.xz + off) / span) * 0.72 + noise(c * 0.5 + 9.0) * 0.2 + hash(c) * 0.08;
	float top = tall * mix(0.05, 0.62, smoothstep(0.25, 0.8, n));
	return floor(top / 0.24) * 0.24 + noise((at.xz + off) * 4.0) * 0.2;
}
void vertex() {
	at = VERTEX * vec3(length(MODEL_MATRIX[0].xyz), length(MODEL_MATRIX[1].xyz), length(MODEL_MATRIX[2].xyz));
	seed = MODEL_MATRIX[3].xz;
}
void fragment() {
	float top = cut();
	if (at.y > top) discard;
	float blot = noise(at.xz * 0.7 + at.y * 0.9);
	vec3 c = texture(picture, UV).rgb * tint.rgb;
	if (!FRONT_FACING) c = vec3(0.20, 0.17, 0.14) * (0.65 + 0.6 * blot);
	float soot = smoothstep(top - 0.22 * tall, top, at.y) * (0.45 + 0.55 * blot);
	ALBEDO = mix(c * 0.78, vec3(0.035, 0.03, 0.027), soot * 0.8);
	ROUGHNESS = 0.95; SPECULAR = 0.2;
}
