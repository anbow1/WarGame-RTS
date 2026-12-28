shader_type sky;
// Clear summer sky with soft clouds.
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float no(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * no(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
void sky() {
	float y = max(EYEDIR.y, 0.0);
	vec3 c = mix(vec3(0.60, 0.70, 0.80), vec3(0.13, 0.27, 0.56), pow(y, 0.5));
	float s = max(dot(EYEDIR, LIGHT0_DIRECTION), 0.0);
	c += vec3(1.0, 0.75, 0.45) * (pow(s, 8.0) * 0.12 + pow(s, 256.0) * 0.6);
	if (EYEDIR.y > 0.02) {
		vec2 p = EYEDIR.xz / (EYEDIR.y + 0.12) * 1.4 + TIME * 0.003;
		float d = smoothstep(0.50, 0.78, fbm(p)); float g = smoothstep(0.45, 0.9, fbm(p + LIGHT0_DIRECTION.xz * 0.18));
		c = mix(c, mix(vec3(1.0, 0.97, 0.92), vec3(0.50, 0.55, 0.63), g) * 1.05, d * smoothstep(0.02, 0.18, EYEDIR.y) * 0.9);
	}
	if (!AT_CUBEMAP_PASS) c += vec3(20.0, 17.0, 12.0) * smoothstep(0.99994, 0.99998, s);
	if (EYEDIR.y < 0.0) c = mix(vec3(0.60, 0.70, 0.80), vec3(0.17, 0.18, 0.11), smoothstep(0.0, 0.15, -EYEDIR.y));
	COLOR = c;
}
