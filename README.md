# Żelazna Kurtyna — współczesny RTS

Strategia czasu rzeczywistego w przeglądarce (Three.js + TypeScript). Starcie spotkaniowe,
2025: NATO (zachód) przeciw Rosji (wschód) na mapie 8 × 8 km.
Mechanika pochodzi z gry Tanks: balistyka pocisków (opór, superelewacja, wyprzedzenie) i model
pancerza (grubość w linii strzału `t / cos θ`, rykoszety, spadek penetracji z odległością).

```bash
npm install
npm run dev        # http://localhost:5173/
npm test           # testy symulacji
npm run build      # wersja do wdrożenia w dist/
```

## Gra w przeglądarce

Każdy push na `main` publikuje grę pod adresem **https://anbow1.github.io/WarGame-RTS/**
(`.github/workflows/web.yml` buduje grę i wypycha `dist/` na gałąź `gh-pages`; jednorazowa
konfiguracja na GitHubie: *Settings* → *Pages* → *Build and deployment* → *Deploy from a branch*
→ `gh-pages` / `(root)`). Service worker (`src/rts/ui/offline.ts`, `tools/pwa/`) pobiera pliki
gry przy pierwszej wizycie, dzięki czemu gra działa później bez internetu i sama dociąga
aktualizacje.

- **iPad / iPhone:** otwórz adres w Safari z internetem → **Udostępnij** → **Do ekranu początkowego**.
  Uruchamiana z ikony działa na pełnym ekranie i offline.

## Program na Windows i Linuxa

Katalog `godot/` to pełna gra w silniku Godot: lepsza grafika, obie kampanie, szkolenie i tryb „Za sterami”
(czołg, śmigłowiec, dron). Zasady są te same co w przeglądarce. `.github/workflows/godot.yml` buduje ją na
GitHubie, instaluje na próbę na obu systemach, a uruchomiony na `main` wkłada pliki do wydania
**https://github.com/anbow1/WarGame-RTS/releases/tag/pc** (instalator i zip na Windows, `.deb` i `tar.gz` na Linuxa).

Starszy program na Windows (`desktop/`, gra z przeglądarki we własnym oknie, Electron) jest wycofany i nie trafia
do wydań. `.github/workflows/windows.yml` buduje go tylko ręcznie.

## Gra

**Pole walki** — generowane z ziarna: wzgórza i grzbiety, rzeka z mostami i brodami, wsie i
miasteczko (5 punktów kontrolnych), drogi prowadzone po terenie, lasy, pola, sady.

**Jednostki** — M1A2 SEPv3, BWP M2A4 Bradley, ciężarówki FMTV, piechota zmechanizowana (Javelin, M249),
M-SHORAD, moździerze Stryker M1129, HEMTT z amunicją, AH-64E Apache; po drugiej stronie T-90M, T-72B3M, BMP-2M,
KAMAZ-5350, piechota zmotoryzowana (RPG-7V2, Metis-M1, PKM), Pancyr-S1, moździerze 2S34 Chosta, KAMAZ z
amunicją, Ka-52. Piechota jedzie ciężarówkami lub w BWP, a po wysadzeniu walczy pieszo.

**Dowodzenie** — jak w Marchland: pojedyncze jednostki albo zgrupowania (G) w szyku (kolumna,
linia, klin); przeciągnięcie PPM wyznacza front i kierunek; marsz albo bieg (B); ruch bojowy (F).

**Rozpoznanie** — mgła wojny: linia wzroku po terenie, lasach i zabudowie; wykrycie zależy od
sylwetki, osłony, ruchu i błysku strzału. Ostatnie znane pozycje wroga zostają jako „?”.

**Wsparcie** — śmigłowce szturmowe, naloty (N), ostrzał artylerii spoza mapy (K, Shift+K dym),
moździerze (J, Shift+J dym), granaty dymne pojazdów (M), ciężarówki z amunicją. Dym zasłania
widoczność i zrywa naprowadzanie ppk.

**Menu w grze** (Esc lub ☰) — zapis i wczytanie, nowa gra, głośność.

**Dotyk** — stuknięcie zaznacza / wydaje rozkaz (2× — bieg), przytrzymanie i przeciągnięcie
wyznacza front, jeden palec przesuwa mapę, dwa przybliżają i obracają.

Pełna lista klawiszy jest w grze, w menu głównym („Sterowanie”).

## Modele

Czołgi M1A2, T-90M i T-72B3M mają z bliska szczegółowe modele (z gry Tanks), piechota z bliska jest
pozowana. Własne modele glTF dla dowolnej jednostki wrzuca się do `public/models/rts/` — opis
w [`public/models/rts/README.md`](public/models/rts/README.md).

## Kod

```
src/rts/
  map/       teren, drogi, nawigacja
  sim/       symulacja 30 Hz: ruch, walka, rozpoznanie, zgrupowania, rozkazy, wsparcie,
             zaopatrzenie, AI dowódcy, lotnictwo, zapis gry
  render/    teren z LOD, lasy, modele jednostek (bryły, modele szczegółowe, glTF), efekty, dźwięk
  ui/        kamera, mysz i klawiatura, dotyk, symbole APP-6, panele
src/game, src/render, src/core
             części wspólne z Tanks: model czołgu, materiały, balistyka, pancerz, losowanie
tests/       mapa, pancerz, bitwa AI kontra AI, lotnictwo, rozkazy, wsparcie, zapis, glTF
```

Projekt wydzielony z repozytorium `anbow1/tanks` (gałąź `ccr-d4dc918c-leeooc`), gdzie jest
pełna historia zmian.
