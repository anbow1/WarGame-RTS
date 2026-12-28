// Ground: colour photographed from the game, photo detail close up.
Shader "Proba/Teren"
{
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry+10" }
        HLSLINCLUDE
        #pragma target 4.5
        #include "Wspolne.hlsl"
        TEXTURE2D(_Calosc); SAMPLER(sampler_Calosc);
        TEXTURE2D(_Z0); SAMPLER(sampler_Z0); TEXTURE2D(_Z1); TEXTURE2D(_Z2); TEXTURE2D(_Z3);
        TEXTURE2D(_TrawaK); SAMPLER(sampler_TrawaK); TEXTURE2D(_TrawaN); TEXTURE2D(_GlebaK); TEXTURE2D(_GlebaN);
        TEXTURE2D(_MechK); TEXTURE2D(_MechN); TEXTURE2D(_IglyK); TEXTURE2D(_IglyN);
        float4 _Srodek; // x, z, half of the square
        struct We { float4 p : POSITION; float3 n : NORMAL; };
        struct Wy { float4 cs : SV_POSITION; float3 wp : TEXCOORD0; float3 n : TEXCOORD1; };
        ENDHLSL
        Pass
        {
            Name "Forward"
            Tags { "LightMode" = "UniversalForward" }
            HLSLPROGRAM
            #pragma vertex V
            #pragma fragment F
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
            #pragma multi_compile _ _ADDITIONAL_LIGHTS
            #pragma multi_compile _ _CLUSTER_LIGHT_LOOP
            #pragma multi_compile_fragment _ _SHADOWS_SOFT _SHADOWS_SOFT_LOW _SHADOWS_SOFT_MEDIUM _SHADOWS_SOFT_HIGH
            #pragma multi_compile_fragment _ _SCREEN_SPACE_OCCLUSION
            Wy V(We i) { Wy o; o.wp = TransformObjectToWorld(i.p.xyz); o.n = i.n; o.cs = TransformWorldToHClip(o.wp); return o; }
            float3 Kwadrat(float2 u)
            {
                float2 q = u * 2.0, dx = ddx(q), dy = ddy(q); // the first row of pictures lies at the top
                if (q.y > 1.0) return q.x < 1.0 ? SAMPLE_TEXTURE2D_GRAD(_Z0, sampler_Z0, q - float2(0, 1), dx, dy).rgb : SAMPLE_TEXTURE2D_GRAD(_Z1, sampler_Z0, q - float2(1, 1), dx, dy).rgb;
                return q.x < 1.0 ? SAMPLE_TEXTURE2D_GRAD(_Z2, sampler_Z0, q, dx, dy).rgb : SAMPLE_TEXTURE2D_GRAD(_Z3, sampler_Z0, q - float2(1, 0), dx, dy).rgb;
            }
            float4 F(Wy i) : SV_Target
            {
                float2 u = (i.wp.xz - _Srodek.xy) / (2.0 * _Srodek.z) + 0.5, e = min(u, 1.0 - u);
                float3 c = lerp(SAMPLE_TEXTURE2D(_Calosc, sampler_Calosc, i.wp.xz / 8192.0 + 0.5).rgb, Kwadrat(saturate(u)), smoothstep(0.0, 0.03, min(e.x, e.y)));
                float d = length(i.wp - _WorldSpaceCameraPos), zielen = smoothstep(-0.02, 0.05, c.g - c.r * 0.95);
                float2 t = i.wp.xz / 3.1;
                float3 fk = lerp(SAMPLE_TEXTURE2D(_GlebaK, sampler_TrawaK, t * 0.8).rgb, SAMPLE_TEXTURE2D(_TrawaK, sampler_TrawaK, t).rgb, zielen);
                float l = dot(fk, float3(0.3, 0.6, 0.1));
                c *= lerp(1.0, clamp(0.35 + l / lerp(0.13, 0.11, zielen) * 0.65, 0.4, 1.9), (1.0 - smoothstep(40.0, 260.0, d)) * 0.75);
                // seen from far away: the same photographs at two larger scales, so that the fields do not turn into flat colour
                float dal = smoothstep(60.0, 260.0, d); float2 da = i.wp.xz / 23.0, db = i.wp.zx / 71.0;
                float3 ds = lerp(SAMPLE_TEXTURE2D(_GlebaK, sampler_TrawaK, da).rgb + SAMPLE_TEXTURE2D(_GlebaK, sampler_TrawaK, db).rgb, SAMPLE_TEXTURE2D(_TrawaK, sampler_TrawaK, da).rgb + SAMPLE_TEXTURE2D(_TrawaK, sampler_TrawaK, db).rgb, zielen);
                c *= lerp(1.0, clamp(0.25 + dot(ds, float3(0.15, 0.3, 0.05)) / lerp(0.13, 0.11, zielen) * 0.75, 0.55, 1.6), dal * 0.8);
                float2 dn = lerp(SAMPLE_TEXTURE2D(_GlebaN, sampler_TrawaK, t * 0.8).rg, SAMPLE_TEXTURE2D(_TrawaN, sampler_TrawaK, t).rg, zielen) * 2.0 - 1.0;
                // forest floor: moss with twigs and patches of dry needles, with a ragged edge
                float lm = Las(i.wp.xz); float2 a = i.wp.xz / 3.7, ax = ddx(a), ay = ddy(a);
                if (lm > 0.01)
                {
                    float pl = smoothstep(0.42, 0.7, SAMPLE_TEXTURE2D_GRAD(_MechK, sampler_TrawaK, i.wp.xz / 47.0, ax * 0.08, ay * 0.08).r * 1.5 + SAMPLE_TEXTURE2D_GRAD(_MechK, sampler_TrawaK, i.wp.zx / 13.0, ax * 0.28, ay * 0.28).r * 0.9) * 0.75;
                    float3 lk = lerp(SAMPLE_TEXTURE2D_GRAD(_MechK, sampler_TrawaK, a, ax, ay).rgb * float3(0.55, 0.68, 0.45), SAMPLE_TEXTURE2D_GRAD(_IglyK, sampler_TrawaK, a * 1.3, ax * 1.3, ay * 1.3).rgb * float3(0.42, 0.4, 0.36), pl);
                    lk *= lerp(float3(1, 1, 1), float3(0.62, 0.92, 0.55), smoothstep(150.0, 450.0, d)); // from above the undergrowth looks green
                    float br = smoothstep(0.25, 0.6, lm + (l - 0.12) * 1.5); c = lerp(c, lk, br);
                    dn = lerp(dn, lerp(SAMPLE_TEXTURE2D_GRAD(_MechN, sampler_TrawaK, a, ax, ay).rg, SAMPLE_TEXTURE2D_GRAD(_IglyN, sampler_TrawaK, a * 1.3, ax * 1.3, ay * 1.3).rg, pl) * 2.0 - 1.0, br);
                }
                float3 n = normalize(normalize(i.n) + float3(dn.x, 0, dn.y) * 0.9 * (1.0 - smoothstep(60.0, 420.0, d)));
                _Matowe = true; return Oswietl(i.wp, i.cs, n, c, 0.08, 0, 0, Polmrok(lm, 0));
            }
            ENDHLSL
        }
        Pass
        {
            Name "ShadowCaster"
            Tags { "LightMode" = "ShadowCaster" }
            ZWrite On ColorMask 0 Cull Off
            HLSLPROGRAM
            #pragma vertex V
            #pragma fragment F
            Wy V(We i) { Wy o; o.wp = TransformObjectToWorld(i.p.xyz); o.n = i.n; o.cs = PozycjaCienia(o.wp, o.n); return o; }
            float4 F(Wy i) : SV_Target { return 0; }
            ENDHLSL
        }
        Pass
        {
            Name "DepthOnly"
            Tags { "LightMode" = "DepthOnly" }
            ZWrite On ColorMask R
            HLSLPROGRAM
            #pragma vertex V
            #pragma fragment F
            Wy V(We i) { Wy o; o.wp = TransformObjectToWorld(i.p.xyz); o.n = i.n; o.cs = TransformWorldToHClip(o.wp); return o; }
            float4 F(Wy i) : SV_Target { return i.cs.z; }
            ENDHLSL
        }
    }
}
