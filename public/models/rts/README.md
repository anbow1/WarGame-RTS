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
- `y`: opcjonalne podniesienie w metrach.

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
