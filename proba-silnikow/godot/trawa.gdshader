shader_type spatial;
render_mode cull_disabled, diffuse_burley;
// Grass tufts kept around the camera; each takes its height and colour from the ground.
uniform sampler2D wys : filter_nearest, repeat_disable;
uniform sampler2D z0 : source_color, filter_linear_mipmap, repeat_disable;
uniform sampler2D z1 : source_color, filter_linear_mipmap, repeat_disable;
uniform sampler2D z2 : source_color, filter_linear_mipmap, repeat_disable;
uniform sampler2D z3 : source_color, filter_linear_mipmap, repeat_disable;
uniform vec2 srodek;
uniform float pol;
uniform vec3 oko;
uniform float zasieg = 80.0;
varying vec3 kol;
varying float gora;
float h(vec2 p) { ivec2 i = clamp(ivec2(floor(p)), ivec2(0), ivec2(1024)); return texelFetch(wys, i, 0).r; }
float hs(vec2 p) { vec2 g = (p + 4096.0) / 8.0; vec2 f = fract(g); vec2 b = floor(g); return mix(mix(h(b), h(b + vec2(1, 0)), f.x), mix(h(b + vec2(0, 1)), h(b + vec2(1, 1)), f.x), f.y); }
void vertex() {
	vec2 o = INSTANCE_CUSTOM.xy * zasieg * 2.0;
	vec2 c = oko.xz + mod(o - oko.xz, zasieg * 2.0) - zasieg;
	vec2 u = (c - srodek) / (2.0 * pol) + 0.5; vec2 q = u * 2.0;
	vec3 k = q.y < 1.0 ? (q.x < 1.0 ? textureLod(z0, q, 1.0).rgb : textureLod(z1, q - vec2(1, 0), 1.0).rgb) : (q.x < 1.0 ? textureLod(z2, q - vec2(0, 1), 1.0).rgb : textureLod(z3, q - vec2(1, 1), 1.0).rgb);
	float z = max(smoothstep(0.0, 0.05, k.g - k.r * 0.98), 0.75 * smoothstep(0.17, 0.26, k.g)) * step(0.0, u.x) * step(u.x, 1.0) * step(0.0, u.y) * step(u.y, 1.0);
	float y = hs(c); float d = length(vec3(c.x, y, c.y) - oko);
	float s = z * (1.0 - smoothstep(zasieg * 0.6, zasieg, d)) * (0.55 + INSTANCE_CUSTOM.z * 0.8);
	gora = VERTEX.y;
	vec3 v = VERTEX * vec3(1.0, 1.0, 1.0) * s;
	float a = INSTANCE_CUSTOM.w * 6.283; v.xz = mat2(vec2(cos(a), sin(a)), vec2(-sin(a), cos(a))) * v.xz;
	v.x += gora * gora * s * 0.5 * (0.4 + sin(TIME * 1.8 + c.x * 0.15 + c.y * 0.11));
	VERTEX = vec3(c.x, y - 0.02, c.y) + v;
	NORMAL = vec3(0.0, 1.0, 0.0);
	kol = k;
}
void fragment() {
	ALBEDO = kol * mix(0.55, 1.35, gora * 2.2);
	ROUGHNESS = 0.9; SPECULAR = 0.1; BACKLIGHT = kol * 0.4;
	NORMAL = normalize((VIEW_MATRIX * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
}
