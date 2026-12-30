shader_type spatial;
render_mode cull_disabled, diffuse_burley, alpha_to_coverage;
// Leaves and needles photographed onto cards. Every tree picks its own detail level by its distance from the camera.
global uniform vec3 oko_g;
global uniform float lod_g;
global uniform float heat_g;
#include "res://cloud.gdshaderinc"
#include "res://wash.gdshaderinc"
uniform sampler2D tex_k : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D tex_n : filter_linear_mipmap, repeat_disable; // normal in the tree's own space, a = sky seen from there
// drawn only from here to there (m), before the reach of the quality: a tree has a mesh for every distance
instance uniform vec2 pas = vec2(0.0, 1e9);
uniform float wiatr = 0.35;
uniform float przeswit = 0.45;
varying vec3 kol;
varying mat3 obr;
void vertex() {
	vec3 o = MODEL_MATRIX[3].xyz;
	float d = distance(o, oko_g) / lod_g * (1.0 + 0.12 * (fract(o.x * 0.713 + o.z * 0.391) - 0.5));
	float f = o.x * 0.071 + o.z * 0.053;
	float b = pow(max(VERTEX.y, 0.0) / 10.0, 1.6) * wiatr;
	vec3 v = VERTEX;
	v.x += b * (0.8 + sin(TIME * 1.3 + f) * 0.7) + 0.03 * wiatr * sin(TIME * 3.7 + VERTEX.y * 1.9 + VERTEX.z * 2.3 + f);
	v.z += b * 0.4 * sin(TIME * 1.7 + f * 1.3) + 0.03 * wiatr * sin(TIME * 3.1 + VERTEX.x * 2.1 + f);
	vec2 blown = wash_at(o.xz, fract(f)); v += (vec3(blown.x, 0.0, blown.y) * mat3(MODEL_MATRIX)) / dot(MODEL_MATRIX[0].xyz, MODEL_MATRIX[0].xyz) * min(VERTEX.y * 0.09, 1.1) + 0.12 * length(blown) * sin(TIME * 13.0 + VERTEX.zxy * 2.7 + f);
	VERTEX = d < pas.x || d >= pas.y ? vec3(0.0) : v;
	obr = mat3(normalize(MODEL_MATRIX[0].xyz), normalize(MODEL_MATRIX[1].xyz), normalize(MODEL_MATRIX[2].xyz));
	kol = COLOR.rgb * cloud_shade(o.xz);
}
void fragment() {
	vec4 t = texture(tex_k, UV);
	vec2 px = fwidth(UV) * vec2(textureSize(tex_k, 0));
	t.a *= 1.0 + 0.2 * max(0.0, log2(max(max(px.x, px.y), 1e-3)));
	if (!IN_SHADOW_PASS) {
		// leaves right in front of the camera would cover the battle
		if ((length(VERTEX) - 2.4) / 2.4 < fract(52.98 * fract(dot(floor(FRAGCOORD.xy), vec2(0.0671, 0.00584))))) discard;
		// a card seen edge-on is only a line: fade it out, the crossed one takes over
		vec3 g = normalize(cross(dFdx(VERTEX), dFdy(VERTEX)));
		t.a *= smoothstep(0.04, 0.3, abs(dot(g, VIEW)));
	}
	ALPHA = t.a; ALPHA_SCISSOR_THRESHOLD = 0.42; ALPHA_ANTIALIASING_EDGE = 0.42; ALPHA_TEXTURE_COORDINATE = UV * 1024.0;
	vec4 q = texture(tex_n, UV);
	NORMAL = normalize((VIEW_MATRIX * vec4(obr * (q.rgb * 2.0 - 1.0), 0.0)).xyz);
	vec3 c = t.rgb * kol * mix(0.65, 1.12, q.a);
	// at night the crowns keep the warmth of the day longer than the ground
	if (heat_g > 0.0) c = vec3(0.13 + 0.9 * dot(c, vec3(0.33)));
	ALBEDO = c;
	AO = mix(0.5, 1.0, q.a); AO_LIGHT_AFFECT = 0.2;
	ROUGHNESS = 0.75; SPECULAR = 0.25;
	BACKLIGHT = c * przeswit;
}
