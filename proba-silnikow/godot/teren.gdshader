shader_type spatial;
render_mode diffuse_burley;
// Ground: heights from the game's map, colour photographed from the game, photo detail close up.
uniform sampler2D wys : filter_nearest, repeat_disable;
uniform sampler2D d0 : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D d1 : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D d2 : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D d3 : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D z0 : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D z1 : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D z2 : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D z3 : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D trawa_k : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D trawa_n : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D gleba_k : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D gleba_n : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D mech_k : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D mech_n : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D igly_k : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D igly_n : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D las : filter_linear, repeat_disable;
uniform sampler2D las_dal : filter_linear, repeat_disable;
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
	vec2 cq = clamp(wp.xz / 8192.0 + 0.5, 0.0, 0.99999) * 2.0; vec2 cx = dFdx(wp.xz) / 4096.0, cy = dFdy(wp.xz) / 4096.0; vec3 c;
	if (cq.y < 1.0) c = cq.x < 1.0 ? textureGrad(d0, cq, cx, cy).rgb : textureGrad(d1, cq - vec2(1, 0), cx, cy).rgb;
	else c = cq.x < 1.0 ? textureGrad(d2, cq - vec2(0, 1), cx, cy).rgb : textureGrad(d3, cq - vec2(1, 1), cx, cy).rgb;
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
	// seen from far away: the same photographs at two larger scales, so that the fields do not turn into flat colour
	float dal = smoothstep(60.0, 260.0, d);
	if (dal > 0.0) {
		vec2 a = wp.xz / 23.0, b = wp.zx / 71.0;
		float m = dot(mix(texture(gleba_k, a).rgb + texture(gleba_k, b).rgb, texture(trawa_k, a).rgb + texture(trawa_k, b).rgb, zielen), vec3(0.15, 0.3, 0.05));
		c *= mix(1.0, clamp(0.25 + m / mix(0.13, 0.11, zielen) * 0.75, 0.55, 1.6), dal * 0.8);
	}
	vec3 dn = mix(texture(gleba_n, t * 0.8).rgb, texture(trawa_n, t).rgb, zielen) * 2.0 - 1.0;
	// forest floor: moss with twigs and patches of dry needles, with a ragged edge
	vec2 lw = abs(wp.xz - srodek);
	float lm = max(lw.x, lw.y) < 1000.0 ? texture(las, (wp.xz - srodek) / 2048.0 + 0.5).r : texture(las_dal, wp.xz / 8192.0 + 0.5).r;
	if (lm > 0.01) {
		vec2 a = wp.xz / 3.7; vec3 mk = texture(mech_k, a).rgb, ik = texture(igly_k, a * 1.3).rgb;
		float pl = smoothstep(0.42, 0.7, texture(mech_k, wp.xz / 47.0).r * 1.5 + texture(mech_k, wp.zx / 13.0).r * 0.9) * 0.75;
		vec3 lk = mix(mk * vec3(0.55, 0.68, 0.45), ik * vec3(0.42, 0.4, 0.36), pl);
		float br = smoothstep(0.25, 0.6, lm + (l - 0.12) * 1.5);
		lk *= mix(vec3(1.0), vec3(0.62, 0.92, 0.55), smoothstep(150.0, 450.0, d));  // from above the undergrowth between the trees looks green
		c = mix(c, lk, br); dn = mix(dn, mix(texture(mech_n, a).rgb, texture(igly_n, a * 1.3).rgb, pl) * 2.0 - 1.0, br);
	}
	n = normalize(n + vec3(dn.x, 0.0, -dn.y) * 0.9 * (1.0 - smoothstep(60.0, 420.0, d)));
	ALBEDO = c * mix(1.0, 0.6, mokro);
	NORMAL = normalize((VIEW_MATRIX * vec4(n, 0.0)).xyz);
	ROUGHNESS = mix(0.95, 0.45, mokro);
	SPECULAR = 0.25;
	AO = 1.0;
}
