// Shared by all shaders of the trial: instances from one buffer, light, ambient, haze.
#ifndef PROBA_WSPOLNE
#define PROBA_WSPOLNE
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"

struct Egz { float4 r0, r1, r2, kol; };
StructuredBuffer<Egz> _Egz;
int _Start;
float3 _LightDirection;

float3 Otoczenie(float3 n)
{
    float3 niebo = float3(0.44, 0.56, 0.74), horyzont = float3(0.50, 0.53, 0.53), ziemia = float3(0.25, 0.225, 0.15);
    return n.y > 0 ? lerp(horyzont, niebo, n.y) : lerp(horyzont, ziemia, -n.y);
}

float3 Mgla(float3 c, float3 wp)
{
    float3 v = wp - _WorldSpaceCameraPos; float d = length(v); v /= max(d, 1e-3);
    float ile = 1.0 - exp(-max(0.0, d - 60.0) * 0.00017);
    float3 L = _MainLightPosition.xyz; float s = pow(saturate(dot(v, L)), 6.0);
    return lerp(c, float3(0.60, 0.69, 0.79) + float3(0.42, 0.30, 0.14) * s, ile);
}

// Cascades by hand, so that every shader takes the shadow the same way.
float4 Cien(float3 wp) { return TransformWorldToShadowCoord(wp); }

float4 Oswietl(float3 wp, float4 cs, float3 n, float3 albedo, float gladkosc, float metal, float przeswit)
{
    InputData i = (InputData)0;
    i.positionWS = wp; i.positionCS = cs; i.normalWS = n; i.viewDirectionWS = GetWorldSpaceNormalizeViewDir(wp); i.shadowCoord = Cien(wp);
    i.bakedGI = Otoczenie(n); i.normalizedScreenSpaceUV = GetNormalizedScreenSpaceUV(cs); i.shadowMask = half4(1, 1, 1, 1);
    SurfaceData s = (SurfaceData)0;
    s.albedo = albedo; s.metallic = metal; s.smoothness = gladkosc; s.occlusion = 1; s.alpha = 1;
    float4 c = UniversalFragmentPBR(i, s);
    if (przeswit > 0)
    {
        Light l = GetMainLight(i.shadowCoord);
        c.rgb += albedo * przeswit * l.color * l.shadowAttenuation * saturate(dot(-n, l.direction) * 0.6 + 0.4);
    }
    return float4(Mgla(c.rgb, wp), 1);
}

float4 PozycjaCienia(float3 wp, float3 n)
{
    return ApplyShadowClamping(TransformWorldToHClip(ApplyShadowBias(wp, n, _LightDirection)));
}
#endif
