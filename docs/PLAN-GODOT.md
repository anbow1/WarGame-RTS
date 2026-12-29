# Plan przejścia na Godota

Stan na 28 grudnia 2026. Silnik wybrany przez użytkownika: Godot 4.8 (Forward+).

## 1. Cel

- Pełna gra jako program na Windows i Linuxa, z grafiką z próby w `proba-silnikow/godot` albo lepszą.
- Ta sama treść co dziś: potyczka z bazami, kampania Polski i NATO, kampania rosyjska, szkolenie.
- Wersja w przeglądarce zostaje. Gra się w nią na iPadzie i na słabszych komputerach.

## 2. Główna decyzja: zasad gry nie przepisujemy

Zasady (`src/rts/sim`, `map`, `campaign`, razem około 21 tys. linii) zostają w TypeScripcie. Godot rysuje, gra dźwięki, pokazuje panele i wysyła rozkazy. Zasady działają obok jako mały program bez okna, uruchamiany i zamykany przez Godota.

Dlaczego:
- Prawie 600 testów i cały balans kampanii zostają ważne.
- Zmiana zasad trafia od razu do obu wersji gry.
- Przepisywanie to ryzyko nowych błędów w działającej części, a obrazu nie poprawia.

### Co zostało sprawdzone (28 grudnia, próba poza repo)

| Pytanie | Wynik |
|---|---|
| Ile kosztują zasady? | 12,6 ms pracy na sekundę bitwy (mapa 2025, bazy, do 54 jednostek, 10 minut gry) |
| Najdłuższy pojedynczy krok | 62 ms, w osobnym programie nie zatrzymuje obrazu |
| Czy Godot uruchomi zasady i odbierze bitwę? | Tak, przez standardowe wejście i wyjście, bez otwierania portów |
| Od uruchomienia do gotowej bitwy | 1,4 s |
| Od rozkazu do odpowiedzi | zwykle 14 ms, najdłużej 41 ms (bez rysowania obrazu) |
| Ilość danych | około 0,1 MB na sekundę |
| Zamykanie | program zasad kończy się na polecenie Godota |
| Rozmiar | około 110 MB (Linux), 116 MB (Windows), pamięć około 170 MB |

Nie sprawdzone: uruchomienie na Windowsie (plik się zbudował), praca razem z pełnym obrazem, zamknięcie po awarii Godota.

### Odrzucone drogi

- **Przepisanie na GDScript albo C#:** dwa komplety zasad do utrzymania i nowe strojenie misji.
- **JavaScript wbudowany w Godota bez kompilacji w locie:** pomiar zastępczy (`node --jitless`) dał 6 razy wolniejsze zasady i 13 s tworzenia mapy zamiast 1,5 s.
- **Godot także w przeglądarce:** w przeglądarce Godot rysuje przez WebGL 2, a nie przez Forward+ z próby. Obecna wersja jest już dopasowana do iPada.

## 3. Budowa

```
src/rts/{sim,map,campaign}   zasady, wspólne
src/rts/{render,ui}          wersja w przeglądarce, jak dziś
src/rts/most/                nowe: program zasad i opis wiadomości
godot/                       nowe: właściwy projekt Godota (startuje z kodu próby)
```

- Program zasad wysyła 30 razy na sekundę stan jednostek, pocisków, dronów i budynków, a osobno zdarzenia (strzał, trafienie, śmierć, meldunek). Godot wygładza ruch między stanami.
- Wysyła tylko to, co widzi strona gracza.
- Dane paneli (dostępne rozkazy, ceny, cele misji) liczy program zasad. Godot je tylko pokazuje.
- Mapę też daje program zasad, więc działa każda mapa, a nie tylko wieś nagrana w próbie.
- Zapis gry ma ten sam układ co dziś, ale leży w pliku.

## 4. Etapy

Po każdym etapie powstaje program do uruchomienia. Wielkość etapu jest względna.

| Etap | Co powstaje | Wielkość | Gotowe, gdy |
|---|---|---|---|
| J1. Żywa bitwa | Program zasad, most, mapa z zasad, kamera, zaznaczanie, ruch i atak, prosty widok wojsk | średni | da się rozegrać bój spotkaniowy na dowolnej mapie; program zasad znika po zamknięciu i po awarii Godota |
| J2. Świat | Ziemia, drogi, rzeki, mosty, domy, las i trawa z próby na każdej mapie | duży | trzy różne mapy wyglądają co najmniej jak wieś z próby i chodzą płynnie na komputerze użytkownika |
| J3. Wojsko | Wszystkie pojazdy, śmigłowce, samoloty, drony i piechota z obecnych modeli, animacje, wraki | duży | każda jednostka z gry ma model, ruch i wrak |
| J4. Walka | Pociski, wybuchy, dymy, leje, zniszczenia domów, wszystkie dźwięki i radio | średni | każde zdarzenie z zasad widać albo słychać |
| J5. Panele | Menu, zakup, rozkazy, mapa taktyczna, baza, ikony, skróty klawiszy | duży | cała potyczka z bazami da się rozegrać bez wersji w przeglądarce |
| J6. Kampanie | Odprawy, cele, doświadczenie, zapis, szkolenie, pogoda i noc | średni | każdą misję da się zacząć, zapisać, wczytać i skończyć |
| J7. Wydanie | Ustawienia grafiki, wydajność, budowanie na GitHubie, instalator Windows i paczka Linux | średni | program z GitHuba działa na obu systemach |
| J8. Za sterami | Przejęcie jednej jednostki: najpierw dron, potem czołg, na końcu śmigłowiec | duży | w każdej z trzech ról da się wykonać część ataku i wrócić do dowodzenia |

J1 idzie pierwszy, bo sprawdza największe ryzyko. **Jeśli most okaże się zawodny albo wolny, zatrzymujemy się po J1 i zmieniamy plan**, zanim powstanie reszta.

Po J5 wersja Godota może zastąpić obecny program na Windows (Electron). Osobna decyzja użytkownika.

### Etap J8: za sterami

Tylko w wersji na PC. Pomysł użytkownika z 28 grudnia 2026.

Zrobione 29 grudnia 2026. W próbach maszyna prowadzona ręką, która zawsze celuje dobrze, niszczy mniej więcej tyle samo co na rozkazach. Czy tak samo jest z prawdziwym graczem, pokaże dopiero gra. Wnętrz pojazdów nie ma.

- Zaznaczona jednostka i „Przejmij”. Widok z celownika albo zza pojazdu. Reszta wojsk wykonuje ostatnie rozkazy. Powrót do dowodzenia w każdej chwili, a po stracie pojazdu sam.
- Te same zasady co dla komputera: amunicja, pancerz, widoczność, zagłuszanie.
- **Dron:** lot, kamera i oznaczanie celów z gry Tanks (`tanks/src/game/drone.ts`).
- **Czołg:** jazda, celownik i dalmierz z Tanks. Balistyka i pancerz (`src/game/ballistics.ts`, `damage.ts`) są w obu grach te same.
- **Śmigłowiec:** model lotu i uzbrojenie z Ridgeline (`fps/ridgeline/src/sim`), domyślnie ze wspomaganiem.
- Wnętrza pojazdów tylko z pobranych modeli. Bez nich zostaje widok z celownika i zza pojazdu.
- Do wypróbowania: czy człowiek za sterami nie jest za silny, a wojsko bez dowódcy za słabe.
- **Przygotowanie już w J1:** most przyjmuje oprócz rozkazów także ciągłe sterowanie jedną jednostką.

## 5. Sprawdzanie

- Obecne testy bez zmian przed każdym zapisem.
- Nowe testy mostu: ten sam przebieg bitwy przez most i bez niego, nic niewidocznego nie wychodzi do gracza, zapis i wczytanie.
- Zdjęcia z Godota po każdym etapie, porównane z wersją w przeglądarce.
- Płynność mierzy użytkownik na swoim komputerze. W sesji w chmurze nie ma karty graficznej.

## 6. Ryzyka

- **Praca podwójna w grafice:** nowa jednostka lub efekt wymaga widoku w obu wersjach. Dlatego wersja w przeglądarce dostaje nowe zasady i poprawki błędów, ale nie nowe ozdoby.
- **Ostrzeżenia Windows:** program nie jest podpisany, a uruchamia drugi program. Antywirus może o to pytać. Sprawdzić już po J1.
- **Rozmiar:** próba waży około 600 MB z ośmioma modelami wojska. Pilnować tekstur lasu, większość wagi próby to grafika.
- **Las na każdej mapie:** w próbie miejsca roślin i kolory ziemi były przygotowane dla jednej wsi. W J2 muszą powstawać z danych mapy.

## 7. Zasady bez zmian

- Tylko pobrane modele, autorzy w `CREDITS.md`.
- Zasady gry z `docs/HANDOFF.md`.
- Próba w Unity i jej budowanie na GitHubie zostają do końca J1. Potem użytkownik decyduje, czy je usunąć razem z sekretami `UNITY_*`.
