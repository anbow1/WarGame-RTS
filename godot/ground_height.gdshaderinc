// The ground exactly as the terrain mesh draws it: two triangles in every 8 m square (PlaneMesh).
uniform sampler2D heights : filter_nearest, repeat_disable;
float h_at(ivec2 p) { return texelFetch(heights, clamp(p, ivec2(0), ivec2(1024)), 0).r; }
float ground_y(vec2 p) {
	vec2 g = (p + 4096.0) / 8.0; ivec2 b = ivec2(floor(g)); vec2 f = fract(g);
	float r = h_at(b + ivec2(1, 0)), d = h_at(b + ivec2(0, 1));
	if (f.x + f.y < 1.0) { float o = h_at(b); return o + (r - o) * f.x + (d - o) * f.y; }
	float e = h_at(b + ivec2(1, 1)); return e + (d - e) * (1.0 - f.x) + (r - e) * (1.0 - f.y);
}
