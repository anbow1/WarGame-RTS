shader_type spatial;
render_mode diffuse_burley;
// Bark and other solid things of the forest: normal map, darkness from the crown, the same choice of detail level.
global uniform vec3 oko_g;
global uniform float lod_g;
global uniform float heat_g;
#include "res://cloud.gdshaderinc"
uniform sampler2D tex_k : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D tex_n : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
// drawn only from here to there (m), before the reach of the quality: a tree has a mesh for every distance
instance uniform vec2 pas = vec2(0.0, 1e9);
uniform float wiatr = 0.35;
uniform float jasno = 1.0;
varying float ao;
varying vec3 shade;
void vertex() {
	vec3 o = MODEL_MATRIX[3].xyz;
	float d = distance(o, oko_g) / lod_g * (1.0 + 0.12 * (fract(o.x * 0.713 + o.z * 0.391) - 0.5));
	float f = o.x * 0.071 + o.z * 0.053;
	float b = pow(max(VERTEX.y, 0.0) / 10.0, 1.6) * wiatr;
	vec3 v = VERTEX;
	v.x += b * (0.8 + sin(TIME * 1.3 + f) * 0.7);
	v.z += b * 0.4 * sin(TIME * 1.7 + f * 1.3);
	VERTEX = d < pas.x || d >= pas.y ? vec3(0.0) : v;
	ao = UV2.x; shade = cloud_shade(o.xz);
}
void fragment() {
	ALBEDO = texture(tex_k, UV).rgb * jasno * mix(0.85, 1.1, ao) * shade;
	if (heat_g > 0.0) ALBEDO = vec3(0.22 + 0.5 * dot(ALBEDO, vec3(0.33)));
	NORMAL_MAP = texture(tex_n, UV).rgb;
	AO = mix(0.75, 1.0, ao); AO_LIGHT_AFFECT = 0.0;
	ROUGHNESS = 0.9; SPECULAR = 0.2;
}
