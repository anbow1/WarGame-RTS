shader_type spatial;
render_mode diffuse_burley;
// Ground: heights from the game's map, colour photographed from the game, photo detail close up.
uniform sampler2D wys : filter_nearest, repeat_disable;
uniform sampler2D kolor : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D z0 : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D z1 : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D z2 : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D z3 : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D trawa_k : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D trawa_n : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D gleba_k : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D gleba_n : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform vec2 srodek;
uniform float pol;
uniform float mokro = 0.0;
varying vec3 wp;
float h(vec2 p) { ivec2 i = clamp(ivec2(round((p + 4096.0) / 8.0)), ivec2(0), ivec2(1024)); return texelFetch(wys, i, 0).r; }
float hs(vec2 p) { vec2 g = (p + 4096.0) / 8.0; vec2 f = fract(g); vec2 b = (floor(g)) * 8.0 - 4096.0; return mix(mix(h(b), h(b + vec2(8, 0)), f.x), mix(h(b + vec2(0, 8)), h(b + vec2(8, 8)), f.x), f.y); }
void vertex() {
	vec2 p = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xz;
	float y = h(p);
	VERTEX.y = y - MODEL_MATRIX[3].y;
	wp = vec3(p.x, y, p.y);
}
void fragment() {
	vec3 n = normalize(vec3(hs(wp.xz - vec2(6, 0)) - hs(wp.xz + vec2(6, 0)), 12.0, hs(wp.xz - vec2(0, 6)) - hs(wp.xz + vec2(0, 6))));
	vec2 u = (wp.xz - srodek) / (2.0 * pol) + 0.5;
	vec3 c = texture(kolor, wp.xz / 8192.0 + 0.5).rgb;
	vec2 e = min(u, 1.0 - u);
	float bl = smoothstep(0.0, 0.03, min(e.x, e.y));
	if (bl > 0.0) {
		vec2 q = u * 2.0; vec2 dx = dFdx(q), dy = dFdy(q); vec3 k;
		if (q.y < 1.0) k = q.x < 1.0 ? textureGrad(z0, q, dx, dy).rgb : textureGrad(z1, q - vec2(1, 0), dx, dy).rgb;
		else k = q.x < 1.0 ? textureGrad(z2, q - vec2(0, 1), dx, dy).rgb : textureGrad(z3, q - vec2(1, 1), dx, dy).rgb;
		c = mix(c, k, bl);
	}
	float d = length(wp - CAMERA_POSITION_WORLD);
	float zielen = smoothstep(-0.02, 0.05, c.g - c.r * 0.95);
	vec2 t = wp.xz / 3.1;
	vec3 fk = mix(texture(gleba_k, t * 0.8).rgb, texture(trawa_k, t).rgb, zielen);
	float l = dot(fk, vec3(0.3, 0.6, 0.1));
	float fade = 1.0 - smoothstep(40.0, 260.0, d);
	c *= mix(1.0, clamp(0.35 + l / mix(0.13, 0.11, zielen) * 0.65, 0.4, 1.9), fade * 0.75);
	vec3 dn = mix(texture(gleba_n, t * 0.8).rgb, texture(trawa_n, t).rgb, zielen) * 2.0 - 1.0;
	n = normalize(n + vec3(dn.x, 0.0, -dn.y) * 0.9 * (1.0 - smoothstep(60.0, 420.0, d)));
	ALBEDO = c * mix(1.0, 0.6, mokro);
	NORMAL = normalize((VIEW_MATRIX * vec4(n, 0.0)).xyz);
	ROUGHNESS = mix(0.95, 0.45, mokro);
	SPECULAR = 0.25;
	AO = 1.0;
}
