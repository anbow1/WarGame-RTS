shader_type canvas_item;
render_mode unshaded;
// What lies on the glass before the eyes of a crew (feel.gd): drops of rain that bend the picture, some of them
// running down, specks of earth thrown up by a blast, and the smear of a fast turn or a fast flight.
uniform sampler2D drawn : hint_screen_texture, repeat_disable, filter_linear_mipmap;
uniform float clock = 0.0;
uniform float rain = 0.0;
uniform float dirt = 0.0;
// which specks: a number that changes with every blast
uniform float spot = 0.0;
// how far the picture moves while it is taken: sideways and up, and outwards from the middle
uniform vec2 smear = vec2(0.0);
uniform float rush = 0.0;
uniform int taps = 6;
uniform float wide = 1.78;
// thermal sight: 1 warm is white, 2 warm is black; how many lines its picture has
uniform int heat = 0;
uniform float lines = 720.0;

vec3 rnd(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }

float soft(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(rnd(i).x, rnd(i + vec2(1, 0)).x, f.x), mix(rnd(i + vec2(0, 1)).x, rnd(i + vec2(1, 1)).x, f.x), f.y); }

// Drops that stay where they fell until they dry: xy how the picture bends, z how much of a drop there is.
vec3 lying(vec2 p, float cells, float much) {
	vec2 g = p * cells, id = floor(g), f = fract(g) - 0.5; vec3 r = rnd(id + cells);
	float age = fract(clock * (0.035 + 0.05 * r.z) + r.x * 7.0); r = rnd(id + cells + floor(clock * (0.035 + 0.05 * r.z) + r.x * 7.0) * 17.0);
	float size = (0.12 + 0.20 * r.z * r.z) * step(r.y, much) * smoothstep(0.0, 0.02, age) * (1.0 - smoothstep(0.55, 1.0, age));
	vec2 d = f - (r.xy - 0.5) * 0.5; d.x *= 1.0 + 0.25 * sin(d.y * 9.0 + r.z * 20.0);
	float l = length(d) / max(size, 1e-4);
	return l < 1.0 && size > 0.01 ? vec3(d / size * l * l, smoothstep(1.0, 0.75, l)) : vec3(0.0);
}
// Drops that run down in jerks and leave small ones behind.
vec3 running(vec2 p, float cells, float much) {
	vec2 g = vec2(p.x * cells, p.y * cells * 0.28); float col = floor(g.x); vec3 c = rnd(vec2(col, 3.7));
	float fall = clock * (0.10 + 0.16 * c.x) + c.y * 9.0; g.y -= fall + 0.12 * sin(clock * (0.9 + c.z) + c.x * 6.3);
	vec2 id = vec2(col, floor(g.y)); vec3 r = rnd(id + 41.0);
	if (r.x > much) return vec3(0.0);
	float x = fract(g.x) - 0.5 - (r.y - 0.5) * 0.5 - 0.07 * sin(p.y * 23.0 + r.z * 6.3), y = fract(g.y) - 0.78;
	vec2 d = vec2(x, y / 0.28); float size = 0.10 + 0.08 * r.z, l = length(d * vec2(1.0, d.y > 0.0 ? 1.0 : 0.65)) / size;
	if (l < 1.0) return vec3(d / size * l * l, smoothstep(1.0, 0.75, l));
	// the wet trail above it
	float trail = smoothstep(size * 0.55, size * 0.2, abs(x)) * smoothstep(0.0, -0.05, y) * smoothstep(-0.72, -0.1, y);
	return vec3(x / size * 0.5 * trail, 0.0, trail * 0.35);
}
vec3 seen(vec2 uv) {
	vec2 way = smear + (uv - 0.5) * dot(uv - 0.5, uv - 0.5) * 2.2 * rush;
	if (dot(way, way) < 1e-7) return textureLod(drawn, uv, 0.0).rgb;
	float shift = fract(52.9829189 * fract(dot(uv * vec2(1920.0, 1080.0), vec2(0.06711056, 0.00583715)))) - 0.5; vec3 sum = vec3(0.0);
	for (int i = 0; i < taps; i++) sum += textureLod(drawn, clamp(uv + way * ((float(i) + 0.5 + shift) / float(taps) - 0.5), 0.001, 0.999), 0.0).rgb;
	return sum / float(taps);
}
void fragment() {
	vec2 uv = SCREEN_UV;
	if (heat > 0) { vec2 grid = floor(vec2(lines * wide, lines)); uv = (floor(uv * grid) + 0.5) / grid; }
	vec2 p = vec2(uv.x * wide, uv.y), bend = vec2(0.0); float wet = 0.0;
	if (rain > 0.0) {
		// fewer in the middle, where one aims
		float much = rain * mix(0.12, 1.0, smoothstep(0.04, 0.30, length(vec2((uv.x - 0.5) * wide, uv.y - 0.5))));
		vec3 a = lying(p, 13.0, 0.34 * much), b = lying(p + 3.1, 27.0, 0.42 * much), c = running(p, 9.0, 0.40 * much);
		bend = a.xy * 0.075 + b.xy * 0.035 + c.xy * 0.085; wet = max(max(a.z, b.z * 0.8), c.z);
	}
	// in a drop the world stands on its head and is out of focus
	vec3 col = wet > 0.0 ? mix(seen(uv), textureLod(drawn, clamp(uv - bend, 0.001, 0.999), 1.6).rgb * (1.0 + 0.5 * (bend.y * 9.0)), smoothstep(0.0, 0.5, wet)) : seen(uv);
	if (dirt > 0.0) {
		// thick on one side of the glass, only specks elsewhere; lumps with ragged edges, each its own
		vec3 way = rnd(vec2(spot, 5.0)); vec2 rough = vec2(soft(p * 31.0 + spot), soft(p * 31.0 - spot + 9.0)) - 0.5; float mud = 0.0;
		float side = 0.35 + 0.65 * smoothstep(0.75, 0.1, distance(p, vec2(way.x * wide, 0.25 + 0.75 * way.y)));
		for (int i = 0; i < 3; i++) {
			float cells = i == 0 ? 6.0 : (i == 1 ? 15.0 : 37.0); vec2 g = p * cells + spot * 1.7, f = fract(g) - 0.5; vec3 r = rnd(floor(g) + spot * 3.0 + float(i) * 7.0);
			if (r.x < dirt * side * (i == 0 ? 0.16 : 0.34)) {
				vec2 d = f - (r.yz - 0.5) * 0.36 + rough * (i == 2 ? 0.05 : 0.24); float t = r.z * 6.28; d = vec2(d.x * cos(t) + d.y * sin(t), (d.y * cos(t) - d.x * sin(t)) * (1.0 + 0.9 * r.y));
				float l = length(d) / (0.07 + 0.17 * r.y * r.y); mud = max(mud, (1.0 - smoothstep(0.55, 1.0, l)) * (0.65 + 0.35 * soft(p * 90.0)));
			}
		}
		col = mix(col, vec3(0.115, 0.085, 0.055) * (0.6 + 0.8 * soft(p * 60.0)), mud * 0.88 * min(1.0, dirt * 3.0));
	}
	if (heat > 0) {
		// warm things come in a colour of their own (red and blue without green), all else is as light as it is cool
		vec3 l = pow(col, vec3(2.2)); float hot = clamp(min(l.r, l.b) - l.g, 0.0, 1.0), cool = dot(max(l - vec3(hot, 0.0, hot), 0.0), vec3(0.30, 0.60, 0.10));
		float g = 0.04 + 1.0 * pow(cool, 0.62); g = mix(min(g, 0.58), 0.56 + 0.44 * smoothstep(0.12, 1.0, hot), smoothstep(0.02, 0.12, hot));
		g += (rnd(uv * vec2(917.0, 613.0) + fract(clock * 7.31) * 91.0).x - 0.5) * 0.045 + (rnd(vec2(floor(uv.y * lines), floor(clock * 24.0))).y - 0.5) * 0.012;
		g = clamp(g, 0.0, 1.0);
		if (heat == 2) g = 0.97 - g * 0.93;
		g *= 1.0 - 0.35 * dot(uv - 0.5, uv - 0.5); col = vec3(g * 0.97, g, g * 0.96);
	}
	COLOR = vec4(col, 1.0);
}
