# Plan kampanii: 7 powiązanych misji

Stan na grudzień 2026. Dokument opisuje, co trzeba dodać do gry, żeby zagrać 7 połączonych misji, i w jakiej kolejności to budować.

## 1. Skąd startujemy

Co gra ma dziś:

- Jeden tryb: "Starcie spotkaniowe" na losowej mapie 8 × 8 km (ziarno mapy, domyślnie 2025).
- Mapa: rzeka z północy na południe, mosty tam, gdzie drogi przecinają rzekę, brody, 13 miejscowości (5 z nich to cele), lasy, drogi.
- Strona 0 (NATO/PL) wjeżdża z zachodu, strona 1 (RU) ze wschodu. Każda ma 2 wjazdy.
- Cele zdobywa się obecnością wojsk (promień 260 m, 25 s). Każdy trzymany cel daje 1 punkt zwycięstwa na sekundę. 2400 punktów wygrywa. Druga droga do wygranej to zniszczenie wszystkich wrogów.
- Punkty dowodzenia na zakupy: 250 na start, potem dochód co 10 s.
- Amunicja ma limit na każdą broń. Ciężarówki z amunicją uzupełniają ją jednostkom obok. Ciężarówka uzupełnia swój zapas przy własnej krawędzi mapy.
- Przygniecenie ogniem (suppression) już działa: spowalnia przeładowanie, psuje celność, przygważdża piechotę.
- AI tylko atakuje cele. Nie umie bronić, czekać ani wycofać się.
- Zapis gry: jeden slot w przeglądarce, wersja 4.

Czego brakuje: misji, kampanii, paliwa, morale, magazynów, niszczenia mostów, odprawy.

## 2. Główny pomysł

**Jedna mapa kampanii, 7 misji na różnych jej kawałkach.**

- Dolina rzeki ze stałym układem: te same miasteczka, drogi i most przez całą kampanię.
- Gracz widzi, jak front przesuwa się na wschód. Miasteczko zdobyte w misji 1 jest tym samym, którego broni w misji 2. Most w misji 7 to most Mostki znany od początku.
- Każda misja ma swój **obszar działań** (prostokąt). Poza nim nie można wydawać rozkazów, a kamera się zatrzymuje.
- Teren (wzgórza, lasy) dalej powstaje z ziarna. Na sztywno ustawiamy tylko miejscowości, wjazdy, most i magazyny.

Druga opcja: każda misja na osobnej mapie z innym ziarnem. Łatwiej zacząć, ale traci się poczucie ciągłości. Polecam jedną mapę.

**Decyzja (grudzień 2026): jedna mapa, 7 obszarów działań, które częściowo na siebie nachodzą.**

Szkic (zachód po lewej, rzeka w środku, Mostki przy moście):

```
 zachód                         rzeka                     wschód
 +--------------------------------|-------------------------+
 |            [4a magazyn N]      |                         |
 |  [1+2 miasteczko]   [5 węzeł N]|                         |
 |  ====3 konwój====>  [ 6 kocioł ]  [7 Mostki + most]  <== odsiecz
 |                     [5 węzeł S]|                         |
 |            [4b magazyn S]      |                         |
 +--------------------------------|-------------------------+
```

- Misje 1 i 2 grają w tym samym miasteczku.
- Konwój z misji 3 jedzie drogą od zachodniej krawędzi obok tego miasteczka.
- Magazyny z misji 4 stoją na skrzydłach, na północy i południu.
- Okrążenie z misji 5 obejmuje środek. Kocioł z misji 6 leży w jego wnętrzu.
- Misja 7 gra przy moście w Mostkach. Odsiecz wroga przychodzi zza rzeki.
- Obszar jednej misji ma około 2,5 do 4 km. Mapa zostaje 8 × 8 km, jak dziś.
- Ślady walk mogą zostawać między misjami: wraki, zniszczone magazyny, zdobyte miejscowości.

## 3. Nowe elementy gry

### A. Scenariusz misji (fundament)

Plik z opisem każdej misji, np. `src/rts/campaign/missions.ts`. Każda misja to dane, nie kod:

- `map`: ziarno, stałe miejscowości (nazwa, pozycja, wielkość, czy jest celem), wjazdy, obszar działań, magazyny.
- `player`: jednostki na start (typ, pozycja, kierunek), budżet, które paczki wolno kupić, czy jest dochód.
- `enemy`: jednostki rozstawione na mapie z postawą (broń, atakuj, zasadzka), fale ataku, odsiecz.
- `objectives`: lista celów misji (typy niżej).
- `fail`: warunki porażki (limit czasu, za duże straty, zniszczony most, konwój stracony).
- `events`: wyzwalacze ("o 12. minucie przybywa pluton czołgów", "gdy zdobędziesz wieś, wróg kontratakuje").
- `briefing` i `debrief`: tekst odprawy i podsumowania.

Zmiany w kodzie:

- `GameMap(seed, layout?)`: opcjonalny stały układ zamiast losowania miejscowości i wjazdów.
- `Sim` dostaje listę celów misji zamiast stałego "5 celów i 2400 punktów". Stary tryb spotkaniowy zostaje jako jeden z trybów.
- Ograniczenie rozkazów i kamery do obszaru działań.

### B. Typy celów misji

| Typ | Co znaczy | Misje |
|---|---|---|
| `capture` | Zdobądź miejscowość | 1, 5 |
| `clear` | Strefa bez żadnego wroga | 1, 7 |
| `hold` | Utrzymaj miejsce do określonego czasu | 2, 5, 7 |
| `escort` | Doprowadź konwój, minimum X pojazdów | 3 |
| `destroy` | Zniszcz wskazane obiekty (magazyny) | 4 |
| `encircle` | Trzymaj jednocześnie punkty A i B, wróg w środku jest odcięty | 5 |
| `eliminate` | Wróg w strefie zniszczony albo poddany | 6 |
| `protect` | Obiekt (most) musi przetrwać | 7 |

Cele mogą być główne (trzeba je wykonać) i dodatkowe (dają nagrodę w kampanii). W interfejsie pojawia się lista celów z odhaczaniem.

### C. Wyzwalacze i fale

- Warunki: czas, cel wykonany, jednostka wjechała w strefę, zniszczono X jednostek.
- Skutki: pojawiają się jednostki (posiłki gracza albo fala wroga), komunikat, zmiana postawy AI, nowy cel.

### D. Nowe postawy AI

Dziś AI tylko atakuje. Potrzebne:

- **Obrona:** trzyma pozycje w miejscowości, w lesie, za wzgórzem. Kontratakuje tylko lokalnie.
- **Fale ataku:** grupa idzie na wskazany cel w określonym czasie.
- **Zasadzka:** czeka ukryta przy drodze, strzela do konwoju z bliska, potem się wycofuje.
- **Wyrwanie się z kotła:** okrążony wróg uderza na najsłabszy punkt pierścienia.
- **Odsiecz:** świeże siły atakują z zewnątrz, żeby otworzyć kocioł albo zdobyć most.
- **Odwrót:** jednostki ze słabym morale cofają się do swoich.

### E. Paliwo

- Każdy pojazd ma bak (`fuel`). Spala go w czasie jazdy (więcej w terenie niż na drodze; czołg więcej niż ciężarówka).
- Pusty bak: pojazd nie jedzie, ale dalej strzela.
- Ciężarówki zaopatrzenia wożą amunicję **i** paliwo. Uzupełniają oba.
- W zwykłej bitwie paliwa starcza na długo, więc gra się prawie jak dziś. Znaczenie ma dopiero w misjach 4 do 6.

### F. Magazyny i linie zaopatrzenia

- **Magazyn:** obiekt na mapie (amunicja albo paliwo) z wytrzymałością. Wybucha po zniszczeniu. Ciężarówki uzupełniają w nim zapas, nie tylko przy krawędzi mapy.
- **Linia zaopatrzenia:** jednostka jest "zaopatrzona", jeśli jej ciężarówki mogą dojechać do magazynu lub własnej krawędzi drogą, której nie trzyma wróg.
- Odcięta jednostka nie dostaje amunicji ani paliwa i traci morale.
- Zniszczone magazyny w misji 4 zostają zniszczone w misjach 5 i 6. Wróg ma tam mniej amunicji i paliwa.

### G. Morale i poddanie się

- Każda jednostka ma morale od 0 do 1.
- Spada przez: straty w oddziale, długi ostrzał, odcięcie od zaopatrzenia, brak amunicji, okrążenie.
- Rośnie przez: odpoczynek, bliskość dowódcy lub swoich, zaopatrzenie.
- Niskie morale: jednostka się wycofuje.
- Bardzo niskie morale i okrążenie: jednostka się poddaje (znika z mapy, liczy się jako jeniec).

### H. Okopanie się

- Jednostka, która stoi w miejscu 60 s, okopuje się. Dostaje osłonę jak w budynku.
- Przydaje się w misjach 2 i 7. Mała zmiana, duży efekt.

### I. Zniszczalny most

- Most ma wytrzymałość. Artyleria, lotnictwo albo saperzy wroga mogą go zniszczyć.
- Zniszczony most znika z mapy i z siatki przejazdu (pojazdy muszą szukać brodu).
- W misji 7 zniszczony most to porażka.

### J. Kampania

- Osobny zapis kampanii (nie zajmuje slotu zwykłej gry).
- **Ocalałe jednostki przechodzą dalej** z uszkodzeniami, amunicją, paliwem i stanem oddziału.
- Między misjami: **ekran uzupełnień**. Punkty kampanii (za cele dodatkowe, za dowiezione zaopatrzenie w misji 3) wydaje się na naprawy, uzupełnienie ludzi i nowe jednostki.
- Opcjonalnie: **doświadczenie** jednostek (weterani celniej strzelają i wolniej tracą morale).
- Misja przegrana: można ją powtórzyć. Kampania się nie kończy.

### K. Ekrany

- Menu: "Kampania" obok "Starcie spotkaniowe".
- Odprawa: mapa z celami, tekst, lista sił, przycisk "Do boju".
- W grze: panel celów misji z licznikami (czas do posiłków, ile ciężarówek dojechało).
- Podsumowanie: wynik, straty, zdobyte punkty kampanii, co przechodzi dalej.

## 4. Misje

Wspólne tło: wróg przeszedł rzekę i zajął zachodni brzeg. Zadanie zgrupowania: odzyskać teren i zamknąć wroga przy moście w Mostkach.

### Misja 1: Odbij miejscowość

- **Sytuacja:** wróg trzyma małe miasteczko na zachodnim brzegu. Ma piechotę w budynkach, 2 BWP i ppk.
- **Siły gracza:** pluton czołgów, 2 Borsuki z piechotą, moździerze, dron rozpoznawczy. Mały budżet na zakupy.
- **Cele:** zdobądź miasteczko (`capture`), oczyść je z wroga (`clear`). Dodatkowy: strać mniej niż 3 pojazdy.
- **Porażka:** stracisz 60% sił albo minie 30 minut.
- **Nowe elementy:** scenariusz, stała mapa, rozstawiony wróg, AI w obronie, odprawa.

### Misja 2: Umocnij się, czekaj na posiłki

- **Sytuacja:** to samo miasteczko. Wróg kontratakuje w 3 falach.
- **Siły gracza:** ocalali z misji 1. Posiłki w 12. minucie.
- **Cele:** utrzymaj miasteczko przez 20 minut (`hold`). Dodatkowy: nie strać żadnego budynku na skraju.
- **Porażka:** wróg zdobędzie miasteczko.
- **Nowe elementy:** wyzwalacze, fale, okopanie się, przeniesienie jednostek z misji 1.

### Misja 3: Obroń konwój

- **Sytuacja:** konwój z paliwem i amunicją musi dojechać do głównego zgrupowania 6 km dalej.
- **Siły gracza:** 8 ciężarówek (Jelcz) i eskorta: Rosomaki, plot. Poprad lub Pilica.
- **Wróg:** zasadzki z ppk przy drogach, drony FPV, ostrzał artylerii.
- **Cele:** dowieź co najmniej 5 ciężarówek (`escort`). Każda dodatkowa ciężarówka daje punkty kampanii.
- **Porażka:** dojedzie mniej niż 5.
- **Nowe elementy:** jazda konwoju po drodze, AI zasadzki, paliwo.

### Misja 4: Rajdy na skrzydła

- **Sytuacja:** wróg ma dwa magazyny (amunicji i paliwa) na skrzydłach, za linią frontu.
- **Siły gracza:** szybkie grupy: Rosomaki, rozpoznanie, wsparcie śmigłowców.
- **Cele:** zniszcz oba magazyny (`destroy`) przed upływem 25 minut. Dodatkowy: zniszcz też skład przy moście.
- **Porażka:** czas minie, a żaden magazyn nie jest zniszczony.
- **Skutek w kampanii:** każdy zniszczony magazyn to mniej amunicji i paliwa wroga w misjach 5 i 6.
- **Nowe elementy:** magazyny, linie zaopatrzenia.

### Misja 5: Okrążenie

- **Sytuacja:** główne siły wroga stoją w środku. Ich drogi zaopatrzenia biegną przez dwa węzły dróg.
- **Siły gracza:** dwa zgrupowania, jedno na północy, drugie na południu.
- **Cele:** zdobądź oba węzły (`capture`), potem trzymaj je razem przez 10 minut (`encircle`).
- **Porażka:** stracisz jeden ze zgrupowań albo wróg odbije węzeł na stałe.
- **Nowe elementy:** cel okrążenia, odcinanie zaopatrzenia, AI wyrywające się z kotła.

### Misja 6: Likwidacja kotła

- **Sytuacja:** wróg jest okrążony. Ma mało paliwa i amunicji, morale spada.
- **Siły gracza:** ocalali z misji 5 i artyleria (Krab, Homar).
- **Cele:** zniszcz albo zmuś do poddania wszystkich w kotle (`eliminate`). Dodatkowy: weź 10 jeńców.
- **Porażka:** z kotła wyrwie się więcej niż 4 jednostki.
- **Nowe elementy:** morale, poddanie się, próby przebicia.

### Misja 7: Oczyść teren i obroń most

- **Sytuacja:** resztki wroga przy Mostkach. Ze wschodu nadchodzi odsiecz.
- **Faza 1:** oczyść Mostki i przyczółek (`clear`) w 15 minut.
- **Faza 2:** odsiecz atakuje. Trzymaj most 25 minut (`hold` + `protect`). Wróg próbuje go zdobyć albo zniszczyć artylerią.
- **Porażka:** most zniszczony albo zdobyty.
- **Nowe elementy:** zniszczalny most, AI odsieczy, misja w dwóch fazach.

## 5. Kolejność budowy

Każdy etap kończy się czymś grywalnym.

| Etap | Co budujemy | Efekt | Wielkość |
|---|---|---|---|
| 0 | Zapis obecnej pracy w git | Bezpieczny punkt startu | mała |
| 1 | Scenariusz, stała mapa, obszar działań, rozstawiony wróg, AI w obronie, lista celów, odprawa i podsumowanie | **Misja 1 grywalna** | duża |
| 2 | Wyzwalacze, fale, cel `hold`, okopanie się | **Misja 2 grywalna** | średnia |
| 3 | Zapis kampanii, przeniesienie jednostek, ekran uzupełnień | **Misje 1 i 2 połączone** | średnia |
| 4 | Konwój po drodze, AI zasadzki, paliwo | **Misja 3** | średnia |
| 5 | Magazyny, linie zaopatrzenia | **Misja 4** | średnia |
| 6 | Okrążenie, morale, poddanie się, przebijanie z kotła | **Misje 5 i 6** | duża |
| 7 | Zniszczalny most, odsiecz, misja w fazach | **Misja 7** | średnia |
| 8 | Balans, testy AI kontra AI dla każdej misji, poprawki | Cała kampania | średnia |

Testy: każdy typ celu i każda mechanika dostaje test bez grafiki (jak obecne testy w `tests/`). Każda misja dostaje test, który puszcza ją na przyspieszeniu z AI po obu stronach i sprawdza, że da się ją wygrać i przegrać.

## 6. Potrzebne modele

- **Do misji 3:** Jelcz (zastępczo Tatra 815), KamAZ dla wroga.
- **Do misji 3 i 7:** plot. Poprad (VBL Mistral) do ochrony przed dronami.
- **Do misji 4:** magazyny: stos skrzyń z amunicją, zbiorniki paliwa, cysterna. Można je zrobić prosto w Blenderze bez pobierania.
- **Do misji 6 i 7:** artyleria wroga (Msta-S, Tornado-S).
- **Do misji 7:** zniszczony most (wersja z zawalonym przęsłem).
- **Drony:** Orlan-10, FPV, Lancet.

## 7. Decyzje do podjęcia

1. ~~Jedna wspólna mapa dla całej kampanii czy osobne mapy dla misji?~~ Zdecydowane: jedna mapa.
2. ~~Grywalne strony?~~ Zdecydowane: na razie gracz to Polska albo NATO, wróg to Rosja. Kampania rosyjska na tej samej mapie jest gotowa ([PLAN-ROSJA.md](PLAN-ROSJA.md)). Nie będzie lustrzanym odbiciem misji: Rosja atakuje ze wschodu, a Polska i NATO bronią punktów oporu. Dlatego format misji od początku nie zakłada, która strona jest graczem (strona gracza to pole w danych misji, a AI umie zarówno atakować, jak i bronić). Plan kampanii rosyjskiej: [PLAN-ROSJA.md](PLAN-ROSJA.md).
3. ~~Co po przegranej misji?~~ Zdecydowane: powtórka misji. Kampania zapisuje stan sprzed misji (ocalałe jednostki, punkty, skutki poprzednich misji), więc powtórka startuje dokładnie z tego samego miejsca.
4. ~~Doświadczenie jednostek?~~ Zrobione 25 grudnia 2026: trzy stopnie (nowi, doświadczeni, weterani), opis w `docs/HANDOFF.md`. Stare zapisy działają dalej.
5. ~~Nazwy miejsc?~~ Zdecydowane: wymyślone, w polskim stylu (jak Mostki), stałe dla całej kampanii.
