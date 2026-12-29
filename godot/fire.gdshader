shader_type spatial;
render_mode skip_vertex_transform, unshaded, cull_disabled, depth_draw_never, depth_test_disabled, blend_add, shadows_disabled, fog_disabled;
#include "res://puffs.gdshaderinc"
global uniform float heat_g;
void fragment() {
	float t = own.y; vec3 c = pow(tone.rgb, vec3(2.2)); float a;
	if (own.z >= 2.0) {
		// a streak: hot in front, thin behind
		float along = UV.y * 0.5 + 0.5; a = (1.0 - UV.x * UV.x) * along * along * step(0.0, room(SCREEN_UV, INV_PROJECTION_MATRIX));
		c = c * 7.0 + vec3(2.0) * smoothstep(0.8, 1.0, along);
	} else {
		float r = length(UV), w = own.x * 6.2831; vec2 q = mat2(vec2(cos(w), sin(w)), vec2(-sin(w), cos(w))) * UV; vec2 o = vec2(own.x * 7.3, own.x * 3.1);
		float n = texture(noise, q * 0.24 + o + t * 0.05).r * 0.6 + texture(noise, q * 0.6 + o.yx - t * 0.12).r * 0.4;
		a = 1.0 - smoothstep(0.05, 0.95, r + (n - 0.5) * 1.3); a *= 1.0 - smoothstep(0.6, 1.0, r);
		a *= smoothstep(t * 0.75, t * 0.75 + 0.25, n + (1.0 - r) * 0.3);
		a *= veil(SCREEN_UV, INV_PROJECTION_MATRIX);
		// white in the middle, red where it dies
		float heat = a * (1.0 - t);
		c = mix(c * vec3(1.0, 0.5, 0.35), c * 1.6 + vec3(0.25, 0.2, 0.1) * heat, smoothstep(0.1, 0.8, heat)) * 2.6;
	}
	ALBEDO = (heat_g > 0.0 ? vec3(1.0, 0.0, 1.0) * min(1.0, max(c.r, c.g)) : c) * tone.a * a;
	ALPHA = 1.0;
}
