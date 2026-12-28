using System;
using System.IO;
using UnityEngine;
using UnityEngine.Rendering;

/// <summary>Reads swiat.bytes, written by narzedzia/przygotuj-unity.py (already in Unity's left-handed space).</summary>
public class Dane
{
    public class Grupa { public string nazwa; public int siatka; public Egz[] egz; }
    /// <summary>The forest (las.bytes, written by narzedzia/unity_las.py): plants in one list, each level of detail cut into cells of the map.</summary>
    public class Las
    {
        public class Komorka { public int start, ile; public bool cien; public Bounds g; }
        public class Poziom { public int siatka; public float od, doo; public Komorka[] kom; }
        public Material[] materialy; public Mesh[] siatki; public int[][] matSiatki; public Poziom[] poziomy; public float[] egz; public byte[] maska;
    }
    public class Pojazd { public int[] siatki; public Vector3 wieza, lufa, wylot; }
    public class Klip { public int klatki; public float[] d; }
    public class Zolnierz { public int siatka; public int[] rodzic; public Vector3[] skala; public Matrix4x4 korzen; public Matrix4x4[] wiazania; public Klip[] klipy; public string[] nazwy; }
    public class Jednostka { public int id, strona, ludzi; public bool piechota; public string klucz, plik; public Vector3[] poz; public float[] kier, wieza, zyje, predkosc; public Vector4[] ludzie; }
    public class Zdarzenie { public float t, rozmiar, opoznienie; public Vector3 a, b; public int id; public bool duzy; public string typ, rodzaj; }
    public struct Egz { public Vector4 r0, r1, r2, kol; }

    public Vector2 srodek; public float pol; public Vector3 slonce;
    public float[] wys; public Material[] materialy; public Mesh[] siatki; public int[][] matSiatki;
    public Grupa[] grupy; public System.Collections.Generic.Dictionary<string, Pojazd> pojazdy = new(); public Zolnierz[] zolnierze;
    public float hz; public int klatek; public Jednostka[] jednostki; public Zdarzenie[] zdarzenia;
    BinaryReader r;

    float[] F(int n) { var a = new float[n]; Buffer.BlockCopy(r.ReadBytes(n * 4), 0, a, 0, n * 4); return a; }
    int[] I(int n) { var a = new int[n]; Buffer.BlockCopy(r.ReadBytes(n * 4), 0, a, 0, n * 4); return a; }
    Vector3 V() => new(r.ReadSingle(), r.ReadSingle(), r.ReadSingle());
    static Vector3[] V3(float[] f) { var a = new Vector3[f.Length / 3]; for (int i = 0; i < a.Length; i++) a[i] = new Vector3(f[i * 3], f[i * 3 + 1], f[i * 3 + 2]); return a; }
    static Matrix4x4 M(float[] f, int o) { var m = new Matrix4x4(); for (int i = 0; i < 16; i++) m[i / 4, i % 4] = f[o + i]; return m; }

    public static Dane Wczytaj()
    {
        var d = new Dane(); var t = Resources.Load<TextAsset>("dane/swiat");
        using (d.r = new BinaryReader(new MemoryStream(t.bytes))) d.Czytaj();
        Resources.UnloadAsset(t); return d;
    }

    public static Las WczytajLas()
    {
        var d = new Dane(); var t = Resources.Load<TextAsset>("dane/las"); Las l; using (d.r = new BinaryReader(new MemoryStream(t.bytes))) l = d.CzytajLas(); Resources.UnloadAsset(t); return l;
    }

    Las CzytajLas()
    {
        if (r.ReadInt32() != 0x4C41) throw new Exception("las.bytes: zly plik"); var l = new Las(); var sh = Resources.Load<Shader>("shadery/Las"); int n = r.ReadInt32(); l.materialy = new Material[n];
        for (int i = 0; i < n; i++)
        {
            var m = l.materialy[i] = new Material(sh); Texture2D T(string x) { var t = Resources.Load<Texture2D>("tex/" + x); if (!t) Debug.LogError("brak tekstury " + x); return t; }
            m.SetTexture("_TexK", T(r.ReadString())); m.SetTexture("_TexN", T(r.ReadString())); int rodz = r.ReadInt32(); var p = F(8); // 0 leaves, 1 bark, 2 undergrowth, 3 distant pictures
            if (rodz > 0) m.EnableKeyword(rodz == 1 ? "PIEN" : rodz == 2 ? "RUNO" : "DAL"); m.SetFloat("_Strony", rodz == 1 ? 2 : 0); m.SetFloat("_A2C", rodz == 1 ? 0 : 1);
            m.SetFloat("_Wiatr", p[0]); m.SetFloat("_Przeswit", p[1]); m.SetFloat("_Od", p[2]); m.SetFloat("_Do", p[3]); m.SetFloat("_R", p[4]); m.SetVector("_H", new Vector4(p[5], p[6], 0, 0)); m.SetFloat("_Wys", p[7]);
        }
        n = r.ReadInt32(); l.siatki = new Mesh[n]; l.matSiatki = new int[n][];
        for (int i = 0; i < n; i++)
        {
            int v = r.ReadInt32(); var m = l.siatki[i] = new Mesh { name = "las" + i, indexFormat = IndexFormat.UInt32, vertices = V3(F(v * 3)), normals = V3(F(v * 3)) }; var u = F(v * 2); var a = F(v); var uv = new Vector2[v]; var ao = new Vector2[v];
            for (int q = 0; q < v; q++) { uv[q] = new Vector2(u[q * 2], u[q * 2 + 1]); ao[q] = new Vector2(a[q], 0); }
            m.uv = uv; m.uv2 = ao; int s = r.ReadInt32(); m.subMeshCount = s; l.matSiatki[i] = new int[s]; for (int q = 0; q < s; q++) { l.matSiatki[i][q] = r.ReadInt32(); m.SetIndices(I(r.ReadInt32()), MeshTopology.Triangles, q); }
            m.UploadMeshData(true);
        }
        n = r.ReadInt32(); var poz = new System.Collections.Generic.List<Las.Poziom>();
        for (int i = 0; i < n; i++)
            for (int k = r.ReadInt32(); k > 0; k--)
            {
                var p = new Las.Poziom { siatka = r.ReadInt32(), kom = new Las.Komorka[r.ReadInt32()], od = r.ReadSingle(), doo = r.ReadSingle() }; poz.Add(p);
                for (int q = 0; q < p.kom.Length; q++) p.kom[q] = new Las.Komorka { start = r.ReadInt32(), ile = r.ReadInt32(), cien = r.ReadInt32() == 1, g = new Bounds { center = V(), extents = V() } };
            }
        l.poziomy = poz.ToArray(); l.egz = F(r.ReadInt32() * 16); l.maska = r.ReadBytes(512 * 512); if (r.BaseStream.Position != r.BaseStream.Length) throw new Exception("las.bytes: zostaly dane"); return l;
    }

    void Czytaj()
    {
        if (r.ReadInt32() != 0x4B5A) throw new Exception("swiat.bytes: zly plik");
        srodek = new Vector2(r.ReadSingle(), r.ReadSingle()); pol = r.ReadSingle(); slonce = V(); wys = F(1025 * 1025);
        var sh = Resources.Load<Shader>("shadery/Obiekt"); int n = r.ReadInt32(); materialy = new Material[n];
        for (int i = 0; i < n; i++)
        {
            string tex = r.ReadString(); var k = F(4); float gl = r.ReadSingle(), me = r.ReadSingle(); int tryb = r.ReadInt32(); var m = new Material(sh);
            if (tex != "") { var x = Resources.Load<Texture2D>("tex/" + tex); if (!x) Debug.LogError("brak tekstury " + tex); m.SetTexture("_Tex", x); }
            m.SetVector("_Kolor", new Vector4(k[0], k[1], k[2], k[3])); m.SetFloat("_Gladkosc", gl); m.SetFloat("_Metal", me); m.SetFloat("_Prog", 0.42f);
            if (tryb != 0) { m.EnableKeyword("WYCIETE"); m.SetFloat("_A2C", 1); }
            materialy[i] = m;
        }
        n = r.ReadInt32(); siatki = new Mesh[n]; matSiatki = new int[n][];
        for (int i = 0; i < n; i++)
        {
            var m = new Mesh { name = r.ReadString(), indexFormat = IndexFormat.UInt32 }; int v = r.ReadInt32();
            m.vertices = V3(F(v * 3)); m.normals = V3(F(v * 3)); var u = F(v * 2); var uv = new Vector2[v]; for (int q = 0; q < v; q++) uv[q] = new Vector2(u[q * 2], u[q * 2 + 1]);
            m.uv = uv; m.SetUVs(1, V3(F(v * 3))); // vertex colours travel as plain numbers, so nothing converts them
            int s = r.ReadInt32(); m.subMeshCount = s; matSiatki[i] = new int[s];
            for (int q = 0; q < s; q++) { matSiatki[i][q] = r.ReadInt32(); m.SetIndices(I(r.ReadInt32()), MeshTopology.Triangles, q); }
            if (r.ReadInt32() == 1)
            {
                var j = I(v * 4); var w = F(v * 4); var b = new BoneWeight[v];
                for (int q = 0; q < v; q++) b[q] = new BoneWeight { boneIndex0 = j[q * 4], boneIndex1 = j[q * 4 + 1], boneIndex2 = j[q * 4 + 2], boneIndex3 = j[q * 4 + 3], weight0 = w[q * 4], weight1 = w[q * 4 + 1], weight2 = w[q * 4 + 2], weight3 = w[q * 4 + 3] };
                m.boneWeights = b;
            }
            m.RecalculateBounds(); siatki[i] = m;
        }
        n = r.ReadInt32(); grupy = new Grupa[n];
        for (int i = 0; i < n; i++)
        {
            var g = grupy[i] = new Grupa { nazwa = r.ReadString(), siatka = r.ReadInt32() }; int k = r.ReadInt32(); var f = F(k * 15); g.egz = new Egz[k];
            for (int q = 0; q < k; q++) { int o = q * 15; g.egz[q] = new Egz { r0 = W(f, o), r1 = W(f, o + 4), r2 = W(f, o + 8), kol = new Vector4(f[o + 12], f[o + 13], f[o + 14], 1) }; }
        }
        n = r.ReadInt32();
        for (int i = 0; i < n; i++) { string k = r.ReadString(); pojazdy[k] = new Pojazd { siatki = I(3), wieza = V(), lufa = V(), wylot = V() }; }
        n = r.ReadInt32(); zolnierze = new Zolnierz[n];
        for (int i = 0; i < n; i++)
        {
            var z = zolnierze[i] = new Zolnierz { siatka = r.ReadInt32() }; int k = r.ReadInt32(); z.rodzic = I(k); z.skala = V3(F(k * 3)); z.korzen = M(F(16), 0); var b = F(k * 16); z.wiazania = new Matrix4x4[k];
            for (int q = 0; q < k; q++) z.wiazania[q] = M(b, q * 16);
            siatki[z.siatka].bindposes = z.wiazania; int kl = r.ReadInt32(); z.klipy = new Klip[kl]; z.nazwy = new string[kl];
            for (int q = 0; q < kl; q++) { z.nazwy[q] = r.ReadString(); int f = r.ReadInt32(); z.klipy[q] = new Klip { klatki = f, d = F(f * k * 7) }; }
        }
        hz = r.ReadInt32(); n = r.ReadInt32(); jednostki = new Jednostka[n];
        for (int i = 0; i < n; i++) jednostki[i] = new Jednostka { id = r.ReadInt32(), strona = r.ReadInt32(), piechota = r.ReadInt32() == 1, ludzi = r.ReadInt32(), klucz = r.ReadString(), plik = r.ReadString() };
        klatek = r.ReadInt32();
        foreach (var j in jednostki) { j.poz = new Vector3[klatek]; j.kier = new float[klatek]; j.wieza = new float[klatek]; j.zyje = new float[klatek]; j.predkosc = new float[klatek]; j.ludzie = new Vector4[klatek * j.ludzi]; }
        for (int t = 0; t < klatek; t++)
            foreach (var j in jednostki)
            {
                j.poz[t] = V(); j.kier[t] = r.ReadSingle(); j.wieza[t] = r.ReadSingle(); j.zyje[t] = r.ReadSingle(); j.predkosc[t] = r.ReadSingle();
                for (int m = 0; m < j.ludzi; m++) j.ludzie[t * j.ludzi + m] = new Vector4(r.ReadSingle(), r.ReadSingle(), r.ReadSingle(), r.ReadSingle());
            }
        n = r.ReadInt32(); zdarzenia = new Zdarzenie[n];
        for (int i = 0; i < n; i++) zdarzenia[i] = new Zdarzenie { t = r.ReadSingle(), a = V(), b = V(), rozmiar = r.ReadSingle(), opoznienie = r.ReadSingle(), id = r.ReadInt32(), duzy = r.ReadInt32() == 1, typ = r.ReadString(), rodzaj = r.ReadString() };
        if (r.BaseStream.Position != r.BaseStream.Length) throw new Exception("swiat.bytes: zostaly dane");
    }

    static Vector4 W(float[] f, int o) => new(f[o], f[o + 1], f[o + 2], f[o + 3]);

    public float Ziemia(float x, float z)
    {
        float gx = Mathf.Clamp((x + 4096f) / 8f, 0, 1023.99f), gz = Mathf.Clamp((z + 4096f) / 8f, 0, 1023.99f); int i = (int)gx, j = (int)gz, o = j * 1025 + i; float fx = gx - i, fz = gz - j;
        return Mathf.Lerp(Mathf.Lerp(wys[o], wys[o + 1], fx), Mathf.Lerp(wys[o + 1025], wys[o + 1026], fx), fz);
    }
}
