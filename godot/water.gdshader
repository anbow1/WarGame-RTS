shader_type spatial;
uniform sampler2D szum : hint_normal, repeat_enable, filter_linear_mipmap;
varying vec3 wp;
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
void fragment() {
	vec3 a = texture(szum, wp.xz / 23.0 + TIME * 0.012).rgb + texture(szum, wp.xz / 11.0 - TIME * vec2(0.017, 0.009)).rgb - 1.0;
	ALBEDO = vec3(0.035, 0.055, 0.045);
	NORMAL = normalize((VIEW_MATRIX * vec4(normalize(vec3(a.x * 0.12, 1.0, a.y * 0.12)), 0.0)).xyz);
	ROUGHNESS = 0.06; METALLIC = 0.0; SPECULAR = 0.6;
}
