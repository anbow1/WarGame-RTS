shader_type spatial;
render_mode cull_disabled, diffuse_burley;
// A house that was struck: holes and soot where the shells went in, walls broken off at a ragged height
// (the same sums as src/rts/render/ruinView.ts), and the pieces it falls apart into. See house_damage.gd.
uniform sampler2D picture : source_color, filter_linear_mipmap_anisotropic, repeat_enable, hint_default_white;
uniform vec4 tint : source_color = vec4(1.0);
uniform float tall = 8.0;
/** place of each hole in the house's own metres and its radius */
uniform vec4 holes[10];
uniform int hole_count = 0;
/** strength lost, 0..1: grime all over */
uniform float worn = 0.0;
/** corner and size of the pieces it falls apart into */
uniform vec3 low = vec3(0.0);
uniform vec3 chunk = vec3(3.0);
uniform vec3 chunks = vec3(1.0);
global uniform float wet_g;
/** which piece; w: 0 the whole house, 1 the walls that stay, 2 a falling piece */
instance uniform vec4 piece_i = vec4(0.0, 0.0, 0.0, 1.0);
/** fire inside, 0..1 */
instance uniform float glow_i = 0.0;
/** a piece has come loose from the next, 0..1: its broken edge shows */
instance uniform float loose_i = 0.0;
/** where the house stands (the pieces move, the pattern of the break must not) */
instance uniform vec2 seed_i = vec2(0.0);
varying vec3 at;
// the values above, handed on from the vertices
varying flat vec4 piece;
varying flat vec2 seed;
varying flat float glow;
varying flat float loose;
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
	piece = piece_i; seed = seed_i; glow = glow_i; loose = loose_i;
	at = VERTEX * vec3(length(MODEL_MATRIX[0].xyz), length(MODEL_MATRIX[1].xyz), length(MODEL_MATRIX[2].xyz));
}
void fragment() {
	// no branches here on purpose: with them a graphics driver (llvmpipe) read a wrong address and fell
	float part = step(1.5, piece.w), broken = step(0.5, piece.w);
	// ragged borders between the pieces
	vec3 bend = vec3(noise(at.yz * 1.1 + 3.0), noise(at.xz * 1.1 + 11.0), noise(at.xy * 1.1 + 23.0)) - 0.5;
	vec3 q = (at + bend * chunk * 0.7 - low) / chunk;
	vec3 other = abs(clamp(floor(q), vec3(0.0), chunks - 1.0) - piece.xyz);
	vec3 f = abs(fract(q) - 0.5); float edge = smoothstep(0.43, 0.5, max(f.x, max(f.y, f.z))) * loose * part;
	float top = mix(1e4, cut(), broken);
	float gone = max(part * step(0.5, max(other.x, max(other.y, other.z))), mix(step(top, at.y), step(at.y, top), part));
	if (gone > 0.5) discard;
	float blot = noise(at.xz * 0.7 + at.y * 0.9);
	vec3 c = texture(picture, UV).rgb * tint.rgb;
	float soot = smoothstep(top - 0.22 * tall, top, at.y) * (0.45 + 0.55 * blot) * broken * (1.0 - part);
	float bare = edge * 0.7;
	// holes: the wall is gone within the radius, broken brick round it, soot licking up from it
	vec2 face = vec2(at.x + at.z, at.y);
	float rag = noise(face * 2.3) * 0.6 + noise(face * 6.1) * 0.4 - 0.5;
	for (int i = 0; i < hole_count; i++) {
		vec4 h = holes[i]; vec3 d = at - h.xyz; float l = length(d) / h.w;
		if (l > 7.0) continue;
		float near = l + rag * 0.75;
		if (h.w >= 0.38 && near < 1.0) discard;
		// small shells only chip the wall
		if (h.w < 0.38) bare = max(bare, step(0.62, hash(floor(face * 3.4) + h.xy)) * (1.0 - smoothstep(1.6, 3.2, l)));
		bare = max(bare, 1.0 - smoothstep(1.05, 1.75, near + rag * 0.4));
		float up = max(d.y, 0.0) / (h.w * 3.4), side = length(d.xz) / (h.w * (1.8 + 0.16 * max(d.y, 0.0))), under = min(d.y, 0.0) / (h.w * 1.3);
		soot = max(soot, exp(-side * side - up * up * 1.4 - under * under) * (0.85 + 0.5 * noise(face * vec2(1.6, 0.4) + 31.0)));
	}
	soot = clamp(max(soot, worn * 0.36 * smoothstep(0.45, 0.95, noise(face * vec2(1.3, 0.13) + 17.0) * 0.75 + noise(face * 0.6) * 0.4)), 0.0, 1.0);
	vec3 brick = mix(vec3(0.17, 0.07, 0.045), vec3(0.24, 0.2, 0.165), noise(face * 1.7 + 5.0)) * (0.6 + 0.6 * noise(face * 9.0));
	c = mix(c * (piece.w > 0.5 ? 0.78 : 1.0 - 0.22 * worn), brick, bare * 0.85);
	// under its roof the inside is dark
	if (!FRONT_FACING) c = vec3(0.20, 0.17, 0.14) * (0.65 + 0.6 * blot) * (piece.w > 0.5 ? 1.0 : 0.22);
	ALBEDO = mix(c, vec3(0.035, 0.03, 0.027), (1.0 - pow(1.0 - soot * 0.97, 2.6)) * 0.97) * (1.0 - 0.26 * wet_g);
	ROUGHNESS = mix(0.88, 0.58, wet_g); SPECULAR = 0.25;
	if (glow > 0.0) EMISSION = vec3(1.0, 0.36, 0.09) * glow * (FRONT_FACING ? 0.0 : 1.2 + 2.0 * blot);
}
