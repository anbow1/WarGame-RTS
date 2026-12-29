// The wind under a low helicopter.
// two helicopters that blow on the ground (vehicles.gd): x, z, how high, how hard
global uniform vec4 wash_g;
global uniform vec4 wash2_g;
// Which way and how hard the air of a rotor drives things at a place on the ground.
vec2 wash_one(vec2 p, vec4 w, float own) {
	if (w.w <= 0.0) return vec2(0.0);
	vec2 d = p - w.xy; float r = length(d), far = r / (13.0 + 0.5 * w.z);
	return d / max(r, 0.01) * w.w * smoothstep(0.0, 4.0, r) * exp(-far * far) * (0.75 + 0.35 * sin(TIME * 15.0 - r * 0.8 + own * 6.3));
}
vec2 wash_at(vec2 p, float own) { return wash_one(p, wash_g, own) + wash_one(p, wash2_g, own); }
