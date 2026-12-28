using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

/// <summary>Sets the project up from nothing and builds the Windows and Linux programs: -executeMethod Buduj.Wszystko.</summary>
public static class Buduj
{
    const string Ust = "Assets/Ustawienia";

    [MenuItem("Proba/Przygotuj")]
    public static void Przygotuj()
    {
        Directory.CreateDirectory(Ust); PlayerSettings.colorSpace = ColorSpace.Linear; PlayerSettings.productName = "ZelaznaKurtyna-Unity"; PlayerSettings.companyName = "Proba"; PlayerSettings.runInBackground = true;
        PlayerSettings.fullScreenMode = FullScreenMode.FullScreenWindow; PlayerSettings.defaultScreenWidth = 1600; PlayerSettings.defaultScreenHeight = 900; PlayerSettings.resizableWindow = true;
        PlayerSettings.SetScriptingBackend(UnityEditor.Build.NamedBuildTarget.Standalone, ScriptingImplementation.Mono2x);
        PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.StandaloneWindows64, false); PlayerSettings.SetGraphicsAPIs(BuildTarget.StandaloneWindows64, new[] { GraphicsDeviceType.Direct3D11, GraphicsDeviceType.Direct3D12 });
        PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.StandaloneLinux64, false); PlayerSettings.SetGraphicsAPIs(BuildTarget.StandaloneLinux64, new[] { GraphicsDeviceType.Vulkan });

        // renderer: Forward+, ambient occlusion from depth
        var r = ScriptableObject.CreateInstance<UniversalRendererData>(); AssetDatabase.CreateAsset(r, Ust + "/Renderer.asset"); r.renderingMode = RenderingMode.ForwardPlus;
        r.postProcessData = AssetDatabase.LoadAssetAtPath<PostProcessData>("Packages/com.unity.render-pipelines.universal/Runtime/Data/PostProcessData.asset"); if (!r.postProcessData) throw new Exception("brak PostProcessData");
        var ao = ScriptableObject.CreateInstance<ScreenSpaceAmbientOcclusion>(); ao.name = "SSAO"; AssetDatabase.AddObjectToAsset(ao, r); AssetDatabase.TryGetGUIDAndLocalFileIdentifier(ao, out string _, out long id);
        Ustaw(ao, ("m_Settings.Source", 0), ("m_Settings.Intensity", 2.2f), ("m_Settings.Radius", 1.2f), ("m_Settings.DirectLightingStrength", 0.2f), ("m_Settings.Falloff", 400f), ("m_Settings.Samples", 0));
        var sr = new SerializedObject(r); Dodaj(sr, "m_RendererFeatures").objectReferenceValue = ao; Dodaj(sr, "m_RendererFeatureMap").longValue = id; sr.ApplyModifiedPropertiesWithoutUndo(); EditorUtility.SetDirty(r);

        var a = UniversalRenderPipelineAsset.Create(r); AssetDatabase.CreateAsset(a, Ust + "/URP.asset");
        Ustaw(a, ("m_RequireDepthTexture", true), ("m_SupportsHDR", true), ("m_HDRColorBufferPrecision", 1), ("m_MSAA", 4), ("m_MainLightShadowmapResolution", 8192), ("m_ShadowDistance", 900f), ("m_ShadowCascadeCount", 4),
            ("m_Cascade4Split", new Vector3(0.06f, 0.18f, 0.45f)), ("m_SoftShadowsSupported", true), ("m_SoftShadowQuality", 3), ("m_ShadowDepthBias", 1f), ("m_ShadowNormalBias", 1f), ("m_ColorGradingMode", 1), ("m_AdditionalLightsPerObjectLimit", 8));
        GraphicsSettings.defaultRenderPipeline = a; AssetDatabase.SaveAssets();

        var s = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single); new GameObject("Gra").AddComponent<Gra>(); EditorSceneManager.SaveScene(s, "Assets/Proba.unity"); EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene("Assets/Proba.unity", true) };
        AssetDatabase.SaveAssets(); AssetDatabase.Refresh();
    }

    static SerializedProperty Dodaj(SerializedObject o, string pole) { var p = o.FindProperty(pole) ?? throw new Exception("brak pola " + pole); p.arraySize = 1; return p.GetArrayElementAtIndex(0); }

    static void Ustaw(UnityEngine.Object o, params (string, object)[] pola)
    {
        var s = new SerializedObject(o);
        foreach (var (n, v) in pola)
        {
            var p = s.FindProperty(n); if (p == null) { Debug.LogError("PROBA brak pola " + n); continue; }
            switch (v) { case bool b: p.boolValue = b; break; case int i: p.intValue = i; break; case float f: p.floatValue = f; break; case Vector3 w: p.vector3Value = w; break; }
        }
        s.ApplyModifiedPropertiesWithoutUndo(); EditorUtility.SetDirty(o);
    }

    static bool Program(BuildTarget t, string plik)
    {
        var w = BuildPipeline.BuildPlayer(new BuildPlayerOptions { scenes = new[] { "Assets/Proba.unity" }, locationPathName = plik, target = t, targetGroup = BuildTargetGroup.Standalone, options = BuildOptions.CompressWithLz4HC });
        Debug.Log($"PROBA {t}: {w.summary.result}, {w.summary.totalSize / 1048576} MB, bledow {w.summary.totalErrors}, {plik}"); return w.summary.result == BuildResult.Succeeded;
    }

    public static void Wszystko()
    {
        try
        {
            string cel = "build/ZelaznaKurtyna-Unity.exe"; var arg = Environment.GetCommandLineArgs(); int k = Array.IndexOf(arg, "-customBuildPath"); if (k >= 0) cel = arg[k + 1];
            Przygotuj(); foreach (var f in Directory.GetFiles("Assets/Resources/shadery", "*.shader")) { var sh = AssetDatabase.LoadAssetAtPath<Shader>(f); if (!sh || ShaderUtil.ShaderHasError(sh)) { foreach (var m in ShaderUtil.GetShaderMessages(sh)) Debug.LogError($"PROBA {f}({m.line}): {m.message}"); throw new Exception("shader " + f); } }
            bool ok = Program(BuildTarget.StandaloneWindows64, cel);
            // the Linux program goes to a folder beside the Windows one
            ok &= Program(BuildTarget.StandaloneLinux64, Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(Path.GetFullPath(cel))), "StandaloneLinux64", "ZelaznaKurtyna-Unity.x86_64")); EditorApplication.Exit(ok ? 0 : 1);
        }
        catch (Exception e) { Debug.LogException(e); EditorApplication.Exit(1); }
    }
}

/// <summary>Textures: normal maps stay plain numbers, big ground pictures keep their size.</summary>
class Import : AssetPostprocessor
{
    void OnPreprocessTexture()
    {
        if (!assetPath.Contains("Resources/tex/")) return; var t = (TextureImporter)assetImporter; t.maxTextureSize = 4096; t.mipmapEnabled = true; t.streamingMipmaps = false; t.anisoLevel = 8; t.npotScale = TextureImporterNPOTScale.None;
        t.sRGBTexture = !assetPath.Contains("_nrm"); t.alphaIsTransparency = assetPath.EndsWith(".png") && t.sRGBTexture; t.textureCompression = TextureImporterCompression.CompressedHQ; t.wrapMode = assetPath.Contains("ziemia_") || assetPath.Contains("calosc") || assetPath.Contains("lej") || assetPath.Contains("las_c_") ? TextureWrapMode.Clamp : TextureWrapMode.Repeat;
    }
}
