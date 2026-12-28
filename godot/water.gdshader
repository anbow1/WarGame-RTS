shader_type spatial;
render_mode diffuse_burley, specular_schlick_ggx, depth_draw_always;
// River and ponds: muddy and see-through at the edge, dark in the middle, ripples running downstream.
uniform sampler2D waves : hint_normal, repeat_enable, filter_linear_mipmap_anisotropic;
uniform sampler2D heights : filter_nearest, repeat_disable;
varying vec3 wp;
float h(vec2 p) { return texelFetch(heights, clamp(ivec2(p), ivec2(0), ivec2(1024)), 0).r; }
float bed(vec2 p) { vec2 g = (p + 4096.0) / 8.0; vec2 f = fract(g); vec2 b = floor(g); return mix(mix(h(b), h(b + vec2(1, 0)), f.x), mix(h(b + vec2(0, 1)), h(b + vec2(1, 1)), f.x), f.y); }
void vertex() { wp = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; }
void fragment() {
	float deep = wp.y - bed(wp.xz), d = length(VERTEX);
	vec2 flow = vec2(0.0, TIME);
	vec3 a = texture(waves, (wp.xz - flow * 0.55) / 19.0).rgb + texture(waves, (wp.zx + flow * 0.4) / 7.0).rgb - 1.0;
	vec3 b = texture(waves, (wp.xz - flow * 0.8) / vec2(31.0, 83.0)).rgb * 2.0 - 1.0;
	vec2 tilt = a.xy * 0.10 * (1.0 - smoothstep(120.0, 700.0, d)) + b.xy * 0.07;
	ALBEDO = mix(vec3(0.085, 0.075, 0.045), vec3(0.018, 0.030, 0.022), smoothstep(0.2, 2.2, deep));
	ALPHA = mix(0.25, 0.96, smoothstep(0.0, 1.5, deep));
	NORMAL = normalize((VIEW_MATRIX * vec4(normalize(vec3(tilt.x, 1.0, tilt.y)), 0.0)).xyz);
	ROUGHNESS = 0.07 + 0.12 * smoothstep(100.0, 900.0, d); METALLIC = 0.0; SPECULAR = 0.5;
}
