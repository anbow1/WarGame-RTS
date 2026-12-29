shader_type sky;
/*DEEP*/
// The sky of every weather (weather.gd): clouds, the sun or the moon, stars at night. With DEEP the clouds have
// a body: a ray goes through them in a picture of half the size; without it, and in what things mirror, they are flat.
#ifdef DEEP
render_mode use_half_res_pass;
#include "res://cloud.gdshaderinc"
// how far the wind has carried them (m), how much of the sky they fill, how many steps a ray takes
uniform vec2 drift = vec2(0.0);
uniform float cover = 0.45;
uniform int steps = 32;
#endif
uniform vec3 horizon = vec3(0.60, 0.70, 0.80);
uniform vec3 zenith = vec3(0.13, 0.27, 0.56);
uniform vec3 cloud_lit = vec3(1.0, 0.97, 0.92);
uniform vec3 cloud_dark = vec3(0.50, 0.55, 0.63);
// where clouds begin in the noise: the lower, the more of them
uniform float clear = 0.50;
uniform float scale = 1.4;
uniform vec3 glow = vec3(1.0, 0.75, 0.45);
uniform vec3 disc = vec3(20.0, 17.0, 12.0);
uniform float stars = 0.0;
uniform float flash = 0.0;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float no(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * no(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
#ifdef DEEP
// where the clouds lie, and how round the earth is for them
const float LOW = 1300.0, TALL = 1700.0, ROUND = 420000.0;
float reach(float up, float high) { float k = (1.0 - up * up) / ROUND; return 2.0 * high / (up + sqrt(up * up + 2.0 * k * high)); }
float thick(vec3 p, float h, bool fine) {
	float c = cloud_cover(p.xz + drift, cover);
	if (c <= 0.0) return 0.0;
	vec3 q = p + vec3(drift.x, 0.0, drift.y);
	// flat below, round above; a thin one does not grow tall
	float form = c * smoothstep(0.0, 0.05, h) * (1.0 - smoothstep(0.12, 1.0, h / mix(0.26, 0.95, c * c)));
	float d = (texture(cloud_g, vec3(q.x, q.y * 0.45, q.z) / 3900.0).r - (1.0 - form)) / max(form, 0.08);
	if (fine && d > 0.0) d -= ((1.0 - texture(cloud_g, q / 1150.0).g) * 0.42 + (1.0 - texture(cloud_g, q.zxy / 310.0).g) * 0.16) * (1.0 - d);
	return clamp(d * 1.6, 0.0, 1.0);
}
vec4 bodies(vec3 dir, vec3 eye, vec3 sun, vec2 at) {
	float from = reach(dir.y, LOW), to = min(reach(dir.y, LOW + TALL), from + 16000.0);
	// long steps through clear air, short ones in a cloud; both longer far away, where nobody sees the difference
	float fine = (TALL / float(steps)) * (1.0 + from / 9000.0), wide = max(fine * 3.0, (to - from) / float(steps));
	float t = from + wide * fract(52.9829189 * fract(dot(at, vec2(0.06711056, 0.00583715)))), left = 1.0, far = 0.0, lost = 9.0; vec3 sum = vec3(0.0);
	float s = dot(dir, sun), ahead = 0.75 + 0.5 * pow(max(s, 0.0), 5.0) + 1.8 * pow(max(s, 0.0), 50.0);
	for (int i = 0; i < steps * 2 && left > 0.02 && t < to; i++) {
		vec3 p = vec3(eye.x, 0.0, eye.z) + dir * t;
		float h = (p.y + t * t * (1.0 - dir.y * dir.y) / (2.0 * ROUND) - LOW) / TALL;
		if (lost > 4.0) {
			if (thick(p, h, false) <= 0.0) { t += wide; continue; }
			t = max(from, t - wide * 0.8); lost = 0.0; continue;
		}
		float d = thick(p, h, true); t += fine;
		if (d <= 0.004) { lost += 1.0; continue; }
		lost = 0.0;
		// how much cloud lies between here and the sun
		float over = d * 25.0, step_ = 70.0, gone = 0.0;
		for (int j = 0; j < 4; j++) { gone += step_; over += thick(p + sun * gone, h + sun.y * gone / TALL, false) * step_; step_ *= 1.8; }
		float lit = exp(-over * 0.009) + 0.42 * exp(-over * 0.0024);
		vec3 c = cloud_dark * (0.38 + 0.50 * h) + cloud_lit * lit * ahead * 1.05;
		float stop = exp(-d * fine * 0.014);
		sum += c * left * (1.0 - stop); far += t * left * (1.0 - stop); left *= stop;
	}
	float all = 1.0 - left;
	if (all <= 0.0) return vec4(0.0);
	// the farther, the more of the colour of the horizon, until they are lost in it
	float d = far / all;
	sum = mix(horizon * 1.02 * all, sum + flash * 2.5 * all * vec3(0.8, 0.9, 1.0), exp(-d / 30000.0));
	return vec4(sum, all) * smoothstep(60000.0, 26000.0, d) * smoothstep(0.012, 0.06, dir.y);
}
#endif
void sky() {
#ifdef DEEP
	if (AT_HALF_RES_PASS) {
		vec4 b = EYEDIR.y > 0.012 ? bodies(EYEDIR, POSITION, LIGHT0_DIRECTION, FRAGCOORD.xy) : vec4(0.0);
		COLOR = b.rgb; ALPHA = b.a;
	} else {
#endif
	float y = max(EYEDIR.y, 0.0);
	vec3 c = mix(horizon, zenith, pow(y, 0.5));
	float s = max(dot(EYEDIR, LIGHT0_DIRECTION), 0.0), hide = 0.0;
	c += glow * (pow(s, 8.0) * 0.12 + pow(s, 256.0) * 0.6);
	bool flat_ = true;
#ifdef DEEP
	flat_ = AT_CUBEMAP_PASS;
#endif
	if (EYEDIR.y > 0.02) {
		vec2 p = EYEDIR.xz / (EYEDIR.y + 0.12) * scale + TIME * 0.003;
		float g = 0.0;
		if (flat_) { hide = smoothstep(clear, clear + 0.28, fbm(p)) * smoothstep(0.02, 0.18, EYEDIR.y) * 0.9; g = smoothstep(0.45, 0.9, fbm(p + LIGHT0_DIRECTION.xz * 0.18)); }
		if (stars > 0.0) {
			// one in a hundred cells holds a star, each of its own size and brightness
			vec2 q = EYEDIR.xz / (EYEDIR.y + 0.4) * 190.0, i = floor(q); float h = hash(i), k = hash(i + 7.7);
			float d = length(fract(q) - 0.3 - 0.4 * vec2(k, hash(i + 3.1)));
			c += vec3(0.8, 0.88, 1.0) * stars * step(0.99, h) * (0.15 + 0.85 * k * k * k) * smoothstep(0.12 + 0.16 * k, 0.0, d);
		}
		c = mix(c, mix(cloud_lit, cloud_dark, g) * (1.05 + flash * 5.0 * (1.0 - g)), hide);
	}
#ifdef DEEP
	if (!AT_CUBEMAP_PASS) { hide = HALF_RES_COLOR.a; c = c * (1.0 - hide) + HALF_RES_COLOR.rgb; }
#endif
	c += vec3(0.6, 0.7, 0.9) * flash * (0.2 + 0.4 * (1.0 - y));
	if (!AT_CUBEMAP_PASS) c += disc * smoothstep(0.99994, 0.99998, s) * (1.0 - hide);
	if (EYEDIR.y < 0.0) c = mix(horizon, vec3(0.17, 0.18, 0.11) * min(1.0, dot(horizon, vec3(0.5))), smoothstep(0.0, 0.15, -EYEDIR.y));
	COLOR = c;
#ifdef DEEP
	}
#endif
}
