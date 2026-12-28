shader_type spatial;
render_mode cull_disabled, depth_prepass_alpha, diffuse_burley;
// Tree crowns and bushes: cut-out leaf cards that sway in the wind and let the sun through.
uniform sampler2D tex : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform float prog = 0.42;
uniform float wiatr = 0.35;
uniform float przeswit = 0.5;
varying vec3 kol;
void vertex() {
	vec3 o = MODEL_MATRIX[3].xyz;
	float f = o.x * 0.071 + o.z * 0.053;
	float b = pow(max(VERTEX.y, 0.0) / 10.0, 1.6) * wiatr;
	VERTEX.x += b * (0.8 + sin(TIME * 1.3 + f) * 0.7 + sin(TIME * 2.9 + f * 1.7) * 0.3);
	VERTEX.z += b * 0.4 * sin(TIME * 1.7 + f * 1.3 + VERTEX.x);
	kol = COLOR.rgb;
}
void fragment() {
	vec4 t = texture(tex, UV);
	vec2 px = fwidth(UV) * vec2(textureSize(tex, 0));
	t.a *= 1.0 + 0.28 * max(0.0, log2(max(max(px.x, px.y), 1e-3)));
	if (t.a < prog) discard;
	ALBEDO = t.rgb * kol;
	NORMAL = normalize(FRONT_FACING ? NORMAL : -NORMAL);
	ROUGHNESS = 0.8;
	SPECULAR = 0.2;
	BACKLIGHT = t.rgb * kol * przeswit;
}
