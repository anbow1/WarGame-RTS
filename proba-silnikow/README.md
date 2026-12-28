# Próba silników

Ta sama wieś i ta sama nagrana bitwa (120 s) z gry, narysowana w innym silniku.

- `narzedzia/eksport.cjs` – zapisuje mapę, modele i bitwę z działającej gry (`npx vite --port 5202`) do `dane/`.
- `narzedzia/przygotuj-godot.sh` – kopiuje dane, modele, tekstury i dźwięki do `godot/`.
- `godot/` – projekt Godot 4.8. Program na Windows: `godot --headless --path godot --export-release Windows` (albo `Linux`).
- Sterowanie: WSAD ruch, kółko zbliżenie, Q/E lub prawy przycisk obrót, C film, spacja pauza, 1/2/3 jakość, R od nowa, Esc koniec.

## Unity

- `narzedzia/przygotuj-unity.py` – zamienia te same dane i modele na pliki dla Unity (`pip install numpy pillow`).
- `unity/` – projekt Unity 6000.3 (URP). `Buduj.Wszystko` ustawia projekt od zera i składa program na Windows i Linuxa.
- Buduje GitHub: `.github/workflows/silnik-unity.yml`, potrzebne sekrety repo `UNITY_LICENSE` (treść pliku `Unity_lic.ulf`), `UNITY_EMAIL`, `UNITY_PASSWORD`. Wynik: `program-unity`, `program-unity-linux` i `zdjecia-unity` przy przebiegu.
