shader_type spatial;
render_mode cull_disabled, diffuse_burley, alpha_to_coverage;
// Ferns and seedlings: real leaves with a cut-out picture.
global uniform vec3 oko_g;
global uniform float lod_g;
uniform sampler2D tex_k : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D tex_n : hint_normal, filter_linear_mipmap_anisotropic, repeat_disable;
uniform float od = 0.0;
uniform float do_ = 1e9;
uniform float wiatr = 0.35;
varying vec3 kol;
varying float ao;
void vertex() {
	vec3 o = MODEL_MATRIX[3].xyz;
	float d = distance(o, oko_g) / lod_g * (1.0 + 0.12 * (fract(o.x * 0.713 + o.z * 0.391) - 0.5));
	vec3 v = VERTEX; float b = VERTEX.y * VERTEX.y * 0.08 * wiatr;
	v.x += b * sin(TIME * 2.1 + o.x * 0.3 + VERTEX.z * 2.0); v.z += b * sin(TIME * 1.7 + o.z * 0.3 + VERTEX.x * 2.0);
	VERTEX = d < od || d >= do_ ? vec3(0.0) : v;
	NORMAL = normalize(NORMAL * 0.5 + vec3(0.0, 0.8, 0.0));
	kol = COLOR.rgb; ao = UV2.x;
}
void fragment() {
	vec4 t = texture(tex_k, UV);
	vec2 px = fwidth(UV) * vec2(textureSize(tex_k, 0));
	ALPHA = t.a * (1.0 + 0.25 * max(0.0, log2(max(max(px.x, px.y), 1e-3)))); ALPHA_SCISSOR_THRESHOLD = 0.42; ALPHA_ANTIALIASING_EDGE = 0.42; ALPHA_TEXTURE_COORDINATE = UV * 1024.0;
	vec3 c = t.rgb * kol * mix(0.5, 1.0, ao);
	ALBEDO = c; NORMAL_MAP = texture(tex_n, UV).rgb; NORMAL_MAP_DEPTH = 0.6;
	AO = mix(0.35, 1.0, ao); ROUGHNESS = 0.8; SPECULAR = 0.2; BACKLIGHT = c * 0.4;
}
