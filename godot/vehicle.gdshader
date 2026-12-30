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
// 1 = field paint of its own (green, brown, black), for models whose pictures are too coarse
uniform float camo = 0.0;
uniform vec4 badge = vec4(0.0, 0.0, 0.001, 99.0); // along, height, half its size, how far out it must be
uniform float rubber = 2.0; // from this part of a wheel's radius on it is a tyre
uniform sampler2D earth : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
// how dirty (0..1) and which vehicle it is (0..1)
instance uniform vec2 soil = vec2(0.1, 0.3);
uniform vec2 belt = vec2(0.0, 1.0);
// metres rolled, left and right belt's shift, how far the ramp is open
instance uniform vec4 motion;
varying vec3 at;
varying float rubbed;
#ifdef WORN
varying vec3 edge; // metres to the sharp edges of this triangle
varying float open; // 0 deep in a corner, 1 in the free air
varying vec3 hub; // place on the wheel in radii, 1 on wheels
varying vec4 rest; // field paint, height over the ground, across, along
#endif

vec2 swing(vec2 p, float a) { return vec2(p.x * cos(a) - p.y * sin(a), p.x * sin(a) + p.y * cos(a)); }

void vertex() {
	at = VERTEX * length(MODEL_MATRIX[0].xyz);
	int kind = int(UV2.x + 0.5);
#ifdef WORN
	edge = CUSTOM0.xyz; open = CUSTOM0.w; rest = CUSTOM1;
#endif
	rubbed = kind == 1 || kind > 2 ? 1.0 : 0.0;
	vec3 g = groups[clamp(int(UV2.y + 0.5), 0, 63)];
#ifdef WORN
	hub = kind == 1 ? vec3((VERTEX.yz - g.xy) / max(g.z, 0.05), 1.0) : vec3(0.0);
#endif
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
#ifdef BUMP
	{
		// joints, bolts and scratches in the picture stand out a little
		vec2 dx = dFdx(UV), dy = dFdy(UV); const vec3 l = vec3(0.3, 0.6, 0.1); float here = dot(sqrt(c.rgb), l);
		vec2 step_ = vec2(dot(sqrt(texture(picture, UV + dx).rgb * tint.rgb), l), dot(sqrt(texture(picture, UV + dy).rgb * tint.rgb), l)) - here;
		vec3 sx = dFdx(VERTEX), sy = dFdy(VERTEX), r1 = cross(sy, NORMAL), r2 = cross(NORMAL, sx); float det = dot(sx, r1);
		NORMAL = normalize(abs(det) * NORMAL - sign(det) * clamp(step_.x, -0.3, 0.3) * 0.018 * r1 - sign(det) * clamp(step_.y, -0.3, 0.3) * 0.018 * r2);
	}
#endif
#ifdef WORN
	{
		// `far` lets the finest things go before they flicker
		float px = length(fwidth(rest.yzw)), far = 1.0 - smoothstep(0.02, 0.08, px), sky = (INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).y;
		vec3 p = rest.zyw; float seed = soil.y * 37.0;
		vec2 big = textureLod(cloud_g, p / 5.3 + seed, 0.0).rg, mid = textureLod(cloud_g, p / 1.7 + seed, 0.0).rg, fine = vec2(0.5); float runs = 0.5;
		if (far > 0.0) { fine = mix(fine, textureLod(cloud_g, p / 0.43 + seed, 0.0).rg, far); runs = textureLod(cloud_g, vec3(p.x, p.y * 0.09, p.z) / 0.62 + seed, 0.0).g; }
		float gap = smoothstep(0.75, 0.15, open), pane = 0.0;
		if (camo > 0.5) {
			// sprayed by hand: wide bands leaning back, edges soft over two centimetres
			vec3 q = vec3(p.x * 0.8, p.y * 1.25, p.z * 0.62 + p.y * 0.3) + (mid.rgr - 0.5) * 0.16 + (fine.grg - 0.5) * 0.03;
			float a = textureLod(cloud_g, q / 7.1 + 0.37, 0.0).r, b = textureLod(cloud_g, q.zyx / 6.3 + 0.71, 0.0).r, soft = 0.012 + px * 0.12;
			vec3 paint = mix(vec3(0.056, 0.074, 0.030), vec3(0.088, 0.058, 0.034), smoothstep(0.62 - soft, 0.62 + soft, a));
			paint = mix(paint, vec3(0.019, 0.021, 0.018), smoothstep(0.66 - soft, 0.66 + soft, b));
			float field = step(0.75, rest.x) * (1.0 - hub.z * smoothstep(rubber - 0.01, rubber + 0.01, length(hub.xy)));
			ALBEDO = mix(mix(ALBEDO, vec3(0.022, 0.021, 0.020), hub.z), paint * (0.88 + 0.24 * big.g), field); ROUGHNESS = mix(ROUGHNESS, 0.72, field); METALLIC *= 1.0 - field;
			// the white and red squares of the Polish forces on both sides
			vec2 k = vec2((badge.x - p.z) * sign(p.x), p.y - badge.y) / badge.z;
			if (max(abs(k.x), abs(k.y)) < 1.0 && abs(p.x) > badge.w && abs((INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).y) < 0.6 && field > 0.5) {
				float inner = step(max(abs(k.x), abs(k.y)), 0.82); bool white = (k.x < 0.0) == (k.y > 0.0); vec3 red = vec3(0.42, 0.022, 0.030), pale = vec3(0.62, 0.61, 0.57);
				ALBEDO = mix(ALBEDO, (inner > 0.5 ? white : !white) ? pale : red, 0.93 - 0.35 * smoothstep(0.55, 0.8, mid.g));
			}
			// panes: marked by brud.py or blue in the picture
			pane = max(1.0 - smoothstep(0.02, 0.1, abs(rest.x - 0.5)), step(rest.x, 0.01) * smoothstep(1.15, 1.5, c.b / max(max(c.r, c.g), 0.002)));
			ALBEDO = mix(ALBEDO, vec3(0.012, 0.016, 0.018), pane); ROUGHNESS = mix(ROUGHNESS, 0.08, pane);
		}
		// paint bleached by the sun from above, grime in the corners and running down from them
		ALBEDO *= 1.0 + 0.10 * sky * mid.r;
		ALBEDO *= 1.0 - 0.45 * gap - 0.30 * soil.x * smoothstep(0.55, 0.85, runs) * smoothstep(0.5, 0.1, abs(sky)) * far;
		// edges knocked down to the bare metal, and the thin line where the paint is rubbed pale
		float e = min(edge.x, min(edge.y, edge.z)), hit = 0.004 + 0.022 * smoothstep(0.5, 0.95, mid.g) * (0.5 + fine.g);
		float bare = smoothstep(hit, hit * 0.6, e) * smoothstep(0.42, 0.6, fine.r * 0.6 + mid.r * 0.4) * far * (1.0 - pane), pale = smoothstep(0.05, 0.0, e) * 0.35 * far * (1.0 - pane);
		ALBEDO = mix(ALBEDO * (1.0 + pale), vec3(0.085, 0.078, 0.070) + 0.05 * fine.g, bare * 0.85); ROUGHNESS = mix(ROUGHNESS, 0.42, bare); METALLIC = mix(METALLIC, 0.55, bare);
		// mud thrown up from below, more on wheels and belts, and dust that settles on what faces the sky and in the corners
		vec3 n = abs((INV_VIEW_MATRIX * vec4(NORMAL, 0.0)).xyz); vec2 uv = hub.z > 0.5 ? p.zy : (rubbed > 0.5 ? UV * 2.0 : (n.y > 0.6 ? p.xz : (n.x > n.z ? p.zy : p.xy))); vec3 clay = texture(earth, uv * 0.7).rgb; float grain = dot(clay, vec3(0.8, 1.2, 1.2));
		float high = 0.35 + 1.25 * soil.x, low = 1.0 - smoothstep(0.1, high, rest.y + (big.g - 0.5) * 0.7 + (mid.r - 0.5) * 0.5);
		float mud = clamp(low * 1.35 - 0.25 + 0.25 * rubbed + (fine.g - 0.5) * 0.7 + (grain - 0.5) * 0.4, 0.0, 1.0) * soil.x;
		float drops = smoothstep(0.80, 0.86, fine.g + 0.12 * (1.0 - smoothstep(0.4, 1.9, rest.y))) * smoothstep(2.2, 0.6, rest.y) * soil.x * far;
		mud = clamp(max(smoothstep(0.12, 0.42, mud), drops * 0.8), 0.0, 0.94 - 0.24 * hub.z) * (1.0 - 0.7 * pane);
		float dust = clamp((0.26 * smoothstep(0.35, 0.95, sky) + 0.30 * gap * (0.4 + 0.6 * max(sky, 0.0)) + 0.16 * smoothstep(2.4, 0.4, rest.y)) * (0.45 + 1.1 * mid.g), 0.0, 0.75) * soil.x * (1.0 - 0.85 * wet_g);
		vec3 soily = clay * mix(vec3(1.15, 1.05, 0.95), vec3(0.62, 0.56, 0.50), wet_g);
		ALBEDO = mix(ALBEDO, vec3(0.255, 0.215, 0.155), dust); ALBEDO = mix(ALBEDO, soily, mud);
		ROUGHNESS = mix(ROUGHNESS, 0.95, max(dust, mud * (1.0 - 0.6 * wet_g))); METALLIC *= 1.0 - max(dust, mud); SPECULAR = mix(0.5, 0.25, max(dust, mud));
		AO = mix(0.5, 1.0, open); AO_LIGHT_AFFECT = 0.15;
	}
#endif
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
