shader_type spatial;
render_mode cull_disabled, diffuse_burley, alpha_to_coverage;
// Grass tufts kept around the camera; each takes its height and colour from the ground.
uniform sampler2D wys : filter_nearest, repeat_disable;
uniform sampler2D z0 : source_color, filter_linear_mipmap, repeat_disable;
uniform sampler2D z1 : source_color, filter_linear_mipmap, repeat_disable;
uniform sampler2D z2 : source_color, filter_linear_mipmap, repeat_disable;
uniform sampler2D z3 : source_color, filter_linear_mipmap, repeat_disable;
uniform vec2 srodek;
uniform float pol;
uniform vec3 oko;
uniform float zasieg = 75.0;
uniform sampler2D tex : source_color, filter_linear_mipmap_anisotropic, repeat_disable; // 8 photographed tufts
uniform sampler2D las : filter_linear, repeat_disable;
varying vec3 kol;
varying float gora;
varying float dalej;
float h(vec2 p) { ivec2 i = clamp(ivec2(floor(p)), ivec2(0), ivec2(1024)); return texelFetch(wys, i, 0).r; }
float hs(vec2 p) { vec2 g = (p + 4096.0) / 8.0; vec2 f = fract(g); vec2 b = floor(g); return mix(mix(h(b), h(b + vec2(1, 0)), f.x), mix(h(b + vec2(0, 1)), h(b + vec2(1, 1)), f.x), f.y); }
void vertex() {
	vec2 o = INSTANCE_CUSTOM.xy * zasieg * 2.0;
	vec2 c = oko.xz + mod(o - oko.xz, zasieg * 2.0) - zasieg;
	vec2 u = (c - srodek) / (2.0 * pol) + 0.5; vec2 q = u * 2.0;
	vec3 k = q.y < 1.0 ? (q.x < 1.0 ? textureLod(z0, q, 1.0).rgb : textureLod(z1, q - vec2(1, 0), 1.0).rgb) : (q.x < 1.0 ? textureLod(z2, q - vec2(0, 1), 1.0).rgb : textureLod(z3, q - vec2(1, 1), 1.0).rgb);
	float z = max(smoothstep(0.0, 0.05, k.g - k.r * 0.98), 0.75 * smoothstep(0.17, 0.26, k.g)) * step(0.0, u.x) * step(u.x, 1.0) * step(0.0, u.y) * step(u.y, 1.0);
	// in the forest grass grows in patches and is mossy green, elsewhere it follows the field
	float lm = texture(las, (c - srodek) / 2048.0 + 0.5).r; vec2 kp = floor(c / 1.7);
	float kepa = step(0.5, fract(sin(dot(floor(c / 5.3), vec2(12.9898, 78.233))) * 43758.5) * 0.6 + fract(sin(dot(kp, vec2(39.346, 11.135))) * 24634.6) * 0.4);
	z = mix(z < 0.3 ? 0.0 : mix(0.6, 1.0, z), kepa * 0.75, smoothstep(0.3, 0.7, lm)); k = mix(k, vec3(0.075, 0.1, 0.032), smoothstep(0.3, 0.7, lm));
	float y = hs(c); float d = length(vec3(c.x, y, c.y) - oko);
	float s = z * (1.0 - smoothstep(zasieg * 0.6, zasieg, d)) * (0.5 + INSTANCE_CUSTOM.z * 0.45);
	gora = VERTEX.y; dalej = d;
	float nr = floor(fract(INSTANCE_CUSTOM.z * 7.31 + INSTANCE_CUSTOM.x * 3.7) * 10.0); nr = nr > 7.0 ? nr - 8.0 : nr; // the thick tufts are used more often
	UV = (UV + vec2(mod(nr, 4.0), floor(nr / 4.0))) / vec2(4.0, 2.0);
	vec3 v = VERTEX * vec3(1.0, 1.0, 1.0) * s;
	float a = INSTANCE_CUSTOM.w * 6.283; v.xz = mat2(vec2(cos(a), sin(a)), vec2(-sin(a), cos(a))) * v.xz;
	v.x += gora * gora * s * 0.3 * (0.4 + sin(TIME * 1.8 + c.x * 0.15 + c.y * 0.11));
	VERTEX = vec3(c.x, y - 0.03, c.y) + v;
	NORMAL = vec3(0.0, 1.0, 0.0);
	kol = k;
}
void fragment() {
	vec4 t = texture(tex, UV);
	vec2 px = fwidth(UV) * vec2(textureSize(tex, 0));
	ALPHA = t.a * (1.0 + 0.3 * max(0.0, log2(max(max(px.x, px.y), 1e-3)))); ALPHA_SCISSOR_THRESHOLD = 0.4; ALPHA_ANTIALIASING_EDGE = 0.4; ALPHA_TEXTURE_COORDINATE = UV * 1024.0;
	// the tuft keeps its own light and dark blades, but takes the colour of this field
	float l = dot(t.rgb, vec3(0.3, 0.6, 0.1)) / 0.115;
	vec3 c = mix(kol * mix(1.0, clamp(l, 0.5, 1.8), 0.8), t.rgb, 0.3 * (1.0 - smoothstep(15.0, 60.0, dalej))) * mix(0.7, 1.2, smoothstep(0.0, 0.45, gora));
	ALBEDO = c; AO = mix(0.4, 1.0, smoothstep(0.0, 0.35, gora)); AO_LIGHT_AFFECT = 0.2;
	ROUGHNESS = 0.85; SPECULAR = 0.15; BACKLIGHT = c * 0.45;
	NORMAL = normalize((VIEW_MATRIX * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
}
