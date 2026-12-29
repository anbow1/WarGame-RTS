// strips of fields: the same sums as src/rts/render/groundField.ts, so that their borders are sharp
uniform int map_seed;
const vec3 CROPS[7] = { vec3(176, 158, 102), vec3(158, 144, 100), vec3(102, 113, 64), vec3(118, 127, 74), vec3(104, 88, 64), vec3(150, 138, 84), vec3(90, 106, 60) };
float hash(int x, int y, int s) {
	uint h = uint(x) * 374761393u ^ uint(y) * 668265263u ^ uint(s) * 1442695041u;
	h = (h ^ (h >> 13u)) * 1274126177u;
	h ^= h >> 16u;
	return float(h >> 8u) / 16777216.0;
}
// crop, distance to the nearest field border (m), half width of its headland (m), v inside the
// strip (m) and the strip's hash
void field(vec2 p, int seed, out int crop, out float dist, out float halfW, out float vIn, out float stripH) {
	float fx = p.x / 700.0 + sin(p.y / 900.0) * 0.4;
	float fz = p.y / 700.0 + sin(p.x / 800.0) * 0.4;
	int ri = int(floor(fx));
	int rj = int(floor(fz));
	float gx = length(vec2(1.0 / 700.0, 0.4 * cos(p.y / 900.0) / 900.0));
	float gz = length(vec2(1.0 / 700.0, 0.4 * cos(p.x / 800.0) / 800.0));
	float fr = fx - float(ri);
	float fs = fz - float(rj);
	float dReg = min(min(fr, 1.0 - fr) / gx, min(fs, 1.0 - fs) / gz);
	float ang = hash(ri, rj, seed + 1) * 3.14159265358979;
	float ca = cos(ang);
	float sa = sin(ang);
	float u = p.x * ca + p.y * sa;
	float v = -p.x * sa + p.y * ca;
	float width = 25.0 + hash(ri, rj, seed + 2) * 35.0;
	float sf = floor(v / width);
	int strip = int(sf);
	int rk = ri * 31 + rj;
	stripH = hash(strip, rk, seed + 4);
	float len = 150.0 + stripH * 250.0;
	float pf = floor(u / len);
	int piece = int(pf);
	crop = min(int(floor(hash(strip * 7 + piece, ri * 131 + rj, seed + 5) * 7.0)), 6);
	vIn = v - sf * width;
	float uIn = u - pf * len;
	float dv = min(vIn, width - vIn);
	float du = min(uIn, len - uIn);
	dist = dReg;
	halfW = 1.10;
	int kind = 2;
	if (dv < dist) { dist = dv; kind = 0; }
	if (du < dist) { dist = du; kind = 1; }
	if (kind == 0) {
		int L = vIn < width * 0.5 ? strip : strip + 1;
		halfW = (1.50 + 1.50 * hash(L, rk, seed + 81)) * 0.5;
	} else if (kind == 1) {
		int P = uIn < len * 0.5 ? piece : piece + 1;
		halfW = (1.50 + 1.50 * hash(strip * 7 + P, ri * 131 + rj, seed + 82)) * 0.5;
	}
}
// the strip of grass between two fields
const vec3 HEADLAND = vec3(0.125, 0.16, 0.062);
// ripe corn is as bright as sand in the photographs: held down so that the sun does not bleach it
vec3 ripe(vec3 c) { return c * mix(vec3(1.0), vec3(0.70, 0.66, 0.56), smoothstep(0.17, 0.32, c.r)); }
