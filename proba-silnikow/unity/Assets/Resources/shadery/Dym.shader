// Smoke, dust and fire: soft billboards; smoke is lit by the sun, fire glows. Craters use it flat on the ground.
Shader "Proba/Dym"
{
    Properties { _Tex ("Tekstura", 2D) = "white" {} [Enum(UnityEngine.Rendering.BlendMode)] _Dst ("Dst", Float) = 10 _Odsun ("Odsuniecie", Float) = 0 _Swieci ("Swieci", Float) = 0 _Miekko ("Miekko", Float) = 0 }
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Transparent" "Queue" = "Transparent" }
        Pass
        {
            Name "Forward"
            Tags { "LightMode" = "UniversalForward" }
            Cull Off ZWrite Off Blend SrcAlpha [_Dst]
            Offset [_Odsun], [_Odsun]
            HLSLPROGRAM
            #pragma target 4.5
            #pragma vertex V
            #pragma fragment F
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
            #include "Wspolne.hlsl"
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/DeclareDepthTexture.hlsl"
            TEXTURE2D(_Tex); SAMPLER(sampler_Tex);
            float _Swieci, _Miekko;
            struct We { float4 p : POSITION; float4 k : COLOR; float2 uv : TEXCOORD0; };
            struct Wy { float4 cs : SV_POSITION; float4 k : COLOR; float2 uv : TEXCOORD0; float3 wp : TEXCOORD1; };
            Wy V(We i) { Wy o; o.wp = TransformObjectToWorld(i.p.xyz); o.cs = TransformWorldToHClip(o.wp); o.k = i.k; o.uv = i.uv; return o; }
            float4 F(Wy i) : SV_Target
            {
                float4 t = SAMPLE_TEXTURE2D(_Tex, sampler_Tex, i.uv); float a = t.a * i.k.a;
                if (_Miekko > 0)
                {
                    float z = LinearEyeDepth(SampleSceneDepth(GetNormalizedScreenSpaceUV(i.cs)), _ZBufferParams);
                    a *= saturate((z - LinearEyeDepth(i.cs.z, _ZBufferParams)) / _Miekko);
                }
                float3 c = t.rgb * i.k.rgb;
                if (_Swieci > 0) return float4(c * _Swieci, a);
                Light l = GetMainLight(Cien(i.wp)); float3 prawo = UNITY_MATRIX_V[0].xyz, gora = UNITY_MATRIX_V[1].xyz;
                float2 s = i.uv * 2.0 - 1.0; float3 n = _Miekko > 0 ? normalize(prawo * s.x + gora * s.y - UNITY_MATRIX_V[2].xyz * -0.6) : float3(0, 1, 0);
                c *= l.color * l.shadowAttenuation * saturate(dot(n, l.direction) * 0.55 + (_Miekko > 0 ? 0.45 : 0.25)) + Otoczenie(n);
                return float4(Mgla(c, i.wp), a);
            }
            ENDHLSL
        }
    }
}
