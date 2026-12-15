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
| 7 | Misja 6 "Likwidacja kotła": morale, poddanie się, jeńcy, przebicie z kotła, paliwo | do zrobienia |
| 8 | Misja 7 "Mostki": zniszczalny most, misja w dwóch fazach, AI odsieczy | do zrobienia |
| 9 | Balans całej kampanii po kolei | do zrobienia |

Stan testów po etapie 6: 285 na 285.

## Następny krok: model mostu (do misji 7)

- Wybrany model: **"Bridge Decay Stages, #PBR#"** autora yronthal, CC BY,
  https://sketchfab.com/3d-models/bridge-decay-stages-pbr-55a40875b0c14b1ab8021850a236b9c9
  Ma 3 wersje w jednym pliku: cały, uszkodzony, zawalony z gruzem. Każda około 3300 trójkątów. Model zrobiony przez AI (Meshy).
- Zapasowy: "Concrete Bridge (low poly)" autora derfmode, CC BY, 7800 trójkątów, bez wersji zniszczonej (trzeba by wyciąć środkowy łuk z pobranego modelu).
- Użytkownik pobiera plik GLB do `tools/blender/external/downloads/` (ten folder nie jest w repo).
- Przygotowanie: skrypt Blendera w stylu `tools/blender/prep_depots.py`: rozdzielić 3 wersje, ustawić skalę i oś, zapisać do `public/models/rts/` z plikiem `.json` i wpisem w `models.json`, dopisać autora do `CREDITS.md`.
- Most w Mostkach ma w grze około 50 m długości, pokład na wysokości 2,6 m (`map.bridges`). Teraz most jest tylko namalowany na ziemi (`render/groundRoads.ts`, `render/groundColor.ts`), więc to będzie pierwszy model mostu w 3D.

## Sprawy otwarte

- Użytkownik jeszcze nie zdecydował, czy zostaje silniejszy Poprad (8 Piorunów, przeładowanie 2,5 s, plus WKM) i RPG-7 skuteczne na miękkie cele (zmiany z misji 3).
- Misja 5: zgrupowanie Północ często traci ponad połowę sił. Poziom trudny nie był testowany osobno.
- Lista kampanii pokazuje "Dostępna" przy każdej odblokowanej misji, nawet gdy postęp to misja 1.
- Beczki w składzie paliwa (misja 4) są bardzo ciemne.
- Później: animacja pojazdów (koła, gąsienice, zawieszenie, wieża, wirniki, rampy), tanio dla wydajności.

## Wnioski z pracy z wykonawcami (Gemini przez agy)

- Gemini ma twardy limit 30 minut. Dłuższe strojenie balansu kończy się przekroczeniem czasu.
- Dobrze działa podział: najpierw mechanika z testami, osobno dane misji i test balansu z limitem około 18 minut.
- Gdy skryptowany test balansu utknie, najpierw sprawdź samemu, czemu (np. pojazd zablokowany na domu), a potem daj wykonawcy jedną wąską poprawkę.
- Wykonawcy: wszystkie komendy na pierwszym planie, bez zadań w tle (zawieszają przebieg).
