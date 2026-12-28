// Clear summer sky with soft clouds, also what the water mirrors.
float Los1(float2 p) { return frac(sin(dot(p, float2(127.1, 311.7))) * 43758.5453); }
float Szum(float2 p) { float2 i = floor(p), f = frac(p); f = f * f * (3.0 - 2.0 * f); return lerp(lerp(Los1(i), Los1(i + float2(1, 0)), f.x), lerp(Los1(i + float2(0, 1)), Los1(i + float2(1, 1)), f.x), f.y); }
float Fbm(float2 p) { float s = 0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * Szum(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
float3 KolorNieba(float3 v, float3 L, bool tarcza)
{
    float y = max(v.y, 0.0), s = max(dot(v, L), 0.0);
    float3 c = lerp(float3(0.60, 0.70, 0.80), float3(0.13, 0.27, 0.56), pow(y, 0.5));
    c += float3(1.0, 0.75, 0.45) * (pow(s, 8.0) * 0.12 + pow(s, 256.0) * 0.6);
    if (v.y > 0.02)
    {
        float2 p = v.xz / (v.y + 0.12) * 1.4 + _Time.y * 0.003;
        float d = smoothstep(0.50, 0.78, Fbm(p)), g = smoothstep(0.45, 0.9, Fbm(p + L.xz * 0.18));
        c = lerp(c, lerp(float3(1.0, 0.97, 0.92), float3(0.50, 0.55, 0.63), g) * 1.05, d * smoothstep(0.02, 0.18, v.y) * 0.9);
    }
    if (tarcza) c += float3(20, 17, 12) * smoothstep(0.99994, 0.99998, s);
    return c;
}
