# Modele jednostek (glTF)

Tu wrzucasz pliki `.glb` (albo `.gltf`) dla jednostek Żelaznej Kurtyny i wpisujesz je do
`models.json`. Jednostka bez pliku zostaje przy wbudowanym modelu z brył; czołgi M1A2, T-90M i T-72B3M
mają z bliska szczegółowe modele z Tanks, ale plik GLB ma przed nimi pierwszeństwo.

```json
{
  "m2a4": { "file": "ifv_west.glb" },
  "ka52": { "file": "heli_ka52.glb", "rotY": 0 },
  "mi28": { "file": "heli_bulat.glb", "rotY": 180 },
  "kamaz": { "file": "cargo_truck.glb", "scale": 1 }
}
```

- `file`: nazwa pliku w tym folderze,
- `scale`: opcjonalna skala; bez niej model jest skalowany do długości wbudowanego modelu,
- `rotY`: opcjonalny obrót w stopniach, jeśli model nie jest skierowany przodem w +Z,
- `y`: opcjonalne podniesienie w metrach,
- `bright`: opcjonalny mnożnik jasności materiałów (nadpisuje automatyczną korektę albedo),
- `length`: opcjonalna docelowa długość w metrach (zamiast długości wbudowanego modelu; `scale` ma pierwszeństwo),
- `nodes`: opcjonalne nazwy węzłów zamiast szukania po nazwie: `{ "turret": "...", "gun": "...", "rotor": "...", "tailRotor": "...", "tailAxis": "x" }`
  (`tailAxis` to oś wirnika ogonowego: `x`, `y` lub `z`, domyślnie `x`),
- `pivots`: opcjonalne punkty obrotu `{ "turret": [x,y,z], "rotor": [...], "tailRotor": [...] }` w układzie pliku, dla modeli,
  których części są na swoich miejscach, ale ich węzły nie leżą w osi obrotu,
- `trackAxis`: opcjonalna oś przewijania tekstury gąsienic (`"u"` albo `"v"`, domyślnie `"v"`), dla materiałów których nazwa pasuje do `/track|gusen|tread/i`,
- `trackScroll`: opcjonalna prędkość przewijania tekstury gąsienic w jednostkach UV na metr jazdy (domyślnie `0.25`; znak ujemny odwraca kierunek).

Obok pliku może leżeć `<nazwa>.json` (pivoty zapisane przez narzędzia do przygotowania modeli): `turretPivot`, `gunPivot`,
`hub`, `tailHub`, `hinges`. Takie części mają wierzchołki wokół własnego punktu obrotu; loader ustawia je na miejscu
i obraca wokół tego punktu (lufa jedzie razem z wieżą, wirniki kręcą się wokół piasty).

Klucze, których gra nie zna (stare albo przyszłe), są pomijane po cichu. Dodatkowe klucze `jet_west` i `jet_east` zastępują
model samolotu nalotu danej strony (`length`: domyślnie 16 m i 20 m); podwozie jest ukrywane.
Tekstury mogą być w KTX2 (`KHR_texture_basisu`; dekoder w `public/basis/`), siatki w meshopt.
Autorzy modeli: `CREDITS.md` (i sekcja „Autorzy modeli” w menu gry).

Model ustawia się sam: środek na środku jednostki, spód na ziemi. Węzły o nazwach zawierających
`turret` (lub `wieza`), `gun` / `barrel` (`lufa`), `rotor` (`wirnik`) i `tail_rotor` (`ogon`) są
obracane razem z jednostką: wieża wokół osi pionowej, wirnik nośny w poziomie, ogonowy wokół X.
Punkt obrotu wieży to początek układu jej węzła. Wraki dostają materiał spalenizny.

| klucz | jednostka | strona |
|---|---|---|
| `m1a2` | Czołg M1A2 SEPv3 | NATO |
| `m2a4` | BWP M2A4 Bradley | NATO |
| `fmtv` | Ciężarówka M1083 FMTV | NATO |
| `hemtt` | HEMTT z amunicją | NATO |
| `mshorad` | Plot. M-SHORAD | NATO |
| `m1129` | Moździerz Stryker M1129 120 mm | NATO |
| `ah64` | Śmigłowiec AH-64E Apache | NATO |
| `t90m` | Czołg T-90M Proryw | RU |
| `t72b3m` | Czołg T-72B3M | RU |
| `bmp2m` | BWP BMP-2M Biereżok | RU |
| `bmp3` | BWP BMP-3 | RU |
| `kamaz` | Ciężarówka KAMAZ-5350 | RU |
| `kamazS` | KAMAZ-5350 z amunicją | RU |
| `pancyr` | Plot. Pancyr-S1 | RU |
| `chosta` | Moździerz 2S34 Chosta | RU |
| `ka52` | Śmigłowiec Ka-52 | RU |
| `mi28` | Śmigłowiec Mi-28NM (w rezerwie) | RU |

Piechota (`usInf`, `ruInf`) jest rysowana instancjami i nie bierze plików GLB.
Pamiętaj o licencji modeli (np. CC-BY wymaga podania autora).

## Dołączone modele

`models.json` mapuje klucze jednostek (obecne i starsze) na pliki: `mbt_west` (M1A2), `mbt_east` (T-90AM),
`ifv_west` (M2 Bradley), `ifv_east` (BMP-2), `ifv_bmp3` (BMP-3), `heli_warden` (AH-64D), `heli_ka52` (Ka-52), `heli_bulat` (Mi-28NM, w rezerwie), `cargo_truck` (M939; także dla
ciężarówek rosyjskich — plik `staff_car` z repozytorium fps okazał się białym kombi, więc go nie dołączono),
`heli_hind` (Mi-35M; `scale: 0.835`, wirniki rozdzielone skryptem `tools/blender/split_rotors.py`),
`jet_viper` (F-16C, `jet_west`) i `jet_frogfoot` (Su-25SM3, `jet_east`). Modele lądowe i śmigłowce mają `rotY: 180`
(patrzą w −Z) i `scale: 1` (są w metrach; poza `heli_hind`), natomiast samoloty mają `rotY: -90` (F-16) i `90` (Su-25) i są skalowane przez `length`.

## Budynki

W podkatalogu `buildings/` leżą trzy zestawy budynków w formacie glTF (`rural.glb`, `brown.glb`, `down.glb`) oraz ich katalogi JSON (`rural.json`, `brown.json`, `down.json`), wczytywane asynchronicznie w tle po pokazaniu mapy (do czasu wczytania — lub w razie błędu — widoczne są domyślne bryły proceduralne).

Każdy węzeł w pliku `.glb` nosi nazwę `<prefiks>_<NN>` i zawiera jeden budynek wyśrodkowany w osiach X/Z ze spodem na `y = 0` (przesunięcie węzła w pliku służy wyłącznie rozłożeniu budynków w rzędzie i jest ignorowane). Katalog JSON ma postać tablicy obiektów `{ name, w, d, h, tris, guess }`, gdzie `w` (X), `d` (Z) i `h` (Y) to wymiary w metrach, a `guess` to sugerowany typ budynku.

Typy budynków (`Building.kind`) i przypisane im zestawy:

| `kind` | typ na mapie | używane warianty |
|---|---|---|
| `0` | dom jednorodzinny (2 kondygnacje) | `rural` (`guess = 0`) oraz mniejsze domy z `brown` |
| `1` | stodoła / szopa / garaż | `rural` (`guess = 1`) |
| `2` | blok mieszkalny (4–5 kondygnacji) | `brown` |
| `3` | sklep / pawilon (płaski dach) | `rural` (`guess = 3`), `down` (`guess = 3`) oraz niskie budynki z `down` |
| `4` | magazyn / hala przemysłowa | `rural` (`guess = 4`) |
| `5` | kościół | brak modelu GLB — rysowany proceduralnie (nawa z dachem dwuspadowym i wieża z ostrosłupem o wysokości `tower`) |
| `6` | wieżowiec (9–11 kondygnacji) | `down` (`guess = 6`, awaryjnie `guess = 2`) |
| `7` | kamienica / szeregowiec (3 kondygnacje) | `brown` |

Dobór wariantu dla każdego budynku jest deterministyczny (hash współrzędnych `x, z`): spośród kandydatów pasujących do typu (a gdy brak kandydatów — spośród wszystkich wariantów) wybierane są 3 najlepiej dopasowane rozmiarowo według miary `|log(w_b/w_v)| + |log(d_b/d_v)| + 0.5·|log(h_b/h_v)|` dla obrotu `0°` i `90°` (zamiana `w`/`d`), po czym hash losuje jeden z nich. Model jest skalowany w X/Z do obrysu na mapie (z ograniczeniem proporcji do `[0.75, 1.33]` względem skali jednorodnej) i w Y średnią skal X/Z, osadzany na najniższym narożniku terenu (`heightAt`) obniżonym o `0.3 m` z `0.5 m` cokołem i rysowany przez `InstancedMesh`. Autorzy modeli: `buildings/CREDITS.md` (oraz „Autorzy modeli” w menu gry).
