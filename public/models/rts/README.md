# Modele jednostek (glTF)

Tu wrzucasz pliki `.glb` (albo `.gltf`) dla jednostek Żelaznej Kurtyny i wpisujesz je do
`models.json`. Jednostka bez pliku zostaje przy wbudowanym modelu z brył; czołgi M1A1 i T-72A
mają z bliska szczegółowe modele z Tanks, ale plik GLB ma przed nimi pierwszeństwo.

```json
{
  "bradley": { "file": "bradley.glb" },
  "hind":    { "file": "mi24.glb", "rotY": 180 },
  "ural":    { "file": "ural.glb", "scale": 0.01, "y": 0.1 }
}
```

- `file`: nazwa pliku w tym folderze,
- `scale`: opcjonalna skala; bez niej model jest skalowany do długości wbudowanego modelu,
- `rotY`: opcjonalny obrót w stopniach, jeśli model nie jest skierowany przodem w +Z,
- `y`: opcjonalne podniesienie w metrach,
- `length`: opcjonalna docelowa długość w metrach (zamiast długości wbudowanego modelu; `scale` ma pierwszeństwo),
- `nodes`: opcjonalne nazwy węzłów zamiast szukania po nazwie: `{ "turret": "...", "gun": "...", "rotor": "...", "tailRotor": "...", "tailAxis": "x" }`
  (`tailAxis` to oś wirnika ogonowego: `x`, `y` lub `z`, domyślnie `x`),
- `pivots`: opcjonalne punkty obrotu `{ "turret": [x,y,z], "rotor": [...], "tailRotor": [...] }` w układzie pliku, dla modeli,
  których części są na swoich miejscach, ale ich węzły nie leżą w osi obrotu.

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
| `m1` | Czołg M1A1 Abrams | NATO |
| `bradley` | BWP M2A2 Bradley | NATO |
| `m35` | Ciężarówka M35A2 | NATO |
| `m35s` | M35A2 z amunicją | NATO |
| `vulcan` | Plot. M163 Vulcan | NATO |
| `m106` | Moździerz samobieżny M106A2 | NATO |
| `cobra` | Śmigłowiec AH-1F Cobra | NATO |
| `t72` | Czołg T-72A | UW |
| `bmp2` | BWP BMP-2 | UW |
| `ural` | Ciężarówka Ural-375D | UW |
| `urals` | Ural-375D z amunicją | UW |
| `shilka` | Plot. ZSU-23-4 Szyłka | UW |
| `sani` | Moździerz 2S12 Sani (GAZ-66) | UW |
| `hind` | Śmigłowiec Mi-24W | UW |

Piechota (`usInf`, `sovInf`) jest rysowana instancjami i nie bierze plików GLB.
Pamiętaj o licencji modeli (np. CC-BY wymaga podania autora).

## Dołączone modele

`models.json` mapuje klucze jednostek (obecne i przyszłe, nowoczesne) na pliki: `mbt_west` (M1A2), `mbt_east` (T-90AM),
`ifv_west` (M2 Bradley), `ifv_east` (BMP-2), `heli_warden` (AH-64D), `heli_bulat` (Mi-28N), `cargo_truck` (M939; także dla
ciężarówek wschodnich — plik `staff_car` z repozytorium fps okazał się białym kombi, więc go nie dołączono),
`heli_hind` (Mi-35M, dla `hind`; `scale: 0.835`, wirniki rozdzielone skryptem `tools/blender/split_rotors.py`),
`jet_viper` (F-16, `jet_west`) i `jet_frogfoot` (Su-25, `jet_east`). Modele lądowe i śmigłowce mają `rotY: 180`
(patrzą w −Z) i `scale: 1` (są w metrach; poza `heli_hind`), natomiast samoloty mają `rotY: -90` (F-16) i `90` (Su-25) i są skalowane przez `length`.
