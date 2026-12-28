using System;
using System.Collections;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using Random = UnityEngine.Random;

/// <summary>
/// Engine trial: one village of the game and a recorded battle, drawn by Unity. The same picture as godot/main.gd.
/// Controls: WSAD/arrows move, wheel zoom, Q/E or right button turn, C film, Space pause, 1/2/3 quality, R restart, Esc quit.
/// Pictures: --zdjecie=folder writes the views listed in Widoki and quits.
/// </summary>
public class Gra : MonoBehaviour
{
    class Partia { public Mesh siatka; public int pod, start, ile; public RenderParams rp; public Vector3 srodek; public float od, doo, zapas; }
    class Czlowiek { public Transform t; public Transform[] kosci; public int klip = -1; public float czas; public SkinnedMeshRenderer r; }
    class Jedn { public Dane.Jednostka u; public bool zyje = true; public Transform t, wieza, lufa; public Vector3 baza, wylot, norm = Vector3.up; public float odrzut; public ParticleSystem kurz; public List<MeshRenderer> siatki = new(); public Czlowiek[] ludzie; public Dane.Zolnierz wzor; }

    static readonly string[] Widoki = { "wies:73.5:-3150:1900:260:0.75", "czolgi:73.5:-3118:1968:60:0.4", "wrak:77.5:-3100:1955:70:2.6", "piechota:50:-3367:2097:12:0.75", "atak:28:-3300:2120:60:0.4", "las:60:-3395:1860:16:2.6" };
    Dane d; readonly List<Partia> partie = new(); readonly List<Jedn> jedn = new(); GraphicsBuffer egz, egzLas; Texture2D wysTex; float zasieg = 1; int kep = 260000;
    Camera kam; Light slonce; float czas; bool pauza, film; int nrZd, jakosc = 3; Vector3 cel; float odl = 260, kat = -0.75f; Material trawa, dym, ogien, zniszczony, smuga, lej; RenderParams rpTrawa; Mesh kepa;
    readonly Dictionary<string, AudioClip> dzwieki = new(); readonly List<Light> plomienie = new(); bool cicho, zdjecia; Vector3 myszka; float fps = 60; GUIStyle styl; Shader sObiekt;

    static string Arg(string n) { foreach (var a in Environment.GetCommandLineArgs()) { if (a == "--" + n) return "1"; if (a.StartsWith("--" + n + "=")) return a.Substring(n.Length + 3); } return null; }

    void Start()
    {
        float t0 = Time.realtimeSinceStartup; Random.InitState(5); d = Dane.Wczytaj(); sObiekt = Resources.Load<Shader>("shadery/Obiekt");
        zdjecia = Arg("zdjecie") != null; cicho = zdjecia || Arg("cicho") != null; Application.targetFrameRate = -1; QualitySettings.vSyncCount = 0;
        cel = new Vector3(d.srodek.x, 0, d.srodek.y); Swiatlo(); Teren(); Obiekty(); Las(); Trawa(); Efekty(); Wojsko(); Jakosc(int.Parse(Arg("jakosc") ?? "3")); Kamera(0);
        Debug.Log($"PROBA wczytane {Time.realtimeSinceStartup - t0:0.0} s, partii {partie.Count}, karta {SystemInfo.graphicsDeviceName} {SystemInfo.graphicsDeviceType}");
        if (zdjecia) StartCoroutine(Zdjecia(Arg("zdjecie")));
    }

    void OnDestroy() { egz?.Dispose(); egzLas?.Dispose(); }

    IEnumerator Zdjecia(string folder)
    {
        System.IO.Directory.CreateDirectory(folder); string jeden = Arg("widok"); // the views go in order of time only within one run each
        foreach (var w in jeden != null ? new[] { jeden } : Widoki)
        {
            var p = w.Split(':'); float L(int i) => float.Parse(p[i], System.Globalization.CultureInfo.InvariantCulture);
            OdNowa(); Przewin(L(1)); cel = new Vector3(L(2), 0, -L(3)); odl = L(4); kat = -L(5);
            for (int i = 0; i < 14; i++) yield return null;
            yield return new WaitForEndOfFrame(); var t = ScreenCapture.CaptureScreenshotAsTexture(); System.IO.File.WriteAllBytes(System.IO.Path.Combine(folder, p[0] + ".png"), t.EncodeToPNG()); Destroy(t); Debug.Log("PROBA zdjecie " + p[0]);
        }
        Application.Quit(0);
    }

    // ------------------------------------------------------------ world
    void Swiatlo()
    {
        var k = new Vector3(d.slonce.x, d.slonce.y * 0.62f, d.slonce.z).normalized; slonce = new GameObject("Slonce").AddComponent<Light>(); slonce.type = LightType.Directional; slonce.transform.rotation = Quaternion.LookRotation(-k);
        slonce.color = new Color(1f, 0.93f, 0.82f); slonce.intensity = 2.2f; slonce.shadows = LightShadows.Soft; slonce.shadowStrength = 1; RenderSettings.sun = slonce; RenderSettings.fog = false;
        RenderSettings.skybox = new Material(Resources.Load<Shader>("shadery/Niebo")); RenderSettings.ambientMode = AmbientMode.Flat; RenderSettings.ambientLight = new Color(0.5f, 0.55f, 0.6f); DynamicGI.UpdateEnvironment();
        kam = new GameObject("Kamera").AddComponent<Camera>(); kam.gameObject.AddComponent<AudioListener>(); kam.fieldOfView = 42; kam.nearClipPlane = 0.5f; kam.farClipPlane = 9000; kam.allowHDR = true; kam.allowMSAA = true; kam.clearFlags = CameraClearFlags.Skybox;
        var u = kam.GetUniversalAdditionalCameraData(); u.renderPostProcessing = true; u.renderShadows = true; u.dithering = true;
        var v = new GameObject("Obraz").AddComponent<Volume>(); v.isGlobal = true; var p = ScriptableObject.CreateInstance<VolumeProfile>(); v.profile = p;
        var t = p.Add<Tonemapping>(true); t.mode.Override(TonemappingMode.Neutral); var b = p.Add<Bloom>(true); b.threshold.Override(1.3f); b.intensity.Override(0.35f); b.scatter.Override(0.6f); b.highQualityFiltering.Override(true);
        var c = p.Add<ColorAdjustments>(true); c.postExposure.Override(-0.05f); c.contrast.Override(20); c.saturation.Override(12);
    }

    void Jakosc(int q)
    {
        jakosc = q; zasieg = q == 1 ? 0.5f : q == 2 ? 0.8f : 1; kep = q == 1 ? 70000 : q == 2 ? 160000 : 260000; var a = (UniversalRenderPipelineAsset)GraphicsSettings.currentRenderPipeline; a.renderScale = q == 1 ? 0.67f : 1; a.msaaSampleCount = q == 3 ? 4 : q == 2 ? 2 : 1; a.shadowDistance = q == 1 ? 400 : 900;
        slonce.shadows = q == 1 ? LightShadows.Hard : LightShadows.Soft; kam.GetUniversalAdditionalCameraData().antialiasing = q == 3 ? AntialiasingMode.None : AntialiasingMode.FastApproximateAntialiasing;
    }

    void ZiemiaMat(Material m)
    {
        for (int i = 0; i < 4; i++) m.SetTexture("_Z" + i, Resources.Load<Texture2D>("tex/ziemia_" + i)); m.SetVector("_Srodek", new Vector4(d.srodek.x, d.srodek.y, d.pol, 0));
    }

    void Teren()
    {
        var m = new Material(Resources.Load<Shader>("shadery/Teren")); ZiemiaMat(m); m.SetTexture("_Calosc", Resources.Load<Texture2D>("tex/kolor_calosc"));
        m.SetTexture("_TrawaK", Resources.Load<Texture2D>("tex/meadow_col")); m.SetTexture("_TrawaN", Resources.Load<Texture2D>("tex/meadow_nrm")); m.SetTexture("_GlebaK", Resources.Load<Texture2D>("tex/mud_col")); m.SetTexture("_GlebaN", Resources.Load<Texture2D>("tex/mud_nrm"));
        foreach (var (n0, f) in new[] { ("_Mech", "01"), ("_Igly", "03") }) { m.SetTexture(n0 + "K", Resources.Load<Texture2D>($"tex/las_r_forrest_ground_{f}_k")); m.SetTexture(n0 + "N", Resources.Load<Texture2D>($"tex/las_r_forrest_ground_{f}_nrm")); }
        const int N = 129; var ind = new int[(N - 1) * (N - 1) * 6]; int n = 0;
        for (int j = 0; j < N - 1; j++) for (int i = 0; i < N - 1; i++) { int o = j * N + i; ind[n++] = o; ind[n++] = o + N; ind[n++] = o + 1; ind[n++] = o + 1; ind[n++] = o + N; ind[n++] = o + N + 1; }
        for (int b = 0; b < 8; b++)
            for (int a = 0; a < 8; a++)
            {
                var v = new Vector3[N * N]; var no = new Vector3[N * N];
                for (int j = 0; j < N; j++)
                    for (int i = 0; i < N; i++)
                    {
                        int x = a * 128 + i, z = b * 128 + j; v[j * N + i] = new Vector3(x * 8 - 4096, d.wys[z * 1025 + x], z * 8 - 4096);
                        no[j * N + i] = new Vector3(W(x - 1, z) - W(x + 1, z), 16, W(x, z - 1) - W(x, z + 1)).normalized;
                    }
                Obj("Teren", new Mesh { vertices = v, normals = no, triangles = ind }, m, null, 0);
            }
        wysTex = new Texture2D(1025, 1025, TextureFormat.RFloat, false, true); wysTex.SetPixelData(d.wys, 0); wysTex.Apply(false);
        var wo = new Mesh { vertices = new[] { new Vector3(-4096, 0, -4096), new Vector3(-4096, 0, 4096), new Vector3(4096, 0, 4096), new Vector3(4096, 0, -4096) }, triangles = new[] { 0, 1, 2, 0, 2, 3 } }; wo.RecalculateNormals();
        Obj("Woda", wo, new Material(Resources.Load<Shader>("shadery/Woda")), null, 0).shadowCastingMode = ShadowCastingMode.Off;
    }
    float W(int x, int z) => d.wys[Mathf.Clamp(z, 0, 1024) * 1025 + Mathf.Clamp(x, 0, 1024)];

    MeshRenderer Obj(string n, Mesh s, Material m, Transform rodzic, float y)
    {
        var g = new GameObject(n); g.transform.SetParent(rodzic, false); g.transform.localPosition = new Vector3(0, y, 0); g.AddComponent<MeshFilter>().sharedMesh = s; var r = g.AddComponent<MeshRenderer>(); if (m) r.sharedMaterial = m; r.lightProbeUsage = LightProbeUsage.Off; return r;
    }

    // All standing things lie in one buffer; each cell of the map is one drawing with its own bounds and distances.
    void Obiekty()
    {
        var wsz = new List<Dane.Egz>(); var mat = new Dictionary<(int, float), Material>();
        Material Inst(int nr, float wiatr, float przeswit, float prog)
        {
            if (mat.TryGetValue((nr, wiatr), out var m)) return m;
            m = new Material(d.materialy[nr]); m.EnableKeyword("INSTANCJE"); m.SetFloat("_Wiatr", wiatr); m.SetFloat("_Przeswit", przeswit); m.SetFloat("_Prog", prog); return mat[(nr, wiatr)] = m;
        }
        void Dodaj(int siatka, List<Dane.Egz> e, float wiatr, float przeswit, float od, float doo, bool cien, float prog = 0.42f)
        {
            if (siatka < 0 || e.Count == 0) return; var s = d.siatki[siatka]; int start = wsz.Count; wsz.AddRange(e); var g = new Bounds(new Vector3(e[0].r0.w, e[0].r1.w, e[0].r2.w), Vector3.zero); float r = 0;
            foreach (var x in e) { g.Encapsulate(new Vector3(x.r0.w, x.r1.w, x.r2.w)); r = Mathf.Max(r, new Vector3(x.r0.x, x.r1.x, x.r2.x).magnitude, new Vector3(x.r0.y, x.r1.y, x.r2.y).magnitude); }
            var srodek = g.center; float promien = s.bounds.center.magnitude + s.bounds.extents.magnitude; g.Expand(promien * r * 2);
            for (int q = 0; q < s.subMeshCount; q++)
            {
                var b = new MaterialPropertyBlock(); b.SetInt("_Start", start);
                partie.Add(new Partia { siatka = s, pod = q, start = start, ile = e.Count, srodek = srodek, od = od, doo = doo, rp = new RenderParams(Inst(d.matSiatki[siatka][q], wiatr, przeswit, prog)) { worldBounds = g, matProps = b, receiveShadows = true, shadowCastingMode = cien ? ShadowCastingMode.On : ShadowCastingMode.Off } });
            }
        }
        foreach (var g in d.grupy) Dodaj(g.siatka, new List<Dane.Egz>(g.egz), 0, 0, 0, 1e9f, true);
        egz = new GraphicsBuffer(GraphicsBuffer.Target.Structured, wsz.Count, 64); egz.SetData(wsz); foreach (var p in partie) p.rp.matProps.SetBuffer("_Egz", egz);
    }

    // Trees, bushes and undergrowth: each plant picks its level of detail in the shader, here whole cells are only skipped when none of theirs can need it.
    void Las()
    {
        var l = Dane.WczytajLas(); egzLas = new GraphicsBuffer(GraphicsBuffer.Target.Structured, l.egz.Length / 16, 64); egzLas.SetData(l.egz);
        foreach (var p in l.poziomy)
            foreach (var k in p.kom)
                for (int q = 0; q < l.siatki[p.siatka].subMeshCount; q++)
                {
                    var b = new MaterialPropertyBlock(); b.SetInt("_Start", k.start); b.SetBuffer("_Egz", egzLas);
                    partie.Add(new Partia { siatka = l.siatki[p.siatka], pod = q, start = k.start, ile = k.ile, srodek = k.g.center, zapas = k.g.extents.magnitude, od = p.od / 1.06f, doo = p.doo / 0.94f, rp = new RenderParams(l.materialy[l.matSiatki[p.siatka][q]]) { worldBounds = k.g, matProps = b, receiveShadows = true, shadowCastingMode = k.cien ? ShadowCastingMode.On : ShadowCastingMode.Off } });
                }
        var m = new Texture2D(512, 512, TextureFormat.R8, false, true) { wrapMode = TextureWrapMode.Clamp }; m.SetPixelData(l.maska, 0); m.Apply(false, true); Shader.SetGlobalTexture("_LasMaska", m); Shader.SetGlobalVector("_LasSrodek", new Vector4(d.srodek.x, d.srodek.y, 0, 0));
    }

    void Trawa()
    {
        // a tuft: three crossed photographs of real grass
        var v = new List<Vector3>(); var uv = new List<Vector2>(); var t = new List<int>();
        for (int i = 0; i < 3; i++)
        {
            float a = i * Mathf.PI / 3 + 0.2f; var x = new Vector3(Mathf.Cos(a), 0, Mathf.Sin(a)) * 0.5f; var o = new Vector3(-Mathf.Sin(a), 0, Mathf.Cos(a)) * 0.06f * (i - 1); int n = v.Count;
            foreach (var (p, q) in new[] { (-1, 0), (1, 0), (1, 1), (-1, 1) }) { v.Add(x * p + Vector3.up * q + o); uv.Add(new Vector2(p * 0.5f + 0.5f, q)); }
            t.AddRange(new[] { n, n + 1, n + 2, n, n + 2, n + 3 });
        }
        kepa = new Mesh { vertices = v.ToArray(), uv = uv.ToArray(), triangles = t.ToArray() }; trawa = new Material(Resources.Load<Shader>("shadery/Trawa")); ZiemiaMat(trawa); trawa.SetTexture("_Wys", wysTex); trawa.SetTexture("_Tex", Resources.Load<Texture2D>("tex/las_c_trawa_k")); trawa.SetFloat("_Zasieg", 75);
        rpTrawa = new RenderParams(trawa) { receiveShadows = true, shadowCastingMode = ShadowCastingMode.Off, worldBounds = new Bounds(Vector3.zero, Vector3.one * 9000) };
    }

    // ------------------------------------------------------------ units
    void Wojsko()
    {
        zniszczony = new Material(sObiekt); zniszczony.SetVector("_Kolor", new Vector4(0.045f, 0.04f, 0.035f, 1)); zniszczony.SetFloat("_Gladkosc", 0.1f);
        foreach (var u in d.jednostki)
        {
            var j = new Jedn { u = u }; jedn.Add(j);
            if (u.piechota)
            {
                j.wzor = d.zolnierze[u.strona]; j.ludzie = new Czlowiek[u.ludzi];
                for (int m = 0; m < u.ludzi; m++)
                {
                    var c = j.ludzie[m] = new Czlowiek { t = new GameObject(u.plik + "zolnierz").transform }; int n = j.wzor.rodzic.Length; c.kosci = new Transform[n]; var ko = new GameObject("szkielet").transform; ko.SetParent(c.t, false);
                    ko.localPosition = j.wzor.korzen.GetColumn(3); ko.localRotation = j.wzor.korzen.rotation; ko.localScale = j.wzor.korzen.lossyScale;
                    for (int k = 0; k < n; k++) c.kosci[k] = new GameObject("k" + k).transform;
                    for (int k = 0; k < n; k++) { c.kosci[k].SetParent(j.wzor.rodzic[k] < 0 ? ko : c.kosci[j.wzor.rodzic[k]], false); c.kosci[k].localScale = j.wzor.skala[k]; }
                    var r = c.r = new GameObject("cialo").AddComponent<SkinnedMeshRenderer>(); r.transform.SetParent(c.t, false); r.sharedMesh = d.siatki[j.wzor.siatka]; r.sharedMaterials = Mat(j.wzor.siatka); r.bones = c.kosci; r.updateWhenOffscreen = false; r.localBounds = new Bounds(new Vector3(0, 1, 0), Vector3.one * 5); r.quality = SkinQuality.Bone4;
                }
            }
            else
            {
                var p = d.pojazdy[u.plik]; j.t = new GameObject(u.klucz).transform; var ka = Czesc(p.siatki[0], j.t, j); j.wieza = Czesc(p.siatki[1], j.t, j); j.wieza.localPosition = p.wieza; j.lufa = Czesc(p.siatki[2], j.wieza, j); j.lufa.localPosition = j.baza = p.lufa; j.wylot = p.wylot;
                j.kurz = Czastki(dym, 36, 3, 1, 5.5f, new Color(0.5f, 0.42f, 0.31f, 0.28f), new Color(0.55f, 0.48f, 0.38f, 0), 0.9f, 22, false); j.kurz.transform.SetParent(j.t, false); j.kurz.transform.localPosition = new Vector3(0, 0.4f, -3.2f);
            }
        }
    }
    Material[] Mat(int s) => Array.ConvertAll(d.matSiatki[s], i => d.materialy[i]);
    Transform Czesc(int s, Transform rodzic, Jedn j) { var r = Obj("czesc", d.siatki[s], null, rodzic, 0); r.sharedMaterials = Mat(s); j.siatki.Add(r); return r.transform; }

    static float Rad(float a) => a * Mathf.Rad2Deg;

    void Ustaw(float t, float dt)
    {
        float f = Mathf.Clamp(t * d.hz, 0, d.klatek - 1.001f); int a = (int)f; float k = f - a;
        foreach (var j in jedn)
        {
            var u = j.u; var p = Vector3.Lerp(u.poz[a], u.poz[a + 1], k); float kier = Mathf.LerpAngle(Rad(u.kier[a]), Rad(u.kier[a + 1]), k), wie = Mathf.LerpAngle(Rad(u.wieza[a]), Rad(u.wieza[a + 1]), k);
            if (u.piechota)
            {
                // the soldiers' models face the other way than the vehicles'
                var o = Quaternion.Euler(0, kier - 180, 0); var obr = Quaternion.Euler(0, kier - 180 + (Mathf.Abs(u.predkosc[a]) < 0.6f ? wie : 0), 0);
                for (int m = 0; m < u.ludzi; m++)
                {
                    var w = u.ludzie[a * u.ludzi + m]; var c = j.ludzie[m]; var x = p + o * new Vector3(w.x, 0, -w.y); x.y = d.Ziemia(x.x, x.z); c.t.SetPositionAndRotation(x, obr); bool widac = w.w == 0; if (c.r.enabled != widac) c.r.enabled = widac;
                    if (widac) Poza(j.wzor, c, (int)w.z, m, pauza ? 0 : dt, dt <= 0);
                }
                continue;
            }
            var fx = Quaternion.Euler(0, kier, 0) * Vector3.forward; var n = new Vector3(d.Ziemia(p.x - 3, p.z) - d.Ziemia(p.x + 3, p.z), 6, d.Ziemia(p.x, p.z - 3) - d.Ziemia(p.x, p.z + 3)).normalized;
            j.norm = Vector3.Slerp(j.norm, n, dt <= 0 ? 1 : Mathf.Min(1, dt * 6)); j.t.SetPositionAndRotation(p, Quaternion.LookRotation(Vector3.ProjectOnPlane(fx, j.norm), j.norm));
            if (j.zyje) j.wieza.localRotation = Quaternion.Euler(0, wie, 0);
            j.odrzut = Mathf.Max(0, j.odrzut - dt * 1.6f); j.lufa.localPosition = j.baza + new Vector3(0, 0, -0.45f * j.odrzut);
            var em = j.kurz.emission; em.enabled = j.zyje && Mathf.Abs(u.predkosc[a]) > 2.5f && !pauza; if (j.zyje && u.zyje[a] == 0) Zniszcz(j);
        }
    }

    void Poza(Dane.Zolnierz w, Czlowiek c, int klip, int m, float dt, bool odRazu)
    {
        var k = w.klipy[klip]; bool smierc = w.nazwy[klip] == "die"; float dl = (k.klatki - 1) / 30f;
        if (c.klip != klip) { odRazu |= c.klip < 0; c.klip = klip; c.czas = smierc ? 0 : m * 0.37f % dl; }
        c.czas += dt; if (smierc) c.czas = Mathf.Min(c.czas, dl); else c.czas %= dl;
        float f = Mathf.Min(c.czas * 30, k.klatki - 1.001f); int a = Mathf.Max(0, (int)f); f -= a; int n = c.kosci.Length, o = a * n * 7, q = o + n * 7; float s = odRazu ? 1 : 1 - Mathf.Exp(-dt * 14); var x = k.d;
        for (int i = 0; i < n; i++, o += 7, q += 7)
        {
            var po = Vector3.Lerp(new Vector3(x[o], x[o + 1], x[o + 2]), new Vector3(x[q], x[q + 1], x[q + 2]), f); var ro = Quaternion.Slerp(new Quaternion(x[o + 3], x[o + 4], x[o + 5], x[o + 6]), new Quaternion(x[q + 3], x[q + 4], x[q + 5], x[q + 6]), f);
            var t = c.kosci[i]; if (s >= 1) t.SetLocalPositionAndRotation(po, ro); else t.SetLocalPositionAndRotation(Vector3.Lerp(t.localPosition, po, s), Quaternion.Slerp(t.localRotation, ro, s));
        }
    }

    void Zniszcz(Jedn j)
    {
        j.zyje = false; foreach (var r in j.siatki) { var m = new Material[r.sharedMaterials.Length]; Array.Fill(m, zniszczony); r.sharedMaterials = m; }
        j.wieza.localRotation *= Quaternion.Euler(3, 28, 4); j.wieza.localPosition += new Vector3(0.25f, 0.08f, 0.1f);
        var o = Czastki(ogien, 40, 1.1f, 1.6f, 3.2f, new Color(1, 0.4f, 0.12f), new Color(0.5f, 0.05f, 0.01f, 0), 1.7f, 22, true); o.transform.SetParent(j.t, false); o.transform.localPosition = new Vector3(0, 1.6f, 0);
        var s = Czastki(dym, 150, 13, 3, 17, new Color(0.035f, 0.032f, 0.03f, 0.85f), new Color(0.12f, 0.12f, 0.12f, 0), 4.2f, 22, false); s.transform.SetParent(j.t, false); s.transform.localPosition = new Vector3(0, 2.6f, 0); if (zdjecia) { s.Simulate(10, true, true); s.Play(); }
        var l = new GameObject("plomien").AddComponent<Light>(); l.transform.SetParent(j.t, false); l.transform.localPosition = new Vector3(0, 3.5f, 0); l.type = LightType.Point; l.color = new Color(1, 0.5f, 0.18f); l.range = 16; l.intensity = 20; plomienie.Add(l);
    }

    // ------------------------------------------------------------ effects
    void Efekty()
    {
        var sh = Resources.Load<Shader>("shadery/Dym"); dym = new Material(sh); dym.SetTexture("_Tex", Klab(3, 0.9f)); dym.SetFloat("_Miekko", 1.5f); dym.SetFloat("_Dst", (float)BlendMode.OneMinusSrcAlpha);
        ogien = new Material(sh); ogien.SetTexture("_Tex", Klab(9, 1.5f)); ogien.SetFloat("_Miekko", 1.5f); ogien.SetFloat("_Swieci", 7); ogien.SetFloat("_Dst", (float)BlendMode.One);
        smuga = new Material(sh); smuga.SetTexture("_Tex", Texture2D.whiteTexture); smuga.SetFloat("_Swieci", 9); smuga.SetFloat("_Dst", (float)BlendMode.One);
        lej = new Material(sh); lej.SetTexture("_Tex", Resources.Load<Texture2D>("tex/lej")); lej.SetFloat("_Odsun", -2); lej.SetFloat("_Dst", (float)BlendMode.OneMinusSrcAlpha); lej.renderQueue = 2550;
        foreach (var c in Resources.LoadAll<AudioClip>("dzwiek")) dzwieki[c.name] = c;
        if (!cicho) { var a = gameObject.AddComponent<AudioSource>(); a.clip = dzwieki["birds"]; a.loop = true; a.volume = 0.08f; a.Play(); }
    }

    // A soft, ragged puff: noise inside a round mask.
    static Texture2D Klab(int ziarno, float moc)
    {
        const int N = 192; var t = new Texture2D(N, N, TextureFormat.RGBA32, true, true) { wrapMode = TextureWrapMode.Clamp }; var p = new Color[N * N];
        for (int y = 0; y < N; y++)
            for (int x = 0; x < N; x++)
            {
                float n = 0, am = 0.5f, fr = 0.03f; for (int o = 0; o < 5; o++) { n += am * Mathf.PerlinNoise(ziarno * 37.7f + x * fr, ziarno * 11.3f + y * fr); am *= 0.5f; fr *= 2.03f; }
                float r = new Vector2(x - N / 2, y - N / 2).magnitude / (N / 2), a = Mathf.Clamp01((1 - r) * 1.7f - (1 - n) * moc * 0.9f + 0.12f); a = a * a * (3 - 2 * a) * Mathf.Clamp01((1 - r) * 6); float w = Mathf.Clamp01(0.72f + n * 0.5f); p[y * N + x] = new Color(w, w, w, a);
            }
        t.SetPixels(p); t.Apply(true); return t;
    }

    ParticleSystem Czastki(Material mat, int ile, float zycie, float od, float doo, Color k0, Color k1, float unos, float rozrzut, bool swieci, bool raz = false)
    {
        var g = new GameObject("czastki"); g.SetActive(false); var p = g.AddComponent<ParticleSystem>(); g.transform.localRotation = Quaternion.LookRotation(Vector3.up); var m = p.main; m.duration = raz ? 0.05f : zycie; m.loop = !raz; m.startLifetime = zycie; m.maxParticles = ile * 2; m.simulationSpace = ParticleSystemSimulationSpace.World;
        m.startSpeed = new ParticleSystem.MinMaxCurve(unos * 0.6f, unos * 1.3f); m.startSize = new ParticleSystem.MinMaxCurve(doo * 0.75f, doo * 1.2f); m.startRotation = new ParticleSystem.MinMaxCurve(0, Mathf.PI * 2); m.scalingMode = ParticleSystemScalingMode.Local; m.stopAction = raz ? ParticleSystemStopAction.Destroy : ParticleSystemStopAction.None;
        var e = p.emission; if (raz) { e.rateOverTime = 0; e.SetBursts(new[] { new ParticleSystem.Burst(0, (short)ile) }); } else e.rateOverTime = ile / zycie;
        var s = p.shape; s.shapeType = ParticleSystemShapeType.Cone; s.angle = rozrzut; s.radius = od * 0.4f;
        var z = p.sizeOverLifetime; z.enabled = true; z.size = new ParticleSystem.MinMaxCurve(1, AnimationCurve.Linear(0, od / doo, 1, 1));
        var gr = new Gradient(); gr.SetKeys(new[] { new GradientColorKey(k0.gamma, 0), new GradientColorKey(k1.gamma, 1) }, new[] { new GradientAlphaKey(k0.a, 0), new GradientAlphaKey(k0.a, 0.35f), new GradientAlphaKey(0, 1) }); var c = p.colorOverLifetime; c.enabled = true; c.color = gr;
        var si = p.forceOverLifetime; si.enabled = true; si.space = ParticleSystemSimulationSpace.World; si.x = swieci ? 0.6f : 1.1f; si.y = swieci ? 1.2f : 0.1f; si.z = swieci ? -0.2f : -0.4f;
        var ro = p.rotationOverLifetime; ro.enabled = true; ro.z = new ParticleSystem.MinMaxCurve(-0.24f, 0.24f); var l = p.limitVelocityOverLifetime; l.enabled = true; l.limit = 1000; l.drag = swieci ? 0 : 0.2f; l.multiplyDragByParticleSize = false; l.multiplyDragByParticleVelocity = false;
        var r = g.GetComponent<ParticleSystemRenderer>(); r.sharedMaterial = mat; r.shadowCastingMode = ShadowCastingMode.Off; r.maxParticleSize = 10; r.sortMode = ParticleSystemSortMode.Distance; g.SetActive(true); p.Play(); return p;
    }

    void Raz(Material m, int ile, float zycie, float od, float doo, Color k0, Color k1, float unos, float rozrzut, Vector3 x, Vector3? kier = null, float ciezar = 0, float opor = 0)
    {
        var p = Czastki(m, ile, zycie, od, doo, k0, k1, unos, rozrzut, m == ogien, true); p.transform.position = x; if (kier != null) p.transform.rotation = Quaternion.LookRotation(kier.Value); var g = p.main; g.gravityModifier = ciezar; if (opor > 0) { var l = p.limitVelocityOverLifetime; l.drag = opor; }
    }

    void Blysk(Vector3 x, float moc, float zasieg) { var l = new GameObject("blysk").AddComponent<Light>(); l.transform.position = x; l.type = LightType.Point; l.color = new Color(1, 0.66f, 0.32f); l.range = zasieg; StartCoroutine(Gasnij(l, moc * 6)); }
    static IEnumerator Gasnij(Light l, float moc) { for (float t = 0; t < 0.22f; t += Time.deltaTime) { if (!l) yield break; l.intensity = moc * (1 - t / 0.22f); yield return null; } if (l) Destroy(l.gameObject); }

    static readonly Color Ziem = new(0.16f, 0.12f, 0.085f, 0.9f), Kurz = new(0.5f, 0.42f, 0.31f, 0.4f);
    void Wybuch(Vector3 x, float r)
    {
        Blysk(x + Vector3.up * r * 0.4f, 14 * r, 12 * r); Raz(ogien, 16, 0.45f, r * 0.5f, r * 2.2f, new Color(1, 0.47f, 0.17f), new Color(0.4f, 0.07f, 0.01f, 0), r * 2.2f, 60, x + Vector3.up * r * 0.3f);
        Raz(dym, 34, 3.4f, r * 0.7f, r * 3.4f, Ziem, new Color(0.3f, 0.26f, 0.21f, 0), r * 3.6f, 34, x, null, 0.16f, 0.8f); Lej(x, r * 3);
    }

    // A crater picture laid on a small piece of ground.
    void Lej(Vector3 x, float bok)
    {
        const int N = 9; var v = new Vector3[N * N]; var uv = new Vector2[N * N]; var t = new List<int>(); float a = Random.value * 6.28f; var k = new Color[N * N];
        for (int j = 0; j < N; j++) for (int i = 0; i < N; i++) { float u = i / (N - 1f) - 0.5f, w = j / (N - 1f) - 0.5f; float px = x.x + (u * Mathf.Cos(a) - w * Mathf.Sin(a)) * bok, pz = x.z + (u * Mathf.Sin(a) + w * Mathf.Cos(a)) * bok; int o = j * N + i; v[o] = new Vector3(px, d.Ziemia(px, pz) + 0.04f, pz); uv[o] = new Vector2(u + 0.5f, w + 0.5f); k[o] = Color.white; if (i < N - 1 && j < N - 1) t.AddRange(new[] { o, o + N, o + 1, o + 1, o + N, o + N + 1 }); }
        Obj("lej", new Mesh { vertices = v, uv = uv, colors = k, triangles = t.ToArray() }, lej, null, 0).shadowCastingMode = ShadowCastingMode.Off;
    }

    void Dzwiek(string n, Vector3 x, float glosnosc)
    {
        if (cicho || !dzwieki.TryGetValue(n, out var c)) return; var a = new GameObject("dzwiek").AddComponent<AudioSource>(); a.transform.position = x; a.clip = c; a.spatialBlend = 1; a.minDistance = 60; a.maxDistance = 3000; a.volume = glosnosc; a.pitch = Random.Range(0.93f, 1.07f); a.dopplerLevel = 0; a.Play(); Destroy(a.gameObject, c.length + 0.5f);
    }

    IEnumerator Pocisk(Vector3 a, Vector3 b, float zwloka)
    {
        if (zwloka > 0) yield return new WaitForSeconds(zwloka); float dl = Vector3.Distance(a, b); if (dl < 1) yield break;
        var l = new GameObject("smuga").AddComponent<LineRenderer>(); l.sharedMaterial = smuga; l.startWidth = 0.09f; l.endWidth = 0.02f; l.positionCount = 2; l.shadowCastingMode = ShadowCastingMode.Off; l.startColor = l.endColor = new Color(1, 0.62f, 0.28f);
        var k = (b - a) / dl; for (float s = 0; s < dl; s += 650 * Time.deltaTime) { if (!l) yield break; l.SetPosition(0, a + k * Mathf.Min(dl, s + 13)); l.SetPosition(1, a + k * s); yield return null; } if (l) Destroy(l.gameObject);
    }

    static string Los(string n) => n + Random.Range(1, 4);

    void Zdarzenie(Dane.Zdarzenie e)
    {
        var x = e.a; var j = jedn.Find(q => q.u.id == e.id);
        switch (e.typ)
        {
            case "shot":
                if (j == null) return;
                if (!j.u.piechota && e.rodzaj != "smallarms")
                {
                    x = j.lufa.TransformPoint(j.wylot); j.odrzut = 1; bool duzy = e.rodzaj is "gun" or "howitzer"; var pr = j.lufa.forward; Blysk(x, duzy ? 40 : 12, duzy ? 34 : 16);
                    Raz(ogien, 9, 0.16f, 0.7f, duzy ? 2.8f : 1.1f, new Color(1, 0.55f, 0.2f), new Color(0.4f, 0.1f, 0.01f, 0), 5, 22, x, pr);
                    if (duzy) { Raz(dym, 26, 2.8f, 1.4f, 6.5f, new Color(0.55f, 0.52f, 0.47f, 0.5f), new Color(0.6f, 0.58f, 0.55f, 0), 6, 22, x + pr * 2, pr, 0, 1.4f); Raz(dym, 22, 2.6f, 2, 8, Kurz, new Color(0.55f, 0.48f, 0.38f, 0), 1.6f, 85, new Vector3(x.x, d.Ziemia(x.x, x.z) + 0.4f, x.z)); Dzwiek(e.rodzaj == "howitzer" ? "howitzer1" : Los("cannon"), x, 1); }
                    else Dzwiek(e.rodzaj == "atgm" ? "rocket1" : "gun" + Random.Range(1, 3), x, 0.6f);
                }
                else { Blysk(x + Vector3.up * 0.2f, 3, 7); Dzwiek(Los(j.u.piechota ? "rifle" : "mg"), x, 0.35f); }
                break;
            case "tracer": StartCoroutine(Pocisk(x, e.b, e.opoznienie)); break;
            case "impact":
                x.y = d.Ziemia(x.x, x.z); if (e.rozmiar < 0.9f) Raz(dym, 6, 1.1f, 0.3f, 1.8f, new Color(0.36f, 0.29f, 0.21f, 0.5f), new Color(0.4f, 0.34f, 0.27f, 0), 1.6f, 22, x); else { Wybuch(x, Mathf.Clamp(e.rozmiar * 0.8f, 1.2f, 4)); Dzwiek(Los("blast"), x, 1); }
                break;
            case "hit": Blysk(x, 16, 14); Raz(ogien, 12, 0.3f, 0.4f, 1.9f, new Color(1, 0.55f, 0.2f), new Color(0.4f, 0.1f, 0.01f, 0), 6, 80, x); break;
            case "aps": Blysk(x, 20, 16); Raz(ogien, 12, 0.3f, 0.5f, 2.4f, new Color(1, 0.55f, 0.2f), new Color(0.4f, 0.1f, 0.01f, 0), 6, 80, x); break;
            case "smoke": x.y = d.Ziemia(x.x, x.z) + 1; Raz(dym, 46, 16, 3, e.duzy ? 15 : 9, new Color(0.82f, 0.83f, 0.85f, 0.75f), new Color(0.85f, 0.86f, 0.88f, 0), 1, 80, x); break;
            case "death": if (j != null && !j.u.piechota) { x.y = d.Ziemia(x.x, x.z) + 1; Wybuch(x, 3.2f); Dzwiek("wreck1", x, 1); } break;
        }
    }

    // Back to the first moment: everything the battle left behind goes away.
    void OdNowa()
    {
        foreach (var j in jedn) { if (j.t) Destroy(j.t.gameObject); if (j.ludzie != null) foreach (var c in j.ludzie) Destroy(c.t.gameObject); }
        jedn.Clear(); plomienie.Clear(); foreach (var g in gameObject.scene.GetRootGameObjects()) if (g.name is "lej" or "czastki" or "smuga" or "blysk" or "dzwiek") Destroy(g);
        czas = 0; nrZd = 0; Wojsko(); Ustaw(0, 0);
    }

    // Skip ahead: older explosions only leave their craters and wrecks.
    void Przewin(float t)
    {
        czas = Mathf.Max(0, t); Ustaw(czas, 0);
        for (; nrZd < d.zdarzenia.Length && d.zdarzenia[nrZd].t < czas - 0.4f; nrZd++) { var e = d.zdarzenia[nrZd]; if (e.typ == "impact" && e.rozmiar >= 0.9f) Lej(new Vector3(e.a.x, 0, e.a.z), Mathf.Clamp(e.rozmiar * 0.8f, 1.2f, 4) * 3); }
    }

    // ------------------------------------------------------------ frame
    void Update()
    {
        float dt = zdjecia ? Mathf.Min(Time.deltaTime, 0.05f) : Mathf.Min(Time.deltaTime, 0.1f); fps = Mathf.Lerp(fps, 1 / Mathf.Max(1e-4f, Time.unscaledDeltaTime), 0.05f); if (!pauza) czas += dt;
        if (czas >= d.klatek / d.hz - 0.2f) OdNowa();
        for (; nrZd < d.zdarzenia.Length && d.zdarzenia[nrZd].t <= czas; nrZd++) Zdarzenie(d.zdarzenia[nrZd]);
        Ustaw(czas, pauza ? 0 : dt); for (int i = 0; i < plomienie.Count; i++) plomienie[i].intensity = 14 + 8 * Mathf.Sin(czas * 17 + i) * Mathf.Sin(czas * 7.3f);
        if (!zdjecia) Klawisze(); Kamera(dt); Rysuj();
    }

    void Klawisze()
    {
        if (Input.GetKeyDown(KeyCode.Space)) { pauza = !pauza; Time.timeScale = pauza ? 0 : 1; }
        if (Input.GetKeyDown(KeyCode.C)) film = !film;
        if (Input.GetKeyDown(KeyCode.R)) OdNowa();
        if (Input.GetKeyDown(KeyCode.Escape)) Application.Quit();
        for (int i = 1; i <= 3; i++) if (Input.GetKeyDown(KeyCode.Alpha0 + i)) Jakosc(i);
        float w = Input.mouseScrollDelta.y; if (w != 0) odl = Mathf.Clamp(odl * Mathf.Pow(0.88f, w), 12, 1800);
        var r = Input.mousePosition - myszka; myszka = Input.mousePosition; if (Input.GetMouseButton(1)) kat += r.x * 0.005f; else if (Input.GetMouseButton(0) || Input.GetMouseButton(2)) cel -= Quaternion.Euler(0, Rad(kat), 0) * new Vector3(r.x, 0, r.y) * odl * 0.0011f;
        float K(KeyCode a, KeyCode b) => Input.GetKey(a) || Input.GetKey(b) ? 1 : 0; float t = Time.unscaledDeltaTime;
        kat += ((Input.GetKey(KeyCode.Q) ? 1 : 0) - (Input.GetKey(KeyCode.E) ? 1 : 0)) * t * 1.4f;
        cel += Quaternion.Euler(0, Rad(kat), 0) * new Vector3(K(KeyCode.D, KeyCode.RightArrow) - K(KeyCode.A, KeyCode.LeftArrow), 0, K(KeyCode.W, KeyCode.UpArrow) - K(KeyCode.S, KeyCode.DownArrow)) * t * odl * 0.9f;
    }

    void Kamera(float dt)
    {
        if (film) { float t = czas * 0.05f; kat = -0.75f - Mathf.Sin(t) * 0.8f; odl = 130 + 90 * Mathf.Sin(t * 1.7f); cel = Vector3.Lerp(cel, new Vector3(d.srodek.x + Mathf.Sin(t * 1.3f) * 90, 0, d.srodek.y - Mathf.Cos(t) * 90), Mathf.Min(1, dt)); }
        float y = d.Ziemia(cel.x, cel.z), po = Mathf.Lerp(0.16f, 1, Mathf.SmoothStep(0, 1, Mathf.InverseLerp(12, 420, odl))); var c = new Vector3(cel.x, y + 1.5f, cel.z);
        var p = c + Quaternion.Euler(0, Rad(kat), 0) * new Vector3(0, Mathf.Sin(po), -Mathf.Cos(po)) * odl; p.y = Mathf.Max(p.y, d.Ziemia(p.x, p.z) + 1.6f); kam.transform.SetPositionAndRotation(p, Quaternion.LookRotation(c - p));
    }

    void Rysuj()
    {
        var o = kam.transform.position; Shader.SetGlobalVector("_OkoG", new Vector4(o.x, o.y, o.z, zasieg));
        foreach (var p in partie) { float r = Vector3.Distance(o, p.srodek); if (r + p.zapas >= p.od * zasieg && r - p.zapas < p.doo * zasieg) Graphics.RenderMeshPrimitives(p.rp, p.siatka, p.pod, p.ile); }
        Graphics.RenderMeshPrimitives(rpTrawa, kepa, 0, kep);
    }

    void OnGUI()
    {
        if (zdjecia) return; styl ??= new GUIStyle(GUI.skin.label) { fontSize = 17 }; string t = $"Unity  {fps:0} kl/s   {Screen.width}x{Screen.height}   {(int)czas / 60:00}:{(int)czas % 60:00}   jakość {jakosc} (1/2/3)\nWSAD ruch, kółko zbliżenie, Q/E obrót, C film, spacja pauza, R od nowa, Esc koniec";
        styl.normal.textColor = Color.black; GUI.Label(new Rect(15, 11, 1200, 60), t, styl); styl.normal.textColor = Color.white; GUI.Label(new Rect(14, 10, 1200, 60), t, styl);
    }
}
