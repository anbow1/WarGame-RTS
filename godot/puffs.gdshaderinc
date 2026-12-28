// Smoke, dust, fire, sparks, clods and tracers. Each is one square that is written once, when it is born;
// where it is now follows from its age, so thousands of them cost the processor nothing.
// MODEL_MATRIX holds: start speed | birth, life, pull upwards | size, growth, stretch (s) | start place.
// COLOR: colour and thickness. INSTANCE_CUSTOM: chance number, share of the wind, how far it pales, kind.
// Kinds: 0 puff, 1 clod or splinter, 2 streak flying straight, 3 spark: a streak that falls.
#include "res://ground_height.gdshaderinc"
uniform float clock;
uniform sampler2D noise : filter_linear_mipmap, repeat_enable;
uniform sampler2D depth_picture : hint_depth_texture, filter_nearest, repeat_disable;
uniform vec3 to_sun = vec3(-0.58, 0.69, 0.42);
uniform vec3 sun_light = vec3(1.0);
uniform vec3 sky_light = vec3(0.4);
const float DRAG = 1.6;
const vec2 WIND = vec2(3.2, 1.4);
varying flat vec4 tone;
varying flat vec4 own; // chance number, age 0..1, kind, size
varying vec3 at;

void vertex() {
	vec3 v0 = MODEL_MATRIX[0].xyz, times = MODEL_MATRIX[1].xyz, form = MODEL_MATRIX[2].xyz, p = MODEL_MATRIX[3].xyz;
	float age = clock - times.x, t = age / max(times.y, 1e-3), kind = INSTANCE_CUSTOM.w;
	if (age < 0.0 || t >= 1.0) { POSITION = vec4(2.0, 2.0, 2.0, 1.0); }
	else {
		vec3 v = v0; float size = form.x + form.y * age;
		if (kind == 2.0) p += v0 * age;
		else {
			float k = (1.0 - exp(-DRAG * age)) / DRAG; float end = times.z / DRAG;
			v = vec3(v0.x, v0.y - end, v0.z) * exp(-DRAG * age) + vec3(0.0, end, 0.0);
			p += vec3(v0.x, v0.y - end, v0.z) * k + vec3(0.0, end * age, 0.0);
		}
		if (INSTANCE_CUSTOM.y > 0.0) {
			// the wind picks up with height; each puff also wanders a little on its own
			float share = clamp((p.y - ground_y(p.xz)) * 0.6 / 30.0, 0.12, 1.0) * INSTANCE_CUSTOM.y;
			float ph = INSTANCE_CUSTOM.x * 40.0 + age * (0.5 + INSTANCE_CUSTOM.x * 0.5);
			p.xz += (WIND * age + vec2(sin(ph), cos(ph * 1.27)) * 1.6) * share;
		}
		tone = COLOR; tone.rgb = mix(tone.rgb, vec3(0.46, 0.45, 0.44), INSTANCE_CUSTOM.z * min(1.0, t * 1.3));
		tone.a *= (1.0 - t) * min(1.0, t * 12.0 + (kind > 0.0 ? 1.0 : 0.0));
		own = vec4(INSTANCE_CUSTOM.x, t, kind, size);
		vec2 c = VERTEX.xy; UV = c;
		if (kind < 2.0) {
			// a cloud on the ground stands on it instead of being cut by it
			float up = max(0.0, VIEW_MATRIX[1][1]);
			if (kind == 0.0) { float low = ground_y(p.xz); if (p.y > low - 3.0 && p.y < low + size) p.y = max(p.y, low + size * (0.36 * up + 0.08)); }
			vec3 q = (VIEW_MATRIX * vec4(p, 1.0)).xyz; float far = -q.z;
			if (kind == 0.0) {
				// no single puff may veil the whole screen
				float big = smoothstep(6.0, 10.0, size);
				tone.a = min(tone.a, 1.0 - 0.6 * smoothstep(8.0, 24.0, size)) * smoothstep((0.3 + 0.55 * big) * size, (1.2 + 1.6 * big) * size, far) * smoothstep(1.8, 2.4, far) * (1.0 - smoothstep(0.75, 1.4, size / max(far, 0.001)));
			}
			q.xy += c * size * 0.5; VERTEX = q;
		} else {
			// a streak: from where it is back along its way, never thinner than a point of the screen
			vec3 a = (VIEW_MATRIX * vec4(p, 1.0)).xyz, b = (VIEW_MATRIX * vec4(p - v * min(form.z, age + 0.004), 1.0)).xyz;
			vec3 q = mix(b, a, c.y * 0.5 + 0.5); vec3 along = normalize(a - b + vec3(0.0, 1e-4, 0.0)); vec3 side = normalize(cross(along, normalize(q)));
			float thin = -q.z / VIEWPORT_SIZE.y / PROJECTION_MATRIX[1][1] * -2.0;
			float wide = max(size, abs(thin) * 1.3); tone.a *= clamp(size / wide, 0.35, 1.0);
			VERTEX = q + side * c.x * wide * 0.5;
		}
		at = VERTEX;
		POSITION = PROJECTION_MATRIX * vec4(VERTEX, 1.0);
	}
}

// metres of free air behind this point, up to what is drawn there
float room(vec2 screen, mat4 inv) {
	float z = texture(depth_picture, screen).r; vec4 q = inv * vec4(screen * 2.0 - 1.0, z, 1.0);
	return at.z - q.z / q.w;
}
// A cloud is as deep as it is wide, so what stands in it fades slowly; a hard edge would let every blade of
// grass show through.
float veil(vec2 screen, mat4 inv) { float s = 0.3 * own.w + 0.3; return smoothstep(-s, s, room(screen, inv)); }
