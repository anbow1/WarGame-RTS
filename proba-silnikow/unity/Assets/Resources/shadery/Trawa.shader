// Grass tufts (photographs of real grass) kept around the camera; each takes its height and colour from the ground.
Shader "Proba/Trawa"
{
    Properties { _Tex ("Kepy", 2D) = "white" {} }
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry+5" }
        Pass
        {
            Name "Forward"
            Tags { "LightMode" = "UniversalForward" }
            Cull Off
            AlphaToMask On
            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex V
            #pragma fragment F
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
            #pragma multi_compile _ _ADDITIONAL_LIGHTS
            #pragma multi_compile _ _CLUSTER_LIGHT_LOOP
            #pragma multi_compile_fragment _ _SHADOWS_SOFT _SHADOWS_SOFT_LOW _SHADOWS_SOFT_MEDIUM _SHADOWS_SOFT_HIGH
            #include "Wspolne.hlsl"
            TEXTURE2D(_Tex); SAMPLER(sampler_Tex); float4 _Tex_TexelSize; // 8 photographed tufts
            TEXTURE2D(_Wys); TEXTURE2D(_Z0); SAMPLER(sampler_Z0); TEXTURE2D(_Z1); TEXTURE2D(_Z2); TEXTURE2D(_Z3);
            float4 _Srodek; float _Zasieg;
            struct We { float4 p : POSITION; float2 uv : TEXCOORD0; uint id : SV_InstanceID; };
            struct Wy { float4 cs : SV_POSITION; float3 wp : TEXCOORD0; float4 k : TEXCOORD1; float3 uv : TEXCOORD2; };
            float H(int2 i) { return LOAD_TEXTURE2D_LOD(_Wys, clamp(i, 0, 1024), 0).r; }
            float Wysokosc(float2 p) { float2 g = (p + 4096.0) / 8.0, f = frac(g); int2 b = (int2)floor(g); return lerp(lerp(H(b), H(b + int2(1, 0)), f.x), lerp(H(b + int2(0, 1)), H(b + int2(1, 1)), f.x), f.y); }
            float4 Los(uint n) { uint4 v = uint4(n, n + 7919u, n + 104729u, n + 15485863u) * 1664525u + 1013904223u; v ^= v >> 16; v *= 2246822519u; v ^= v >> 13; v *= 3266489917u; v ^= v >> 16; return v * (1.0 / 4294967296.0); }
            float3 Kolor(float2 u)
            {
                float2 q = u * 2.0;
                if (q.y > 1.0) return q.x < 1.0 ? SAMPLE_TEXTURE2D_LOD(_Z0, sampler_Z0, q - float2(0, 1), 1).rgb : SAMPLE_TEXTURE2D_LOD(_Z1, sampler_Z0, q - float2(1, 1), 1).rgb;
                return q.x < 1.0 ? SAMPLE_TEXTURE2D_LOD(_Z2, sampler_Z0, q, 1).rgb : SAMPLE_TEXTURE2D_LOD(_Z3, sampler_Z0, q - float2(1, 0), 1).rgb;
            }
            float Los2(float2 p, float2 k, float m) { return frac(sin(dot(p, k)) * m); }
            Wy V(We i)
            {
                float4 los = Los(i.id); float w = _Zasieg * 2.0; float2 r = los.xy * w - _OkoG.xz; r -= floor(r / w) * w;
                float2 c = _OkoG.xz + r - _Zasieg, u = (c - _Srodek.xy) / (2.0 * _Srodek.z) + 0.5; float3 k = Kolor(saturate(u));
                float z = max(smoothstep(0.0, 0.05, k.g - k.r * 0.98), 0.75 * smoothstep(0.17, 0.26, k.g)) * step(0.0, u.x) * step(u.x, 1.0) * step(0.0, u.y) * step(u.y, 1.0);
                // in the forest grass grows in patches and is mossy green, elsewhere it follows the field
                float lm = smoothstep(0.3, 0.7, Las(c)), kepa = step(0.5, Los2(floor(c / 5.3), float2(12.9898, 78.233), 43758.5) * 0.6 + Los2(floor(c / 1.7), float2(39.346, 11.135), 24634.6) * 0.4);
                z = lerp(z < 0.3 ? 0.0 : lerp(0.6, 1.0, z), kepa * 0.75, lm); k = lerp(k, float3(0.075, 0.1, 0.032), lm);
                float y = Wysokosc(c), d = length(float3(c.x, y, c.y) - _OkoG.xyz), s = z * (1.0 - smoothstep(_Zasieg * 0.6, _Zasieg, d)) * (0.5 + los.z * 0.45);
                float nr = floor(frac(los.z * 7.31 + los.x * 3.7) * 10.0); nr = nr > 7.0 ? nr - 8.0 : nr; // the thick tufts are used more often
                float sn, cs; sincos(los.w * 6.283, sn, cs); float3 v = i.p.xyz * s; v.xz = float2(v.x * cs - v.z * sn, v.x * sn + v.z * cs);
                v.x += i.p.y * i.p.y * s * 0.3 * (0.4 + sin(_Time.y * 1.8 + c.x * 0.15 + c.y * 0.11));
                Wy o; o.wp = float3(c.x, y - 0.03, c.y) + v; o.cs = TransformWorldToHClip(o.wp); o.k = float4(k, i.p.y); o.uv = float3((i.uv + float2(fmod(nr, 4.0), 1.0 - floor(nr / 4.0))) / float2(4, 2), d); return o;
            }
            float4 F(Wy i) : SV_Target
            {
                float4 t = SAMPLE_TEXTURE2D(_Tex, sampler_Tex, i.uv.xy); float2 px = fwidth(i.uv.xy) * _Tex_TexelSize.zw;
                float x = t.a * (1.0 + 0.3 * max(0.0, log2(max(max(px.x, px.y), 1e-3)))), a = saturate((x - 0.4) / max(fwidth(x), 1e-4) + 0.5); clip(a - 0.05);
                // the tuft keeps its own light and dark blades, but takes the colour of this field
                float l = dot(t.rgb, float3(0.3, 0.6, 0.1)) / 0.115, g = i.k.a;
                float3 c = lerp(i.k.rgb * lerp(1.0, clamp(l, 0.5, 1.8), 0.8), t.rgb, 0.3 * (1.0 - smoothstep(15.0, 60.0, i.uv.z))) * lerp(0.7, 1.2, smoothstep(0.0, 0.45, g));
                _Matowe = true; return float4(Oswietl(i.wp, i.cs, float3(0, 1, 0), c, 0.1, 0, 0.35, lerp(0.4, 1.0, smoothstep(0.0, 0.35, g)) * Polmrok(Las(i.wp.xz), 0)).rgb, a);
            }
            ENDHLSL
        }
    }
}
