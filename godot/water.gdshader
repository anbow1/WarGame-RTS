shader_type spatial;
render_mode diffuse_burley, specular_schlick_ggx, depth_draw_always;
/*MIRROR*/
// River and ponds: muddy and see-through at the edge, dark in the middle, ripples running downstream. With MIRROR
// the bank, the bridge and the trees are seen in it: a ray goes back through the picture drawn so far.
#include "res://cloud.gdshaderinc"
#include "res://wash.gdshaderinc"
global uniform float wet_g;
uniform sampler2D waves : hint_normal, repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2D heights : filter_nearest, repeat_disable;
#ifdef MIRROR
uniform sampler2D drawn : hint_screen_texture, repeat_disable, filter_linear_mipmap;
uniform sampler2D depths : hint_depth_texture, repeat_disable, filter_nearest;
uniform int steps = 26;
#endif
varying vec3 wp;
float h(vec2 p) { return texelFetch(heights, clamp(ivec2(p), ivec2(0), ivec2(1024)), 0).r; }
float bed(vec2 p) { vec2 g = (p + 4096.0) / 8.0; vec2 f = fract(g); vec2 b = floor(g); return mix(mix(h(b), h(b + vec2(1, 0)), f.x), mix(h(b + vec2(0, 1)), h(b + vec2(1, 1)), f.x), f.y); }
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
#ifdef MIRROR
float seen(vec2 uv, mat4 back) { vec4 v = back * vec4(uv * 2.0 - 1.0, textureLod(depths, uv, 0.0).r, 1.0); return v.z / v.w; }
// What the ray from `at` along `dir` (both as the camera sees them) meets in the picture; a = how sure that is.
vec4 mirrored(vec3 at, vec3 dir, float blur, mat4 to, mat4 back) {
	float t = 0.0, dt = 0.4 + length(at) * 0.004, was = 0.0;
	for (int i = 0; i < steps; i++) {
		was = t; t += dt; dt *= 1.27;
		vec3 p = at + dir * t;
		if (p.z > -0.3) break;
		vec4 c = to * vec4(p, 1.0); vec2 uv = c.xy / c.w * 0.5 + 0.5;
		if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
		float behind = seen(uv, back) - p.z;
		if (behind > 0.0 && behind < dt * 1.6 + 1.0) {
			float a = was, b = t;
			for (int k = 0; k < 5; k++) { float m = (a + b) * 0.5; p = at + dir * m; c = to * vec4(p, 1.0); uv = c.xy / c.w * 0.5 + 0.5; if (seen(uv, back) > p.z) b = m; else a = m; }
			vec2 e = smoothstep(vec2(0.0), vec2(0.10, 0.06), uv) * smoothstep(vec2(0.0), vec2(0.10, 0.06), 1.0 - uv);
			return vec4(min(textureLod(drawn, uv, blur).rgb, vec3(4.0)), e.x * e.y);
		}
	}
	return vec4(0.0);
}
#endif
void fragment() {
	float deep = wp.y - bed(wp.xz), d = length(VERTEX);
	vec2 flow = vec2(0.0, TIME);
	vec3 a = texture(waves, (wp.xz - flow * 0.55) / 19.0).rgb + texture(waves, (wp.zx + flow * 0.4) / 7.0).rgb - 1.0;
	vec3 b = texture(waves, (wp.xz - flow * 0.8) / vec2(31.0, 83.0)).rgb * 2.0 - 1.0;
	vec2 tilt = a.xy * 0.10 * (1.0 - smoothstep(120.0, 700.0, d)) + b.xy * 0.07;
	// drops
	if (wet_g > 0.9) tilt += (texture(waves, wp.xz / 1.7 + TIME * 0.9).xy + texture(waves, wp.zx / 1.3 - TIME * 1.1).xy - 1.0) * 0.16 * (1.0 - smoothstep(20.0, 90.0, d));
	vec2 blown = wash_at(wp.xz, 0.0); tilt += blown * (0.35 * sin(TIME * 11.0 - length(wp.xz - wash_g.xy) * 1.9) + 0.3 * (texture(waves, wp.xz / 2.1 - TIME * 0.7).xy - 0.5));
	ALBEDO = mix(vec3(0.085, 0.075, 0.045), vec3(0.018, 0.030, 0.022), smoothstep(0.2, 2.2, deep)) * cloud_shade(wp.xz);
	ALPHA = mix(0.25, 0.96, smoothstep(0.0, 1.5, deep));
	NORMAL = normalize((VIEW_MATRIX * vec4(normalize(vec3(tilt.x, 1.0, tilt.y)), 0.0)).xyz);
	ROUGHNESS = 0.07 + 0.12 * smoothstep(100.0, 900.0, d); METALLIC = 0.0; SPECULAR = 0.5;
#ifdef MIRROR
	vec3 n = normalize((VIEW_MATRIX * vec4(normalize(vec3(tilt.x * 0.45, 1.0, tilt.y * 0.45)), 0.0)).xyz);
	float side = 1.0 - clamp(dot(n, VIEW), 0.0, 1.0), share = 0.02 + 0.98 * pow(side, 5.0);
	if (share > 0.03) {
		vec4 m = mirrored(VERTEX, reflect(-VIEW, n), 1.0 + 1.5 * wet_g, PROJECTION_MATRIX, INV_PROJECTION_MATRIX);
		// in place of the sky, which is brighter than most things on the bank
		SPECULAR *= 1.0 - m.a; ALBEDO *= 1.0 - share * m.a; EMISSION = m.rgb * share * m.a; ALPHA = mix(ALPHA, 1.0, share * m.a);
	}
#endif
}
