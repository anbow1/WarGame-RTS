// The forest: cards of leaves, bark (PIEN), ferns and seedlings (RUNO), distant pictures turned to the camera (DAL).
// Every plant picks its own detail level by its distance from the camera, as in godot/las*.gdshader.
Shader "Proba/Las"
{
    Properties { _TexK ("Kolor", 2D) = "white" {} _TexN ("Normalne", 2D) = "bump" {} _Strony ("Strony", Float) = 0 _A2C ("Krawedzie", Float) = 1
        _Od ("Od", Float) = 0 _Do ("Do", Float) = 1000000000 _Wiatr ("Wiatr", Float) = 0 _Przeswit ("Przeswit", Float) = 0 _R ("Promien", Float) = 1 _H ("Wysokosci zdjec", Vector) = (1,1,0,0) _Wys ("Wysokosc", Float) = 1 }
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry+1" }
        HLSLINCLUDE
        #pragma target 4.5
        #pragma multi_compile_local _ PIEN RUNO DAL
        #include "Wspolne.hlsl"
        TEXTURE2D(_TexK); SAMPLER(sampler_TexK); TEXTURE2D(_TexN); SAMPLER(sampler_TexN);
        CBUFFER_START(UnityPerMaterial)
        float4 _TexK_TexelSize;
        float4 _H;
        float _Od, _Do, _Wiatr, _Przeswit, _R, _Wys;
        CBUFFER_END
        struct We { float4 p : POSITION; float3 n : NORMAL; float2 uv : TEXCOORD0; float2 ao : TEXCOORD1; uint id : SV_InstanceID; };
        struct Wy { float4 cs : SV_POSITION; float2 uv : TEXCOORD0; float3 wp : TEXCOORD1; float3 n : TEXCOORD2; float3 k : TEXCOORD3; float2 ao : TEXCOORD4; nointerpolation uint nr : TEXCOORD5; };

        float3 Kolumna(Egz e, int i) { return float3(e.r0[i], e.r1[i], e.r2[i]); }

        Wy Miejsce(We i)
        {
            Wy o; uint nr = _Start + i.id; Egz e = _Egz[nr]; float3 m = float3(e.r0.w, e.r1.w, e.r2.w), v = i.p.xyz, n = i.n; o.uv = i.uv; o.nr = nr; o.k = e.kol.rgb; o.ao = float2(i.ao.x, i.p.y * length(Kolumna(e, 1)));
            float d = distance(m, _OkoG.xyz) / _OkoG.w * (1.0 + 0.12 * (frac(m.x * 0.713 + m.z * 0.391) - 0.5)), f = m.x * 0.071 + m.z * 0.053;
            #ifdef DAL
            float2 sk = float2(length(Kolumna(e, 0)), length(Kolumna(e, 1)));
            float3 s = m + float3(0, _Wys * 0.5 * sk.y, 0), ez = normalize(_OkoG.xyz - s), ex = normalize(cross(ez, float3(0, 1, 0))), ey = cross(ex, ez);
            float2 l = float2(dot(Kolumna(e, 0), ez), -dot(Kolumna(e, 2), ez));
            float a = round(atan2(l.x, l.y) / 0.785398), g = step(0.42, ez.y); a -= 8.0 * floor(a / 8.0);
            o.wp = s + ex * v.x * _R * sk.x + ey * v.y * lerp(_H.x, _H.y, g) * lerp(sk.y, sk.x, g * 0.5);
            // pictures stand in two rows of eight, the lower camera in the upper row
            o.uv = (float2(a, 1.0 - g) + clamp(v.xy * 0.5 + 0.5, 0.004, 0.996)) / float2(8, 2); o.n = float3(0, 1, 0); o.ao = float2(1, _Wys);
            #else
            #ifdef RUNO
            float b = v.y * v.y * 0.08 * _Wiatr; v.x += b * sin(_Time.y * 2.1 + m.x * 0.3 + v.z * 2.0); v.z += b * sin(_Time.y * 1.7 + m.z * 0.3 + v.x * 2.0); n = normalize(n * 0.5 + float3(0, 0.8, 0));
            #else
            float b = pow(max(v.y, 0.0) / 10.0, 1.6) * _Wiatr; float3 q = v;
            v.x += b * (0.8 + sin(_Time.y * 1.3 + f) * 0.7); v.z += b * 0.4 * sin(_Time.y * 1.7 + f * 1.3);
            #ifndef PIEN
            v.x += 0.03 * _Wiatr * sin(_Time.y * 3.7 + q.y * 1.9 + q.z * 2.3 + f); v.z += 0.03 * _Wiatr * sin(_Time.y * 3.1 + q.x * 2.1 + f);
            #endif
            #endif
            float4 p = float4(v, 1); o.wp = float3(dot(e.r0, p), dot(e.r1, p), dot(e.r2, p)); o.n = normalize(float3(dot(e.r0.xyz, n), dot(e.r1.xyz, n), dot(e.r2.xyz, n)));
            #endif
            if (d < _Od || d >= _Do) o.wp = m;
            o.cs = TransformWorldToHClip(o.wp); return o;
        }

        // How much of the picture stays: thin things keep their body far away.
        float Krycie(Wy i, float a, float3 v, bool cien)
        {
            float2 px = fwidth(i.uv) * _TexK_TexelSize.zw; float sila = 0.2;
            #ifdef RUNO
            sila = 0.25;
            #endif
            a *= 1.0 + sila * max(0.0, log2(max(max(px.x, px.y), 1e-3)));
            #if !defined(RUNO) && !defined(DAL)
            if (!cien)
            {
                float3 w = _WorldSpaceCameraPos - i.wp; float d = length(w), szum = frac(52.98 * frac(dot(floor(i.cs.xy), float2(0.0671, 0.00584))));
                a *= smoothstep(0.0, 1.0, (d - 3.0) / 4.0 - 0.6 * szum + 0.6); // leaves right in front of the camera would cover the battle
                a *= smoothstep(0.04, 0.3, abs(dot(normalize(v), w / d))); // a card seen edge-on is only a line, the crossed one takes over
            }
            #endif
            return a;
        }
        float Pokrycie(Wy i, bool cien)
        {
            #ifdef PIEN
            return 1.0;
            #else
            return Krycie(i, SAMPLE_TEXTURE2D(_TexK, sampler_TexK, i.uv).a, cross(ddx(i.wp), ddy(i.wp)), cien);
            #endif
        }
        ENDHLSL

        Pass
        {
            Name "Forward"
            Tags { "LightMode" = "UniversalForward" }
            Cull [_Strony]
            AlphaToMask [_A2C]
            HLSLPROGRAM
            #pragma vertex V
            #pragma fragment F
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
            #pragma multi_compile _ _ADDITIONAL_LIGHTS
            #pragma multi_compile _ _CLUSTER_LIGHT_LOOP
            #pragma multi_compile_fragment _ _SHADOWS_SOFT _SHADOWS_SOFT_LOW _SHADOWS_SOFT_MEDIUM _SHADOWS_SOFT_HIGH
            // no screen-space occlusion here: on thin crossed cards it only makes black noise, and the darkness of the crowns is baked in
            Wy V(We i) { return Miejsce(i); }

            // Bump picture without tangents: directions of the picture taken from the screen.
            float3 Wypukle(Wy i, float moc)
            {
                float3 n = normalize(i.n), t = SAMPLE_TEXTURE2D(_TexN, sampler_TexN, i.uv).rgb * 2.0 - 1.0, px = ddx(i.wp), py = ddy(i.wp); float2 ux = ddx(i.uv), uy = ddy(i.uv);
                float3 a = cross(py, n), b = cross(n, px), T = a * ux.x + b * uy.x, B = a * ux.y + b * uy.y; float s = dot(px, a); // s < 0 when the picture is seen from behind
                T *= sign(s); B *= sign(s); float m = max(dot(T, T), dot(B, B)); if (m < 1e-20) return n; float q = rsqrt(m);
                return normalize((T * t.x + B * t.y) * q * moc + n * max(t.z, 0.2));
            }

            float4 F(Wy i) : SV_Target
            {
                float4 t = SAMPLE_TEXTURE2D(_TexK, sampler_TexK, i.uv); float a = 1, las = Las(i.wp.xz); _Matowe = true;
                #ifndef PIEN
                _Odcien = float3(0.98, 1.0, 0.76); _Ukrycie = 0.7;
                float x = Krycie(i, t.a, cross(ddx(i.wp), ddy(i.wp)), false); a = saturate((x - 0.42) / max(fwidth(x), 1e-4) + 0.5); clip(a - 0.05);
                #endif
                #if defined(PIEN)
                float ao = i.ao.x; return Oswietl(i.wp, i.cs, Wypukle(i, 1.0), t.rgb * lerp(0.85, 1.1, ao), 0.1, 0, 0, lerp(0.75, 1.0, ao) * Polmrok(las, i.ao.y));
                #elif defined(RUNO)
                float ao = i.ao.x; return float4(Oswietl(i.wp, i.cs, Wypukle(i, 0.6), t.rgb * i.k * lerp(0.5, 1.0, ao), 0.2, 0, _Przeswit, lerp(0.35, 1.0, ao) * Polmrok(las, i.ao.y)).rgb, a);
                #else
                // normals lie in the plant's own space (z turned, as everything from the game), alpha = how much sky is seen from there
                float4 q = SAMPLE_TEXTURE2D(_TexN, sampler_TexN, i.uv); float3 w = (q.rgb * 2.0 - 1.0) * float3(1, 1, -1); Egz e = _Egz[i.nr];
                float3 n = normalize(normalize(Kolumna(e, 0)) * w.x + normalize(Kolumna(e, 1)) * w.y + normalize(Kolumna(e, 2)) * w.z);
                return float4(Oswietl(i.wp, i.cs, n, t.rgb * i.k * lerp(0.65, 1.12, q.a), 0.2, 0, _Przeswit, lerp(0.5, 1.0, q.a)).rgb, a);
                #endif
            }
            ENDHLSL
        }
        Pass
        {
            Name "ShadowCaster"
            Tags { "LightMode" = "ShadowCaster" }
            Cull [_Strony] ZWrite On ColorMask 0
            HLSLPROGRAM
            #pragma vertex V
            #pragma fragment F
            Wy V(We i) { Wy o = Miejsce(i); o.cs = PozycjaCienia(o.wp, _LightDirection); return o; }
            float4 F(Wy i) : SV_Target { clip(Pokrycie(i, true) - 0.42); return 0; }
            ENDHLSL
        }
        Pass
        {
            Name "DepthOnly"
            Tags { "LightMode" = "DepthOnly" }
            Cull [_Strony] ZWrite On ColorMask R
            HLSLPROGRAM
            #pragma vertex V
            #pragma fragment F
            Wy V(We i) { return Miejsce(i); }
            float4 F(Wy i) : SV_Target { clip(Pokrycie(i, false) - 0.42); return i.cs.z; }
            ENDHLSL
        }
    }
}
