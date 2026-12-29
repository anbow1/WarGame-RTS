shader_type spatial;
render_mode diffuse_burley;
// Ground of any map: heights, colours and road distances from the rules (src/rts/most/map.ts), photographs for detail.
uniform sampler2D heights : filter_nearest, repeat_disable;
uniform sampler2D ground : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
// distance to the nearest road (0..16 m), its kind (0 country road, 1 street), farmed fields, bridges
uniform sampler2D aux : filter_linear, repeat_disable;
// metres to the side of the nearest road's centre line, 8 m at either end; 0 where roads run together
uniform sampler2D lane : filter_linear, repeat_disable;
uniform sampler2D woods : filter_linear, repeat_disable;
uniform sampler2D grass_c : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D grass_n : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D soil_c : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D soil_n : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D track_c : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D moss_c : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D needles_c : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
#include "res://field.gdshaderinc"
#include "res://cloud.gdshaderinc"
// rain on the ground, 0..1
global uniform float wet_g;
// the ground of a mission (west, north, east, south): it is darker outside
uniform vec4 area = vec4(-1e6, -1e6, 1e6, 1e6);
varying vec3 wp;
float h(vec2 p) { return texelFetch(heights, clamp(ivec2(round((p + 4096.0) / 8.0)), ivec2(0), ivec2(1024)), 0).r; }
float hs(vec2 p) { vec2 g = (p + 4096.0) / 8.0; vec2 f = fract(g); vec2 b = floor(g) * 8.0 - 4096.0; return mix(mix(h(b), h(b + vec2(8, 0)), f.x), mix(h(b + vec2(0, 8)), h(b + vec2(8, 8)), f.x), f.y); }
float lum(vec3 c) { return dot(c, vec3(0.3, 0.6, 0.1)); }
void vertex() {
	vec2 p = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xz;
	float y = h(p);
	VERTEX.y = y - MODEL_MATRIX[3].y;
	wp = vec3(p.x, y, p.y);
}
void fragment() {
	vec3 n = normalize(vec3(hs(wp.xz - vec2(6, 0)) - hs(wp.xz + vec2(6, 0)), 12.0, hs(wp.xz - vec2(0, 6)) - hs(wp.xz + vec2(0, 6))));
	vec2 u = wp.xz / 8192.0 + 0.5;
	float d = length(wp - CAMERA_POSITION_WORLD);
	vec3 c = texture(ground, u).rgb;
	vec4 a = texture(aux, u);
	float farmed = smoothstep(0.4, 0.6, a.b);
	if (farmed > 0.0) {
		int crop; float edge, half_w, v_in, strip;
		field(wp.xz, map_seed, crop, edge, half_w, v_in, strip);
		vec3 k = ripe(pow(CROPS[crop] / 255.0, vec3(2.2))) * (0.86 + strip * 0.28);
		float rows = 1.0 - smoothstep(50.0, 220.0, d);
		// sown rows, and the pairs of wheel marks a sprayer leaves every 18 m
		if (crop != 4) k *= 1.0 + (crop == 2 || crop == 6 ? 0.2 : 0.07) * sin(v_in * (crop == 2 || crop == 6 ? 8.4 : 16.0)) * rows;
		float marks = abs(abs(mod(v_in, 18.0) - 9.0) - 0.95), wide = max(0.22, fwidth(v_in) * 0.7);
		if (crop != 4 && crop != 1) k *= 1.0 - 0.32 * (1.0 - smoothstep(wide * 0.6, wide * 1.5, marks)) * min(1.0, 0.3 / wide) * smoothstep(2.0, 5.0, edge);
		// furrows, and a strip of grass along the border
		if (crop == 4) k *= 1.0 + 0.16 * sin(v_in * 8.4) * (1.0 - smoothstep(60.0, 260.0, d));
		float fine = max(0.12, fwidth(edge));
		k = mix(HEADLAND, k, smoothstep(half_w - fine, half_w + fine, edge));
		c = mix(c, k, farmed);
	}
	// large lighter and darker patches: a field is never one colour
	float blot = texture(moss_c, wp.xz / 610.0).g + texture(moss_c, wp.zx / 173.0).g * 0.7;
	c *= clamp(0.5 + blot * 3.2, 0.72, 1.22) * vec3(0.76, 0.77, 0.70);
	vec2 t = wp.xz / 3.1;
	float green = smoothstep(-0.02, 0.05, c.g - c.r * 0.95);
	c *= mix(vec3(1.0), vec3(0.72, 0.76, 0.66), green);
	float near = 1.0 - smoothstep(40.0, 260.0, d), far = smoothstep(60.0, 260.0, d);
	// two turned copies of different size hide the repeating square
	vec2 t2 = mat2(vec2(0.79, 0.61), vec2(-0.61, 0.79)) * wp.xz / 7.3;
	float l = lum(mix(texture(soil_c, t * 0.8).rgb + texture(soil_c, t2).rgb, texture(grass_c, t).rgb + texture(grass_c, t2).rgb, green)) * 0.5;
	l = mix(l, 0.12, smoothstep(30.0, 200.0, d) * 0.6);
	c *= mix(1.0, clamp(0.35 + l / 0.12 * 0.65, 0.4, 1.9), near * 0.75);
	vec2 a1 = t2 / 2.9, a2 = wp.zx / 71.0;
	float m = lum(mix(texture(soil_c, a1).rgb + texture(soil_c, a2).rgb, texture(grass_c, a1).rgb + texture(grass_c, a2).rgb, green)) * 0.5;
	c *= mix(1.0, clamp(0.25 + m / 0.12 * 0.75, 0.55, 1.6), far * 0.8);
	vec3 dn = mix(texture(soil_n, t * 0.8).rgb + texture(soil_n, t2).rgb, texture(grass_n, t).rgb + texture(grass_n, t2).rgb, green) - 1.0;
	float rough = 0.95;
	// forest floor
	float street_wet = 0.0;
	float w = texture(woods, u).r;
	if (w > 0.01) {
		vec2 f = wp.xz / 3.7;
		float patches = smoothstep(0.42, 0.7, texture(moss_c, wp.xz / 47.0).r * 1.5 + texture(moss_c, wp.zx / 13.0).r * 0.9) * 0.75;
		vec3 floor_c = mix(texture(moss_c, f).rgb * vec3(0.30, 0.40, 0.22), texture(needles_c, f * 1.3).rgb * vec3(0.27, 0.25, 0.21), patches);
		floor_c *= mix(vec3(1.0), vec3(0.62, 0.92, 0.55), smoothstep(150.0, 450.0, d));
		c = mix(c, floor_c, smoothstep(0.25, 0.6, w + (l - 0.12) * 1.5));
	}
	// roads: a dirt road with two ruts and grass between them, asphalt in towns
	vec2 track = texture(lane, u).rg;
	float single = smoothstep(0.7, 0.95, track.g);
	float side = (track.r * 255.0 - 128.0) / 127.0 * 8.0;
	float line = a.r * 16.0 > 7.0 ? a.r * 16.0 : clamp(abs(side), a.r * 16.0 - 2.6, a.r * 16.0 + 0.4);
	float r = line + (l - 0.12) * 2.0, aa = max(0.35, fwidth(a.r * 16.0));
	float on = 1.0 - smoothstep(3.6 - aa, 3.9 + aa, r);
	if (on > 0.0 && (a.a < 0.9 || wp.y > 1.0)) {
		float street = smoothstep(0.4, 0.6, a.g);
		float fine_r = max(0.06, aa * 0.3);
		vec3 dirt = texture(track_c, wp.xz / 4.0).rgb * vec3(0.95, 0.88, 0.78);
		dirt = mix(dirt, dirt * 0.72, (1.0 - smoothstep(0.25, 0.7, abs(r - 1.25))) * near * single);
		dirt = mix(dirt, c, (1.0 - smoothstep(0.2, 0.6, r)) * 0.5 * near * single);
		vec3 asphalt = vec3(0.052, 0.051, 0.05) * (0.7 + l * 2.6);
		// worn wheel tracks, and a strip of paving along the edge
		asphalt *= 1.0 + 0.16 * (1.0 - smoothstep(0.3, 0.8, abs(line - 1.6))) * single;
		asphalt = mix(asphalt, vec3(0.19, 0.18, 0.165) * (0.7 + l * 2.2), smoothstep(2.95 - fine_r, 2.95 + fine_r, line));
		c = mix(c, mix(dirt, asphalt, street), on);
		dn *= 1.0 - on * 0.6; rough = mix(rough, 0.85, on * street); street_wet = on * mix(0.45, 1.0, street);
	}
	// wet edge of the river
	float bank = wp.y + (l - 0.12) * 3.0;
	c = mix(c, vec3(0.13, 0.105, 0.07) * (0.6 + l * 3.0), (1.0 - smoothstep(0.7, 1.7, bank)) * 0.85);
	float wet = 1.0 - smoothstep(0.1, 0.7, bank);
	c *= mix(1.0, 0.5, wet); rough = mix(rough, 0.4, wet);
	float shine = 0.25;
	if (wet_g > 0.0) {
		// soaked ground, streets that shine, puddles in the hollows of dirt roads
		float pool = street_wet * smoothstep(0.50, 0.62, texture(moss_c, wp.xz / 23.0).g * 2.2 + texture(moss_c, wp.zx / 9.0).r * 1.6) * smoothstep(0.3, 0.9, wet_g);
		c *= mix(1.0, 0.68, wet_g); c *= mix(1.0, 0.6, pool); rough = mix(rough, 0.72, wet_g * 0.6); rough = mix(rough, 0.34, street_wet * wet_g); rough = mix(rough, 0.08, pool); dn *= 1.0 - 0.95 * pool; shine = mix(shine, 0.5, max(pool, street_wet * wet_g * 0.6));
	}
	vec2 beyond = max(area.xy - wp.xz, wp.xz - area.zw); c *= mix(1.0, 0.45, smoothstep(0.0, 60.0, max(beyond.x, beyond.y)));
	NORMAL = normalize((VIEW_MATRIX * vec4(normalize(n + vec3(dn.x, 0.0, -dn.y) * 0.8 * (1.0 - smoothstep(20.0, 170.0, d))), 0.0)).xyz);
	ALBEDO = c * cloud_shade(wp.xz);
	ROUGHNESS = rough;
	SPECULAR = shine;
}
