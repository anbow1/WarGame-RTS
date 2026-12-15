# Notatka dla następnej sesji (stan na 2026-12-15)

Ta notatka przenosi wiedzę z sesji na Windows do sesji na Ubuntu. Przeczytaj ją przed pracą nad grą.

## Jak rozmawiać z użytkownikiem

- Po polsku, prostymi słowami, krótkie zdania. Najpierw odpowiedź, potem krótkie punkty.
- Bez wstępów i bez opisywania, co po kolei robisz. Bez półpauz (em dash).
- Jedno pytanie naraz: opcje jako punkty i jedna polecana opcja z powodem.
- Gdy użytkownik ma coś zrobić, podawaj jeden krok naraz.
- Gdy coś się psuje: co się zepsuło, co to znaczy dla niego, co robisz dalej (po jednym zdaniu).
- Commit i push tylko na wyraźną zgodę ("Tak, wyślij" / "Wyślij"). Nigdy nie commituj `.claude/launch.json`.

## Zasady projektu

- **Tylko pobrane modele.** Każdy pojazd, część i rekwizyt ma pochodzić z pobranego modelu (Sketchfab, CC BY itp.). Nie budujemy modeli z brył w Blenderze ani proceduralnie w three.js. Wolno: zmniejszać liczbę trójkątów, przemalować, dzielić i łączyć części pobranych modeli. Autorów wpisujemy do `public/models/rts/CREDITS.md`.
- **iPad 7** gra na ustawieniu grafiki "minimalna". Pilnuj pamięci i liczby trójkątów.
- Gra jest PWA i wgrywa się na GitHub Pages przy każdym pushu na `main` (https://anbow1.github.io/WarGame-RTS/).
- Testy: `npx tsc --noEmit -p . && npx vitest run` (pełny zestaw trwa około 4,5 minuty).

## Zasady gry ustalone przez użytkownika

- Artyleria i moździerze zaczynają z wstrzymanym ogniem.
- Każdy strzał pośredni odkrywa strzelającego (moździerz 25 s, działa i wyrzutnie 40 s). Wróg odpowiada ogniem kontrbateryjnym i dronami.
- Drony nisko (poniżej 40 m): strzela do nich piechota (słabo), BWP i plot. Drony wysoko: tylko plot, plus słaby ogień działek BWP. Czołgi nie strzelają do dronów.
- APS mają tylko czołgi, po 2 ładunki. Zatrzymuje też drony FPV, ale nie strome nurkowanie z góry.
- Kampania jest dla Polski I dla NATO. Każda misja musi działać i mieć test balansu dla obu stron.
- Wsparcie lotnicze jest na żądanie, z limitem i czasem odnowienia na misję, a nie kupowane za punkty.
- Testy balansu: 4 ziarna na stronę. Rozsądna gra wygrywa 8 na 8, nieostrożna przegrywa co najmniej raz. Test misji 1 nadal przechodzi 8 na 8.

## Postęp kampanii (plan w `docs/PLAN-MISJI.md`)

| Etap | Misja | Stan |
|---|---|---|
| 2-3 | Misja 2 "Utrzymaj Lipnik", zapis kampanii, uzupełnienia | wysłane |
| 4 | Misja 3 "Konwój" | wysłane (dbdd635) |
| 5 | Misja 4 "Rajdy na magazyny": magazyny, alarm i odwód, patrole, Apache na żądanie | wysłane (a620501) |
| 6 | Misja 5 "Okrążenie": dwa zgrupowania, cel `encircle`, kontratak, kocioł odcięty od zaopatrzenia | wysłane (2e32693) |
| 7 | Misja 6 "Likwidacja kotła": morale, poddanie się, jeńcy, przebicie z kotła, paliwo, dane misji, test balansu | gotowe, czeka na wysłanie |
| 8 | Misja 7 "Mostki": zniszczalny most, misja w dwóch fazach, AI odsieczy | do zrobienia |
| 9 | Balans całej kampanii po kolei | do zrobienia |

Stan testów po etapie 6: 285 na 285.

## Model mostu (gotowy)

- `public/models/rts/bridge.glb` z modelu "Bridge Decay Stages, #PBR#" (yronthal, CC BY). Trzy węzły: `intact`, `damaged`, `destroyed` (środkowe przęsło wycięte i opuszczone do rzeki).
- Skrypt: `blender -b --python tools/blender/prep_bridge.py -- --preview-dir tools/blender/out`. Blender 5.3 z snap (`/snap/bin/blender`).
- W grze: `render/bridgeView.ts`, a `WorldView.setBridgeState(index, stan)` przełącza wersję. Szare klocki zostają tylko do czasu wczytania modelu.
- `findBridges` pomija drugi most w tym samym miejscu (wcześniej mapy miały podwójne mosty).
- Następny krok: misja 6 albo mechanika zniszczalnego mostu do misji 7.

## Misja 6 (stan)

- Mechanika w 420630d. Dane misji w `missions.ts` (`m6-kociol`): grupy Północ i Południe, stała grupa Wschód (2 Abramsy i Borsuk) przy Mostkach, 2 Kraby i Homar z wstrzymanym ogniem.
- Kocioł zamknięty od startu (`pocket.startHeld`). Jednostki z `fixed: true` dochodzą też w kampanii, obok ocalałych.
- Test balansu `tests/rts-mission6-balance.test.ts`: rozsądna gra 8 na 8, nieostrożna przegrywa 8 na 8.
- Wróg nie przenosi ocalałych z misji 5. Ma stały skład, zapasy zmniejsza wynik misji 4 (`applyEnemySupply`).

## Interfejs (2026-12-15)

- Przycisk pauzy obok menu, prędkość gry w menu gry.
- Panel "Posiłki" i panel celów misji zwijają się po kliknięciu nagłówka (wybór zapisany w localStorage).
- Mapa taktyczna mniejsza o 1/3 boku.
- `src/rts/ui/hud.ts` ma bajt NUL w linii 54. Narzędzie Edit go nie otworzy, edytuj skryptem Python.

## Sprawy otwarte

- Użytkownik jeszcze nie zdecydował, czy zostaje silniejszy Poprad (8 Piorunów, przeładowanie 2,5 s, plus WKM) i RPG-7 skuteczne na miękkie cele (zmiany z misji 3).
- Misja 5: zgrupowanie Północ często traci ponad połowę sił. Poziom trudny nie był testowany osobno.
- Misja 6: rozsądna gra traci 9 do 16 z 21 jednostek, a kocioł pada w 6 do 12 minucie, często przed drugim przebiciem. Poziom trudny nie był testowany.
- Lista kampanii pokazuje "Dostępna" przy każdej odblokowanej misji, nawet gdy postęp to misja 1.
- Beczki w składzie paliwa (misja 4) są bardzo ciemne.
- Później: animacja pojazdów (koła, gąsienice, zawieszenie, wieża, wirniki, rampy), tanio dla wydajności.

## Wnioski z pracy z wykonawcami (Gemini przez agy)

- Gemini ma twardy limit 30 minut. Dłuższe strojenie balansu kończy się przekroczeniem czasu.
- Dobrze działa podział: najpierw mechanika z testami, osobno dane misji i test balansu z limitem około 18 minut.
- Gdy skryptowany test balansu utknie, najpierw sprawdź samemu, czemu (np. pojazd zablokowany na domu), a potem daj wykonawcy jedną wąską poprawkę.
- Wykonawcy: wszystkie komendy na pierwszym planie, bez zadań w tle (zawieszają przebieg).
