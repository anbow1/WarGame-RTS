shader_type spatial;
render_mode diffuse_burley;
// Ground of any map: heights, colours and road distances from the rules (src/rts/most/map.ts), photographs for detail.
uniform sampler2D heights : filter_nearest, repeat_disable;
uniform sampler2D ground : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
// distance to the nearest road (0..16 m), its kind (0 country road, 1 street), farmed fields, bridges
uniform sampler2D aux : filter_linear, repeat_disable;
uniform sampler2D woods : filter_linear, repeat_disable;
uniform sampler2D grass_c : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D grass_n : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D soil_c : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D soil_n : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D track_c : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D moss_c : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D needles_c : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
// strips of fields: the same sums as src/rts/render/groundField.ts, so that their borders are sharp
uniform int map_seed;
const vec3 CROPS[7] = { vec3(176, 158, 102), vec3(158, 144, 100), vec3(102, 113, 64), vec3(118, 127, 74), vec3(104, 88, 64), vec3(150, 138, 84), vec3(90, 106, 60) };
varying vec3 wp;
float hash(int x, int y, int s) {
	uint h = uint(x) * 374761393u ^ uint(y) * 668265263u ^ uint(s) * 1442695041u;
	h = (h ^ (h >> 13u)) * 1274126177u;
	h ^= h >> 16u;
	return float(h >> 8u) / 16777216.0;
}
// crop, distance to the nearest field border (m), half width of its headland (m), v inside the
// strip (m) and the strip's hash
void field(vec2 p, int seed, out int crop, out float dist, out float halfW, out float vIn, out float stripH) {
	float fx = p.x / 700.0 + sin(p.y / 900.0) * 0.4;
	float fz = p.y / 700.0 + sin(p.x / 800.0) * 0.4;
	int ri = int(floor(fx));
	int rj = int(floor(fz));
	float gx = length(vec2(1.0 / 700.0, 0.4 * cos(p.y / 900.0) / 900.0));
	float gz = length(vec2(1.0 / 700.0, 0.4 * cos(p.x / 800.0) / 800.0));
	float fr = fx - float(ri);
	float fs = fz - float(rj);
	float dReg = min(min(fr, 1.0 - fr) / gx, min(fs, 1.0 - fs) / gz);
	float ang = hash(ri, rj, seed + 1) * 3.14159265358979;
	float ca = cos(ang);
	float sa = sin(ang);
	float u = p.x * ca + p.y * sa;
	float v = -p.x * sa + p.y * ca;
	float width = 25.0 + hash(ri, rj, seed + 2) * 35.0;
	float sf = floor(v / width);
	int strip = int(sf);
	int rk = ri * 31 + rj;
	stripH = hash(strip, rk, seed + 4);
	float len = 150.0 + stripH * 250.0;
	float pf = floor(u / len);
	int piece = int(pf);
	crop = min(int(floor(hash(strip * 7 + piece, ri * 131 + rj, seed + 5) * 7.0)), 6);
	vIn = v - sf * width;
	float uIn = u - pf * len;
	float dv = min(vIn, width - vIn);
	float du = min(uIn, len - uIn);
	dist = dReg;
	halfW = 1.10;
	int kind = 2;
	if (dv < dist) { dist = dv; kind = 0; }
	if (du < dist) { dist = du; kind = 1; }
	if (kind == 0) {
		int L = vIn < width * 0.5 ? strip : strip + 1;
		halfW = (1.50 + 1.50 * hash(L, rk, seed + 81)) * 0.5;
	} else if (kind == 1) {
		int P = uIn < len * 0.5 ? piece : piece + 1;
		halfW = (1.50 + 1.50 * hash(strip * 7 + P, ri * 131 + rj, seed + 82)) * 0.5;
	}
}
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
		vec3 k = pow(CROPS[crop] / 255.0, vec3(2.2)) * (0.92 + strip * 0.16);
		// furrows, and a strip of grass along the border
		if (crop == 4) k *= 1.0 + 0.16 * sin(v_in * 8.4) * (1.0 - smoothstep(60.0, 260.0, d));
		float fine = max(0.12, fwidth(edge));
		k = mix(vec3(0.125, 0.16, 0.062), k, smoothstep(half_w - fine, half_w + fine, edge));
		c = mix(c, k, farmed);
	}
	vec2 t = wp.xz / 3.1;
	float green = smoothstep(-0.02, 0.05, c.g - c.r * 0.95);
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
	float w = texture(woods, u).r;
	if (w > 0.01) {
		vec2 f = wp.xz / 3.7;
		float patches = smoothstep(0.42, 0.7, texture(moss_c, wp.xz / 47.0).r * 1.5 + texture(moss_c, wp.zx / 13.0).r * 0.9) * 0.75;
		vec3 floor_c = mix(texture(moss_c, f).rgb * vec3(0.55, 0.68, 0.45), texture(needles_c, f * 1.3).rgb * vec3(0.42, 0.4, 0.36), patches);
		floor_c *= mix(vec3(1.0), vec3(0.62, 0.92, 0.55), smoothstep(150.0, 450.0, d));
		c = mix(c, floor_c, smoothstep(0.25, 0.6, w + (l - 0.12) * 1.5));
	}
	// roads: a dirt road with two ruts and grass between them, asphalt in towns
	float r = a.r * 16.0 + (l - 0.12) * 2.0, aa = max(0.35, fwidth(a.r * 16.0));
	float on = 1.0 - smoothstep(3.6 - aa, 3.9 + aa, r);
	if (on > 0.0 && a.a < 0.9) {
		float street = smoothstep(0.4, 0.6, a.g);
		vec3 dirt = texture(track_c, wp.xz / 4.0).rgb * vec3(0.95, 0.88, 0.78);
		dirt = mix(dirt, dirt * 0.72, (1.0 - smoothstep(0.25, 0.7, abs(r - 1.25))) * near);
		dirt = mix(dirt, c, (1.0 - smoothstep(0.2, 0.6, r)) * 0.5 * near);
		vec3 asphalt = vec3(0.105, 0.105, 0.11) * (0.8 + l * 1.8);
		c = mix(c, mix(dirt, asphalt, street), on);
		dn *= 1.0 - on * 0.6; rough = mix(rough, 0.85, on * street);
	}
	// wet edge of the river
	float wet = 1.0 - smoothstep(0.1, 1.1, wp.y);
	c *= mix(1.0, 0.55, wet); rough = mix(rough, 0.5, wet);
	NORMAL = normalize((VIEW_MATRIX * vec4(normalize(n + vec3(dn.x, 0.0, -dn.y) * 0.8 * (1.0 - smoothstep(20.0, 170.0, d))), 0.0)).xyz);
	ALBEDO = c;
	ROUGHNESS = rough;
	SPECULAR = 0.25;
}
