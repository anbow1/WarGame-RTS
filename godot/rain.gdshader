shader_type spatial;
render_mode unshaded, cull_disabled, depth_draw_never, blend_mix, shadows_disabled, skip_vertex_transform, fog_disabled;
// Falling rain: thin quads in a box that goes with the camera; where a drop is follows from its number and the time.
uniform float clock;
uniform vec3 tone = vec3(0.6, 0.65, 0.7);
const float B = 46.0;
const vec3 FALL = vec3(3.5, -13.0, 1.5);
varying float seen;
void vertex() {
	vec3 seed = INSTANCE_CUSTOM.xyz, v = FALL * (0.85 + 0.3 * seed.x), c = CAMERA_POSITION_WORLD;
	vec3 p = mod(seed * B + v * clock - c, B) - 0.5 * B;
	vec3 a = (VIEW_MATRIX * vec4(p + c, 1.0)).xyz, b = (VIEW_MATRIX * vec4(p + c + v * 0.045, 1.0)).xyz;
	float d = -a.z;
	seen = smoothstep(1.5, 6.0, d) * (1.0 - smoothstep(0.32 * B, 0.5 * B, length(p))) * mix(1.0, 0.25, VERTEX.y + 0.5);
	vec3 side = normalize(cross(b - a, a)); float wide = max(0.012, d / VIEWPORT_SIZE.y * 0.9);
	VERTEX = mix(a, b, VERTEX.y + 0.5) + side * VERTEX.x * wide;
	if (d < 1.0) VERTEX = vec3(0.0, 0.0, 10.0);
}
void fragment() { ALBEDO = tone; ALPHA = 0.3 * seen; }
