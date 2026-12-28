Shader "Proba/Niebo"
{
    SubShader
    {
        Tags { "Queue" = "Background" "RenderType" = "Background" "PreviewType" = "Skybox" }
        Cull Off ZWrite Off
        Pass
        {
            HLSLPROGRAM
            #pragma vertex V
            #pragma fragment F
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            #include "NieboWspolne.hlsl"
            struct Wy { float4 cs : SV_POSITION; float3 v : TEXCOORD0; };
            Wy V(float4 p : POSITION) { Wy o; o.cs = TransformObjectToHClip(p.xyz); o.v = p.xyz; return o; }
            float4 F(Wy i) : SV_Target { return float4(KolorNieba(normalize(i.v), _MainLightPosition.xyz, true), 1); }
            ENDHLSL
        }
    }
}
