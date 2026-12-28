// Shared by all shaders of the trial: instances from one buffer, light, ambient, haze.
#ifndef PROBA_WSPOLNE
#define PROBA_WSPOLNE
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
#include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"

struct Egz { float4 r0, r1, r2, kol; };
StructuredBuffer<Egz> _Egz;
int _Start;
float3 _LightDirection;
float4 _OkoG; // the camera of the game (also while shadows are drawn), w = how far the detail reaches
TEXTURE2D(_LasMaska); SAMPLER(sampler_LasMaska); float4 _LasSrodek; // where the forest is: 2048 m around the village
float Las(float2 p) { return SAMPLE_TEXTURE2D_LOD(_LasMaska, sampler_LasMaska, (p - _LasSrodek.xy) / 2048.0 + 0.5, 0).r; }
// Under the crowns little sky is seen; higher up there is more of it.
float Polmrok(float las, float wys) { return 1.0 - 0.4 * smoothstep(0.2, 0.9, las) * saturate(1.0 - wys / 12.0); }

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

// Leaves: light from the sky has passed other leaves (green, not blue), and a crown shades itself softly.
static float3 _Odcien = 1;
static float _Ukrycie = 0;
static bool _Matowe = false; // leaves, grass and soil do not mirror the sky at low angles

float4 Oswietl(float3 wp, float4 cs, float3 n, float3 albedo, float gladkosc, float metal, float przeswit, float ao)
{
    InputData i = (InputData)0;
    i.positionWS = wp; i.positionCS = cs; i.normalWS = n; i.viewDirectionWS = _Matowe ? n : GetWorldSpaceNormalizeViewDir(wp); i.shadowCoord = Cien(wp + _MainLightPosition.xyz * _Ukrycie);
    i.bakedGI = Otoczenie(n) * _Odcien; i.normalizedScreenSpaceUV = GetNormalizedScreenSpaceUV(cs); i.shadowMask = half4(1, 1, 1, 1);
    SurfaceData s = (SurfaceData)0;
    s.albedo = albedo; s.metallic = metal; s.smoothness = gladkosc; s.occlusion = ao; s.alpha = 1;
    float4 c = UniversalFragmentPBR(i, s);
    if (przeswit > 0)
    {
        Light l = GetMainLight(i.shadowCoord);
        c.rgb += albedo * przeswit * l.color * l.shadowAttenuation * saturate(dot(-n, l.direction) * 0.6 + 0.4);
    }
    return float4(Mgla(c.rgb, wp), 1);
}

float4 Oswietl(float3 wp, float4 cs, float3 n, float3 albedo, float gladkosc, float metal, float przeswit) { return Oswietl(wp, cs, n, albedo, gladkosc, metal, przeswit, 1); }

float4 PozycjaCienia(float3 wp, float3 n)
{
    return ApplyShadowClamping(TransformWorldToHClip(ApplyShadowBias(wp, n, _LightDirection)));
}
#endif
