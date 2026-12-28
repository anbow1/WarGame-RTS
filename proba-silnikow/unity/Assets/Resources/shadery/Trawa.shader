// Grass tufts kept around the camera; each takes its height and colour from the ground.
Shader "Proba/Trawa"
{
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry+5" }
        Pass
        {
            Name "Forward"
            Tags { "LightMode" = "UniversalForward" }
            Cull Off
            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex V
            #pragma fragment F
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
            #pragma multi_compile _ _ADDITIONAL_LIGHTS
            #pragma multi_compile _ _CLUSTER_LIGHT_LOOP
            #pragma multi_compile_fragment _ _SHADOWS_SOFT _SHADOWS_SOFT_LOW _SHADOWS_SOFT_MEDIUM _SHADOWS_SOFT_HIGH
            #include "Wspolne.hlsl"
            TEXTURE2D(_Wys); TEXTURE2D(_Z0); SAMPLER(sampler_Z0); TEXTURE2D(_Z1); TEXTURE2D(_Z2); TEXTURE2D(_Z3);
            float4 _Srodek, _Oko; float _Zasieg;
            struct We { float4 p : POSITION; uint id : SV_InstanceID; };
            struct Wy { float4 cs : SV_POSITION; float3 wp : TEXCOORD0; float4 k : TEXCOORD1; };
            float H(int2 i) { return LOAD_TEXTURE2D_LOD(_Wys, clamp(i, 0, 1024), 0).r; }
            float Wysokosc(float2 p) { float2 g = (p + 4096.0) / 8.0, f = frac(g); int2 b = (int2)floor(g); return lerp(lerp(H(b), H(b + int2(1, 0)), f.x), lerp(H(b + int2(0, 1)), H(b + int2(1, 1)), f.x), f.y); }
            float4 Los(uint n) { uint4 v = uint4(n, n + 7919u, n + 104729u, n + 15485863u) * 1664525u + 1013904223u; v ^= v >> 16; v *= 2246822519u; v ^= v >> 13; v *= 3266489917u; v ^= v >> 16; return v * (1.0 / 4294967296.0); }
            float3 Kolor(float2 u)
            {
                float2 q = u * 2.0;
                if (q.y > 1.0) return q.x < 1.0 ? SAMPLE_TEXTURE2D_LOD(_Z0, sampler_Z0, q - float2(0, 1), 1).rgb : SAMPLE_TEXTURE2D_LOD(_Z1, sampler_Z0, q - float2(1, 1), 1).rgb;
                return q.x < 1.0 ? SAMPLE_TEXTURE2D_LOD(_Z2, sampler_Z0, q, 1).rgb : SAMPLE_TEXTURE2D_LOD(_Z3, sampler_Z0, q - float2(1, 0), 1).rgb;
            }
            Wy V(We i)
            {
                float4 los = Los(i.id); float w = _Zasieg * 2.0; float2 r = los.xy * w - _Oko.xz; r -= floor(r / w) * w;
                float2 c = _Oko.xz + r - _Zasieg, u = (c - _Srodek.xy) / (2.0 * _Srodek.z) + 0.5; float3 k = Kolor(saturate(u));
                float z = max(smoothstep(0.0, 0.05, k.g - k.r * 0.98), 0.75 * smoothstep(0.17, 0.26, k.g)) * step(0.0, u.x) * step(u.x, 1.0) * step(0.0, u.y) * step(u.y, 1.0);
                float y = Wysokosc(c), d = length(float3(c.x, y, c.y) - _Oko.xyz), s = z * (1.0 - smoothstep(_Zasieg * 0.6, _Zasieg, d)) * (0.55 + los.z * 0.8);
                float sn, cs; sincos(los.w * 6.283, sn, cs); float3 v = i.p.xyz * s; v.xz = float2(v.x * cs - v.z * sn, v.x * sn + v.z * cs);
                v.x += i.p.y * i.p.y * s * 0.5 * (0.4 + sin(_Time.y * 1.8 + c.x * 0.15 + c.y * 0.11));
                Wy o; o.wp = float3(c.x, y - 0.02, c.y) + v; o.cs = TransformWorldToHClip(o.wp); o.k = float4(k, i.p.y); return o;
            }
            float4 F(Wy i) : SV_Target { return Oswietl(i.wp, i.cs, float3(0, 1, 0), i.k.rgb * lerp(0.55, 1.35, i.k.a * 2.2), 0.1, 0, 0.25); }
            ENDHLSL
        }
    }
}
