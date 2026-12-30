shader_type spatial;
render_mode diffuse_burley;
// Every man is one instance, his pose read from a picture of all poses (men.gd bakes it: a row a moment,
// three texels a bone). His own numbers: moment now (a fraction runs into the next), the next row, the
// row being faded out and how much of it is left.
uniform sampler2D picture : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D relief : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D poses : filter_nearest, repeat_disable;
global uniform float wet_g;
global uniform float heat_g;

mat4 bone(float row, float b) {
	ivec2 p = ivec2(int(b + 0.5) * 3, int(row));
	return transpose(mat4(texelFetch(poses, p, 0), texelFetch(poses, p + ivec2(1, 0), 0), texelFetch(poses, p + ivec2(2, 0), 0), vec4(0.0, 0.0, 0.0, 1.0)));
}
mat4 pose(float row, vec4 b, vec4 w) { return bone(row, b.x) * w.x + bone(row, b.y) * w.y + bone(row, b.z) * w.z + bone(row, b.w) * w.w; }

void vertex() {
	vec4 n = INSTANCE_CUSTOM;
	float row = floor(n.x);
	mat4 m = pose(row, CUSTOM0, CUSTOM1);
	m += (pose(n.y, CUSTOM0, CUSTOM1) - m) * (n.x - row);
	if (n.w > 0.0) m += (pose(n.z, CUSTOM0, CUSTOM1) - m) * n.w;
	VERTEX = (m * vec4(VERTEX, 1.0)).xyz;
	NORMAL = normalize(mat3(m) * NORMAL); TANGENT = normalize(mat3(m) * TANGENT); BINORMAL = normalize(mat3(m) * BINORMAL);
}
void fragment() {
	// colour, and in its alpha how rough the thing is
	vec4 c = texture(picture, UV);
	ALBEDO = c.rgb * COLOR.rgb; ROUGHNESS = c.a; SPECULAR = 0.35; NORMAL_MAP = texture(relief, UV).rgb; NORMAL_MAP_DEPTH = 1.25;
	ALBEDO *= 1.0 - 0.28 * wet_g * c.a; ROUGHNESS *= mix(1.0, 0.6, wet_g);
	if (heat_g > 0.0) { EMISSION = vec3(1.0, 0.0, 1.0) * (0.45 + 0.45 * max(NORMAL.z, 0.0)); ALBEDO = vec3(0.0); SPECULAR = 0.0; ROUGHNESS = 1.0; }
}
