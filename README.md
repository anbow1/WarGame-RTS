# Żelazna Kurtyna — RTS z czasów zimnej wojny

Strategia czasu rzeczywistego w przeglądarce (Three.js + TypeScript). Starcie spotkaniowe,
sierpień 1985: NATO (zachód) przeciw Układowi Warszawskiemu (wschód) na mapie 8 × 8 km.
Mechanika pochodzi z gry Tanks: balistyka pocisków (opór, superelewacja, wyprzedzenie) i model
pancerza (grubość w linii strzału `t / cos θ`, rykoszety, spadek penetracji z odległością).

```bash
npm install
npm run dev        # http://localhost:5173/
npm test           # testy symulacji
npm run build      # wersja do wdrożenia w dist/
```

## Gra

**Pole walki** — generowane z ziarna: wzgórza i grzbiety, rzeka z mostami i brodami, wsie i
miasteczko (5 punktów kontrolnych), drogi prowadzone po terenie, lasy, pola, sady.

**Jednostki** — M1A1, BWP M2A2 Bradley, ciężarówki M35, piechota zmechanizowana (Dragon, km),
M163 Vulcan, moździerze M106A2, M35 z amunicją, AH-1F Cobra; po drugiej stronie T-72A, BMP-2,
Ural-375D, piechota zmotoryzowana (RPG-7, PKM), ZSU-23-4 Szyłka, moździerze 2S12 Sani, Ural z
amunicją, Mi-24W. Piechota jedzie ciężarówkami lub w BWP, a po wysadzeniu walczy pieszo.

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

Czołgi M1A1 i T-72A mają z bliska szczegółowe modele (z gry Tanks), piechota z bliska jest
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
