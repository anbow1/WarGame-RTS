shader_type spatial;
render_mode cull_disabled, depth_draw_never, shadows_disabled;
// Wires: bands turned to the eye. Farther away they are never thinner than a point of the picture, only paler.
global uniform float heat_g;
varying float faint;
void vertex() {
	vec3 p = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; vec3 to = CAMERA_POSITION_WORLD - p; float d = length(to);
	float point = 2.0 * d / (PROJECTION_MATRIX[1][1] * VIEWPORT_SIZE.y); float half_ = max(UV.y, point * 0.95);
	faint = clamp(UV.y / half_, 0.0, 1.0) * (1.0 - smoothstep(1500.0, 4200.0, d));
	faint = pow(faint, 0.7);
	VERTEX += normalize(cross(NORMAL, to / d) + vec3(1e-5)) * UV.x * half_;
	NORMAL = to / d;
}
void fragment() {
	ALBEDO = heat_g > 0.0 ? vec3(0.12) : vec3(0.035, 0.037, 0.04); ROUGHNESS = 0.6; SPECULAR = 0.3; ALPHA = faint * 0.95;
}
