shader_type spatial;
render_mode cull_disabled, diffuse_burley, alpha_to_coverage;
// Tufts of grass on any map: every one takes its height and colour from the ground under it.
global uniform vec3 oko_g;
uniform sampler2D heights : filter_nearest, repeat_disable;
uniform sampler2D ground : source_color, filter_linear_mipmap, repeat_disable;
uniform sampler2D aux : filter_linear, repeat_disable;
uniform sampler2D woods : filter_linear, repeat_disable;
uniform sampler2D tufts : source_color, filter_linear_mipmap_anisotropic, repeat_disable; // 8 photographed tufts
uniform float reach = 80.0;
// far off only the first `few` of a square stand, a little wider; the others go down between these distances (m)
uniform int few = 1000000;
uniform vec2 thin = vec2(1e6, 1e7);
uniform sampler2DArray trodden : filter_linear, repeat_disable; // 16 x 16 squares of 512 m: how far the ground is run over
#include "res://field.gdshaderinc"
#include "res://cloud.gdshaderinc"
#include "res://wash.gdshaderinc"
const float TILE = 24.0;
varying vec3 tone;
varying vec3 shade;
varying float high;
varying float away;
float h(vec2 p) { return texelFetch(heights, clamp(ivec2(floor(p)), ivec2(0), ivec2(1024)), 0).r; }
float hs(vec2 p) { vec2 g = (p + 4096.0) / 8.0; vec2 f = fract(g); vec2 b = floor(g); return mix(mix(h(b), h(b + vec2(1, 0)), f.x), mix(h(b + vec2(0, 1)), h(b + vec2(1, 1)), f.x), f.y); }
float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5); }
void vertex() {
	// the squares share their tufts: each is shifted and turned over by its own number
	vec2 o = MODEL_MATRIX[3].xz; vec2 id = floor(o / TILE + 0.5);
	vec2 q = fract(INSTANCE_CUSTOM.xy + vec2(rnd(id), rnd(id.yx + 7.0)));
	if (rnd(id + 3.0) > 0.5) q = q.yx;
	vec2 c = o + q * TILE;
	vec2 u = c / 8192.0 + 0.5;
	vec3 k = textureLod(ground, u, 0.0).rgb;
	vec4 a = textureLod(aux, u, 0.0);
	float y = hs(c);
	float d = length(vec3(c.x, y, c.y) - oko_g);
	float gone = smoothstep(thin.x, thin.y, d);
	if (a.b > 0.5 && d < reach) {
		int crop; float edge, half_w, v_in, strip;
		field(c, map_seed, crop, edge, half_w, v_in, strip);
		k = edge < half_w ? HEADLAND : ripe(pow(CROPS[crop] / 255.0, vec3(2.2))) * (0.86 + strip * 0.28);
	}
	// thick where the ground is green, thinner stubble on bright fields, none on bare soil
	float z = max(smoothstep(0.0, 0.05, k.g - k.r * 0.98), 0.75 * smoothstep(0.12, 0.17, k.g));
	z = z < 0.3 ? 0.0 : mix(0.6, 1.0, z);
	// in the woods it grows in patches, mossy green
	float w = textureLod(woods, u, 0.0).r;
	float patch_ = step(0.5, rnd(floor(c / 5.3)) * 0.6 + rnd(floor(c / 1.7)) * 0.4);
	z = mix(z, patch_ * 0.75, smoothstep(0.3, 0.7, w));
	k = mix(k, vec3(0.075, 0.1, 0.032), smoothstep(0.3, 0.7, w));
	// flattened by vehicles, gone in craters
	vec2 q16 = u * 16.0; float bare = textureLod(trodden, vec3(fract(q16), floor(q16.y) * 16.0 + floor(q16.x)), 0.0).r;
	z *= 1.0 - smoothstep(0.15 + 0.35 * INSTANCE_CUSTOM.z, 0.5 + 0.5 * INSTANCE_CUSTOM.z, bare) * (0.72 + 0.28 * step(0.9, bare));
	// off the roads and out of the water, lower on the verge
	// a strip nobody mows along the country roads: tall, thick, half of it dry
	float road = a.r * 16.0; float verge = smoothstep(4.3, 6.0, road) * (1.0 - smoothstep(8.0, 10.5, road)) * (1.0 - smoothstep(0.3, 0.7, w)) * step(a.g, 0.5) * step(bare, 0.5);
	float weed = verge * smoothstep(0.25, 0.6, rnd(floor(c / 2.3)) * 0.5 + rnd(floor(c / 0.9 + 3.0)) * 0.5);
	z = max(z, verge * 0.85); k = mix(k, mix(vec3(0.085, 0.115, 0.03), vec3(0.27, 0.225, 0.10), step(0.62, rnd(floor(c / 1.3 + 11.0)))), verge * 0.62);
	z *= smoothstep(3.7, 6.5, road) * smoothstep(0.7, 1.5, y); z *= 1.0 + weed * 0.95;
	float s = z * (1.0 - smoothstep(reach * 0.6, reach, d)) * (0.42 + INSTANCE_CUSTOM.z * 0.42) * (INSTANCE_ID < few ? 1.0 + 0.3 * gone : 1.0 - gone);
	high = VERTEX.y; away = d; shade = cloud_shade(c);
	float nr = floor(fract(INSTANCE_CUSTOM.z * 7.31 + INSTANCE_CUSTOM.x * 3.7) * 10.0); nr = nr > 7.0 ? nr - 8.0 : nr; // the thick tufts are used more often
	UV = (UV + vec2(mod(nr, 4.0), floor(nr / 4.0))) / vec2(4.0, 2.0);
	vec3 v = VERTEX * s;
	float t = INSTANCE_CUSTOM.w * 6.283; v.xz = mat2(vec2(cos(t), sin(t)), vec2(-sin(t), cos(t))) * v.xz;
	v.x += high * high * s * 0.3 * (0.4 + sin(TIME * 1.8 + c.x * 0.15 + c.y * 0.11));
	vec2 blown = wash_at(c, INSTANCE_CUSTOM.x); v.xz += blown * high * s * 1.25; v.y *= 1.0 - 0.55 * min(1.0, length(blown));
	VERTEX = vec3(c.x - o.x, y - 0.03 - MODEL_MATRIX[3].y, c.y - o.y) + v;
	tone = k * mix(vec3(0.82, 0.84, 0.74), vec3(0.74, 0.79, 0.62), smoothstep(-0.02, 0.05, k.g - k.r * 0.95));
}
void fragment() {
	vec4 t = texture(tufts, UV);
	vec2 px = fwidth(UV) * vec2(textureSize(tufts, 0));
	ALPHA = t.a * (1.0 + 0.3 * max(0.0, log2(max(max(px.x, px.y), 1e-3)))); ALPHA_SCISSOR_THRESHOLD = 0.4; ALPHA_ANTIALIASING_EDGE = 0.4; ALPHA_TEXTURE_COORDINATE = UV * 1024.0;
	// the tuft keeps its own light and dark blades, but takes the colour of this field
	float l = dot(t.rgb, vec3(0.3, 0.6, 0.1)) / 0.115;
	vec3 c = mix(tone * mix(1.0, clamp(l, 0.5, 1.8), 0.6), t.rgb, 0.3 * (1.0 - smoothstep(15.0, 60.0, away))) * mix(0.82, 1.25, smoothstep(0.0, 0.45, high));
	c *= shade; ALBEDO = c; AO = mix(0.4, 1.0, smoothstep(0.0, 0.35, high)); AO_LIGHT_AFFECT = 0.2;
	ROUGHNESS = 0.85; SPECULAR = 0.15; BACKLIGHT = c * 0.45;
	NORMAL = normalize((VIEW_MATRIX * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
}
