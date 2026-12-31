# Notatka dla następnej sesji (stan na 2026-12-25)

Ta notatka przenosi wiedzę z sesji na Windows do sesji na Ubuntu. Przeczytaj ją przed pracą nad grą.

## Jak rozmawiać z użytkownikiem

- Po polsku, prostymi słowami, krótkie zdania. Najpierw odpowiedź, potem krótkie punkty.
- Bez wstępów i bez opisywania, co po kolei robisz. Bez półpauz (em dash).
- Jedno pytanie naraz: opcje jako punkty i jedna polecana opcja z powodem.
- Gdy użytkownik ma coś zrobić, podawaj jeden krok naraz.
- Gdy coś się psuje: co się zepsuło, co to znaczy dla niego, co robisz dalej (po jednym zdaniu).
- Commit i push tylko na wyraźną zgodę ("Tak, wyślij" / "Wyślij"). Nigdy nie commituj `.claude/launch.json`.

## Silnik

Użytkownik wybrał Godota (28 grudnia 2026). Plan etapów J1 do J8: [PLAN-GODOT.md](PLAN-GODOT.md). Zasady gry zostają w TypeScripcie, wersja w przeglądarce też zostaje.

## Co dalej

Wszystko, co zostało do zrobienia, rozpisane na małe zadania dla local-codera: [PLAN-LOCAL-CODER.md](PLAN-LOCAL-CODER.md).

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
| 7 | Misja 6 "Likwidacja kotła": morale, poddanie się, jeńcy, przebicie z kotła, paliwo, dane misji, test balansu | wysłane (eb838d5) |
| 8 | Misja 7 "Mostki": zniszczalny most, misja w dwóch fazach, AI odsieczy | wysłane (63949b6) |
| 9 | Balans całej kampanii po kolei | test całej kampanii przechodzi (PL i NATO 7/7), bez commita |

Stan testów po etapie 6: 285 na 285.

## Model mostu (gotowy)

- `public/models/rts/bridge.glb` z modelu "Bridge Decay Stages, #PBR#" (yronthal, CC BY). Trzy węzły: `intact`, `damaged`, `destroyed` (środkowe przęsło wycięte i opuszczone do rzeki).
- Skrypt: `blender -b --python tools/blender/prep_bridge.py -- --preview-dir tools/blender/out`. Blender 5.3 z snap (`/snap/bin/blender`).
- W grze: `render/bridgeView.ts`, a `WorldView.setBridgeState(index, stan)` przełącza wersję. Szare klocki zostają tylko do czasu wczytania modelu.
- `findBridges` pomija drugi most w tym samym miejscu (wcześniej mapy miały podwójne mosty).
- Misja 6 i zniszczalny most w misji 7 są gotowe (niżej).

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

## Misja 7 (stan na 2026-12-15, niewysłane)

Gotowe i przetestowane (nie ma jeszcze commita):
- Zniszczalny most: `src/rts/sim/bridges.ts`, włączany w misji przez `bridges: { destructible: true }`. Zniszczony most blokuje przejazd tylko w tej symulacji (`sim.navCostFor`), zabija jednostki na przęśle, zapis i wczytanie, grafika przez `setBridgeState`. Test: `tests/rts-bridges.test.ts`.
- Fazy misji: `phase` w celach i wyzwalaczach, `MissionDef.phases`, wyzwalacz `{ kind: 'phase', phase, delay }`, `hold` liczony od startu fazy, limit czasu fazy.
- Cel `protect` (most): zniszczenie mostu to porażka.
- Naloty na żądanie `support.air = { kind: 'jets', cooldown, aircraft: [{ id: 'f16', uses }, { id: 'f35', uses }] }`. F-16: 6 bomb, klawisz N. F-35A: 2 precyzyjne bomby, plot nie strzela przed zrzutem, klawisz P (M zajęty przez dymy), przycisk `#btn-air2`.
- Test: `tests/rts-mission-phases.test.ts`.

Zrobione 2026-12-15 (druga sesja, bez commita):
- Dane misji `m7-mostki` w `missions.ts`, `available: true`. Faza 1 (20 min): `clear` + `capture` Mostki, `protect` most. Faza 2 (25 min): `hold` + `protect`, posiłki K2 + Poprad + Narew (NATO: M1A2 + 2× M-SHORAD), 3 fale odsieczy (punkty trasy obok Olszyn i Zalesia, nie przez środek), ostrzał mostu co 5 min, Lancety. Gracz ma też stałą armatohaubicę (Krab/Paladin).
- Wróg w fazie 1 (poziom normalny): tylko zachodni brzeg (BMP-2M z drużyną, 2 drużyny, Kornet). Wschodni brzeg pusty. Poziom trudny dodaje drugi BMP-2M, drużynę, T-72B3M i 2 drużyny w domach za rzeką.
- Fale odsieczy: fala 2 to 2× T-90M + BMP-3 (północ) i BMP-2M (południe), fala 3 to 2× T-90M + Pancyr + BMP-3 (północ) i T-72B3M + BMP-3 (południe). Poziom trudny dokłada po jednym wozie.
- Nowy cel `airKills` (Narew lub M-SHORAD zestrzeli 3 drony albo samoloty), licznik w `MissionState.airKillsByKey`, zapis i wczytanie.
- SI: fale skryptowe działają też przy postawie `defend` (`ai.ts`).
- Most: most w Mostkach to dwie połówki spotykające się na środku rzeki. `Sim.routeOverBridges` w `sim.ts` prowadzi trasę przez końce mostu, żeby pojazd nie stawał w wodzie. Test w `tests/rts-bridges.test.ts`.
- `Sim.findPath`: gdy trasa omijająca ostrzał nie istnieje, jednostka jedzie zwykłą trasą (wcześniej stała).
- "Strzel i zmień stanowisko": rozkaz ostrzału gracza (`orderFireMission(..., { scoot: true })` z `controls.ts`) po ostatniej salwie odsyła moździerz lub działo 220 m w bok. Test w `tests/rts-counter-battery.test.ts`. SI wroga tego nie używa.
- Ślizganie pojazdów wzdłuż ścian domów (pomysł z repo marchland) w `movement.ts`: po odepchnięciu od ściany pojazd sunie wzdłuż niej w stronę jazdy. Blisko celu (40 m) nie sunie, wtedy działa zwykły objazd. Dodatek Gemini z przeskokiem punktu trasy psuł misję 5 i został usunięty.
- Straty w misji 7 (zmiana bez commita): Lancety na normalnym 2+1 zamiast 3+2 (trudny bez zmian). Odprawa fazy 2 radzi bronić się z domów zachodniego brzegu i chować plot. za domami. Skrypt testu broni się teraz z zachodniej połowy miasta (rzeka jako fosa), plot. stoi 650 m za mostem. Średnie straty rozsądnej gry spadły z około 70% do około 50% (3 do 11 z 13). Główne przyczyny strat: Kornety z BMP-2M fali 1 z 1,5 do 2,6 km, drony FPV piechoty, Lancety.
- Test balansu `tests/rts-mission7-balance.test.ts`: skrypt ostrzeliwuje domy z wrogiem, wsadza piechotę do domów, czyści zachodni brzeg, potem wjeżdża do miasta (zdobycie liczy się w 260 m od środka). Wynik: rozsądna gra 8/8, nieostrożna 0/8. Straty w fazie 2 są duże (5 do 12 z 13).

Nie skończone:
1. Misja 4: po zmianie ruchu `sensible pl s201` przegrywa (los walki: Rosomak unieruchomiony, trzy inne zniszczone przez T-72 spod Mostek z 1200 m). Próby przeróbki skryptu (rozpoznanie, czekanie za wzgórzem) pogarszały wynik, więc skrypt został bez zmian. Użytkownik zdecydował, żeby to zostawić.
2. Model F-35: gotowy, `jet_f35.glb` (F-35B od AF267, 12 tys. trójkątów, podwozie chowane przez hideGear).

## Test całej kampanii (etap 9, bez commita)

- Skrypty gracza z testów balansu są w `tests/scripts/missionN.ts` (`runMission(..., { setup, difficulty })`). Testy balansu tylko je wywołują, wyniki są identyczne jak przed przeniesieniem.
- `tests/rts-campaign-chain.test.ts` gra misje 1 do 7 po kolei jak prawdziwa gra: ocaleli przechodzą dalej, `recordMissionVictory`, naprawa, uzupełnienie, dozbrojenie i dokupienie pakietów za punkty. Jedno ziarno na stronę, około 3,5 minuty.
- Wynik: Polska i NATO wygrywają wszystkie 7 misji. W misji 7 gracz traci około połowy sił.
- Przeniesione siły nie są silniejsze od domyślnych: siła ocalałych (`forceStrength`: czołg 3, BWP 2, KTO 1,5, piechota, plot, moździerz i artyleria po 1) to 0,8 do 1,1 raza siły domyślnej. Liczba jednostek rośnie, bo minimum z `applyMissionFloor` dokłada brakujące role i dochodzą stałe jednostki misji. Misja 6 pada w 4 do 5 minut, ale tak samo szybko pada bez kampanii (test balansu: 5 do 11 minut).
- Zabezpieczenie (bez commita): `MissionDef.enemy.matchStrength`. Gdy w kampanii siła przeniesionych jednostek przekroczy podaną krotność siły domyślnej, wróg dostaje zawartość z poziomu trudnego (`hardForces`, fale, opóźnienia, `hardTimes` przebicia), a gracz dostaje komunikat. Flaga `MissionState.enemyHard` jest w zapisie. Ustawione: misja 5 na 1,5, misja 6 na 1,0 (w kampanii misja 6 prawie zawsze gra z wrogiem z poziomu trudnego, bo minimum sił dokłada jednostki). Test: `tests/rts-mission-strength.test.ts`.
- Zniszczone magazyny z misji 4 obniżają zapas wroga do 60% w misjach 5 i 6, jak w planie.

## Sprawy otwarte

- Poprad zostaje jak jest (8 Piorunów, strzał co 2,5 s, WKM), decyzja użytkownika z 2026-12-15. Odpowiednik NATO, M-SHORAD, ma mniej rakiet, ale działko 30 mm.
- RPG-7 zostaje skuteczne na miękkie cele (zmiana z misji 3), decyzja użytkownika z 2026-12-15.
- Misja 5 (2026-12-30): na zwykłym poziomie w Kamionce nie ma już zespołu ppk, stoi tam tylko na trudnym (`hardForces`). Północ traci średnio 30% (Polska) i 35% (NATO), wcześniej 50% i 36%, po 10 ziaren. Rozsądna gra wygrywa 10 z 10 dla obu stron. Skład wroga na trudnym jest bez zmian. Na trudnym Północ nadal traci około 60-70% (tylko 5 ziaren na stronę).
- Misja 6 (zmiana bez commita): morale w kotle spada wolniej (`morale.cutOffScale: 0.7`, nowe pole), przebicia o 4. i 8. minucie (trudny: 3,5. i 7.). Test balansu: 8/8, misja trwa 5 do 10 minut, oba przebicia w 7 z 8 gier. W kampanii (wróg z poziomu trudnego): 7,5 do 8 minut, wygrana.
- Poziom trudny (2026-12-15): test `HARD=1 npx vitest run tests/rts-hard-sweep.test.ts` (każda misja osobno, `HARD_ONLY=n`) i `HARD=1 npx vitest run tests/rts-campaign-chain.test.ts -t hard` (cała kampania, do 2 powtórek misji). Kampania na trudnym przechodzi dla PL i NATO (najwyżej 1 powtórka misji). Osłabione dodatki trudnego: m1 tylko +1 drużyna w mieście, m5 bez BMP-3 w kontrataku, m7 bez osłony na wschodnim brzegu. Straty na trudnym są wysokie (m2 około 8/9, m7 do 85%).
- Limit plot na wysokie drony: radarowe 5 km, przenośne 4 km (`DRONE.radarSamRange`, `manpadsSamRange`). Działka BWP na drony: `droneFcs` (Bradley 1,25, ZSSW-30 1,5, BMP 1,0).
- Misja 4: skrypt gracza (Gemini) zbiera cały oddział przed Borową. Wygrana wymaga 1 magazynu, oba to cel dodatkowy (opis celu poprawiony).
- Wydajność (2026-12-15): domy są instancjonowane osobno dla każdej komórki mapy 700 m (`BUILDING_CELL_M` w `buildingModels.ts`), a nie jednym obiektem na całą mapę. Trójkąty na klatkę spadły z około 3,9 mln do 0,4 do 0,6 mln, wywołania rysowania z około 430 do 135 do 270.
- Mosty (2026-12-15, `findBridges` w `mapgen.ts`): dwie połówki mostu przy mieście na rzece leżą na jednej prostej (`straightenHalves`), a dwa mosty w V z jednego punktu brzegu łączą się w jeden prosty most z prostymi dojazdami 25 m (`mergeFan`, `BRIDGE_APPROACH_M`). Punkt mostu w misji 7: `Mostki dx -14, dz -13`.
- Animacja pojazdów jest gotowa od 7d2cb9a (koła, gąsienice, zawieszenie, wieża, odrzut, rampy, wirniki, przechył śmigłowca). Rampy mają tylko modele z rampą w pliku (Stryker, Borsuk, Bradley).

## Szczegóły z bliska (2026-12-21, bez commita)

Porównanie ze zwiastunem gry Armata. Zmiany:
- Kamera (`ui/camera.ts`, `cameraPitch`): poniżej 110 m schodzi łagodnie do około 17° przy 18 m, widać horyzont. `roofClearY` podnosi kamerę nad dachy między nią a celem (łagodnie, bez skoków).
- Kurz za pojazdami (`effects.ts`, `dustParams`): dwa kłęby co 0,2 s (po jednym na gąsienicę), rośnie z prędkością, też na drogach gruntowych. Tylko "wysoka".
- Wybuchy według Tanks (`anbow1/tanks`, `src/game/effects.ts`): `explosionCore` (kula ognia, iskry z grawitacją, dym) i `debris` (grudy ziemi lub odłamki wraku). Ogień rysowany po dymie (`renderOrder`), żeby świecił przez kurz.
- Ślady gąsienic i kół oraz wypalenia (`render/decals.ts`, z Tanks `src/world/decals.ts`): pierścień instancji, wysyłane tylko nowe instancje. Ślady tylko w 900 m od celu kamery. "Minimalna" nie ma śladów, ma mało wypaleń.
- Auta w miastach (`render/parkedCars.ts`): 8 modeli z "Generic passenger car pack" (Comrade1280, CC BY, wersje `_lod2` z `anbow1/fps`, około 1450 trójkątów), w `public/models/rts/cars/`. Stoją przy krawężniku ulic miejskich. Gęstość: wysoka 0,32, niska 0,22, minimalna 0,1 (na mapie kampanii 219 / 146 / 70 aut). Pojazd wojskowy, który najedzie na auto, albo wybuch obok zostawia spłaszczony, spalony wrak (tylko grafika, symulacja aut nie zna).
- Tekstura ziemi z bliska: bez zmian, gra ma już zdjęcia Poly Haven (kafel 1,6 m, na "wysokiej" z mapami normalnych).
- "Wysoka" działa w chmurze, tylko bardzo wolno. Zrzuty rób na zbudowanej grze (`vite build` + `vite preview`), nie na serwerze dev, bo ten przeładowuje stronę przy każdej zmianie pliku. Płynności na prawdziwym sprzęcie nie da się tam zmierzyć.
- Niska kamera widzi horyzont, więc bez zabezpieczeń gra rysuje domy z całej mapy. Dlatego domy są w komórkach 220 m (`worldView.ts`, `HouseCell`): dalej niż `houseDistance` od kamery komórka to jedna prosta bryła. Przy zmianach kamery sprawdzaj liczbę trójkątów przy ziemi.

## Niebo, światło i pogoda

- `render/weather.ts`: wygląd pogody, wybór w menu (domyślnie "front burzowy"). Zasady walki w deszczu, mgle i nocą: niżej, pakiet B.
- `render/atmosphere.ts` (z `anbow1/tanks`): chmury na niebie, ich cienie sunące po ziemi i mgła gęstsza w dolinach. Wpięte w shadery three.js (`ShaderChunk`), bez dodatkowych przebiegów. `installAtmosphere` musi być wołane przed pierwszym materiałem.
- Tolerancja cieni słońca rośnie z wielkością teksla (`shadowBias`). Stała wartość 0,6 kasowała z bliska cień czołgu.
- Obróbka obrazu (`render/post.ts`), tylko "wysoka" i nie na iPadzie: cienie w zagłębieniach, poświata jasnych miejsc, bez drugiego rysowania sceny. Gdy gra przez 150 klatek ma średnio ponad 45 ms, sama się wyłącza. Adres z `?post` blokuje to wyłączanie (do zrzutów w chmurze). Cząstki piszą gotowe kolory ekranu, więc cofają mapowanie tonów (`HDR_OUTPUT`).
- "Niska" i "minimalna" nie mają map cieni: pod pojazdami jest ciemna plama (`contactShadow.ts`).
- Woda (`waterView.ts`): kolor i przezroczystość z głębokości dna, fale z prądem, piana przy brzegu.
- Ulice: przerywana linia środkowa (`roadMarks.ts`), przy burzy mokry asfalt (`Weather.wet`).
- Wieś (`farmProps.ts`): płoty wokół domów i przy drogach, betonowe przy zakładach, ciągniki, bele na ścierniskach. Modele CC BY w `public/models/rts/farm/`, pobrane ze zbioru Objaverse (`huggingface.co/datasets/allenai/objaverse`). Auta i te rekwizyty mają wspólną klasę `propField.ts`: pojazd wojskowy je tratuje, tylko grafika.
- Obrót domu: oś x to (cos, -sin), oś z to (sin, cos). Do odległości od domów używaj `map.buildingAt`.

## Skutki walki i taktyka przeciwnika (2026-12-24, pakiet A)

- Ruiny (`render/ruinView.ts`, modele w `public/models/rts/ruins/`): zburzony dom to jego własny model ucięty w shaderze na postrzępionej wysokości (`BREAK_GLSL`) plus gruz, belki, kominy i kawałki ścian. Liczba hałd: 5 / 3 / 1 na wysoka / niska / minimalna. Chmura kurzu przy zawaleniu: `effects.collapse`. Kościoły zostają całe.
- Dalekie, uproszczone domy mają kolory i dachy prawdziwych modeli (`buildings/looks.json`). Nowy zestaw domów wymaga dopisania kolorów, pilnuje tego `tests/rts-ruins.test.ts`.
- `pl_set.glb`: szyby są nieprzezroczyste. Materiał `KHR_materials_transmission` kazał three.js rysować całą scenę drugi raz, więc nie używaj go w modelach. Po zmianie z bliska w mieście jest o połowę mniej trójkątów (minimalna 668 tys. -> 333 tys. na klatkę).
- Dym i kurz niesie wiatr (`WIND`, `windShare` w `effects.ts`). Wraki mają rdzę, sadzę i popiół (`wreckMaterial.ts`).
- Leje (`decals.ts`, `addCrater`): zdjęcia Poly Haven, na wysokiej i niskiej z wypukłym brzegiem, na minimalnej płaskie (do 80). Trawa w lejach znika (`stampBare` w `grassView.ts`).
- Napisy miejscowości nie zachodzą na siebie, a okręgi celów znikają, gdy patrzy się na nie z boku (`ui/labels.ts`).
- Przeciwnik w potyczce (`sim/aiTactics.ts`, w misjach wyłączone): rozbita grupa stawia dym i cofa się, resztki dołączają do innych grup, desant wsiada przed dłuższą jazdą, a zajęte cele atakuje kilka grup naraz po ostrzale artylerii. Do 210. sekundy (`OPENING_S`) wszyscy ścigają się o wolne cele.
- Naprawione stare błędy ruchu: na części map potyczki (np. 3, 8, 9, 10, 77) ukośne mosty były zamknięte dla czołgów i kół (`linkBridge` w `gameMap.ts`), pojazd zepchnięty do rzeki zostawał tam na zawsze (`wayOut` w `movement.ts`), a grupa stała bez końca, gdy jeden pojazd utknął (`LAG_PATIENCE_S` w `groups.ts`).
- Wyjazd z zaułka między domami po wielu nieudanych próbach (`WEDGED_TRIES` w `movement.ts`) działa tylko w potyczce. W misji 4 pojazd, który dawniej utknął, wyjeżdżał pod ostrzał i test balansu przegrywał.

## Noc, pogoda, zakłócanie i saperzy (2026-12-24, pakiet B)

Wszystko działa tylko w potyczce. Misje mają zawsze zasady czystego dnia (`sim.mission !== null` albo pogoda `storm`), żeby nie ruszyć ich balansu.

- Zasady pogody: `sim/weatherRules.ts` (deszcz, mgła, noc; `storm`, `fair` i `dusk` niczego nie zmieniają). Wzrok, termowizja, drony, celność FPV, błoto. Zapis gry pamięta pogodę. Misja włączona przy pogodzie z zasadami wraca do frontu burzowego.
- Noc: strzał zdradza strzelca, moździerze i haubice mają pocisk oświetlający (`Order.light`, `sim.flares`). Oświetlony teren widać jak za dnia.
- Grafika: `render/weather.ts` (6 zestawów), `atmosphere.ts` (gwiazdy, księżyc, światła walki), `lightPools.ts` (pożary, wybuchy i flary świecą na ziemię: 10 / 6 / 4 światła na wysoka / niska / minimalna, wpięte w shader, bez świateł three.js), `rain.ts` (jedno wywołanie rysowania).
- Zakłócanie: `sim/jamming.ts`, klasa `ew`, jednostki `plEw`, `usEw`, `ruEw`. Działa po 6 s postoju. FPV traci łączność i spada (20% leci na światłowodzie i jest odporne), dron drużyny wraca, dron ze wsparcia nie widzi. Co 40 s wróg dostaje przybliżony namiar na nadajnik.
- Saperzy: `sim/engineers.ts`, jednostki `plSap`, `usSap`, `ruSap`. Pola minowe (tylko pojazdy), stanowiska z worków, naprawa gąsienic i działa stojących pojazdów, zdejmowanie min. Piechota i saperzy wykrywają cudze miny, znane pola są omijane przy wyznaczaniu drogi.
- Przeciwnik używa tego przez `sim/aiSpecial.ts` (zakup pakietów `special`, miny i stanowiska przy celach, naprawa, zakłócanie, ostrzał namierzonych nadajników, oświetlanie nocą).
- Widok min i worków: `render/fieldWorksView.ts`, modele w `public/models/rts/field/`. Cudze stanowisko widać dopiero, gdy ktoś z naszych miał je w polu widzenia.
- Wozy zakłócania: `ew_mtlb.glb` (Polska i Rosja) i `ew_hmmwv.glb` (USA). Węzeł `mast` to wysuwany maszt, gra skaluje go w pionie. Węzeł z siatką musi być jego dzieckiem, bo kwantyzacja zapisuje własną skalę w węźle siatki.
- Sprawdzone 2026-12-24: wszystkie testy, balans misji 1-7 i kampania, 5 bitew SI kontra SI (Polska 4, Rosja 1; 18-24 min).
- Naprawiony stary błąd: przy średnim oddaleniu znikał środek lasu (`forestView.ts`).

## Dźwięki, radio i nowe tryby (2026-12-24, pakiet C)

- Dźwięki: 53 nagrania ze zbioru FSD50K (CC0 i CC BY 3.0) w `public/sounds/`, razem 0,9 MB. Robi je `tools/sounds/make_sounds.py`, autorzy są w `public/sounds/CREDITS.md` i w tabeli w `index.html`. Co kiedy gra: `render/soundBank.ts`. Odtwarzanie: `render/sound.ts` (najwyżej 30 głosów naraz, daleki dźwięk jest cichszy i stłumiony). Gdy nagranie się nie wczyta, gra dawny dźwięk z syntezy.
- Meldunki radiowe: `ui/radio.ts` decyduje, co zameldować (kontakt, ostrzał, straty, brak amunicji i paliwa, trafienie celu), `render/radioSound.ts` robi szum i głos. Stuknięcie w meldunek albo Backspace przenosi kamerę na miejsce. W menu gry są cztery ustawienia. Głos polski pochodzi z urządzenia, a miejsce na prawdziwe nagrania to `RADIO_CLIPS`.
- Dźwięki i radio tylko patrzą na bitwę, niczego w niej nie zmieniają (pilnują tego testy).
- Tryby potyczki: `sim/siege.ts`, wybór w menu ("Rodzaj bitwy"). `sim.siege === null` to bój spotkaniowy i wszystkie misje.
  - Obrona: gracz trzyma trzy miejscowości, ma 3 min na przygotowanie, potem wróg naciera falami.
  - Natarcie: gracz ma 25 min na zdobycie trzech umocnionych miejscowości. Każda zdobyta pierwszy raz dodaje 7 min. Walka o punkt daje do 2 min dogrywki.
  - Punkt przejmuje też strona, która ma w nim dwukrotną przewagę, tylko wolniej. W boju spotkaniowym i misjach obecność wroga dalej blokuje przejęcie.
  - Liczby do strojenia są w `SIEGE`.
- Przeciwnik nacierający: `sim/aiSiege.ts` (zbiórka, ostrzał, szturm całością, odskok i ponowna próba). Broniący się używa zwykłej taktyki, ale liczą się dla niego tylko jego trzy punkty (`holdScore` w `ai.ts`).
- Naprawione stare błędy ruchu, w całej grze (`movement.ts`, testy w `rts-vehicle-stuck.test.ts`):
  - pojazd stawał na zawsze na krótkim stromym zboczu, bo wyznaczanie drogi uważało je za przejezdne, a ruch nie (`passable`),
  - kolumna posiłków blokowała się na krawędzi mapy, gdy punkt trasy leżał za pasem, do którego można wjechać (`steerGoal`),
  - dwa wozy obok siebie na moście blokowały się nawzajem, a wcięcia ukośnego pokładu liczyły się jako woda (`onDeck` w `gameMap.ts`),
  - rozkaz jazdy w miejsce zbyt strome nigdy się nie kończył (teraz pojazd staje obok i melduje koniec).
- Sprawdzone 2026-12-24: wszystkie testy, balans misji 1-7 i kampania. SI kontra SI: 8 bitew o miejscowości (atak 4, obrona 4; 32-44 min) i 3 boje spotkaniowe (Polska 2, Rosja 1; około 20 min). Nikt nie sprawdził jeszcze dźwięku na iPadzie.
- Do szukania takich zatorów: zapisz bitwę SI kontra SI (`saveGame`) i wypisz pojazdy, które mają trasę, a nie ruszają się przez 40 s.

## Program na Windows i grafika ultra (2026-12-25)

- Decyzja: zostajemy przy obecnym kodzie, bez przenosin na Unity, Unreal ani Godot. PC dostaje program i ustawienie „ultra”, przeglądarka i iPad zostają bez zmian.
- Program: katalog `desktop/` (Electron, osobny `package.json`, żeby nie obciążać budowy strony).
  - `main.cjs`: okno i własny adres `kurtyna://gra`, pliki gry z `dist/` podaje `gameFiles.cjs`. Zapisy są w `%APPDATA%\ZelaznaKurtyna`.
  - `preload.cjs` daje grze tylko dwie rzeczy: wyjście i pełny ekran. Używa ich `src/rts/ui/desktop.ts`, przyciski mają klasę `.desktop-only`.
  - `smoke.cjs`: próba (`--smoke=katalog`), uruchamia bitwę, robi zdjęcia i zapisuje `wynik.json`.
  - Próba przyjmuje też `--smoke-quality=ultra` i `--smoke-angle=d3d11-warp` (rysowanie przez Direct3D, jak u gracza).
  - `.github/workflows/windows.yml` buduje i sprawdza program na prawdziwym Windowsie. Robi dwie próby: „minimalna” i „ultra” przez Direct3D. Od 29 grudnia 2026 program jest wycofany (zastąpił go Godot, wydanie `pc`): przebieg uruchamia się tylko ręcznie i nie wkłada plików do żadnego wydania.
  - Program nie ma podpisu, więc Windows ostrzega o nieznanym wydawcy.
- Ultra (`RTS_QUALITY.ultra` w `scene.ts`), tylko do wyboru i tylko na komputerze (`ultraAllowed`):
  - dwie mapy cieni: ostra przy celu kamery i szeroka przed nią (`shadowBoxes`, `twoShadowMaps` w `atmosphere.ts`). Szeroką niesie drugie, czarne światło,
  - odbicia w rzece (`waterMirror.ts`): scena rysowana drugi raz spod wody, tylko gdy rzeka jest w kadrze i kamera jest nisko,
  - młode drzewa między dużymi (`youngTreeInCell`), tylko dla oka, zasady gry ich nie znają,
  - gęstsza i szersza trawa, dalej pełne drzewa, domy i żołnierze, więcej dymu i śladów,
  - obraz rysowany 1,4 raza większy niż okno, najwyżej 4K.
  - Gdy średnia klatka trwa ponad 33 ms, gra sama wyłącza odbicia i większy obraz (`easeUltra`), a potem w razie potrzeby obróbkę obrazu.
- Koszt (trójkąty na klatkę, wysoka → ultra): wieś z bliska 2,4 → 6,1 mln, rzeka 2,2 → 7,3 mln, miasteczko z góry 1,1 → 1,6 mln. Płynności na prawdziwej karcie graficznej nikt jeszcze nie zmierzył.
- Testy mają teraz wspólny limit 30 s (`vite.config.ts`). Domyślne 5 s nie starczało, gdy komputer robił coś jeszcze.

## Doświadczenie jednostek w kampanii (2026-12-25, pakiet E)

- Zasady w `src/rts/sim/experience.ts`. Punkty: za zniszczony cel (czołg 3, śmigłowiec 4, BWP, plot i artyleria 2, reszta 1), dron 1, samolot 4, magazyn 3, przeżyta wygrana misja 2.
- Stopnie: nowi, doświadczeni (4 punkty), weterani (10 punktów). Premie są małe (`SKILL`): rozrzut do 20% mniejszy, przeładowanie do 10% szybsze, lepsze wyprzedzenie, szybsze otrząśnięcie się z ognia, ciężarówki szybciej wydają zapas.
- Stopień (`Unit.rank`) ustala się na początku misji i nie zmienia się w bitwie. Potyczka, pojedyncze misje i wróg mają stopień 0, czyli dokładnie dawne liczby.
- Kto zadał cios: `Sim.attackerId`, ustawiane przez `asAttacker` wokół skutków pocisku, granatu, drona i serii. Pojazd, który się dopala, pamięta sprawcę (`burnedBy`). Nowy sposób zadawania obrażeń też trzeba tak owinąć.
- Uzupełnienie drużyny nowymi ludźmi zmniejsza jej punkty proporcjonalnie (`dilutedXp`), naprawa pojazdu nie.
- Widać to na znacznikach i pasku jednostek (jeden albo dwa złote szewrony), w panelu, w odprawie, na ekranie uzupełnień i po misji („awans”).
- Stare zapisy kampanii działają, jednostki zaczynają w nich od zera.

Przy okazji balansu na trudnym poziomie:

- Trudny poziom nie przechodził już w wersji z `main`: misja 4 dawała 1 wygraną na 8, tak samo przed pakietem A. Doświadczenie samo nie zmienia szans (misja 2 na trudnym: 4 wygrane na 10 z doświadczeniem, 3 na 10 bez).
- Misja 2 w kampanii: gracz dostaje co najmniej 3 czołgi (`minFloor.tank`), tyle samo co w pojedynczej misji.
- Misja 4 na trudnym: bez drugiego patrolu i bez BMP-2M w odwodzie. Zostają dwa czołgi w odwodzie.
- Nowa zasada wszędzie: gdy miejscowość jest sporna od 45 s, a nie widać w niej żadnego wroga, jednostki stojące do 150 m od zajętego domu znajdują ukrytą drużynę na 30 s (`searchHouses` w `src/rts/sim/battle.ts`). Bez tego jedna drużyna w domu za innymi domami blokowała zdobycie miasteczka bez końca.
- Naprawiony błąd wydajności: rozkaz ataku na cel, do którego nie ma drogi, szukał jej po całej mapie co klatkę symulacji. Teraz co 3 s (`headFor` w `src/rts/sim/orders.ts`).
- Skrypty testowe misji 4 i 5: na starcie sadzają pieszych do pustych wozów. Bez tego ocalałe drużyny szły na front pieszo.
- Skrypt misji 5 dodatkowo: zamawia posiłki za punkty z misji (BWP z drużyną dla słabszej grupy), po zdobyciu węzła obsadza domy, szuka drużyny ukrytej w domu. Przedtem NATO wygrywało tę misję, graną osobno na zwykłym, w około 7 grach na 10 i test przechodził tylko dzięki szczęśliwym ziarnom. Teraz 10 na 10. Wniosek: nowy test balansu sprawdzaj raz na 10 ziarnach, nie tylko na 4 z testu.

## Kampania rosyjska (2026-12-25, całość: strona rosyjska, misje R1 do R6)

- Plan i podział na etapy: `docs/PLAN-ROSJA.md`. Misje są w `src/rts/campaign/missionsEast.ts` (`MISSIONS_EAST`), spis z zablokowanymi w `CAMPAIGN_CATALOG_EAST`. Dodanie misji: dane plus `available: true`, resztę menu robi samo.
- Pole `faction` w zapisie, w starcie misji i w `MissionState.playerFaction` to zawsze strona ZACHODNIA (`WestFaction`): gracz w kampanii zachodniej, przeciwnik w rosyjskiej. Prawdziwą frakcję strony daje `factionOnSide(side, west)` z `roles.ts`. Siły wroga w misjach rosyjskich podaje się przez `unitsFor: { pl, nato }`.
- Kampania ma swój identyfikator (`CampaignId`: `west`, `east`) i osobny zapis (`CAMPAIGN_SAVE_KEYS`). Stare zapisy bez identyfikatora to kampania zachodnia. Która kampania, mówi `campaignOf(def)`.
- Nowe w danych misji: `fieldWorks` (pola minowe i okopy wroga, `hardOnly` tylko na trudnym) i rola `engineers`. Śmigłowiec na żądanie dla Rosji to Ka-52 (`SUPPORT_HELI`).
- Mi-28NM (`mi28`, `heli_bulat.glb`) zostaje w repozytorium w rezerwie, nieużywany przez sklep i misje; nie usuwać.
- Pojazd zaklinowany między domami wydostaje się sam także w misjach rosyjskich (`planDetour`). W zachodnich ta zasada jest dalej wyłączona, bo ich balans był strojony bez niej.
- Skrypty testowe: wspólne części w `tests/scripts/east.ts` (moździerze z pamięcią celów, drony FPV, zakupy), misja w `tests/scripts/missionR1.ts`.
- R1, wynik na 10 ziarnach (zwykły): przeciw Polsce 9 wygranych, przeciw NATO 10. Trudny: 3 na 8. Jazda wszystkim naraz po zaminowanej drodze przegrywa zawsze.
- Przy strojeniu: okopana drużyna w lesie nad drogą była za mocna na zwykłym (moździerze zużywały na nią cały zapas), dlatego okop został tylko na trudnym.
- Bateria wroga (R2): `battery` przy siłach wroga, kod w `campaign/battery.ts`. Działa mają `holdFire`, strzela nimi tylko ten kod: raz na sekundę szuka pojazdu, który stoi 25 s w obserwowanym kole albo jest widziany, oddaje jedną salwę i zmienia stanowisko. Haubica nie strzela bliżej niż 2 km.
- Wysadzenie mostu (R3): `demolition` w misji, kod w `campaign/demolition.ts`. Zegar rusza, gdy ktoś wejdzie do miasta albo padnie tam trafienie. Praca stoi, gdy saperzy są przygnieceni albo zabici, druga drużyna przejmuje robotę. Most niszczy `destroyBridge` z `sim/bridges.ts`. Po fazie zapasowi saperzy wracają na swój brzeg.
- Inne nowe pola danych: `hold: true` przy siłach wroga (SI ich nie rusza), w celu `clear` przesunięcie `dx`, `dz` i `occupy` (nasze jednostki muszą być w kole).
- Odprawa wymienia też jednostki `fixed` z dopiskiem „dołączy na miejscu” (`describeFixedForces`), w obu kampaniach.
- Ciężarówka z amunicją musi stać blisko moździerzy. W R3 stała 90 do 110 m od nich, moździerze szybko zostawały bez pocisków i rozsądny gracz przegrywał co czwartą grę.
- R2, wynik na 10 ziarnach (zwykły): przeciw Polsce 10, przeciw NATO 9. Trudny: 6 na 8. Postój na obserwowanej drodze przegrywa 3 gry na 4.
- R3, wynik na 8 ziarnach (zwykły): 8 i 8. Trudny: 3 na 8. Jedna kolumna główną drogą zawsze traci most.
- Nalot śmigłowców wroga (R4): akcja zdarzenia `heliRaid` (`at`, `count`, `hardCount`). Korzysta z tych samych przelotów co śmigłowce gracza (`launchHeliSortie`, `activeHeliSupports`), a SI ich nie przejmuje. Cel `heliKills` liczy tylko śmigłowce, nie drony.
- Kolumna wroga (R5): `enemyColumn` w misji, kod w `campaign/enemyColumn.ts`. Jazdę prowadzi wspólne `driveColumn` z `convoy.ts` (to samo co konwój gracza). Wozy wyjeżdżają po kolei z pierwszego punktu trasy. Zwiad, który zobaczy naszych bliżej niż 380 m, zatrzymuje kolumnę, ściąga eskortę i moździerze. Zniszczony wóz zatrzymuje na 25 s ciężarówki tuż za nim, potem wszystkie jadą z pełną prędkością. Ciężarówka, która dojedzie, znika z mapy i jest liczona.
- Cel `interdict` (`maxThrough`): najwyżej tyle ciężarówek może dojechać. Unieruchomiona ciężarówka liczy się jako zatrzymana. Misja trwa, dopóki jakaś ciężarówka jedzie.
- Skutek dla R6: `enemyColumn.supply` ustawia `save.enemySupply`: 0 ciężarówek daje 55% zapasów wroga, 3 dają 100%. Misja R6 musi mieć `applyEnemySupply: true`.
- Wsparcie `support.air.kind: 'lancet'`: dron leci na pojazd najbliżej wskazanego miejsca, a bez celu szuka sam.
- `player.leaveBehind: ['tank', 'artillery']`: te jednostki nie biorą udziału w misji i wracają w następnej (`splitLeftBehind`). Odprawa je wymienia.
- Przy strojeniu R5: z głębi lasu (dalej niż 30 m od skraju) nic nie widać, dlatego odprawa każe stanąć na skraju. Trasa ma punkty na prawdziwej drodze, inaczej ciężarówki skracały przez pola i jechały dwa razy wolniej.
- R4, wynik na 8 ziarnach (zwykły): przeciw Polsce 7, przeciw NATO 8. Trudny: 4 na 4. Wyjazd w pole naprzeciw falom przegrywa zwykle.
- R5, wynik na 8 ziarnach (zwykły): przeciw Polsce 8, przeciw NATO 7. Trudny: 4 na 4. Postój na drodze przed zwiadem przegrywa zawsze.
- R6, naloty Su-25: `MISSION_JETS.su25`. Panel wsparcia ma teraz pola `first` i `second` (drugie puste, gdy misja ma jeden typ samolotu), kolejność z `support.air.aircraft`.
- `counterattack.within`: odwód rusza też wtedy, gdy nasza jednostka lądowa zbliży się do środka miejscowości na tyle metrów. W R6 samo zajęcie Lipnika przychodziło za późno i czołgi stały bezczynnie.
- `player.artilleryAt`: haubice (także ocalałe) stoją na tyłach, bo nie strzelają bliżej niż 2 km. Minimum sił może wymagać roli `artillery`.
- Przy strojeniu R6: posterunek na wzgórzu musi stać dalej niż 60 m od lasu, inaczej drużyna sama się tam chowa. Wóz plot. stoi z `hold: true` w polu widzenia ze wzgórza, inaczej strąca każdy dron i nie da się go znaleźć.
- R6, wynik na 4 ziarnach na przeciwnika, od zera (zwykły): 4 i 4. Trudny: 5 na 8. Jazda prosto przez pola do miasta przegrywa zawsze.
- Cała kampania rosyjska: `tests/rts-campaign-chain-east.test.ts`, wspólny kod w `tests/scripts/chain.ts`. Zwykły poziom: 6 z 6 bez powtórek przeciw Polsce i NATO. Trudny (`HARD=1`, test pozwala na dwie powtórki misji): też 6 z 6 bez powtórek.
- Minimum sił (`applyMissionFloor`, obie kampanie) nie liczy wraków: pojazd poniżej 40% stanu, unieruchomiony albo z uszkodzonym działem i drużyna poniżej 40% ludzi nie zajmują miejsca świeżej jednostki. Wcześniej trzy czołgi po 20% dawały zero uzupełnień i misja 3 przegrywała w kampanii, choć osobno wygrywała.
- Pojazd zaklinowany między domami, gdy najbliższy punkt trasy jest zabudowany, szuka drogi do dalszych punktów, a w ostateczności przeciska się przez 20 s (`wayAhead`, `squeezeUntil`). Wcześniej czołgi z plutonu potrafiły zostać w Mostkach na zawsze. W kampanii zachodniej działa to dopiero po około 30 s w jednym miejscu (`WEDGED_TRIES_WEST`): szybsza pomoc zmieniała moment dojazdu wozów i psuła balans misji 4 i 5.

## Szkolenie (2026-12-25, pakiet G)

- Przycisk „Szkolenie” u góry menu. 19 krótkich kroków: kamera, zaznaczanie, ruch, pauza, prędkość, oddziały, front, desant, dron, moździerz, atak w ruchu, posiłki, obsadzenie domu. Na końcu zdobywa się Wólkę. Nie ma limitu czasu ani porażki, kroki można pominąć.
- Dane misji: `src/rts/campaign/trainingMission.ts` (`TRAINING`, poza spisami kampanii, ale zna ją `missionById`). Kroki i zasady: `src/rts/campaign/training.ts` (`LESSONS`: tekst dla myszy i dla dotyku, okrąg na mapie, przycisk do podświetlenia, warunek zaliczenia). Panel: `src/rts/ui/trainingPanel.ts`. Okrąg i strzałka: `Overlay.drawGuide` (`controls.guide`).
- Tekst zależy od tego, czy ostatnio użyto myszy, czy palca. Numer kroku jest w zapisie gry (`MissionState.lesson`).
- `Training.care` pilnuje, żeby nie dało się utknąć: stracone jednostki, dron i amunicja wracają. Wróg nie strzela przed krokiem „Uderz czołgami” i nie ma broni przeciwpancernej.
- Cele to BWP i ciężarówka. Drużyna piechoty bywała tak odporna z daleka, że czołgi zostawały bez pocisków.
- Nowe sterowanie w grze: dopisz krok w `LESSONS` i ruch w `DO` w `tests/rts-training.test.ts`.
- Naprawione przy okazji: przycisk „+ Oddział” pojawiał się dopiero po utworzeniu grupy z klawiatury, więc na iPadzie nie dało się utworzyć żadnej (`lastGroupsStructKey` w `hud.ts`). Dotykiem nie dało się też załadować piechoty: teraz stuknięcie w wóz z wolnym miejscem przy zaznaczonej samej piechocie to rozkaz wsiadania (`tapBoards` w `controls.ts`), a 2× dalej zaznacza wozy.

## Poprawki po próbie na iPadzie (2026-12-25)

- Okno po zrzucie ekranu: iPadOS potrafi zostawić grze pionowe okno na poziomym ekranie (reszta czarna). Strona nie może powiększyć swojego okna. `src/rts/ui/viewportGuard.ts` prosi o nowy układ, a gdy to nie pomoże po 1,2 s, pokazuje wskazówkę „Obróć iPada do pionu i z powrotem” (`#rotate-hint`, tylko w aplikacji z ekranu początkowego). Nie sprawdzone na prawdziwym iPadzie.
- Karabin w obu dłoniach: poprawione są same pliki `public/models/rts/inf_*.glb` (narzędzie `tools/anim/chwyt.py`: zgięte palce, chwyt pistoletowy w prawej dłoni, lewa ręka na łożu we wszystkich animacjach). Gra, Godot i Unity czytają te same pliki. Pilnuje tego `tests/rts-rifle-hold.test.ts`. Nowy model żołnierza trzeba przepuścić przez to narzędzie raz (wpisać wymiary jego karabinu w `KARABIN`).
- Na ustawieniach niska i minimalna drzewa i krzaki zmieniają poziom szczegółu od razu (`FOLIAGE.hardLod`). Kropkowane przejście wyglądało tam jak siatka.
- Dom: jedno stuknięcie lub kliknięcie to marsz, dwa to bieg (`orderGarrison(..., fast)`). SI i skrypty bez tego parametru dalej biegną.

## Próba silników (2026-12-28)

- Użytkownik chce porównać Godota i Unity z obecną grą (wcześniejsza decyzja „zostajemy przy obecnym kodzie” jest przez to otwarta). iPad zostaje na obecnej grze.
- Wszystko w `proba-silnikow/` (opis w `README.md`): ta sama wieś i ta sama nagrana bitwa 120 s w obu silnikach, tylko do oglądania.
- Godot 4.8: gotowy, program na Windows wysłany użytkownikowi. Unity 6000.3 (URP): kod gotowy, buduje go GitHub (`silnik-unity.yml`) dopiero po dodaniu sekretów `UNITY_LICENSE`, `UNITY_EMAIL`, `UNITY_PASSWORD`.
- Unity zbudowało się na GitHubie (Windows i Linux). Pierwsze zdjęcia miały czarne domy i drzewa: kopiowany materiał gubił kolor, bo shader go nie wymieniał. Poprawione i sprawdzone na zdjęciach z prawdziwego Windowsa.
- Nowy las w Godocie: 9 drzew i krzaków, paprocie, pniaki, kłody, głazy, trawa i ściółka z Poly Haven (CC0). Lekkie wersje robią `narzedzia/wypiecz-las.py` i `wypiecz-runo.py`, wynik leży w `dane/las/`. Każde drzewo samo wybiera poziom szczegółów w shaderze (`las*.gdshader`, `oko_g`), kod sceny w `godot/las.gd`.
- Ten sam las w Unity: `narzedzia/unity_las.py` robi z `dane/las/` plik `las.bytes` i tekstury, rysuje go `Las.shader`, sceną zajmuje się `Gra.Las()`. Miejsca roślin są wspólne (`dane/las/miejsca.npz`, zapisuje je `zapisz-miejsca.py` z Godota). Zbudowane i sprawdzone na zdjęciach z Windowsa. Shader lasu nie używa SSAO, bo na cienkich kartach liści robiło czarny szum. Program ma ok. 430 MB.
- Pomiar na komputerze użytkownika (Linux, jakość 3): Unity 185-240 kl/s, Godot 220 kl/s (synchronizacja z monitorem wyłączona, `vsync_mode=0`). Płynność ich nie różni.
- Po uwagach użytkownika (Godot z daleka wyblakły, mało szczegółów, plamy): TAA rozmazywało liście i żołnierzy, więc jest MSAA + SMAA z `alpha_to_coverage`; cieńsza mgła, mocniejszy kolor, dodatkowa faktura pól z daleka, `mesh_lod_threshold` 0.1 przy jakości 3. Mgłę i fakturę pól ma też Unity. Zdjęcia z Godota rób z co najmniej 36 klatkami: wcześniej światło odbite (SDFGI) nie jest zebrane i cienie są czarne.
- Żołnierze odskakują przed pojazdami: `src/rts/render/stepAside.ts` (tylko obraz, zasady walki bez zmian), to samo w `main.gd` (`_ustap`). W nagranej bitwie pojazdy przejeżdżały wcześniej przez czterech żołnierzy, teraz przez żadnego. W Unity tego nie ma.
- Każdy żołnierz ma własne zachowanie: `src/rts/render/soldierMind.ts` (tylko obraz). Własny moment ruszenia i zatrzymania, odległość w marszu, próg padania na ziemię, serie strzałów, poza i kierunek patrzenia, wzrost i tempo. Polegli leżą tam, gdzie padli. Bitwa dla prób silników nagrana z tym na nowo (`eksport.cjs bitwa`, na końcu wpisu drużyny kierunek patrzenia każdego żołnierza).
- Mundur `inf_ru` ma teksturę prawie 3 razy jaśniejszą niż `inf_pl`, dlatego w próbach ma inny mnożnik jasności (0,85 zamiast 1,7).
- Uwagi po drugim teście (Godot): las na lewo od wsi znikał po zbliżeniu, bo dalej niż 1024 m od wsi był tylko poziom „z daleka”. Teraz `las.gd` dokłada bliskie drzewa wokół kamery na całej mapie (`doczytaj`: kwadraty 32 m dla drzew do 260 m, 64 m dla drzew do 620 m). Pierwsza wersja miała kwadraty 128 m i dalej od wsi rysowała 83 mln trójkątów; użytkownik zgłosił 1-4 kl/s. Teraz jest tam 15 mln, w lesie przy wsi 26 zamiast 43 mln (jakość 3). Miejsce do sprawdzania dalekiego lasu: -2700,3900 (strefa wsi sięga 1024 m od -3150,1900). W rogu ekranu jest nazwa karty i liczba trójkątów. Spadek do 2-3 kl/s miał drugą przyczynę: po ponownym uruchomieniu komputera użytkownika wróciło 130-180 kl/s. Ziemia poza wsią ma 1 m na piksel zamiast 4 (`dane/dal_0..3.jpg`, `eksport.cjs dal`). Spłowiałe kolory brały się z prześwietlenia przy jakości 3: jest ACES i niższa ekspozycja. Mgła słabnie, gdy kamera się oddala. Do poprawy: pnie w cieniu przy jakości 3 są prawie czarne. W Unity las poza 1024 m nadal znika z bliska i ziemia tam jest rozmazana.
- Potem: te same ujęcia obok siebie i zalecenie.

## Wersja w Godocie (od 2026-12-28, etapy J1 do J8)

- `godot/` to właściwy projekt (próba zostaje w `proba-silnikow/`). Potyczka (bój spotkaniowy z bazami, obrona, natarcie), obie kampanie i szkolenie dają się rozegrać bez przeglądarki.
- Zasady działają w osobnym programie bez okna: `src/rts/most/` (`server.ts`, `battle.ts`, `map.ts`, `protocol.ts`). Godot uruchamia go i rozmawia przez wejście i wyjście: `godot/rules.gd` (wątek czyta, potok oddaje dane w kawałkach), `godot/battle.gd` (ostatnie stany i wygładzanie ruchu). Zmiana `protocol.ts` wymaga zmiany obu plików `.gd`.
- Gracz dostaje tylko to, co widzi. Znaczenie prawego kliknięcia jest wspólne z przeglądarką: `src/rts/sim/contextOrder.ts`.
- Reszta skryptów: `land.gd` (ziemia, woda), `village.gd` (domy, ruiny, mosty, płoty, bele, traktory, auta), `grass.gd` (trawa wokół kamery), `forest.gd` (las, krzaki, runo), `units.gd` (drony, samoloty), `bases.gd` (budynki baz, miny, okopy, teren do budowy), `vehicles.gd` (pojazdy, śmigłowce, wraki), `men.gd` (piechota), `models.gd` (wczytanie modelu według `models.json`), `effects.gd` (wybuchy, dymy, ogień), `puffs.gd` (magazyn kłębów), `marks.gd` (ślady i leje), `sounds.gd` (dźwięki i radio), `rts_camera.gd`, `menu.gd`, `main.gd` (start i spięcie całości). Panele są opisane niżej, przy etapie J5. Granice pól liczy `field.gdshaderinc` (ziemia i trawa) tym samym wzorem co `groundField.ts`.
- Budowanie: `GODOT=... tools/godot/zbuduj.sh linux windows` (Godot 4.8 z szablonami, bun). Modele, tekstury i dźwięki kopiuje `przygotuj.sh`, w `godot/` nie są w gicie. Dwa modele WRE i trzy z obrazkami KTX2 są przy tym przerabiane (`rozpakuj.py`, `ktx2png.cjs`), bo Godot ich nie czyta albo robi je za ciemne.
- Test, który gra myszą i klawiszami: `godot --headless --path godot --script res://tests/play.gd -- start=pl,ru,42`. Zdjęcia: opcje po `--` opisane na początku `main.gd`.
- Zmierzone: mapa z programu zasad ok. 3 s, rysowanie mapy ok. 2 s, rozkaz do nowego stanu ok. 30 ms, skrypty poniżej 1 ms na klatkę. Po `kill -9` Godota program zasad znika sam. Na Windowsie nieuruchamiane.
- Etap J2: to, co i gdzie stoi, liczą zasady i jest wspólne z przeglądarką: `src/rts/map/housePlacement.ts` (który model domu, jak obrócony), `farmPlacement.ts`, `carPlacement.ts`, `bushPlacement.ts`, `ruinLayout.ts` (gruz). Pliki w `render/` tylko rysują. Mapa niesie też `lane` (z której strony osi drogi jest punkt, stąd czyste koleiny).
- Zawalony dom przychodzi jako zdarzenie `houseDown` z gotowym ułożeniem gruzu (jak się wali: etap O niżej). Płoty i auta rozjeżdża Godot sam (`village.gd`), tak jak przeglądarka.
- Runo leśne (paprocie, siewki, pnie) powstaje przy kamerze z samego miejsca, zasady o nim nie wiedzą. Krzaków na brzegu lasu z `_thicket` w przeglądarce nie ma.
- Z zestawów `rural`, `brown`, `down` do Godota idą tylko domy z `HOUSE_CATALOG` (`tools/godot/domy.py`). Nowy dozwolony dom trzeba dopisać w `przygotuj.sh`.
- Poprawiony generator map (`mapgen.ts`, `finishHalves`): gdy środek miasteczka wypadał w rzece i wszystkie drogi szły na jeden brzeg, powstawało pół mostu (6 z 16 sprawdzonych map). Teraz most sięga drugiego brzegu i ma tam krótką ulicę z domami. Mapa kampanii bez zmian.
- Etap J3 (protokół 2): co robi każdy żołnierz (miejsce, kierunek, ruch, czas ruchu), jak uniesiona jest lufa i czy rampa jest otwarta, liczy program zasad tym samym kodem co przeglądarka: `src/rts/render/squadMen.ts`, `vehicleMotion.ts`. Godot tylko wygładza i rysuje. Nowe pole w `STATE` = zmiana w `protocol.ts`, `battle.gd` i numer `PROTOCOL` w `rules.gd`.
- Piechota: pozy wszystkich ruchów są przy starcie zapisane w obrazku, a `soldier.gdshader` układa z nich ciało, więc cała armia to kilka rysowań. Daleko od kamery model uproszczony (granica `units.men.full` zależy od jakości).
- Koła i gąsienice: Godot gubi atrybut `_ANIM`, dlatego `tools/godot/ruch.py` (woła go `przygotuj.sh`) przenosi go do drugiego zestawu UV, a inne dodatkowe zestawy usuwa. Osie kół w plikach `.json` są w jednostkach siatki kadłuba; `anim.unit` mówi, ile metrów ma jednostka (pilnuje tego `tests/rts-model-files.test.ts`).
- Wraki: `wreck.gdshader`, wieża zerwana po wybuchu amunicji, śmigłowiec spada i kładzie się na brzuchu. Zniszczone budynki bazy mają własną ruinę.
- Do oglądania (potrzebują karty lub sterownika programowego): `tests/parade.gd` (wszystkie pojazdy, co drugi jako wrak, z pomiarem długości), `tests/drill.gd` (wszystkie ruchy żołnierzy). Czas skryptów: `tests/cost.gd` (pojazdy ok. 0,25 ms, piechota ok. 0,15 ms na klatkę).
- Etap J4 (protokół 3): kłęby dymu, ognia, iskry i smugi to dwa magazyny (14000 i 8000), zapisywane raz przy powstaniu. Ruch liczy karta graficzna z wieku (`puffs.gdshaderinc`), więc pauza i tempo bitwy działają same. Przepisy (ile, jakie, jak szybko) są przeniesione z `src/rts/render/effects.ts`; zmiana w jednym miejscu wymaga zmiany w drugim.
- Ślady gąsienic i kół (40000 odcinków), leje (700) i wypalenia (320) leżą dokładnie na ziemi (`ground_height.gdshaderinc`, `mark.gdshader`). Najstarsze znikają pierwsze. Pojazd zostawia ślad na całej mapie, także poza widokiem. Trawa jest wgnieciona pod śladami i znika w lejach (obrazek `trodden`).
- Dźwięki: które nagranie, jak głośne i jak daleko niesie, decyduje program zasad (`soundBank.ts`, pole `cues` zdarzenia, w `HELLO` tabela `sounds`). Godot wysyła `ear` (na co patrzy kamera), a dostaje `MIX` ze stałymi dźwiękami (silniki, wiatr, ogień) co 0,15 s. Meldunki radiowe to zdarzenie `radio`, odpowiedź na rozkaz to `ack` w `MARK`. Grzmoty puszcza `weather.gd`.
- Test zdarzeń: `tests/events.gd` czyta rodzaje zdarzeń z plików TypeScript i sprawdza, że każde widać albo słychać. Nowe zdarzenie bez obsługi w Godocie go nie przejdzie. Do oglądania: `tests/range.gd` (strzelnica: `heavy`, `shots`, `marks`) i `tests/album.gd` (kilka zdjęć jednej bitwy, także ustawiona scena). Koszt skryptów: efekty 0,03 ms, ślady i dźwięki 0,1 ms na klatkę.
- Etap J5 (protokół 4): panele. Wszystko, co pokazują, liczą zasady: `src/rts/most/panels.ts` oraz pliki wspólne z przeglądarką `src/rts/ui/{unitDetail,basePanel,playerOrders}.ts` i `src/rts/map/{baseLayout,fieldSpots}.ts`. Godot tylko rysuje, więc nowy tekst albo warunek dopisuje się raz, w TypeScripcie.
- Komunikaty J5: `select` (kto jest wybrany) daje `CHOSEN` (opis, dostępne rozkazy, zasięgi, trasy), `aim` (kursor w trybie wskazywania) daje `AIM` (czy wolno, dlaczego nie, teren do budowy), `WORKS` to miny i okopy. Rozkaz z miejscem to `point`, przeciągnięty front to `front`.
- Pliki paneli: `commander.gd` (mysz, klawisze, tryby, oddziały 1-9), `hud.gd` (górny pasek, meldunki, menu w bitwie, spis klawiszy), `orders.gd` (rozkazy), `unitbar.gd` (pasek jednostek), `shop.gd` (Wojsko, Baza, wsparcie), `minimap.gd` (mapka i duża mapa pod Tab), `signs.gd` (znaki i linie na polu), `look.gd` (kolory i ikony SVG), `settings.gd` (ustawienia w `user://ustawienia.cfg`).
- W obronie i natarciu baz nie ma, tak jak w przeglądarce.
- Testy J5 (bez okna): `tests/panels.gd` (każdy panel myszą i klawiszami, części: `parts=base+choice+engineers+support+map+menu`), `tests/whole.gd` (cała bitwa z bazami do prawdziwego końca, kilkanaście minut). Zdjęcia: `tests/panels_look.gd` (`what=build|stages|orders|map|menu|keys|start`). Mapkę, rozkazy i pasek odświeża się 10 razy na sekundę, znaki na polu co klatkę (ok. 1 ms).
- Etap J6 (protokół 5): kampanie, zapis, szkolenie, pogoda i noc. Treść odprawy, uzupełnień i wyniku liczy `src/rts/campaign/screens.ts`, start i zapis bitwy `src/rts/sim/launch.ts`; oba pliki są wspólne z przeglądarką (`main.ts`). Po stronie programu zasad prowadzi to `src/rts/most/office.ts`: ekrany między bitwami, zapis, koniec bitwy.
- Komunikaty J6: `home`, `campaign`, `refit`, `brief`, `mission`, `load`, `save`, `look`, `skip`, `convoy` do zasad; `SCREEN` (menu, odprawa, uzupełnienia, zapis, koniec), `BEGIN` (przed mapą: strony, pogoda, teren misji, kamera), `LESSON` (lekcja szkolenia) do Godota. Zdarzenie z `old: true` pokazuje skutek sprzed zapisu (zawalony dom, zerwany most), bez huku i kurzu.
- Zapisy to pliki JSON w `user://zapisy` (folder dostaje program zasad jako argument). Klucze i format są te same co w `localStorage` przeglądarki.
- Przejście do innej bitwy to nowa scena: `main.gd go_on(co)` zapamiętuje w `next`, o co zapytać zasady po starcie.
- Pliki J6: `menu.gd` i `screens.gd` (ekrany), `hud.gd` (cele misji, konwój, lekcje, zapis, wynik), `weather.gd` z `sky.gdshader` i `rain.gdshader` (wygląd sześciu pogód w tabeli `LOOK`, w nocy ognie i flary świecą naprawdę). Mokra ziemia to zmienna `wet_g`, ciemniejszy teren poza misją to `area` w `terrain.gdshader`. Misje mają pogodę `storm`, tak jak w przeglądarce.
- Lekcja szkolenia może mieć osobny tekst dla Godota: pole `desk` w `training.ts`.
- Testy J6 bez okna: zasady `tests/rts-office*.test.ts` (każda misja obu kampanii); Godot `tests/missions.gd` (każda misja: start, zapis, wczytanie, porażka, powtórka, wygrana; `part=west|east`), `tests/campaign.gd` (menu, zapis i szkolenie myszą i klawiszami; `part=west|east|single|training`). Każdemu testowi daj własny pusty folder `saves=...`. Grzmoty, flary i pożary w nocy: `tests/storm.gd`. Zdjęcia: `tests/campaign_look.gd`, `tests/weather_look.gd`.
- Zakończenie misji w `missions.gd` jest wpisane do pliku zapisu, żeby test trwał minuty. Prawdziwe przejście misji sprawdzają testy zasad i balansu.
- Etap J7: ustawienia grafiki. `settings.gd`: cztery poziomy w `LEVELS` (niska, średnia, wysoka, ultra) i pojedyncze opcje; zmiana jednej opcji daje jakość „własną”. Obraz ustawia `main.gd quality()`, płynność i limit klatek `Settings.pace()`. F1 do F4 to poziomy.
- Pomiar płynności: przycisk w ustawieniach albo argument `measure`. `measure.gd` mierzy 4 widoki na 4 poziomach, zapisuje `user://pomiar.txt` i poleca najwyższy poziom ze średnią co najmniej 60 kl/s i najgorszym widokiem co najmniej 40.
- Gotowy program sam się sprawdza: `ZelaznaKurtyna -- check saves=folder out=wynik.txt picture=obraz.png` (`check.gd`: misja, rozkaz, zapis, wczytanie; kod wyjścia 0, gdy wszystko działa).
- Paczki: `tools/godot/paczki.sh 0.7.0 linux windows` po `zbuduj.sh` (`.deb`, `tar.gz`, instalator NSIS, `zip`; wynik w `godot/build/paczki/`). Instalator działa bez uprawnień administratora, a odinstalowanie zostawia zapisy.
- GitHub: `.github/workflows/godot.yml` buduje, testuje, instaluje i sprawdza program na Linuxie i Windowsie. Od 31 grudnia 2026 rusza tylko na żądanie użytkownika (`gh workflow run godot.yml --ref main`), nie po wysłaniu; po większych zmianach w `godot/` lub zasadach warto o to zapytać. Z `main` pliki trafiają do wydania `pc`, z innych gałęzi zostają przy przebiegu na 7 dni.
- Modele wczytane tylko po siatkę trzeba zwolnić (`free()`), inaczej gra zgłasza wycieki przy zamykaniu.
- Testy J7: `tests/settings.gd` (`haste=0.1` skraca pomiar).
- Etap J8 (protokół 6): za sterami jednej maszyny, tylko w wersji na PC. Zasady: `src/rts/sim/hands.ts` (`sim.hands`, niezapisywane). Bez gracza za sterami nic z tego nie działa, więc zwykłe bitwy liczą się tak samo jak przedtem. Rozkazy mostu: `take`, `steer`, `callFire`, `release`; odpowiedź `CREW` po każdym kroku, `null` po oddaniu albo stracie.
- Te same zasady co dla komputera: prędkość, teren, paliwo, amunicja, ładowanie, rozrzut, pancerz, widoczność, zagłuszanie, obrona aktywna. Gracz decyduje, gdzie jechać, gdzie patrzeć i kiedy strzelać. Karabiny maszynowe strzelają same. W misji nie wyjedzie się poza jej teren, w szkoleniu nie można przejąć maszyny.
- Czołg: wieża idzie za wzrokiem ze zwykłą prędkością, komputer dodaje poprawkę na odległość, dalmierz (R) śledzi cel i dodaje wyprzedzenie. Śmigłowiec: nos za wzrokiem, puszczony zawisa, sam trzyma wysokość; rakieta wymaga widocznego celu i prawie zawisu. Dron rozpoznawczy: bateria 240 s (zapamiętana po oddaniu), zasięg 3 km, oznaczony cel jest znany 30 s. FPV: leci tam, gdzie się patrzy, i wybucha na tym, czego dotknie.
- Godot: `crew.gd` (kamera, klawisze, przejęcie i powrót), `sight.gd` (celownik i stan maszyny). Enter przejmuje i oddaje, Shift + Enter bierze drona FPV. Mocne przybliżenie włącza dalsze szczegóły lasu (`main.gd reach()`). Wnętrz pojazdów nie ma, bo nie ma do nich pobranych modeli.
- Równowaga: `tests/rts-hands-balance.test.ts` porównuje maszynę na rozkazach z idealnie celującą ręką: wyniki prawie równe. Testy: `tests/rts-hands.test.ts`, Godot `tests/crew.gd` (`only=tank|drone|heli`), zdjęcia `tests/crew_look.gd`.

## Grafika w Godocie, pakiet 1: odbicia, mgła, chmury, mokre pojazdy (2026-12-29, etap K)

- Zamówienie użytkownika po dwóch filmach. Kolejność: pakiet 1 (ten), potem pakiet 2 (krople na obiektywie, wstrząsy i lekkie rozmycie za sterami, podmuch śmigłowca), potem pakiet 3 (słupy z drutami i bogatsze pobocza, tylko pobrane modele). Wersji w przeglądarce to nie dotyczy.
- Dwie nowe opcje w `settings.gd`: `air` („Chmury i mgła”) i `mirror` („Odbicia w wodzie i kałużach”), 0 do 3. Niska 0, średnia 1, wysoka 2, ultra 3.
- Chmury: `sky.gdshader` z `#define DEEP` (promień przez chmury, w połowie rozdzielczości). Kształt bierze z `godot/clouds.bin` (robi go `tools/godot/chmury.py`, plik jest w repo; eksport ma `*.bin` w `include_filter`). Niska i odbicia w przedmiotach mają stare płaskie chmury. Ile nieba zajmują: `cover` w `weather.gd`.
- Cienie chmur na ziemi, trawie i lesie: `cloud.gdshaderinc` (`cloud_shade`), te same chmury co na niebie, siła w `shade`. Domy i pojazdy ich nie mają.
- Mgła z głębią (`air` od 2): `mist.gdshader`, leży na ziemi, gęstsza w dolinach i lesie, słońce rysuje w niej smugi. Liczby w `mist` w `weather.gd`. Tylko gdy kamera jest niżej niż 700 m. To sam obraz, zasady widzenia są bez zmian.
- Rzeka: `water.gdshader` z `#define MIRROR` szuka odbicia w narysowanym już obrazie. Mokra ziemia, kałuże i pancerz korzystają z odbić silnika (SSR), włączanych tylko przy mokrej pogodzie.
- Mokre: cały pojazd ma teraz `vehicle.gdshader` (oprócz szyb i świateł), film wody zależy od `wet_g`. Domy: `Village.soak`. Wraki i żołnierze też ciemnieją.
- Zdjęcia do porównań: `tests/air_look.gd` (miejsca i pogoda w `shots=`), samo niebo `tests/sky_look.gd`.

## Grafika w Godocie, pakiet 2: za sterami i podmuch śmigłowca (2026-12-29, etap L)

- `feel.gd` (należy do `crew.gd`): drżenie silnika i terenu zależne od prędkości, wstrząs po bliskim wybuchu (`struck`, zdarzenia w `Crew.heard`), krople i ziemia na szybie, rozmycie przy szybkim obrocie i szybkim locie. Szyba to `lens.gdshader` na warstwie 0, pod panelami.
- Wstrząsy nie zmieniają celowania: do programu zasad idzie `Crew._aim`, czyli kierunek bez drżenia (z odrzutem działa jak wcześniej). Przy celowniku kropli jest mniej.
- Ustawienia: `lens` („Za sterami: szyba”, 0 do 3; niska 0, średnia 1, wysoka 2, ultra 3) i osobno `Settings.shake` („Za sterami: wstrząsy”: pełne, słabe, wyłączone), bo to sprawa wygody, a nie mocy karty.
- Podmuch: śmigłowiec niżej niż 45 m (`Effects.blowing`) wzbija kurz i trawę, nad wodą i na mokrym bryzgi (`Effects.downwash`). Trawa, liście i woda wiedzą o dwóch najbliższych śmigłowcach z `wash_g` i `wash2_g` (`wash.gdshaderinc`). To sam obraz, zasady są bez zmian.
- Śmigłowiec z ręki (prośba po próbie gracza): rakieta kierowana odpala także w locie i do każdego celu na ziemi, a gdy pod krzyżem nikogo nie ma, leci w to miejsce (`Projectile.spot`, `fireAtSpot`; Wichr idzie za krzyżem, JAGM w punkt z chwili strzału). Napis mówi zawsze, czemu nie strzela. Doszły zasobniki rakiet niekierowanych (`UnitSpec.pods`: Hydra 70 i S-8, broń nr 3): strzela z nich tylko gracz za sterami, śmigłowce dowodzone rozkazami ich nie używają, więc równowaga bitew i misji się nie zmienia.
- Termowizja, klawisz T: w celowniku czołgu i śmigłowca oraz w kamerach dronów (ciepłe białe, ciepłe czarne, wyłączona). `Weather.heat()` podmienia otoczenie kamery (bez słońca, nieba, mgły, deszczu), shadery pojazdów, żołnierzy, wraków i ognia przy `heat_g` dają kolor, którego nic innego nie ma, a `lens.gdshader` robi z tego obraz. To sam obraz: wroga nadal widać tylko wtedy, gdy zasady go wykryły.
- Zdjęcia: `tests/feel_look.gd` (`what=glass|wash|heat`), sama szyba na gotowym zdjęciu `tests/lens_look.gd`.

## Grafika w Godocie, pakiet 3: słupy z drutami i pobocza (2026-12-29, etap M)

- `src/rts/map/roadsidePlacement.ts` (wspólne dla Godota i przeglądarki, test `tests/rts-roadside.test.ts`) ustawia rzeczy przy drogach z ziarna mapy, a do Godota idą one w wiadomości z mapą (`roadside`, `wires`; protokół 7). Są to: słupy (co 46 m, po jednej stronie drogi wiejskiej), jedna linia wysokiego napięcia przez pola, latarnie na ulicach, znaki (miejscowość, pierwszeństwo, ustąp, stop, ostry zakręt, tonaż przed mostem), przystanki, barierki przy mostach, krzyże, studnie, sągi drewna przy lesie, szafy elektryczne. To sam obraz: zasady o tym nie wiedzą, więc nic nie zasłania strzałów i nie przeszkadza śmigłowcom.
- W Godocie rysuje je `village.gd` razem z płotami i autami (`road/...` na liście modeli), więc pojazdy i wybuchy je przewracają (`Roadside.CRUSH`). Słupy linii wysokiego napięcia stoją zawsze.
- Druty wiesza `roadside.gd`: wstęgi z `_strand` i `wire.gdshader`, obrócone do oka, z daleka nigdy cieńsze niż punkt obrazu, tylko bledsze. Słup przewrócony zrywa swoje druty: zwisają z sąsiada (`fell`, `_draw_cell`). Miejsca zaczepienia w `HOOKS`.
- Modele: `public/models/rts/road/` (Objaverse, CC BY, autorzy w `public/models/rts/CREDITS.md`), kopiuje je `przygotuj.sh` do `godot/models/road/`.
- Trawa: przy drogach wiejskich pas wysokiej, w połowie suchej trawy (`verge` w `grass.gdshader`).
- Test: `tests/roadside.gd`. Zdjęcia: `tests/air_look.gd` z miejscami `road_pole.40`, `road_stop.3` i tak dalej (nazwa modelu i który z kolei).

## Przeglądarka: pobocza, podmuch śmigłowca, mokre rzeczy (2026-12-29, etap N)

- `render/roadsideView.ts` (`RoadsideProps`, dziedziczy po `PropField`): te same słupy i rzeczy w tych samych miejscach co w Godocie. Zasięg zależy od poziomu (`roadsideReach`), „minimalna” zostawia tylko słupy, linię wysokiego napięcia, latarnie i przystanki. Druty to jeden kawałek siatki na pole 700 m, a po przewróceniu słupa rysuje się od nowa tylko jego pole.
- `PropModel` ma nowe pola: `distance`, `own` (model stoi na swoim środku), `shift`, `upright`; `crushRadius: 0` znaczy, że rzecz się nie przewraca.
- `render/downwash.ts`: siła podmuchu od wysokości i dwa najbliższe śmigłowce dla trawy (`uWash`). Cząstki robi `Effects.downwash`: kurz, a nad wodą i mokrą ziemią pył wodny.
- `render/wetLook.ts` (`soak`): gdy pogoda jest mokra, każdy pobrany model dostaje ciemniejszy kolor i warstwę wody. Wywołuje go `cloneMaterials` w `glbModels.ts`. Żołnierze tylko ciemnieją. W suchą pogodę materiały są bez zmian.
- Trawa: wysoki pas przy drogach wiejskich (`verge` w `grassView.ts`), na poziomach, które mają trawę.
- Testy: `rts-roadside.test.ts`, `rts-roadside-view.test.ts`.

## Grafika w Godocie: niszczenie budynków (2026-12-29, etap O)

- Zasady walki bez zmian: dom ma tę samą wytrzymałość i pada w tej samej chwili. Zmienił się tylko obraz.
- `src/rts/map/houseHits.ts` (wspólne dla obu wersji) porównuje wytrzymałość domów z wybuchami z tej samej chwili i mówi, gdzie dom oberwał. Do Godota idzie zdarzenie `houseHurt` (ile zostało, miejsca trafień), a `houseDown` niesie `hit`, czyli ostatni cios. Protokół 8.
- Zapis gry nie pamięta miejsc trafień. Po wczytaniu Godot sam wybiera dziury z numeru domu, zawsze te same.
- `godot/house_damage.gd`: ostrzelany dom wychodzi z `MultiMesh` i jest rysowany osobno. Dziury (najwyżej 10) i okopcenie liczy `ruin.gdshader`, miejsce na ścianie daje promień w siatkę modelu. Poniżej 62% wytrzymałości dom dymi, poniżej 30% się pali.
- Zawalenie: dom dzieli się w shaderze na kawałki własnych ścian i dachu (`piece`, `chunks`), każdy ma swój ruch. Mały dom: ściana od strony ciosu wylatuje, dach wpada do środka. Blok (powyżej 11 m) siada piętrami. Na końcu zostają stare poszarpane ściany i gruz z `ruinLayout.ts`.
- Odłamki to pocięty model `slab` z `ruins.glb` (najwyżej 384 naraz, odbijają się od ziemi). Kurz rozchodzi się dalej ulicą niż na sąsiednie domy (`Village.open_way`).
- Testy: `tests/rts-house-hits.test.ts`, `godot/tests/houses.gd`. Zdjęcia: `godot/tests/fall_look.gd` (domy na płaskim polu, kolejne chwile), `air_look.gd` miejsca `siege1`, `siege3`, `siege30`.
- `ruin.gdshader`: miejsce, w którym dom jest ucięty (`cut`, granice kawałków), liczy się celowo bez rozgałęzień. Z `if` sterownik programowy (llvmpipe) kończył grę błędem pamięci na wysokiej jakości, w pełnej scenie, nie na płaskim polu. Gdyby coś takiego wróciło: `air_look.gd` z `skip=damage,rubble steps=none,walls,chunks,...` pokazuje części po kolei.
- Przeglądarka ma to samo w lżejszej wersji: `render/houseDamage.ts` (dziury, sadza, spadanie, cegły) i `map/houseFall.ts` (podział na kawałki i ich ruch, same obliczenia, test `tests/rts-house-fall.test.ts`). Najwyżej 2 do 4 kawałki na bok domu, każda część modelu to jedno rysowanie z kilkunastoma kopiami. Ile dziur, domów i cegieł, mówi `houseDetail` (poziom grafiki). Ponad limit dom od razu staje się ruiną, jak dawniej.
- `WorldView.syncBuildings` musi iść przed wyczyszczeniem `sim.events`, bo z nich wie, skąd przyszedł cios. Ruina (`ruinView.ts`) powstaje w dwóch krokach: ściany od razu, gruz dopiero pod kurzem (`onRubble`).
- `HouseDamage.prepare` robi po jednym niewidocznym modelu z każdego rodzaju materiału, a `view.compile(world.damage.samples)` buduje z nich shadery przy wczytaniu. Geometria kawałków dzieli bufory z domem: przed `dispose` trzeba odpiąć wszystko poza `aPiece`.

## Grafika: drewniane domy i stacja paliw (2026-12-29, etap P)

- Zmienia się tylko obraz. Wytrzymałość domów, osłona i obrażenia są takie same dla każdego materiału. Wybuch stacji nie rani jednostek.
- Nowe modele: `public/models/rts/buildings/wood.glb` i `wood.json` (3 chaty, stodoła, stacja z ZSRR, autorzy w `CREDITS.md`). Po zmianie: `tools/godot/przygotuj.sh` i kolory dalekich domów w `looks.json`.
- `map/housePlacement.ts`: około 40% domów wiejskich i połowa stodół jest z drewna, każde miasto i miasteczko ma jedną stację (`fuelStations`). Materiał daje nazwa modelu: `houseStuff` to `brick`, `wood` albo `fuel`. To samo w Godocie: `Village.stuff`.
- Drewniany dom zapala się przy pierwszym dobrym trafieniu (poniżej 85% wytrzymałości). Ogień idzie po deskach od dziur, szybciej w górę (`burnt`), brzeg się żarzy (`ember`), za nim są zwęglone deski i przepalone szpary. Po zawaleniu pali się jeszcze do 4 minut.
- Stacja: kula ognia, trzy kolejne wybuchy zbiorników, dach leci w kawałkach, rozlane paliwo pali się około 80 s, czarny słup dymu. PC: `_blow_up`, `_tank`, `_pool` w `house_damage.gd`. Przeglądarka: `stationBlown`, `tank`, `burnSpills` w `render/effects.ts`.
- `ruinLayout` układa inne gruzy: po drewnie zwęglone belki i niska ciemna hałda, po stacji dwie płyty dachu.
- Test: `tests/rts-wooden-houses.test.ts`, `tests/rts-ruins.test.ts`.

## Etap Q (2026-12-30): płynność ultra i równy obrót maszyny za sterami (Godot)

- Zgłoszenie użytkownika: za sterami obraz obraca się płynnie, a maszyna szarpie; ultra na RTX 5090 ma 40-45 kl/s.
- Maszyna: zasady liczą 30 razy na sekundę, kamera obraca się w każdej klatce. `battle.gd` (`hand`, `_turn_evenly`) prowadzi kadłub, wieżę i lufę przejętej maszyny sprężyną co klatkę; celownik bierze te same kąty. Rozkaz `steer` idzie do 95 razy na sekundę. Rozmycie szybkiego obrotu działa tylko z wnętrza i z dronów. Test: `tests/steady.gd` (największy skok na klatkę spadł z 2 stopni do 0,08).
- Las: dawniej osobne rysowanie każdego gatunku w każdym polu 32 m. Teraz `forest.gd` składa drzewa z kadru w kilka dużych grup (`Crowd`): jedna siatka na gatunek i poziom. Cienie rzucają osobne, prostsze grupy, bo każdy cień rysuje się cztery razy. Test: `tests/woods.gd` (żadne drzewo z kadru nie znika).
- Trawa na wysokiej i ultra: od połowy zasięgu 45% kęp, trochę szerszych.
- Powyżej ok. 2560 x 1440 punktów (`FINE` w `main.gd`) wygładzanie 4x, odbite światło i odbicia w pełnej rozdzielczości schodzą o stopień.
- Zliczone na ultra (`tests/weigh.gd`, opcje `parts`, `crowds`), widok z ziemi przy lesie: rysowań 8900 → 1430, trójkątów w cieniach 8,5 → 4,0 mln. Wojsko z bliska: 4330 → 560 i 6,7 → 3,4 mln. Kl/s na prawdziwej karcie zna tylko użytkownik.
- „Zmierz płynność” pisze teraz też, ile czasu karty zabiera każda opcja ultra.

## Etap R (2026-12-30): nowi żołnierze i ruchy z Mixamo (Godot i przeglądarka)

- Program na PC ma pełnych żołnierzy: `godot/people/pl.glb`, `us.glb`, `ru.glb`. Przeglądarka ma tych samych w lżejszej wersji: `public/models/rts/inf_*.glb`, robi je `tools/anim/lekko.py` z plików programu (po każdej zmianie w `ludzie.py` trzeba uruchomić oba). `prep_soldier.py` i `chwyt.py` to dawna droga, `chwyt.py` jest dalej potrzebny jako biblioteka.
- W przeglądarce: trzech ludzi na armię po około 4 tys. trójkątów z karabinem, 1,9 MB na armię, obrazek 2048 x 1024 (iPad 1024 x 512, bez wypukłości). Na „minimalnej” jeden wygląd na armię (`InfantryView.kinds`). Pełne postacie po 11 tys. trójkątów są tylko w programie.
- Pliki składa `tools/anim/ludzie.py <folder z pobranymi> [pl us ru]` (`--pobierz <folder>` ściąga modele z Objaverse, około 1,5 minuty na armię). Wszyscy żołnierze autora doctortex mają to samo ciało i szkielet Mixamo, więc ubrania pasują do siebie. Każda armia ma trzech różnych ludzi (`a`, `b`, `c`: hełm, gogle, maska, kolana, kabura), karabin i wyrzutnię osobno. Polska pantera jest malowana w przestrzeni, bez szwów.
- Trójkąty: z bliska (45 m) około 11 tys. i 5 tys. karabin, dalej 3 tys. i 1 tys., bardzo daleko około 470 z karabinem.
- Ruchy: 25 starych i 36 nowych z sześciu paczek Mixamo od użytkownika. `tools/anim/ruchy.py` (Python z pakietem `bpy`) czyta FBX do `ruchy.npz`, `ludzie.py` przenosi je na szkielet, zabiera drogę i obrót, wkłada karabin w obie dłonie. Przy śmierci karabin wypada i leży płasko. Samych plików FBX w repo nie ma.
- Kto co robi, decydują zasady (`squadMen.ts`, `infantryAnim.ts`), Godot tylko rysuje. `CLIP_SECONDS` to dawne ruchy, `MORE_SECONDS` nowe. Wspólny kod pyta `clips.length(ruch)`; gdy model go nie zna, zostaje dawny ruch.
- Nowe zachowania: osiem śmierci dobranych do pozy (stoi, idzie, klęczy, leży), kilka sposobów stania, klęczenia, celowania i chodzenia, strzelanie w marszu z twarzą do celu i krokiem w bok lub w tył, chód w przysiadzie pod lekkim ostrzałem, obrót na nogach, wzdrygnięcie po bliskim trafieniu.
- Testy: `tests/rts-squad-men.test.ts`, długości ruchów w `tests/rts-model-files.test.ts`. Do oglądania: `godot/tests/portrait.gd` (żołnierze z bliska, dowolne ruchy) i `drill.gd`.
- W paczkach nie było: rannych, pracy saperów, przewracania się na plecy na leżąco. Śmierć na leżąco (`die_prone`) jest złożona z dwóch póz.

## Etap T (2026-12-30): malowanie, brud i ślady zużycia pojazdów (Godot)

- Obrazki polskich maszyn to tysiące skrawków po kilka punktów, więc kamuflaż maluje shader w przestrzeni pojazdu (`vehicle.gdshader`, `camo`): zieleń, brąz, czerń, ostre z każdej odległości. Tak samo HIMARS i oba Strykery. Lista i miejsca szachownic: `PAINTED` w `models.gd`; szachownica jest ostra i leży na płaskim boku kadłuba.
- `tools/godot/brud.py` (potrzebuje bpy, uruchamiane ręcznie) ogląda każdy pojazd raz i zapisuje `godot/wear/<model>.bin`: jak bardzo miejsce jest osłonięte, które krawędzie są ostre, co jest lakierem, co szybą. `tools/godot/nakladka.py` (sam Python, wołane z `przygotuj.sh`) dokłada to do modeli Godota jako dalsze UV (`CUSTOM0`, `CUSTOM1`).
- Po zmianie modelu pojazdu: `BEZ_BRUDU=1 tools/godot/przygotuj.sh`, `python tools/godot/brud.py <model>`, `tools/godot/przygotuj.sh`. Niezgodny plik przerywa przygotowanie z podpowiedzią.
- Shader dokłada: błoto od dołu i na kołach, krople, kurz na wierzchu i w zagłębieniach, zacieki, gołe krawędzie, wypukłości z obrazka tam, gdzie model nie ma mapy wypukłości (`BUMP`). W deszczu kurz znika, błoto ciemnieje.
- Każdy pojazd ma własny brud (`soil`, `vehicles.gd`): rośnie z przejechaną drogą, w deszczu dwa razy szybciej. Śmigłowce i samoloty są prawie czyste.
- Msta i T-90 mają nowe, przygaszone kolory w samych obrazkach (`tools/paint/repaint.py msta t90_dull`), więc też w przeglądarce. Tych dwóch kroków nie wolno powtarzać na już przemalowanych plikach.
- Podgląd z bliska: `tests/garage.gd -- obraz.png k2,krab [brud] [mokro] [odległość] [kąt] [odstęp]`.

### Przeglądarka: kamuflaż i brud (2026-12-30)

- `src/rts/render/vehicleWear.ts` to lżejsza siostra `vehicle.gdshader`: te same trzy barwy, szachownice (`PAINTED`, te same miejsca co w `models.gd`), opony, szyby, zabrudzone zakamarki, błoto i kurz. Barwy są jaśniejsze niż w Godocie, bo przeglądarka rozjaśnia ciemne modele.
- Nie ma tu: gołych krawędzi (wymagałyby więcej punktów w modelach), wypukłości z obrazka i brudu na samolotach.
- Dane: `python3 tools/godot/brud_www.py` robi z `godot/wear/` małe pliki `public/models/rts/wear/` (0,85 MB na 29 modeli, jeden bajt na punkt). Uruchamiać po `brud.py`. Zgodność pilnuje `tests/rts-vehicle-wear.test.ts`; gdy pliku brak, pojazd wygląda po staremu.
- Poziomy (`WEAR_LEVEL`): minimalna czyta mały obraz szumu 2 razy na punkt, niska dokłada zacieki i nierówne brzegi, wysoka i ultra drobne plamki. Liczba rysowanych rzeczy bez zmian, 1-2 programy karty więcej.
- Każdy pojazd ma własny brud (`GlbInstance.soil`, `unitView.ts`), rośnie z drogą jak na PC. Brud nie jest zapisywany.
- Kolejność łatek na materiale: ruch kół, malowanie i brud, na końcu deszcz (`dress` w `glbModels.ts`). Przy okazji naprawione: kadłuby z ruchomymi kołami gubiły wcześniej mokry wygląd.

## Etap U (2026-12-30): osobny model T-72 (przeglądarka i Godot)

- T-72B3M (`t72b3m`) i stary klucz `t72` mają własny model `mbt_t72.glb`, wcześniej używały modelu T-90 (`mbt_east`). Źródło: „T-72”, inobi_ll, CC BY, ze zbioru Objaverse, 1,36 mln trójkątów. W grze 35 tys. trójkątów.
- Wygląda jak T-72 w starszej odmianie: gładka odlewana wieża, reflektor przy lufie, bez kostek pancerza i ekranów T-72B3M. Jedyny T-72B3 w zbiorze pochodzi z innej gry (War Thunder), więc odpada.
- Składa go `tools/blender/t72.py <plik> public/models/rts/mbt_t72` (Python z `bpy`, około 4 minut, `--quick` do prób). Potem kolejno: `tools/anim/tag.py mbt_t72`, `BEZ_BRUDU=1 tools/godot/przygotuj.sh`, `tools/godot/brud.py mbt_t72`, `tools/godot/brud_www.py`, `tools/godot/przygotuj.sh`.
- Oryginał ma jeden powtarzany obrazek farby. Narzędzie przenosi szczegóły (śruby, zawiasy, cienie w zagłębieniach) na dwa obrazki 2048 px lekkiego modelu, maluje na zielono, robi gumę na kołach i szkła reflektorów.
- Jasność w Godocie przygasza `TONE` w `models.gd` (0.38), bo średnia obrazka jest zaniżona przez wmalowane cienie i gra rozjaśniała czołg za mocno.
- Gąsienica to lekki pas ułożony przez środki prawdziwych ogniw, z obrazkiem czterech ogniw. `trackScroll` 2.218 sprawia, że pas na ziemi stoi w miejscu, gdy czołg jedzie.
- Ta sama zasada działa od 2026-12-30 we wszystkich pojazdach: `trackScroll` w `models.json` to minus przyrost obrazka na metr pasa leżącego na ziemi (w osi v, a przy `trackAxis: "u"` w osi u). Wcześniej pasy szły za wolno, a w K2, Borsuku, Krabie i BMP-3 do tyłu. Pilnuje tego `tests/rts-model-files.test.ts`, mierząc same modele. MT-LB (`ew_mtlb`) ma pas od 2026-12-30: `tools/blender/mtlb_belt.py` wyjmuje z kadłuba luźne ogniwa i układa z nich pas z obrazkiem czterech ogniw, reszta kadłuba i maszt zostają bez zmian. Narzędzie działa raz, na pliku bez pasa (jest w historii gita). Zęby wewnątrz pasa znikły. W Godocie jeszcze nieobejrzane, trzeba puścić `tools/godot/przygotuj.sh`.

## Modele ciężarówek NATO: FMTV i HEMTT (2026-12-31)

- Jednostki `fmtv` i `hemtt` mają własne modele `truck_fmtv.glb` (6,95 m, 6 kół z `_ANIM`, 34 tys. trójkątów) i `truck_hemtt.glb` (10,2 m, 8 kół z `_ANIM`). Stare wpisy `m35`, `m35s`, `ural`, `urals` w `models.json` zostały bez zmian (nie istnieją jako jednostki w grze), `cargo_truck.glb` nie był usuwany.
- Źródła (CC BY 4.0): FMTV z „M1083 MTV” (ALI1388), HEMTT z „HEMTT Lowpoly” (Calviking073), linki w `public/models/rts/CREDITS.md`.
- Odtworzenie:
  - `blender -b --factory-startup --python-exit-code 1 --python tools/blender/slim_wheeled.py -- fmtv --src <fmtv/scene.gltf> --out public/models/rts/truck_fmtv`
  - `blender -b --factory-startup --python-exit-code 1 --python tools/blender/slim_wheeled.py -- hemtt --src <hemtt_lowpoly.glb> --out public/models/rts/truck_hemtt`
  - Dane brudu: `brud.py` dla `truck_fmtv` i `truck_hemtt` do `godot/wear/`, potem `python3 tools/godot/brud_www.py` do `public/models/rts/wear/`. Modele nie są na listach `PAINTED`.
- `tools/godot/przygotuj.sh` kopiuje `public/models/rts/*.glb` i uruchamia `ruch.py` oraz `nakladka.py`, więc oba modele trafiają do programu na PC bez zmian w tym skrypcie.

## Bazy w potyczce (2026-12-28, etap I)

- Wzór: zdjęcie od użytkownika. Decyzja: najpierw w obecnej grze i tylko w potyczce, te same modele później w Godocie. Działają we wszystkich trzech rodzajach potyczki (menu: „Bazy: tak/nie”, domyślnie tak). Kampania jest bez zmian.
- Zasady: `src/rts/sim/base.ts`, liczby w `BASE` (`config.ts`). Budynki to wpisy `sim.depots` (`DepotState` z nowymi rodzajami `hq`, `supply`, `barracks`, `outpost`), więc wykrywanie, ostrzał i zapis działają jak dla składów z misji. Płaci się zwykłymi punktami dowodzenia.
- Baza główna ma trzy stopnie: obóz, baza ogniowa (180 PD, wymaga zaopatrzenia lub koszar), twierdza (300 PD, wymaga posterunku, naprawia pojazdy obok). Zniszczenie bazy daje wrogowi 150 punktów zwycięstwa, można ją odbudować.
- Punkt zaopatrzenia: +4 PD co 10 s, amunicja i paliwo. Koszary: uzupełniają drużyny. Posterunek: przy zajętym punkcie, wieża widzi do 1100 m, otwiera teren do budowy. Stanowisko z worków: to samo co robią saperzy (`sim.works`).
- Pojazdy omijają budynki (`keepOut`, `besideBase`). SI buduje według planu w `aiBase.ts`.
- Widok: `render/baseView.ts` (`LAYOUT` to ustawienie modeli, biały kształt = w budowie, czarny = zniszczone). Modele CC BY w `public/models/rts/base/`, z Objaverse. Panel: zakładka „Baza” obok „Wojsko”, kliknięcie i wskazanie albo przeciągnięcie (mysz i palec).
- Panel na telefonie (zgłoszenie z 2026-12-30: nie dało się przewinąć i wyjść): ruch palca w górę i w dół przewija panel, dopiero ruch w bok zabiera budynek na mapę. Upuszczenie nad panelem anuluje. Panel zajmuje całą wysokość ekranu, nagłówek i zakładki (`.shop-head`) zawsze są na wierzchu. Nie dawać `touch-action: none` niczemu, co leży w przewijanym panelu.
- Balans, SI kontra SI, mapy 2025, 42, 7, 11, 99: Zachód wygrywa 9 z 10 z bazami i 8 z 10 bez baz, czyli przewaga nie bierze się z baz.
- Wypady SI na bazę (`src/rts/sim/aiRaid.ts`, liczby w `RAID`): od około 4,5 minuty jedna grupa bez wroga w pobliżu objeżdża front i niszczy budynki, potem wraca do walki o punkty. SI zna tylko budynki, które widziała; jeden dron trzyma na rozpoznanie tyłów. Trasa oceniana jest według prawdziwej drogi (mosty), znanych wrogów i cudzych miejscowości.
- Wypady w liczbach: SI kontra SI 8 bitew (Zachód 5, Rosja 3), wypady zwykle odparte. Gracz bez ochrony bazy na mapie 2025 stracił trzy posterunki i punkt zaopatrzenia. Próba nalotów śmigłowców na budynki odpadła: prawie wszystkie ginęły nad frontem.
- Gracz dostaje meldunki „Uwaga, wróg blisko” i „Pod ostrzałem” (co najwyżej co 90 s, dla posterunków tylko ostrzał).
- Poprawiony błąd strzałów do budynków bazy: pojazd strzelał, choć pocisk trafiał w garb terenu albo w dom tuż przed lufą. `hasLineToDepot` sprawdza też drogę pocisku od lufy. Składy w misjach zostały po staremu: z tą poprawką misja 4 przegrywała 1 z 8 rozsądnych prób, więc wymagałaby nowego strojenia.
- Obrona bazy przez SI (`src/rts/sim/aiGuard.ts`, liczby w `GUARD`): dwie drużyny z pierwszej ciężarówki stoją na warcie przy bazie i zapleczu (na łatwym poziomie warty nie ma). Gdy SI widzi wroga do 1150 m od zaplecza albo przy ostrzeliwanym posterunku, wracają najbliższe grupy (najwyżej dwie), a śmigłowce wybierają najpierw tych napastników. Potem grupy wracają do swoich zadań.
- Próba obrony (trzy czołgi zachodnie na tyłach wroga, mapa 2025): bez obrony baza główna padła i czołgi przeżyły, z obroną baza stoi, a czołgi zginęły. SI kontra SI z obroną: 20 bitew, 10 do 10.
- Dowóz ciężarówkami (`src/rts/sim/haul.ts`, liczby w `BASE.haul`): dochód z punktów zaopatrzenia i posterunków nie przychodzi już z zegara, tylko z ciężarówką (`jelczS`, `hemtt`, `kamazS`; własnego modelu nie ma). Ładunek zbiera się w `d.due`, ciężarówka jedzie od krawędzi drogą wjazdową, stoi 8 s i dopiero wtedy strona dostaje punkty. Jedna ciężarówka na budynek, następna rusza po rozładunku poprzedniej. Pierwsza jest załadowana od razu (`first`), po polach jadą szybciej niż inne ciężarówki (`fieldPace`), kurs w jedną stronę trwa 1-4 min. Zniszczona: ładunek przepada, następna po 45 s. Gracz widzi je na mapie, ale nimi nie kieruje (`u.haul`, `aiControlled`), nie wydają zapasów wojsku i nie liczą się jako siła strony. Przy symbolu własnej ciężarówki stoi „+N PD” (`signMark`, w Godocie `panel.hauls`).
- Meldunek „Stracono dowóz: N PD” dla właściciela, gdy ginie ciężarówka z ładunkiem (`onHaulDestroyed` w `haul.ts`). Najwyżej co 30 s (`BASE.haul.lostEveryS`), straty z przerwy sumują się w następnym meldunku. Pusta ciężarówka nie daje meldunku. Stan (`haulLost`, `haulLostReadyAt`) jest w zapisie.
- Jeszcze nie ma: kopanych okopów (brak dobrego modelu).

### Bazy w obronie i natarciu (2026-12-30)

- Obrońca zaczyna z gotową bazą ogniową, punktem zaopatrzenia i koszarami, nacierający od obozu przy swojej krawędzi (`setupBases`). Dochód obrońcy z ról jest wtedy mniejszy (`defenderIncomeBases` 8 zamiast 14), bo resztę daje jego zaplecze.
- Nie ma tu punktów zwycięstwa, więc zniszczenie bazy głównej przesuwa zegar: baza obrońcy daje nacierającemu 5 min, baza nacierającego zabiera mu 5 min (raz na stronę, zostają co najmniej 3 min). Liczby `campS` i `campLeastS` w `SIEGE`, zasada w `onCampLost`.
- SI w obu rolach buduje, wystawia warty i broni bazy. Nacierające SI nie ma grup, więc odsyła do bazy najwyżej sześć najbliższych pojazdów (`protect` w `aiSiege.ts`). Wypady robi tylko nacierający, patrz niżej.
- Wypady w natarciu (`updateSiege` w `aiRaid.ts`, liczby w `SIEGE_RAID`): od około 5 min po fazie przygotowania SI wyjmuje z sił uderzeniowych 2-5 czołgów lub BWP z paliwem, bez desantu i bez wroga w pobliżu (`raiders` w `aiSiege.ts`, żeby natarcie nimi nie kierowało). Jadą najprostszą znaną drogą, bez zmiany trasy w marszu, bo skakała między mostami. Dwa drony czekają na rozpoznanie zaplecza. Gdy wszystkie zginą i nikt nic nie widział, wypad jedzie w stronę obozu obrońcy i na miejscu bierze pierwszy zauważony budynek.
- Gdy ogień wypadu przez 25 s nic nie daje (garb terenu, drzewa), pojazdy podjeżdżają pod sam budynek z kolejnej strony (`vainS`). Dotyczy też zwykłych bitew.
- Balans z wypadami i dowozem, SI kontra SI, mapy 2025, 42 (Polska), 7, 11 (NATO): natarcie wygrywa 4 z 8 (33-44 min), w bitwach spotkaniowych z bazami po 2 z 4. Wypady rusza każde nacierające SI, przeciw SI z wartami zwykle są odparte, czasem niszczą 1-3 budynki. Strona traci 0-21 ciężarówek na bitwę. Bitwy spotkaniowe bez baz na tych czterech mapach wygrywa Rosja (4 z 4, tak samo przed tą zmianą).
- Naprawiony błąd mostów (`endOfDeck` w `sim.ts`, dotyczy też misji): pojazd, który na ukośnym moście liczył drogę od nowa, dostawał jazdę z powrotem na początek mostu i kolumna stała w korku.
- Naprawione przy okazji, dotyczy też bitew bez baz: nacierającemu SI po około 35 min kończyło się paliwo (jedna ciężarówka, która go nie dowoziła). Teraz trzyma trzy ciężarówki, jadą do pojazdów, którym brakuje najwięcej, a pojazdy czekają przy nich do pełna (`feed` w `aiSiege.ts`).
- Naprawiony zator: pojazd złapany między narożnikami dwóch domów stał tam na zawsze i blokował następne. Teraz po nieudanym objeździe na chwilę się „zwęża” (`squeeze` w `movement.ts`, tylko w potyczce; misje są strojone bez tego).
- Balans, SI kontra SI, mapy 2025, 42 (Polska), 7, 11 (NATO), obie role: z bazami natarcie wygrywa 5 z 8, bez baz 4 z 8, bitwy trwają 34-46 min.
- Większy pomiar bitew spotkaniowych (2026-12-30, `docs/POMIAR-BITWY.md`), mapy 101-124, każda w obie strony: z bazami Zachód wygrywa 28 z 48 (58%), bez baz 24 z 48 (50%). Rosja zaczyna teraz z dwoma plutonami T-90M i jednym T-72B3M (było odwrotnie), skutek jest mały. `tools/balans/bitwy.ts` daje w bitwach spotkaniowych siły startowe jak gra (wcześniej ich nie dawało, starsze wyniki z tego narzędzia dla bitew spotkaniowych są niepewne). Mapy 2025, 42, 7, 11 same faworyzują jedną stronę, więc nie mierzyć siły armii tylko na nich. Bez `bun`: `npx vite-node tools/balans/bitwy.ts`.

## Wnioski z pracy z wykonawcami (Gemini przez agy)

- Gemini ma twardy limit 30 minut. Dłuższe strojenie balansu kończy się przekroczeniem czasu.
- Dobrze działa podział: najpierw mechanika z testami, osobno dane misji i test balansu z limitem około 18 minut.
- Gdy skryptowany test balansu utknie, najpierw sprawdź samemu, czemu (np. pojazd zablokowany na domu), a potem daj wykonawcy jedną wąską poprawkę.
- Wykonawcy: wszystkie komendy na pierwszym planie, bez zadań w tle (zawieszają przebieg).

## Polska i NATO razem w potyczce (zasady, 2026-12-31)

- Pole `ally?: Faction` w `SkirmishStart` (`sim/launch.ts`), `SaveMeta` (`sim/save.ts`), `StartCommand` i `Begin` (`most/protocol.ts`), oraz `sim.ally: Faction | null` na `Sim`. Dotyczy tylko strony 0 w potyczce; główną armią zostaje `sim.factions[0]` (nazwa strony, nalot, drony, bomby, głosy). Nieprawidłowa wartość (`'ru'`, taka sama jak główna) albo misja daje brak sojusznika.
- Wspólne funkcje w `src/rts/sim/armies.ts`: `resolveAlly`, `allyOf`, `packagesOf` i `startForceOf`. Wspólna lista startowa `ALLIED_START` jest w `src/rts/config.ts` (ta sama dla `pl+nato` i `nato+pl`).
- W oblężeniu (`sim/siege.ts`) obrona i fale mieszają obie armie (ciężarówki na zmianę, moździerz z głównej, saperzy z sojusznika). Dowóz (`sim/haul.ts`) puszcza `jelczS` i `hemtt` na zmianę według kolejności budynków `supply`/`outpost` strony 0.
- `VERSION` zapisu i `PROTOCOL` mostu nie zostały podniesione; pole `ally` jest opcjonalne i omijane, gdy sojusznika nie ma.
- Przeglądarka (menu, sklep, modele, mundury, głosy, napisy):
  - W `#set-faction` i `#set-enemy-faction` dodano wybór `pl+nato` (`Polska i NATO`); parsowanie w `parseWestChoice` (`src/rts/sim/armies.ts`). Zapisy wczytują sojusznika z `meta.ally` (tylko poza misją). Kampania bez zmian.
  - Nowe funkcje pomocnicze w `armies.ts`: `armyOf` (tablica kluczy budowana raz przy starcie modułu; `ah64` i klucze spoza obu sklepów należą do głównej armii), `sideName`, `sideShort`.
  - Modele pojazdów (`matchUnitKeys`) i piechoty (`loadInfantryModels`) dostają obie armie przy koalicji bez podwójnego wczytywania; `infantryView.ts` dobiera mundur przez `armyOf` (odrzutowce i drony zostają przy głównej armii).
  - Sklep (`hud.ts`, `rts.css`) dzieli koalicję na nagłówki `Polska` i `NATO` (główna armia pierwsza) i przewija się wewnątrz panelu; bez sojusznika DOM jak wcześniej.
  - Głosy radia (`radio.ts`, `radioSound.ts`, `main.ts`, `most/battle.ts`): każdy meldunek i potwierdzenie rozkazu używa armii mówiącej jednostki (`RadioReport.army`), więc polskie oddziały nie odtwarzają amerykańskich nagrań; raporty bez jednostki zostają przy głównej armii.
  - Nazwy ekranowe (`Dowodzisz siłami: ...`, pasek punktów z `PL+NATO` i `describeSave`) używają `sideName` / `sideShort`.
- Godot (menu, sklep, mundury, test CI):
  - `godot/menu.gd` i `godot/main.gd`: opcja `Polska i NATO` (`pl+nato`) dodana tylko w potyczce (Strona i Przeciwnik, kampania bez zmian) oraz w argumencie wiersza poleceń `start=pl+nato,ru,42` i `start=ru,pl+nato,42`, przez wspólną funkcję `Menu.split_side`.
  - `src/rts/most/protocol.ts` i `src/rts/most/battle.ts`: opcjonalne pole `army` na kartach piechoty (`UnitCard`) i elementach `Begin.shop` (tylko gdy strona ma sojusznika, bez podnoszenia `PROTOCOL`).
  - `godot/men.gd`, `godot/units.gd` i `godot/main.gd`: trzecia armia żołnierzy dokładana tylko dla sojusznika; wybór munduru po `card.army`.
  - `godot/shop.gd`: nagłówki `Polska` i `NATO` oraz `ScrollContainer` z pionowym przewijaniem tylko przy koalicji; kółko myszy nad tą listą nie przybliża mapy.
  - `godot/tests/play.gd` i `.github/workflows/godot.yml`: dodane uruchomienie `play.gd start=pl+nato,ru,42` z osobnym plikiem logu oraz sprawdzenie trzech armii żołnierzy i obu nagłówków sklepu.
  - Uwaga: nie było jeszcze uruchamiane w Godocie lokalnie (decyzja użytkownika: na razie bez Godota na tym komputerze); sprawdzi to dopiero budowa na GitHubie.
- Pomiar balansu: `npx vite-node tools/balans/bitwy.ts 7,pl+nato,meeting,1 7,nato+pl,attack,1` (pierwsza armia jest główną, w wyniku `wygrywa pl+nato` albo `wygrywa nato+pl`). Wynik: 22 z 48 na mapach 101-124 (46%), szczegóły w `docs/POMIAR-BITWY.md`. Mierzyć na tych mapach, nie na 2025, 42, 7 i 11.

## Termowizja w przeglądarce (2026-12-31)

- Działa wyłącznie na ustawieniach grafiki `high` i `ultra` z włączonym post-processingiem (`RtsScene.postOn`, więc nigdy na iOS ani na `low`/`minimal`). Na słabszych ustawieniach nie dopisuje się żaden nowy kod shaderów, przycisk `#btn-heat` jest ukryty, a F9 nic nie robi. Stan nie jest zapisywany; każda bitwa startuje z wyłączoną termowizją.
- Wspólny przełącznik i helpery w `src/rts/render/heat.ts`: uniform `tkHeat` (`Float32Array`, `[0]` = 0/1, `[1]` = czas szumu). Przełączanie zmienia tylko uniform, bez rekompilacji shaderów w trakcie bitwy; materiał wyjściowy `heatMat` jest kompilowany z góry w `RtsScene.compile()`.
- W `atmosphere.ts` (`installAtmosphere(..., heat)`) na końcu fragment shadera (po miksie mgły, poza `#ifdef USE_FOG`, więc działa też dla `fog: false`) dokładana jest gałąź termowizji: zimne powierzchnie biorą jasność z `diffuseColor` i normalnej (korony drzew lekko jaśniejsze przez `foliage()`), ciepłe (`TK_WARM`) świecą w zakresie 0.5..1.0 z zachowaniem detalu od normalnej i albedo. Własne shadery (niebo, trawa, cząsteczki ognia i dymu, smugi pocisków, cienie kontaktowe, żar płonących domów, wraki) mają własne gałęzie pod `tkHeat`/`uHeat`.
- Jak oznaczyć nowy ciepły materiał: wywołać `warm(material, level)` z `src/rts/render/heat.ts` (np. `0.7` dla pojazdów/lotnictwa/dronów, `0.9` dla piechoty), zawsze PO ewentualnym `material.clone()`, bo `MeshStandardMaterial.copy()` resetuje `defines`. Dla grup obiektów jest `warmTree(root, level)`.
- Co jest ciepłe: pojazdy wojskowe, śmigłowce, samoloty, drony i ich ruchome części (0.7), piechota (0.9), wraki (0.30..0.57 nierównomiernie), ogień/wybuchy/flary/pociski smugowe i żar płonących domów. Co NIE jest ciepłe: zaparkowane auta cywilne, budynki, drzewa, obiekty bazy, rekwizyty, magazyny (depoty). W trybie termowizji ukrywany jest deszcz, cienie kontaktowe znikają, a odbicie wody i aktualizacja map cieni są wstrzymane; po wyłączeniu (lub w `dropPost()`) wszystko wraca do poprzedniego stanu.
- Koszt: zero dodatkowych przejść pełnoekranowych. `PostProcess.render(..., heat)` podmienia ostatnie przejście (`outMat`) na `heatMat` (lekki szum, linie poziome, krzywa kontrastu, winieta, delikatny zielonkawy odcień, bez tone mappingu i `colorspace_fragment`) i pomija AO, bright i blur.
- Sterowanie: klawisz `F9` (działa też w pauzie, callback `controls.onHeat`) i przycisk `#btn-heat` obok `#btn-pause` / `#btn-menu`. Wiersz pomocy dodany do tabeli sterowania w `index.html`. Etykiety 2D, symbole i minimapa zostają kolorowe.

## Pełni żołnierze na ultra w przeglądarce (2026-12-31)

- Pliki: `public/models/rts/inf_pl_ultra.glb` (4,51 MB / 4 509 380 B), `inf_us_ultra.glb` (5,11 MB / 5 111 812 B), `inf_ru_ultra.glb` (5,34 MB / 5 343 312 B). Zwykłe `inf_{pl,us,ru}.glb` bez zmian (1,87–2,07 MB).
- Komenda: `python3 tools/anim/lekko.py --ultra` (Python z numpy i Pillow; na komputerze użytkownika ma je `/home/ab/basalt/.venv/bin/python`) (bez flagi działa jak dawniej). Każdy plik ultra ma 9 siatek: dotychczasowe `"a"`, `"b"`, `"c"`, `"at"`, `"lod"` oraz pełne `"full_a"`, `"full_b"`, `"full_c"` (po ok. 15,7–17,1 tys. trójkątów z karabinem) i `"full_at"` (12,0–17,1 tys. z wyrzutnią), wszystkie 61 ruchów, kości i kwantyzację jak w zwykłym pliku oraz obrazy 4096 × 2048 WEBP (kolor `q=90`, wypukłość `q=85`, bez szorstkości w alfa). Licencja i źródła dopisane w `public/models/rts/CREDITS.md`.
- Odległości na `ultra` (`InfantryView`): pełny model do `INFANTRY_FULL_DISTANCE_ULTRA = 70` m od kamery, średni do `INFANTRY_LOD_DISTANCE_ULTRA = 320` m, dalej `"lod"`. Ten sam żołnierz zachowuje numer wariantu `a/b/c` między pasmami, a strzelec z wyrzutnią używa `full_at`. Na pozostałych poziomach bez zmian (`fullDistance = 0`, brak dodatkowych warstw i rysowań).
- Zapas: `infantryFiles(faction, ultra)` w `src/rts/render/infantryModels.ts` na `ultra` próbuje najpierw wersji `_ultra.glb`, a potem zwykłej (np. NATO: `inf_us_ultra`, `inf_us`, `inf_pl_ultra`, `inf_pl`). Gdy plik ultra się nie wczyta (np. offline), wczytywany jest zwykły; bez siatek `full_*` widok schodzi do średnich siatek. Na innych poziomach pliki `_ultra.glb` nie są pobierane.
- PWA: `shouldPrecache(rel)` w `tools/pwa/plugin.ts` wyklucza `/_ultra\.glb$/` (obok `sw.js` i `.map`) z listy `FILES` w `sw.js`. Program na PC (`tools/godot/przygotuj.sh`) już usuwa wszystkie `inf_*` z `godot/models/`.
- Testy: `tests/rts-infantry-ultra.test.ts` oraz sprawdzenie braku `_ultra.glb` w `tests/rts-pwa.test.ts`.
