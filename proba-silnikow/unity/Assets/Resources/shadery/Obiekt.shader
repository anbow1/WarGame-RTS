// Houses, fences, vehicles, soldiers, trees and bushes. INSTANCJE takes places from the shared buffer.
Shader "Proba/Obiekt"
{
    Properties { _Tex ("Tekstura", 2D) = "white" {} _A2C ("Krawedzie", Float) = 0
        // listed here, because a copied material keeps only listed values
        _Kolor ("Kolor", Vector) = (1,1,1,1) _Gladkosc ("Gladkosc", Float) = 0.1 _Metal ("Metal", Float) = 0 _Wiatr ("Wiatr", Float) = 0 _Przeswit ("Przeswit", Float) = 0 _Prog ("Prog", Float) = 0.42 }
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry" }
        HLSLINCLUDE
        #pragma target 4.5
        #pragma multi_compile_local _ INSTANCJE
        #pragma multi_compile_local _ WYCIETE
        #include "Wspolne.hlsl"
        TEXTURE2D(_Tex); SAMPLER(sampler_Tex);
        CBUFFER_START(UnityPerMaterial)
        float4 _Tex_TexelSize;
        float4 _Kolor;
        float _Gladkosc, _Metal, _Wiatr, _Przeswit, _Prog;
        CBUFFER_END
        struct We { float4 p : POSITION; float3 n : NORMAL; float2 uv : TEXCOORD0; float3 k : TEXCOORD1; uint id : SV_InstanceID; };
        struct Wy { float4 cs : SV_POSITION; float2 uv : TEXCOORD0; float3 wp : TEXCOORD1; float3 n : TEXCOORD2; float3 k : TEXCOORD3; };
        void Miejsce(We i, out float3 wp, out float3 n, out float3 k)
        {
            #ifdef INSTANCJE
            Egz e = _Egz[_Start + i.id];
            float4 p = float4(i.p.xyz, 1);
            wp = float3(dot(e.r0, p), dot(e.r1, p), dot(e.r2, p));
            n = normalize(float3(dot(e.r0.xyz, i.n), dot(e.r1.xyz, i.n), dot(e.r2.xyz, i.n)));
            k = e.kol.rgb * i.k.rgb;
            if (_Wiatr > 0)
            {
                float f = e.r0.w * 0.071 + e.r2.w * 0.053, b = pow(max(i.p.y, 0.0) / 10.0, 1.6) * _Wiatr;
                wp.x += b * (0.8 + sin(_Time.y * 1.3 + f) * 0.7 + sin(_Time.y * 2.9 + f * 1.7) * 0.3);
                wp.z += b * 0.4 * sin(_Time.y * 1.7 + f * 1.3 + i.p.x);
            }
            #else
            wp = TransformObjectToWorld(i.p.xyz); n = TransformObjectToWorldNormal(i.n); k = i.k.rgb;
            #endif
        }
        float4 Tekst(float2 uv)
        {
            float4 t = SAMPLE_TEXTURE2D(_Tex, sampler_Tex, uv);
            #ifdef WYCIETE
            float2 px = fwidth(uv) * _Tex_TexelSize.zw;
            t.a *= 1.0 + 0.28 * max(0.0, log2(max(max(px.x, px.y), 1e-3)));
            #endif
            return t;
        }
        ENDHLSL

        Pass
        {
            Name "Forward"
            Tags { "LightMode" = "UniversalForward" }
            Cull Off
            AlphaToMask [_A2C]
            HLSLPROGRAM
            #pragma vertex V
            #pragma fragment F
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
            #pragma multi_compile _ _ADDITIONAL_LIGHTS
            #pragma multi_compile _ _CLUSTER_LIGHT_LOOP
            #pragma multi_compile_fragment _ _SHADOWS_SOFT _SHADOWS_SOFT_LOW _SHADOWS_SOFT_MEDIUM _SHADOWS_SOFT_HIGH
            #pragma multi_compile_fragment _ _SCREEN_SPACE_OCCLUSION
            Wy V(We i) { Wy o; Miejsce(i, o.wp, o.n, o.k); o.cs = TransformWorldToHClip(o.wp); o.uv = i.uv; return o; }
            float4 F(Wy i, bool przod : SV_IsFrontFace) : SV_Target
            {
                float4 t = Tekst(i.uv); float a = 1;
                #ifdef WYCIETE
                a = saturate((t.a - _Prog) / max(fwidth(t.a), 1e-4) + 0.5); clip(a - 0.05);
                #endif
                float3 n = normalize(i.n); n = przod ? n : -n;
                return float4(Oswietl(i.wp, i.cs, n, t.rgb * _Kolor.rgb * i.k, _Gladkosc, _Metal, _Przeswit).rgb, a);
            }
            ENDHLSL
        }
        Pass
        {
            Name "ShadowCaster"
            Tags { "LightMode" = "ShadowCaster" }
            Cull Off ZWrite On ColorMask 0
            HLSLPROGRAM
            #pragma vertex V
            #pragma fragment F
            Wy V(We i) { Wy o; Miejsce(i, o.wp, o.n, o.k); o.cs = PozycjaCienia(o.wp, o.n); o.uv = i.uv; return o; }
            float4 F(Wy i) : SV_Target
            {
                #ifdef WYCIETE
                clip(Tekst(i.uv).a - _Prog);
                #endif
                return 0;
            }
            ENDHLSL
        }
        Pass
        {
            Name "DepthOnly"
            Tags { "LightMode" = "DepthOnly" }
            Cull Off ZWrite On ColorMask R
            HLSLPROGRAM
            #pragma vertex V
            #pragma fragment F
            Wy V(We i) { Wy o; Miejsce(i, o.wp, o.n, o.k); o.cs = TransformWorldToHClip(o.wp); o.uv = i.uv; return o; }
            float4 F(Wy i) : SV_Target
            {
                #ifdef WYCIETE
                clip(Tekst(i.uv).a - _Prog);
                #endif
                return i.cs.z;
            }
            ENDHLSL
        }
    }
}
