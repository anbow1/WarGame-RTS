shader_type spatial;
render_mode cull_disabled, diffuse_burley, alpha_to_coverage;
// Distant trees: one picture turned to the camera, chosen from 8 sides and 2 heights.
global uniform vec3 oko_g;
global uniform float lod_g;
global uniform float heat_g;
#include "res://cloud.gdshaderinc"
uniform sampler2D tex_k : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D tex_n : filter_linear_mipmap, repeat_disable;
uniform float od = 0.0;
uniform float do_ = 1e9; // (m) not drawn beyond
uniform float r;
uniform vec2 h;
uniform float wys;
varying vec3 kol;
varying mat3 obr;
void vertex() {
	vec3 o = MODEL_MATRIX[3].xyz;
	float d = distance(o, oko_g) / lod_g * (1.0 + 0.12 * (fract(o.x * 0.713 + o.z * 0.391) - 0.5));
	vec2 sk = vec2(length(MODEL_MATRIX[0].xyz), length(MODEL_MATRIX[1].xyz));
	obr = mat3(MODEL_MATRIX[0].xyz / sk.x, MODEL_MATRIX[1].xyz / sk.y, MODEL_MATRIX[2].xyz / sk.x);
	vec3 s = o + vec3(0.0, wys * 0.5 * sk.y, 0.0);
	vec3 ez = normalize(oko_g - s); vec3 ex = normalize(cross(vec3(0.0, 1.0, 0.0), ez)); vec3 ey = cross(ez, ex);
	vec3 l = transpose(obr) * ez;
	float a = mod(round(atan(l.x, l.z) / 0.785398), 8.0);
	float e = step(0.42, ez.y);
	vec3 p = s + ex * VERTEX.x * r * sk.x + ey * VERTEX.y * mix(h.x, h.y, e) * mix(sk.y, sk.x, e * 0.5);
	UV = (vec2(a, e) + clamp(vec2(VERTEX.x, -VERTEX.y) * 0.5 + 0.5, 0.004, 0.996)) / vec2(8.0, 2.0);
	VERTEX = d < od || distance(o, oko_g) > do_ ? vec3(0.0) : (inverse(MODEL_MATRIX) * vec4(p, 1.0)).xyz;
	kol = COLOR.rgb * cloud_shade(o.xz);
}
void fragment() {
	vec4 t = texture(tex_k, UV);
	vec2 px = fwidth(UV) * vec2(textureSize(tex_k, 0));
	ALPHA = t.a * (1.0 + 0.22 * max(0.0, log2(max(max(px.x, px.y), 1e-3)))); ALPHA_SCISSOR_THRESHOLD = 0.42; ALPHA_ANTIALIASING_EDGE = 0.42; ALPHA_TEXTURE_COORDINATE = UV * 1024.0;
	vec4 q = texture(tex_n, UV);
	NORMAL = normalize((VIEW_MATRIX * vec4(obr * (q.rgb * 2.0 - 1.0), 0.0)).xyz);
	vec3 c = t.rgb * kol * mix(0.65, 1.12, q.a);
	// at night the crowns keep the warmth of the day longer than the ground
	if (heat_g > 0.0) c = vec3(0.13 + 0.9 * dot(c, vec3(0.33)));
	ALBEDO = c; AO = mix(0.5, 1.0, q.a); AO_LIGHT_AFFECT = 0.2;
	ROUGHNESS = 0.8; SPECULAR = 0.2; BACKLIGHT = c * 0.35;
}
