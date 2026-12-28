shader_type spatial;
render_mode blend_mix, depth_draw_never, cull_disabled, diffuse_burley, skip_vertex_transform;
// Marks pressed or burnt into the ground: belts and tyres, craters, scorched earth. They follow the ground
// exactly and are drawn a hair nearer than it.
#include "res://ground_height.gdshaderinc"
uniform int kind = 0; // 0 tracks, 1 crater, 2 scorch
uniform sampler2D picture : source_color, filter_linear_mipmap_anisotropic, repeat_disable;
uniform sampler2D relief : hint_normal, filter_linear_mipmap_anisotropic, repeat_disable;
varying vec3 wp;
varying flat vec4 own;
varying flat vec2 axis;
varying flat float width;
void vertex() {
	vec3 p = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz; float up = p.y - MODEL_MATRIX[3].y;
	p.y = ground_y(p.xz) + up + 0.02; wp = p; own = INSTANCE_CUSTOM; width = length(MODEL_MATRIX[0].xyz); axis = normalize(MODEL_MATRIX[0].xz);
	vec3 n = normalize(vec3(ground_y(p.xz - vec2(3, 0)) - ground_y(p.xz + vec2(3, 0)), 6.0, ground_y(p.xz - vec2(0, 3)) - ground_y(p.xz + vec2(0, 3))));
	NORMAL = (VIEW_MATRIX * vec4(n, 0.0)).xyz;
	TANGENT = (VIEW_MATRIX * vec4(axis.x, 0.0, axis.y, 0.0)).xyz; BINORMAL = cross(NORMAL, TANGENT);
	VERTEX = (VIEW_MATRIX * vec4(p, 1.0)).xyz; VERTEX *= 1.0 - 0.0015 - 0.05 / max(8.0, -VERTEX.z);
}
float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5); }
void fragment() {
	float d = -VERTEX.z;
	if (kind == 0) {
		// two bands; own: width of a band as a share, belts or tyres, depth, length in metres
		float u = abs(UV.x - 0.5) * 2.0, band = own.x * 2.0; float in_ = (1.0 - u) / band; // 0 outer edge .. 1 inner edge
		float aa = fwidth(in_) + 0.06; float a = smoothstep(0.0, aa, in_) * (1.0 - smoothstep(1.0 - aa, 1.0, in_));
		float along = UV.y * own.w; float fine = 1.0 - smoothstep(18.0, 70.0, d);
		float bars = own.y > 0.5 ? smoothstep(-0.25, 0.35, sin(along * 6.2831 / 0.17)) : smoothstep(-0.2, 0.4, sin((along + abs(in_ - 0.5) * 0.35) * 6.2831 / 0.11));
		float crumbs = rnd(floor(wp.xz * 14.0));
		a *= mix(0.78, 0.55 + 0.45 * bars, fine) * (0.85 + 0.15 * crumbs) * own.z;
		ALBEDO = vec3(0.075, 0.042, 0.018) * (0.8 + 0.4 * crumbs); ROUGHNESS = 1.0; SPECULAR = 0.05; ALPHA = a * (1.0 - smoothstep(500.0, 900.0, d));
	} else {
		vec2 uv = UV; float shade = 1.0;
		if (kind == 1) {
			// the bowl is sunk by looking along the ray into it
			vec3 ray = normalize(wp - CAMERA_POSITION_WORLD); vec2 way = vec2(dot(ray.xz, axis), dot(ray.xz, vec2(-axis.y, axis.x))) / width;
			float deep = 0.1, h = 0.0; vec2 q = UV; float stp = deep * width / 24.0;
			if (d < 260.0) for (int i = 0; i < 24; i++) {
				float bowl = deep * width * (1.0 - smoothstep(0.02, 0.24, length(q - 0.5)));
				if (h >= bowl) break;
				// the last step only as far as the bottom
				float go = min(stp, bowl - h); h += stp; q += way / max(-ray.y, 0.22) * go;
			}
			uv = q; float r = length(q - 0.5); vec2 slope = r < 0.25 ? normalize(q - 0.5 + 1e-4) * smoothstep(0.0, 0.1, r) * (1.0 - smoothstep(0.17, 0.25, r)) : vec2(0.0);
			shade = 1.0 - 0.45 * (1.0 - smoothstep(0.0, 0.22, r));
			vec3 t = texture(relief, uv).rgb * 2.0 - 1.0; t.xy = t.xy * 1.2 - vec2(slope.x, -slope.y) * 1.1; NORMAL_MAP = normalize(vec3(t.xy, 0.8)) * 0.5 + 0.5; NORMAL_MAP_DEPTH = 1.0;
		}
		vec4 c = texture(picture, uv); ALBEDO = c.rgb * shade * (kind == 1 ? 1.7 : 0.9); ALPHA = c.a * (1.0 - smoothstep(0.46, 0.5, length(UV - 0.5))) * own.z; ROUGHNESS = 0.95; SPECULAR = 0.2;
	}
}
