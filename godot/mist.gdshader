shader_type fog;
// Mist that lies on the ground: thick in patches, thicker by the water and in the woods, gone higher up (weather.gd).
#include "res://cloud.gdshaderinc"
uniform sampler2D heights : filter_nearest, repeat_disable;
uniform sampler2D woods : filter_linear, repeat_disable;
// how thick at the ground (1/m), how high it reaches (m), how much there is everywhere
uniform float thick = 0.002;
uniform float high = 20.0;
uniform float even = 0.0002;
uniform float water = 0.0;
uniform vec3 colour = vec3(0.8);
uniform vec2 drift = vec2(0.0);
void fog() {
	vec3 p = WORLD_POSITION;
	ivec2 g = clamp(ivec2(round((p.xz + 4096.0) / 8.0)), ivec2(0), ivec2(1024));
	float ground = texelFetch(heights, g, 0).r, y = p.y - max(ground, water);
	float low = 1.0 - smoothstep(2.0, 16.0, ground - water), wood = textureLod(woods, p.xz / 8192.0 + 0.5, 0.0).r;
	float n = textureLod(cloud_g, vec3(p.x + drift.x, p.y * 2.0, p.z + drift.y) / 420.0, 0.0).r;
	DENSITY = even + thick * exp(-max(y, 0.0) / high) * smoothstep(0.30, 0.75, n) * (0.7 + 1.6 * low + 0.7 * wood);
	ALBEDO = colour;
}
