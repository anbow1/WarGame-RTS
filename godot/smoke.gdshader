shader_type spatial;
render_mode skip_vertex_transform, unshaded, cull_disabled, depth_draw_never, depth_test_disabled, blend_mix, shadows_disabled;
#include "res://puffs.gdshaderinc"
global uniform float heat_g;
void fragment() {
	float r = length(UV), t = own.y, size = own.w;
	float w = own.x * 6.2831; vec2 q = mat2(vec2(cos(w), sin(w)), vec2(-sin(w), cos(w))) * UV; vec2 o = vec2(own.x * 7.3, own.x * 3.1);
	float n = texture(noise, q * 0.19 + o).r * 0.62 + texture(noise, q * 0.47 + o.yx + t * 0.07).r * 0.38;
	float a;
	if (own.z == 1.0) a = 1.0 - smoothstep(0.45, 0.6, r + (n - 0.5) * 0.9) * step(0.0, room(SCREEN_UV, INV_PROJECTION_MATRIX));
	else {
		a = 1.0 - smoothstep(0.1, 1.0, r + (n - 0.5) * 1.5); a *= a * (1.0 - smoothstep(0.62, 1.0, r));
		// it frays as it grows old
		a *= smoothstep(t * 0.55, t * 0.55 + 0.3, n + (1.0 - r) * 0.35);
		a *= veil(SCREEN_UV, INV_PROJECTION_MATRIX);
	}
	// lit like a lumpy ball
	float n2 = texture(noise, (q + vec2(0.0, 0.12)) * 0.19 + o).r * 0.62 + texture(noise, (q + vec2(0.0, 0.12)) * 0.47 + o.yx + t * 0.07).r * 0.38;
	float n3 = texture(noise, (q + vec2(0.12, 0.0)) * 0.19 + o).r * 0.62 + texture(noise, (q + vec2(0.12, 0.0)) * 0.47 + o.yx + t * 0.07).r * 0.38;
	vec2 bump = mat2(vec2(cos(w), -sin(w)), vec2(sin(w), cos(w))) * vec2(n - n3, n - n2) * 5.0;
	vec3 face = normalize(vec3(UV * 0.8 + bump, 0.75));
	vec3 sun = normalize((VIEW_MATRIX * vec4(to_sun, 0.0)).xyz), sky = (VIEW_MATRIX * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
	float lit = clamp(dot(face, sun) * 0.6 + 0.4, 0.0, 1.0); float through = pow(max(0.0, dot(normalize(at), sun)), 6.0) * 0.5 * (1.0 - a);
	vec3 light = sun_light * (lit * lit * 0.95 + 0.08 + through) + sky_light * (0.7 + 0.3 * dot(face, sky));
	ALBEDO = heat_g > 0.0 ? vec3(0.16 + 0.06 * n) : pow(tone.rgb, vec3(2.2)) * light * (0.75 + 0.5 * n);
	ALPHA = clamp(tone.a * a * (own.z == 1.0 ? 1.0 : 1.35), 0.0, 1.0);
}
