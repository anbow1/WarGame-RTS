// Clouds as the sky and the ground both know them (tools/godot/chmury.py, weather.gd).
global uniform sampler3D cloud_g : repeat_enable, filter_linear;
// for their shadows: how far they are carried, with the way the sun throws the shadow (m); how much of the sky they fill; how dark
global uniform vec4 shade_g;
// How much cloud hangs over a place, 0..1. `much` is how much of the sky they fill.
float cloud_cover(vec2 p, float much) {
	float n = textureLod(cloud_g, vec3(p.x / 13000.0, 0.31, p.y / 13000.0), 0.0).r * 0.72 + textureLod(cloud_g, vec3(p.y / 4700.0, 0.67, p.x / 4700.0), 0.0).r * 0.28;
	return smoothstep(1.0 - much, 1.28 - much, n);
}
// What the shadow of the clouds leaves of the light.
vec3 cloud_shade(vec2 p) {
	if (shade_g.w <= 0.0) return vec3(1.0);
	return mix(vec3(1.0), vec3(0.38, 0.45, 0.58), smoothstep(0.12, 0.55, cloud_cover(p + shade_g.xy, shade_g.z)) * shade_g.w);
}
