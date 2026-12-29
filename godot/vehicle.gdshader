shader_type spatial;
render_mode /*SIDES*/cull_disabled, diffuse_burley;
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
// rain on the ground and on the paint, 0..1
global uniform float wet_g;
// 1 while somebody looks through a thermal sight: warm things are drawn in a colour nothing else has (lens.gdshader reads it)
global uniform float heat_g;
global uniform sampler3D cloud_g : repeat_enable, filter_linear;
uniform vec2 belt = vec2(0.0, 1.0);
// metres rolled, left and right belt's shift, how far the ramp is open
instance uniform vec4 motion;
varying vec3 at;
varying float rubbed;

vec2 swing(vec2 p, float a) { return vec2(p.x * cos(a) - p.y * sin(a), p.x * sin(a) + p.y * cos(a)); }

void vertex() {
	at = VERTEX * length(MODEL_MATRIX[0].xyz);
	int kind = int(UV2.x + 0.5);
	rubbed = kind == 1 || kind > 2 ? 1.0 : 0.0;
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
	if (wet_g > 0.0) {
		// a film of water on what faces the sky, runs of it down the sides
		float up = (INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).y, spots = texture(cloud_g, at / 1.9).g, runs = texture(cloud_g, at * vec3(2.2, 0.22, 2.2)).g;
		float film = wet_g * mix(smoothstep(0.35, 0.75, runs) * 0.9, 0.8 + 0.2 * smoothstep(0.3, 0.6, spots), smoothstep(0.15, 0.7, up));
		ALBEDO *= 1.0 - 0.46 * wet_g * (0.45 + 0.55 * film);
		ROUGHNESS = mix(ROUGHNESS, 0.10 + 0.20 * spots, film * 0.9); SPECULAR = mix(0.5, 0.75, film);
	}
	if (heat_g > 0.0) {
		// the engine warms the hull unevenly, wheels and belts are rubbed hot, what faces the sky has cooled
		float up = (INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).y, h = 0.36 + 0.34 * smoothstep(0.3, 0.7, texture(cloud_g, at / 5.5).r) + 0.35 * dot(ALBEDO, vec3(0.4)) - 0.10 * up + 0.30 * rubbed;
		EMISSION = vec3(1.0, 0.0, 1.0) * clamp(h, 0.15, 1.0); ALBEDO = vec3(0.0); SPECULAR = 0.0; METALLIC = 0.0; ROUGHNESS = 1.0;
	}
}
