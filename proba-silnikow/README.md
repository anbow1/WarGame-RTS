# Próba silników

Ta sama wieś i ta sama nagrana bitwa (120 s) z gry, narysowana w innym silniku.

- `narzedzia/eksport.cjs` – zapisuje mapę, modele i bitwę z działającej gry (`npx vite --port 5202`) do `dane/`.
- `narzedzia/przygotuj-godot.sh` – kopiuje dane, modele, tekstury i dźwięki do `godot/`.
- `godot/` – projekt Godot 4.8. Program na Windows: `godot --headless --path godot --export-release Windows` (albo `Linux`).
- Sterowanie: WSAD ruch, kółko zbliżenie, Q/E lub prawy przycisk obrót, C film, spacja pauza, 1/2/3 jakość, R od nowa, Esc koniec.
- Nowy las: `narzedzia/pobierz-las.py` ściąga oryginały, `wypiecz-las.py` i `wypiecz-runo.py` robią z nich lekkie wersje do `dane/las/` (`pip install numpy scipy pillow moderngl meshoptimizer`). Drzewo ma trzy poziomy szczegółów i zdjęcia z 16 stron na daleki plan.

Modele i tekstury lasu: Poly Haven (polyhaven.com), licencja CC0: fir_tree_01, pine_tree_01, tree_small_02, jacaranda_tree, fir_sapling_medium, island_tree_01, island_tree_02, fern_02, shrub_02, tree_stump_01, dead_tree_trunk, boulder_01, grass_medium_01, grass_medium_02, forrest_ground_01, forrest_ground_03.

## Unity

- `narzedzia/przygotuj-unity.py` – zamienia te same dane i modele na pliki dla Unity (`pip install numpy pillow`).
- Las: `narzedzia/unity_las.py` (wołane przez `przygotuj-unity.py`) bierze te same drzewa, runo i trawę z `dane/las/`. Miejsca wszystkich roślin są w `dane/las/miejsca.npz`; po zmianie lasu w Godocie zapisuje je `narzedzia/zapisz-miejsca.py ścieżka/do/godot`.
- `unity/` – projekt Unity 6000.3 (URP). `Buduj.Wszystko` ustawia projekt od zera i składa program na Windows i Linuxa.
- Buduje GitHub: `.github/workflows/silnik-unity.yml`, potrzebne sekrety repo `UNITY_LICENSE` (treść pliku `Unity_lic.ulf`), `UNITY_EMAIL`, `UNITY_PASSWORD`. Wynik: `program-unity`, `program-unity-linux` i `zdjecia-unity` przy przebiegu.
