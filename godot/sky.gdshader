shader_type sky;
// The sky of every weather (weather.gd): clouds, the sun or the moon, stars at night.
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
void sky() {
	float y = max(EYEDIR.y, 0.0);
	vec3 c = mix(horizon, zenith, pow(y, 0.5));
	float s = max(dot(EYEDIR, LIGHT0_DIRECTION), 0.0), cover = 0.0;
	c += glow * (pow(s, 8.0) * 0.12 + pow(s, 256.0) * 0.6);
	if (EYEDIR.y > 0.02) {
		vec2 p = EYEDIR.xz / (EYEDIR.y + 0.12) * scale + TIME * 0.003;
		cover = smoothstep(clear, clear + 0.28, fbm(p)); float g = smoothstep(0.45, 0.9, fbm(p + LIGHT0_DIRECTION.xz * 0.18));
		cover *= smoothstep(0.02, 0.18, EYEDIR.y) * 0.9;
		if (stars > 0.0) {
			// one in a hundred cells holds a star, each of its own size and brightness
			vec2 q = EYEDIR.xz / (EYEDIR.y + 0.4) * 190.0, i = floor(q); float h = hash(i), k = hash(i + 7.7);
			float d = length(fract(q) - 0.3 - 0.4 * vec2(k, hash(i + 3.1)));
			c += vec3(0.8, 0.88, 1.0) * stars * step(0.99, h) * (0.15 + 0.85 * k * k * k) * smoothstep(0.12 + 0.16 * k, 0.0, d);
		}
		c = mix(c, mix(cloud_lit, cloud_dark, g) * (1.05 + flash * 5.0 * (1.0 - g)), cover);
	}
	c += vec3(0.6, 0.7, 0.9) * flash * (0.2 + 0.4 * (1.0 - y));
	if (!AT_CUBEMAP_PASS) c += disc * smoothstep(0.99994, 0.99998, s) * (1.0 - cover);
	if (EYEDIR.y < 0.0) c = mix(horizon, vec3(0.17, 0.18, 0.11) * min(1.0, dot(horizon, vec3(0.5))), smoothstep(0.0, 0.15, -EYEDIR.y));
	COLOR = c;
}
