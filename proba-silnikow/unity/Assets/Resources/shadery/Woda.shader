Shader "Proba/Woda"
{
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry+20" }
        Pass
        {
            Name "Forward"
            Tags { "LightMode" = "UniversalForward" }
            HLSLPROGRAM
            #pragma vertex V
            #pragma fragment F
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
            #include "Wspolne.hlsl"
            #include "NieboWspolne.hlsl"
            struct Wy { float4 cs : SV_POSITION; float3 wp : TEXCOORD0; };
            Wy V(float4 p : POSITION) { Wy o; o.wp = TransformObjectToWorld(p.xyz); o.cs = TransformWorldToHClip(o.wp); return o; }
            float4 F(Wy i) : SV_Target
            {
                float2 a = i.wp.xz / 9.0 + _Time.y * 0.05, b = i.wp.xz / 4.0 - _Time.y * 0.07; float e = 0.15;
                float h = Szum(a) + Szum(b); float2 g = float2(Szum(a + float2(e, 0)) + Szum(b + float2(e, 0)), Szum(a + float2(0, e)) + Szum(b + float2(0, e))) - h;
                float d = length(i.wp - _WorldSpaceCameraPos); float3 n = normalize(float3(-g.x * 0.25, 1.0 + d * 0.002, -g.y * 0.25)), v = GetWorldSpaceNormalizeViewDir(i.wp), r = reflect(-v, n); r.y = abs(r.y);
                float f = 0.02 + 0.98 * pow(1.0 - saturate(dot(n, v)), 5.0); Light l = GetMainLight(Cien(i.wp));
                float3 c = lerp(float3(0.035, 0.055, 0.045) * 1.4, KolorNieba(r, l.direction, false), f) + l.color * l.shadowAttenuation * pow(saturate(dot(r, l.direction)), 600.0) * 4.0;
                return float4(Mgla(c, i.wp), 1);
            }
            ENDHLSL
        }
    }
}
