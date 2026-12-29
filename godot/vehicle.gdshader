shader_type spatial;
render_mode cull_disabled, diffuse_burley;
// A vehicle whose wheels roll, belts run and ramp swings (the same sums as src/rts/render/vehicleAnim.ts).
// UV2 carries what a corner belongs to: x = 1 wheel, 2 ramp, 3 left belt, 4 right belt; y = its group.
uniform sampler2D picture : source_color, filter_linear_mipmap_anisotropic, repeat_enable, hint_default_white;
uniform sampler2D relief : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D dull : filter_linear_mipmap, repeat_enable, hint_default_white;
uniform vec4 tint : source_color = vec4(1.0);
uniform float roughness = 1.0;
uniform float metal = 0.0;
uniform float painted = 0.0; // 1 when the corners have colours of their own
// per group: hub height and place along the hull, then the wheel's radius or how far the ramp swings
uniform vec3 groups[64];
uniform vec2 belt = vec2(0.0, 1.0);
// metres rolled, left and right belt's shift, how far the ramp is open
instance uniform vec4 motion;

vec2 swing(vec2 p, float a) { return vec2(p.x * cos(a) - p.y * sin(a), p.x * sin(a) + p.y * cos(a)); }

void vertex() {
	int kind = int(UV2.x + 0.5);
	vec3 g = groups[clamp(int(UV2.y + 0.5), 0, 63)];
	float a = kind == 1 ? -motion.x / max(g.z, 0.05) : (kind == 2 ? g.z * motion.w : 0.0);
	if (a != 0.0) {
		VERTEX.yz = g.xy + swing(VERTEX.yz - g.xy, a);
		NORMAL.yz = swing(NORMAL.yz, a);
		TANGENT.yz = swing(TANGENT.yz, a);
	}
	UV += belt * (kind == 3 ? motion.y : (kind == 4 ? motion.z : 0.0));
}

void fragment() {
	vec4 c = texture(picture, UV) * tint;
	/*CUT*/
	ALBEDO = c.rgb * mix(vec3(1.0), COLOR.rgb, painted);
	vec4 r = texture(dull, UV);
	ROUGHNESS = roughness * r.g;
	METALLIC = metal * r.b;
	/*RELIEF*/
}
