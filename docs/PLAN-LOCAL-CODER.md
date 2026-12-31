# Plan zadań dla local-codera (stan na 2026-12-30)

Plan na wszystko, co zostało. Zadania są małe i idą po kolei. Claude na komputerze użytkownika zleca je local-coderowi pojedynczo, sprawdza wynik i dopiero wtedy daje następne.

## Jak zlecać

1. Zacznij od świeżego `main` i osobnej gałęzi na zadanie. Uruchom `npm ci`.
2. Sprawdź `list_backends` i `claude_usage`, wybierz wykonawcę. Zadania z oznaczeniem **L** są dla modelu lokalnego, **G** dla mocniejszego (Gemini), **C** robi sam Claude, bo trzeba ocenić obraz albo podjąć decyzję.
3. Wklej wykonawcy „Nagłówek zlecenia” i jedno zadanie. Nic więcej.
4. Po wykonawcy zawsze obejrzyj `git diff`, sam uruchom testy z zadania i dopiero potem przyjmij pracę.
5. Commit, wysłanie i scalenie tylko za zgodą użytkownika. Scalenie z `main` samo podmienia stronę; pliki wydania `pc` buduje się tylko na żądanie (`godot.yml`).

Limity z doświadczenia: Gemini ma 30 minut na przebieg, więc strojenie i mechanika to osobne zlecenia. Wszystkie komendy na pierwszym planie, bez zadań w tle.

### Nagłówek zlecenia (wklejać zawsze)

```
Projekt: WarGame-RTS, TypeScript + three.js + Vite, testy vitest. Program na PC to Godot (folder godot/), zasady ma wspólne z src/rts.
Przeczytaj: CLAUDE.md, docs/HANDOFF.md (rozdział podany w zadaniu), potem pliki z zadania.
Zasady:
- Zmieniaj tylko pliki potrzebne do zadania. Bez przeróbek i sprzątania przy okazji.
- Nie buduj modeli z brył ani w kodzie, ani w Blenderze. Wolno tylko przerabiać modele pobrane (CC BY, CC0).
- Nie osłabiaj i nie wyłączaj testów. Gdy test nie przechodzi, popraw kod albo zgłoś powód.
- Liczby do strojenia trzymaj w config.ts albo w stałych na górze pliku, nie w środku kodu.
- Zasady gry nie mogą używać Math.random ani czasu zegara, tylko sim.rng i sim.time (zapis musi grać dalej tak samo).
- Nowy stan w zasadach musi przejść zapis i wczytanie (src/rts/sim/save.ts).
- Nie rób commita, nie wysyłaj, nie dotykaj .claude/launch.json.
- Komendy uruchamiaj na pierwszym planie.
Na koniec: npx tsc --noEmit -p . oraz testy z zadania. Podaj wynik testów słowo w słowo i listę zmienionych plików.
```

### Wspólny odbiór każdego zadania

- `npx tsc --noEmit -p .` bez błędów.
- Testy z zadania, a przed scaleniem cały `npx vitest run`.
- Po zmianie w `src/rts/sim`, `config.ts` lub `src/rts/most`: `tools/godot/zasady.sh linux` (potrzebny `bun`), bo program na PC ma własną kopię zasad.
- Nowa rzecz na ekranie ma być w przeglądarce i w Godocie, chyba że zadanie mówi inaczej.
- Krótki wpis w `docs/HANDOFF.md`.

### Mierzenie równowagi

`bun tools/balans/bitwy.ts 2025,pl,meeting,1 42,nato,attack,0` gra bitwy komputer kontra komputer. Zestaw podstawowy to mapy 2025 i 42 (Polska) oraz 7 i 11 (NATO). Cztery bitwy to za mało na wniosek: przed zmianą i po zmianie zagraj co najmniej 12 (ostatnia liczba w zadaniu to ziarno losowania, np. `42,pl,meeting,0,5`). Najwyżej dwie bitwy naraz.

## Kolejność

| Nr | Zadanie | Kto | Zależy od |
|---|---|---|---|
| 1 | Równowaga bitew bez baz: pomiar | L | |
| 2 | Równowaga bitew bez baz: poprawka | G | 1 |
| 3 | Misja 5 na zwykłym poziomie | G | |
| 4 | Gracz widzi, że wróg niszczy dowóz | L | |
| 5 | Ruchome gąsienice MT-LB | C + L | |
| 6 | Osobne modele ciężarówek | C + L | |
| 7 | Osobne modele Apache i Cobry | C + L | |
| 8 | Polska i NATO razem: zasady | G | 2 |
| 9 | Polska i NATO razem: menu i widok | G | 8 |
| 10 | Termowizja w przeglądarce | G, ocena C | |
| 11 | Pełni żołnierze na „ultra” w przeglądarce | C + L | |
| 12 | Kopane okopy | C | model do znalezienia |
| 13 | Wnętrza domów | C | model do znalezienia |

## Zadania

### 1. Równowaga bitew bez baz: pomiar (L)

- **Problem:** w bitwach spotkaniowych bez baz, na mapach 2025, 42, 7 i 11, Rosja wygrywa 4 z 4. To mała próba.
- **Zrób:** zagraj 24 bitwy `meeting` bez baz i te same 24 z bazami: 4 mapy, na każdej ziarna losowania 1 do 6. Zapisz tabelę do `docs/POMIAR-BITWY.md`: mapa, strona, kto wygrał, czas, jednostki na końcu.
- **Nie zmieniaj** kodu gry.
- **Gotowe, gdy:** tabela ma 48 wierszy i jest policzone, ile wygrywa każda strona z bazami i bez.
- **Decyzja po pomiarze:** jeśli Zachód bez baz wygrywa od 40 do 60% bitew, zadanie 2 odpada.

### 2. Równowaga bitew bez baz: poprawka (G)

- **Cel:** każda strona wygrywa od 40 do 60% z 24 bitew bez baz. Z bazami wynik ma się nie zmienić o więcej niż 10 punktów procentowych.
- **Pliki:** `START_FORCE` i `PACKAGES` w `src/rts/config.ts`, wybór zakupów w `src/rts/sim/ai.ts`.
- **Zrób:** najpierw znajdź przyczynę: czego Zachodowi brakuje, na co komputer wydaje punkty, kto traci więcej i czym. Potem jedna wąska zmiana. Zacznij od wyboru zakupów komputera albo sił startowych.
- **Nie zmieniaj** osiągów pojazdów (pancerz, przebicie, zasięg), bo na nich stoją testy wszystkich misji. Poprad i RPG-7 zostają bez zmian (decyzja użytkownika).
- **Testy:** `tests/rts-battle.test.ts`, `tests/rts-siege.test.ts`, `tests/rts-base.test.ts`, potem wszystkie `rts-mission*-balance`.

### 3. Misja 5 na zwykłym poziomie (G)

- **Problem:** w „Okrążeniu” zgrupowanie Północ często traci ponad połowę sił.
- **Pliki:** dane misji 5 (`m5-okrazenie`) w `src/rts/campaign/missions.ts`, test `tests/rts-mission5-balance.test.ts`.
- **Zrób:** najpierw zmierz straty obu zgrupowań na 10 ziarnach dla Polski i 10 dla NATO. Potem złagodź samą północ na zwykłym: słabszy pierwszy opór albo późniejszy kontratak. Nie ruszaj poziomu trudnego.
- **Gotowe, gdy:** Północ traci średnio mniej niż 45%, rozsądna gra wygrywa 10 z 10 dla obu stron, nieostrożna nadal przegrywa co najmniej raz.
- **Testy:** `rts-mission5-balance`, `rts-campaign-chain`, `rts-mission-strength`. Limit czasu jednego przebiegu: 18 minut.

### 4. Gracz widzi, że wróg niszczy dowóz (L)

- **Problem:** gdy ginie ciężarówka z dowozem, gracz nie wie, że przepadły punkty.
- **Pliki:** `src/rts/sim/haul.ts`, meldunki `sim.message` i radio (`src/rts/render/radioSound.ts`, `src/rts/ui`), test `tests/rts-base-haul.test.ts`.
- **Zrób:** meldunek „Stracono dowóz: N PD” dla właściciela, najwyżej raz na 30 s. Kolejne straty w tym czasie dolicz do następnego meldunku. Ciężarówka wracająca pusta nie daje meldunku.
- **Gotowe, gdy:** nowe testy sprawdzają treść, przerwę 30 s, brak meldunku dla pustej i zapis gry w środku przerwy. Meldunek widać też w Godocie (idzie tą samą drogą co inne).

### 5. Ruchome gąsienice MT-LB (C + L)

- **Problem:** `ew_mtlb.glb` (wóz zakłócania) nie ma pasa, który może się przesuwać.
- **Pliki:** `public/models/rts/ew_mtlb.glb`, `public/models/rts/models.json`, wzór: `tools/blender/slim_tracked.py` i `tools/blender/t72.py`, zasada `trackScroll` w `HANDOFF.md`.
- **Zrób (C):** z pobranego modelu MT-LB (link w `docs/ASSETY.md`) wydziel pas jako osobną siatkę z obrazkiem powtarzanym wzdłuż pasa. Węzeł `mast` i jego siatka mają zostać jak są.
- **Zrób (L):** dopisz `trackScroll` dla obu wpisów z `ew_mtlb.glb` i dodaj MT-LB do testu mierzącego pasy w `tests/rts-model-files.test.ts`.
- **Gotowe, gdy:** test pasa przechodzi, plik nie urósł o więcej niż 20%, zdjęcie z jazdy wygląda dobrze w obu wersjach.

### 6. Osobne modele ciężarówek (C + L)

- **Problem:** HEMTT, FMTV, M35 i Ural używają jednego pliku `cargo_truck.glb`.
- **Szukaj:** Objaverse i Sketchfab, tylko CC BY 4.0 albo CC0, bez „NC”, bez modeli wyciągniętych z gier. Znany kandydat: Ural-4320 (davidbroutian). HEMTT i FMTV trzeba znaleźć.
- **Zrób (C):** wybierz modele i pokaż użytkownikowi zdjęcia przed wstawieniem.
- **Zrób (L):** odchudź skryptem `tools/blender/slim_wheeled.py` do rozmiaru podobnego do `truck_jelcz.glb`, wpisz do `models.json`, dopisz autora do `public/models/rts/CREDITS.md`, przygotuj wersję dla Godota (`tools/godot/przygotuj.sh`).
- **Testy:** `rts-model-files`, `rts-glb`, `rts-texture-budget`, `rts-vehicle-anim`.

### 7. Osobne modele Apache i Cobry (C + L)

- **Zamknięte 31 grudnia 2026:** Apache ma własny model, a Cobry nie ma w grze; wpis `cobra` usunięty z `models.json`.
- **Problem:** `ah64` i `cobra` mają ten sam plik `heli_warden.glb`.
- **Zrób:** tak samo jak w zadaniu 6. Śmigłowiec potrzebuje osobnych węzłów wirnika głównego i ogonowego (`tools/blender/split_rotors.py`) oraz zgodnych miejsc na rakiety i działko.
- **Dodatkowe testy:** `rts-air`, a w Godocie `godot/tests/crew.gd` z `only=heli`, bo śmigłowcem można latać osobiście.

### 8. Polska i NATO razem: zasady (G)

- **Cel:** w potyczce strona zachodnia może być „Polska i NATO”. Gracz ma skromne siły startowe obu armii i może kupować pakiety obu.
- **Pliki:** `src/rts/config.ts` (`Faction`, `packagesFor`, `START_FORCE`), `src/rts/sim/launch.ts`, `src/rts/sim/save.ts`, `src/rts/sim/ai.ts`, `src/rts/sim/haul.ts`, `src/rts/most/battle.ts`, `src/rts/most/protocol.ts`.
- **Zrób:** nie dodawaj nowej wartości do `Faction`, bo zależą od niej nazwy, głosy, mundury i modele. Dodaj do potyczki pole `ally?: Faction` i pozwól sklepowi oraz siłom startowym czytać obie armie. Łączna wartość sił startowych ma być równa dzisiejszym siłom jednej armii (różnica do 5%).
- **Kampania bez zmian.** Stare zapisy bez `ally` muszą się wczytać.
- **Testy:** nowy plik `tests/rts-ally.test.ts` (siły startowe, sklep, zapis, stary zapis), do tego `rts-save`, `rts-most`, `rts-battle`. Równowaga: 12 bitew, wygrane od 40 do 65%. Najpierw dodaj tę stronę do `tools/balans/bitwy.ts`.

### 9. Polska i NATO razem: menu i widok (G)

- **Cel:** wybór „Polska i NATO” w menu potyczki w przeglądarce i w Godocie.
- **Pliki:** menu w `src/rts/main.ts` i `index.html`, sklep w `src/rts/ui`, wczytywanie modeli `matchUnitKeys` w `src/rts/render/glbModels.ts`, w Godocie skrypty menu i sklepu (`HANDOFF.md`, etap J5).
- **Zrób:** sklep dzieli pakiety na dwie grupy z nagłówkami „Polska” i „NATO”. Każda drużyna ma mundur i głosy swojej armii.
- **Uwaga na iPada 7:** na „minimalnej” dochodzą modele drugiej armii. Zmierz pamięć tekstur testem `rts-texture-budget`. Jeśli limit jest przekroczony, na „minimalnej” ukryj ten wybór.

### 10. Termowizja w przeglądarce (G, ocena obrazu C)

- **Stan:** Godot ma termowizję pod klawiszem T w widoku za sterami. Przeglądarka nie ma widoku za sterami, więc termowizja ma być filtrem zwykłej kamery i widoku drona.
- **Pliki:** `src/rts/render/post.ts`, `atmosphere.ts`, `unitView.ts`, `infantryView.ts`, `wreckMaterial.ts`, wzór: `Weather.heat()` w `godot/weather.gd` i `godot/lens.gdshader`.
- **Zrób:** przycisk na ekranie i klawisz F9 (wszystkie litery są zajęte, T to w przeglądarce punkt zbiórki). Otoczenie szare, pojazdy, ludzie i ogień jasne. Tylko poziomy „wysoka” i „ultra”, bo niższe nie mają obróbki obrazu. Dopisz klawisz do pomocy.
- **Nie zmieniaj zasad:** wroga widać tylko wtedy, gdy zasady go wykryły.
- **Gotowe, gdy:** włączenie i wyłączenie nie zostawia śladów na zwykłym obrazie, a koszt na „wysokiej” to najwyżej 1 dodatkowe przejście obrazu.

### 11. Pełni żołnierze na „ultra” w przeglądarce (C + L)

- **Stan:** przeglądarka ma ludzi po około 4 tys. trójkątów, program na PC po około 11 tys. (`godot/people/*.glb`).
- **Zrób:** `tools/anim/lekko.py` ma robić drugi komplet plików tylko dla „ultra”, a `infantryModels.ts` ma go wczytywać wyłącznie na tym poziomie. Pozostałe poziomy nie mogą pobierać tych plików, także przez PWA (`tools/pwa`, `tests/rts-pwa.test.ts`).
- **Gotowe, gdy:** „ultra” na 5090 trzyma ponad 60 kl/s przy 100 żołnierzach z bliska, a rozmiar pobierania na innych poziomach się nie zmienił.

### 12. Kopane okopy (C)

- **Blokada:** brak dobrego modelu na wolnej licencji. Szukaj „trench”, „foxhole”, „dugout” (CC BY, CC0).
- **Gdy model się znajdzie:** zasady już są (`src/rts/sim/engineers.ts`, stanowiska saperów). Trzeba wymienić widok w `src/rts/render/fieldWorksView.ts` i w Godocie. Zagłębienie w ziemi można zrobić jak przy lejach (`decals.ts`).

### 13. Wnętrza domów (C)

- **Blokada:** domy z pobranych modeli są puste w środku i nie mają podłóg. Potrzebny jest zestaw domów z wnętrzem na wolnej licencji.
- **Propozycja:** nie robić tego przed zadaniami 1 do 11. W widoku z góry zysk jest mały, a na iPadzie koszt duży.

## Do sprawdzenia przez użytkownika

- Telefon: czy menu bazy się przewija i nie blokuje.
- iPad 7, „minimalna”: płynność przy dużym zbliżeniu.
- PC z 5090, „ultra”: wynik „Zmierz płynność”.
