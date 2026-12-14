# Plan misji 2 do 7

Stan na 14 grudnia 2026. Ten dokument rozpisuje szczegółowo misje 2 do 7 z [KAMPANIA.md](KAMPANIA.md). Każda misja ma tu konkretne miejsca na mapie kampanii, siły obu stron, harmonogram wydarzeń, warunki wygranej i porażki oraz listę elementów, których jeszcze brakuje w grze.

## 1. Co już jest w grze

- **Misja 1 "Odbij Lipnik"** jest grywalna: stała mapa, obszar działań, rozstawiony wróg, AI w obronie, cele `capture`, `clear` i `preserve`, odprawa i podsumowanie, dwa poziomy trudności.
- **Piechota w budynkach:** obsadzanie, ochrona, strzelanie z okien, niszczenie budynków ogniem HE. Przyda się w misjach 2, 6 i 7.
- **Termowizja:** pojazdy z kamerą termowizyjną widzą dalej przez las. Przyda się w misjach 3, 6 i 7, gdzie wróg siedzi w zasadzkach.
- **Zaopatrzenie amunicją:** ciężarówki uzupełniają amunicję.
- **Drony:** rozpoznawcze i FPV po obu stronach.

## 2. Mapa kampanii

Rzeka płynie z północy na południe. Mostki leżą przy moście. Na zachodnim brzegu są: Lipnik, Grabowo, Kamionka, Borowa, Rudnik, Wólka i Stara Wieś. Na wschodnim brzegu są: Olszyny, Zalesie, Jodłówka i Wierzbno. Wjazdy: dwa od zachodu (z = -1200 i z = +1200) i dwa od wschodu.

```
 północ (z +)
                Wólka        Rudnik [4: magazyn N]
                                  Kamionka [5: węzeł N]          Zalesie
   wjazd Z2 ==> Lipnik [1, 2]          [6: kocioł]     Mostki [7] === most ===  Jodłówka  <== odsiecz
   wjazd Z1 ==> (droga konwoju 3)     Grabowo [5: węzeł S]       Olszyny
                Stara Wieś   Borowa [4: magazyn S]
 południe (z -)
 zachód                                       rzeka                             wschód
```

Wszystkie pozycje w danych misji podajemy względem miejscowości (`site` + `dx`, `dz`), tak jak w misji 1. Dzięki temu nie trzeba znać dokładnego biegu rzeki.

## 3. Misje

### Misja 2: Utrzymaj Lipnik

- **Sytuacja:** wróg chce odzyskać Lipnik, zanim nasze siły ruszą dalej. Uderza od wschodu w trzech falach.
- **Obszar:** ten sam co w misji 1, poszerzony na wschód o 600 m, żeby było widać nadchodzące fale.
- **Siły gracza:**
  - ocaleli z misji 1 (po zapisie kampanii);
  - zanim powstanie zapis kampanii: pluton K2, 2 Borsuki z piechotą, Rak, Jelcz z amunicją;
  - posiłki w 12. minucie z wjazdu Z2: 2 Rosomaki z piechotą i zespół ppk Spike;
  - 100 punktów na zakupy, bez dochodu.
- **Wróg (Rosja, postawa: fale):**
  - fala 1 w 3. minucie: 2 drużyny piechoty i 2 BMP-2M; atakują od strony Kamionki;
  - fala 2 w 9. minucie: T-72B3M, 2 BMP-2M i piechota; wcześniej 2 minuty ostrzału z moździerzy na wschodni skraj miasta;
  - fala 3 w 15. minucie: 2 T-90M, 2 BMP-3 i 2 drużyny piechoty; wcześniej salwa Tornado na środek miasta; drony FPV.
- **Cele:**
  - główny `hold`: Lipnik w naszych rękach przez 20 minut;
  - dodatkowy `buildings`: żaden obsadzony budynek na wschodnim skraju nie może zostać zburzony.
- **Porażka:** wróg zdobędzie Lipnik albo stracisz 70% sił.
- **Czego brakuje w grze:**
  - wyzwalacze (czas, cel wykonany);
  - fale wroga z drogą podejścia;
  - cel `hold`;
  - okopanie się: jednostka, która stoi 60 s w miejscu, dostaje osłonę;
  - ostrzał przygotowawczy AI w wybrany punkt.
- **Test:** obrona z rozsądnym ustawieniem wygrywa na 4 ziarnach. Obrona bez okopania i bez budynków przegrywa co najmniej raz.

### Misja 3: Konwój

- **Sytuacja:** kolumna z paliwem i amunicją musi dojechać z wjazdu Z1 do zgrupowania pod Grabowem, około 6 km drogą przez Starą Wieś i las pod Borową.
- **Obszar:** pas wzdłuż drogi, mniej więcej 6 × 2,5 km.
- **Siły gracza:**
  - 8 Jelczy: 4 z paliwem i 4 z amunicją;
  - eskorta: 2 Rosomaki z piechotą, Poprad, dron rozpoznawczy;
  - konwój jedzie sam po wyznaczonej drodze; gracz może go zatrzymać, przyspieszyć albo puścić objazdem.
- **Wróg:**
  - zasadzka 1 w lesie za Starą Wsią: ppk Kornet i drużyna z RPG;
  - zasadzka 2 przy Borowej: BMP-2M w ukryciu i piechota;
  - 3 do 4 dronów FPV w falach co 4 minuty;
  - ostrzał artylerii na most drogowy, gdy konwój się zbliży;
  - na trudnym poziomie: Lancet na Popradzie.
- **Cele:**
  - główny `escort`: co najmniej 5 Jelczy dojeżdża pod Grabowo;
  - dodatkowy: wszystkie 8 dojeżdża, a każda ciężarówka ponad 5 daje punkty kampanii.
- **Porażka:** mniej niż 5 ciężarówek może jeszcze dojechać, albo minie 25 minut.
- **Czego brakuje w grze:**
  - trasa konwoju i jazda w kolumnie po drodze;
  - cel `escort` ze strefą docelową;
  - AI zasadzki: czeka ukryta, strzela z bliska, potem się wycofuje;
  - fale dronów FPV ze skryptu;
  - paliwo w pojazdach (na razie tylko w danych, ładunek konwoju).
- **Test:** konwój bez eskorty traci więcej niż 3 ciężarówki. Konwój z rozpoznaniem dronem i eskortą dojeżdża na 4 ziarnach.

### Misja 4: Rajdy na magazyny

- **Sytuacja:** wróg zaopatruje siły na zachodnim brzegu z dwóch magazynów: amunicji pod Rudnikiem (północ) i paliwa pod Borową (południe).
- **Obszar:** prawie cały zachodni brzeg. Gracz zaczyna na środku zachodniej krawędzi.
- **Siły gracza:**
  - 2 grupy szybkie, każda: 2 Rosomaki i rozpoznanie;
  - zespół Spike;
  - wsparcie: 2 przeloty Apache AH-64E na żądanie (już jest w grze jako jednostka).
- **Wróg:**
  - każdy magazyn: drużyna piechoty, BMP-2M, Pancyr albo zespół MANPADS;
  - patrol między magazynami: 2 BMP-2M krążące po drodze;
  - odwód: T-72B3M rusza 5 minut po alarmie do zaatakowanego magazynu.
- **Cele:**
  - główny `destroy`: zniszcz oba magazyny w 25 minut;
  - dodatkowy: zniszcz skład przy moście w Mostkach.
- **Porażka:** minie czas, a żaden magazyn nie jest zniszczony.
- **Skutek w kampanii:** każdy zniszczony magazyn obniża zapas amunicji albo paliwa wroga w misjach 5 i 6 o 40%.
- **Czego brakuje w grze:**
  - magazyn jako obiekt z wytrzymałością i wybuchem;
  - alarm AI: odwód rusza po ataku;
  - patrol po drodze;
  - wsparcie lotnicze na żądanie z limitem.
- **Potrzebne modele (do pobrania):** stos skrzyń z amunicją, zbiorniki lub beczki z paliwem, cysterna. Zgodnie z zasadą projektu nie budujemy ich z prostych brył w Blenderze.

### Misja 5: Okrążenie

- **Sytuacja:** główne siły wroga na zachodnim brzegu stoją między Lipnikiem a Mostkami. Zaopatrzenie dostają przez dwa węzły dróg: Kamionkę (północ) i Grabowo (południe).
- **Obszar:** środek zachodniego brzegu, od Lipnika do rzeki.
- **Siły gracza:**
  - zgrupowanie Północ z wjazdu Z2: pluton K2, 2 Borsuki z piechotą, Poprad;
  - zgrupowanie Południe z wjazdu Z1: pluton Abramsów (M1A2 w wersji polskiej), 2 Rosomaki z piechotą, Rak;
  - dochód punktów co 10 s, mały.
- **Wróg:**
  - w Kamionce i Grabowie: po drużynie piechoty w budynkach, BMP-2M i ppk;
  - w środku (przyszły kocioł): T-72B3M i T-90M, 4 BMP, 2 Msta-S;
  - po zdobyciu pierwszego węzła wróg uderza ze środka na ten węzeł, żeby go odbić.
- **Cele:**
  - główne `capture`: Kamionka i Grabowo;
  - główny `encircle`: oba węzły w naszych rękach jednocześnie przez 10 minut;
  - dodatkowy: żadne zgrupowanie nie traci więcej niż połowy sił.
- **Porażka:** wróg odbije węzeł i utrzyma go przez 3 minuty, albo jedno zgrupowanie zostanie zniszczone.
- **Czego brakuje w grze:**
  - cel `encircle`;
  - linie zaopatrzenia: jednostka jest odcięta, jeśli jej ciężarówki nie dojadą do magazynu ani do krawędzi;
  - AI kontrataku na utracony węzeł;
  - dwa niezależne zgrupowania startowe.

### Misja 6: Likwidacja kotła

- **Sytuacja:** wróg w kotle ma mało paliwa i amunicji (mniej, jeśli w misji 4 padły magazyny). Morale spada. Próbuje przebić się na wschód do Mostek.
- **Obszar:** kocioł i jego otoczenie, około 3 × 3 km.
- **Siły gracza:**
  - ocaleli z misji 5;
  - artyleria: 2 Kraby i Homar, sterowane rozkazami ognia;
  - dron rozpoznawczy z termowizją.
- **Wróg:**
  - siły ze środka z misji 5, o ile przetrwały, z niskim zapasem;
  - 2 próby przebicia: w 6. i 14. minucie, na najsłabszy odcinek pierścienia;
  - piechota w budynkach i w lesie.
- **Cele:**
  - główny `eliminate`: wszyscy w kotle zniszczeni albo poddani;
  - dodatkowy: weź 10 jeńców.
- **Porażka:** z kotła wyrwie się więcej niż 4 jednostki.
- **Czego brakuje w grze:**
  - morale (od 0 do 1), wycofanie się, poddanie się;
  - jeńcy jako licznik;
  - AI przebicia: wybiera najsłabszy odcinek pierścienia;
  - paliwo, które naprawdę się kończy;
  - wpływ wyniku misji 4 na zapasy wroga.

### Misja 7: Mostki

- **Faza 1 (15 minut):** oczyść Mostki i przyczółek na zachodnim brzegu (`clear`). Wróg broni się w budynkach w mieście.
- **Faza 2 (25 minut):** odsiecz ze wschodu, z obu wschodnich wjazdów, przez Olszyny i Zalesie. Utrzymaj most (`hold` i `protect`). Wróg próbuje go zdobyć albo zniszczyć ogniem Tornado i Msta-S.
- **Siły gracza:**
  - ocaleli z misji 6;
  - posiłki na początku fazy 2: pluton K2, Poprad i Narew;
  - 2 przeloty F-16 na żądanie.
- **Wróg w fazie 2:**
  - 3 fale: rozpoznanie i BMP, potem pluton T-90M z piechotą, potem najsilniejsza fala z Pancyrem i drony Lancet;
  - co 5 minut ostrzał artylerii na most.
- **Cele:**
  - faza 1, główny `clear`: Mostki bez wroga;
  - faza 2, główny `hold`: most przez 25 minut;
  - faza 2, główny `protect`: most nie może zostać zniszczony;
  - dodatkowy: Narew zestrzeli co najmniej 3 drony albo samoloty.
- **Porażka:** most zniszczony albo zdobyty.
- **Czego brakuje w grze:**
  - zniszczalny most: wytrzymałość, znika z siatki przejazdu, zostaje wrak;
  - misja w dwóch fazach (nowe cele i posiłki po fazie 1);
  - AI odsieczy, która wybiera most jako cel główny.
- **Potrzebny model:** most z zawalonym przęsłem (do pobrania).

## 4. Kolejność budowy od teraz

| Etap | Co budujemy | Efekt | Wielkość |
|---|---|---|---|
| 2 | Wyzwalacze, fale, cel `hold`, okopanie się, ostrzał przygotowawczy | **Misja 2 grywalna** | średnia |
| 3 | Zapis kampanii, przeniesienie ocalałych, ekran uzupełnień, punkty kampanii | **Misje 1 i 2 połączone** | średnia |
| 4 | Trasa konwoju, cel `escort`, AI zasadzki, fale dronów, paliwo w danych | **Misja 3** | średnia |
| 5 | Magazyny, alarm i odwód AI, patrole, wsparcie lotnicze z limitem | **Misja 4** | średnia |
| 6 | `encircle`, linie zaopatrzenia, kontratak AI | **Misja 5** | duża |
| 7 | Morale, poddanie się, jeńcy, przebicie z kotła, zużycie paliwa | **Misja 6** | duża |
| 8 | Zniszczalny most, misja w fazach, AI odsieczy | **Misja 7** | średnia |
| 9 | Balans: test każdej misji na 4 ziarnach (da się wygrać i przegrać) | Cała kampania | średnia |

**Zasady dla każdego etapu:**
- Każdy nowy typ celu i każda mechanika dostaje test bez grafiki.
- Każda misja dostaje test balansu jak misja 1: na 4 ziarnach przemyślany atak lub obrona wygrywa, a nieprzemyślany przegrywa co najmniej raz.
- Test misji 1 nadal przechodzi 8 na 8.
- Elementy tylko do jednej misji (np. trasa konwoju) siedzą w danych misji, nie w kodzie symulacji.

## 5. Potrzebne modele

Według zasady projektu wszystkie są do pobrania, a nie budowane z brył.

| Misja | Model | Uwagi |
|---|---|---|
| 4 | stos skrzyń z amunicją | 1 do 3 tys. trójkątów |
| 4 | zbiorniki lub beczki z paliwem | z wersją zniszczoną albo przyciemnioną |
| 4 | cysterna wojskowa | opcjonalnie, jako ruchomy cel |
| 7 | most z zawalonym przęsłem | albo sam wrak przęsła do podmiany |
| 2, 7 | okop lub transzeja | znacznik okopania; może wystarczyć zmiana wyglądu ziemi |

## 6. Pytania do Ciebie

1. Czy misja 2 ma ruszyć od razu (z ustalonymi siłami startowymi), czy dopiero razem z zapisem kampanii? Polecam od razu: szybciej będzie w co zagrać.
2. Czy kampania ma mieć wersję dla NATO (USA), czy tylko dla Polski? Misja 1 działa dla obu.
3. Czy wsparcie lotnicze ma być na żądanie z limitem (jak opisano wyżej), czy tylko kupowane za punkty?
