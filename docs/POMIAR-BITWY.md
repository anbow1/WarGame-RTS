# Pomiar równowagi bitew spotkaniowych

- **Data:** 2026-12-30, komputer kontra komputer, prawdziwe siły startowe.
- **Uwaga:** pierwsza wersja tego pomiaru (Zachód 7 z 24 z bazami, 11 z 24 bez baz) była błędna. `tools/balans/bitwy.ts` zaczynało bitwy spotkaniowe bez sił startowych, a gra je daje. Narzędzie jest poprawione.
- **Komenda:** `npx vite-node tools/balans/bitwy.ts <mapa,strona,meeting,bazy,ziarno>`, najwyżej dwie bitwy naraz. Zapis `ru/pl` to próba lustrzana: Rosja stoi na zachodzie mapy.
- **Zmiana w grze:** `START_FORCE.ru` w `config.ts` ma dwa plutony T-90M i jeden T-72B3M (było odwrotnie).

## Ile bitew wygrywa armia zachodnia

| Zestaw | Przed zmianą | Po zmianie |
| --- | ---: | ---: |
| Z bazami, mapy 101-124, każda w obie strony | 29 z 48 (60%) | 28 z 48 (58%) |
| Z bazami, stare mapy 2025, 42, 7, 11, ziarna 1-6 | 19 z 24 (79%) | 15 z 24 (62%) |
| Bez baz, mapy 101-124, każda w obie strony | 23 z 48 (48%) | 24 z 48 (50%) |

## Wnioski

- Na szerokim zestawie map wynik mieści się w celu 40-60% z bazami i bez baz, ale mieścił się na granicy już przed zmianą.
- Skutek zmiany jest mały i może być częściowo przypadkiem.
- Na pojedynczej mapie często wygrywa ta sama strona mapy (na 2025 zawsze zachodnia). Cztery stare mapy nie nadają się do oceny siły armii. Mierzyć na wielu mapach, każdą w obie strony.
- Odrzucone: warta przy bazie nie zabiera ciężarówki jadącej na punkt. Bez wpływu na wynik (29 z 48 przed i po), a łamie zasadę, że wartę bierze pierwsza ciężarówka.

## Bitwy z bazami po zmianie

| Mapa | Armie (zachód/wschód mapy) | Ziarno | Wygrał | Czas (min) | Jednostki na końcu |
| --- | --- | ---: | --- | ---: | ---: |
| 7 | nato/ru | 1 | ru | 21 | 26:28 |
| 7 | nato/ru | 2 | ru | 23 | 26:32 |
| 7 | nato/ru | 3 | nato | 22 | 31:28 |
| 7 | nato/ru | 4 | nato | 21 | 41:20 |
| 7 | nato/ru | 5 | ru | 25 | 33:31 |
| 7 | nato/ru | 6 | nato | 20 | 26:29 |
| 11 | nato/ru | 1 | ru | 22 | 27:28 |
| 11 | nato/ru | 2 | ru | 20 | 21:28 |
| 11 | nato/ru | 3 | ru | 20 | 20:37 |
| 11 | nato/ru | 4 | ru | 21 | 15:33 |
| 11 | nato/ru | 5 | nato | 19 | 17:28 |
| 11 | nato/ru | 6 | ru | 23 | 33:23 |
| 42 | pl/ru | 1 | pl | 22 | 24:28 |
| 42 | pl/ru | 2 | pl | 22 | 38:26 |
| 42 | pl/ru | 3 | pl | 21 | 28:28 |
| 42 | pl/ru | 4 | pl | 22 | 28:28 |
| 42 | pl/ru | 5 | ru | 20 | 19:36 |
| 42 | pl/ru | 6 | pl | 23 | 24:29 |
| 101 | pl/ru | 11 | pl | 19 | 35:20 |
| 101 | ru/pl | 11 | pl | 22 | 28:34 |
| 102 | nato/ru | 11 | nato | 18 | 32:18 |
| 102 | ru/nato | 11 | nato | 19 | 23:35 |
| 103 | pl/ru | 11 | ru | 22 | 20:29 |
| 103 | ru/pl | 11 | ru | 16 | 23:18 |
| 104 | nato/ru | 11 | ru | 23 | 35:23 |
| 104 | ru/nato | 11 | ru | 21 | 26:27 |
| 105 | pl/ru | 11 | ru | 21 | 22:32 |
| 105 | ru/pl | 11 | pl | 19 | 23:37 |
| 106 | nato/ru | 11 | nato | 18 | 30:25 |
| 106 | ru/nato | 11 | ru | 17 | 26:19 |
| 107 | pl/ru | 11 | ru | 19 | 25:24 |
| 107 | ru/pl | 11 | pl | 20 | 24:30 |
| 108 | nato/ru | 11 | ru | 20 | 19:34 |
| 108 | ru/nato | 11 | nato | 18 | 24:35 |
| 109 | pl/ru | 11 | pl | 20 | 27:29 |
| 109 | ru/pl | 11 | pl | 24 | 27:34 |
| 110 | nato/ru | 11 | nato | 20 | 25:34 |
| 110 | ru/nato | 11 | nato | 22 | 22:29 |
| 111 | pl/ru | 11 | pl | 22 | 44:30 |
| 111 | ru/pl | 11 | ru | 22 | 43:17 |
| 112 | nato/ru | 11 | ru | 18 | 12:35 |
| 112 | ru/nato | 11 | nato | 19 | 19:21 |
| 113 | pl/ru | 11 | pl | 24 | 31:28 |
| 113 | ru/pl | 11 | pl | 22 | 24:35 |
| 114 | nato/ru | 11 | ru | 17 | 21:34 |
| 114 | ru/nato | 11 | ru | 22 | 37:25 |
| 115 | pl/ru | 11 | pl | 17 | 32:25 |
| 115 | ru/pl | 11 | ru | 22 | 21:33 |
| 116 | nato/ru | 11 | nato | 21 | 21:28 |
| 116 | ru/nato | 11 | nato | 22 | 26:23 |
| 117 | pl/ru | 11 | pl | 22 | 24:31 |
| 117 | ru/pl | 11 | ru | 19 | 33:28 |
| 118 | nato/ru | 11 | nato | 23 | 42:22 |
| 118 | ru/nato | 11 | ru | 21 | 47:8 |
| 119 | pl/ru | 11 | pl | 23 | 40:37 |
| 119 | ru/pl | 11 | ru | 19 | 25:26 |
| 120 | nato/ru | 11 | ru | 23 | 25:28 |
| 120 | ru/nato | 11 | nato | 22 | 33:23 |
| 121 | pl/ru | 11 | pl | 18 | 38:24 |
| 121 | ru/pl | 11 | ru | 19 | 35:18 |
| 122 | nato/ru | 11 | ru | 24 | 25:24 |
| 122 | ru/nato | 11 | nato | 18 | 21:31 |
| 123 | pl/ru | 11 | pl | 21 | 26:25 |
| 123 | ru/pl | 11 | pl | 18 | 16:36 |
| 124 | nato/ru | 11 | ru | 17 | 24:34 |
| 124 | ru/nato | 11 | nato | 19 | 33:27 |
| 2025 | pl/ru | 1 | pl | 20 | 30:22 |
| 2025 | pl/ru | 2 | pl | 20 | 35:21 |
| 2025 | pl/ru | 3 | pl | 20 | 26:23 |
| 2025 | pl/ru | 4 | pl | 21 | 29:29 |
| 2025 | pl/ru | 5 | pl | 21 | 35:24 |
| 2025 | pl/ru | 6 | pl | 19 | 33:24 |

## Polska i NATO razem (2026-12-31)

- Strona zachodnia z polem `ally` (zapis `pl+nato` albo `nato+pl`), wspólne siły startowe `ALLIED_START`. Cel: od 40 do 65% wygranych.

| Zestaw | Wygrywa Polska i NATO |
| --- | ---: |
| Z bazami, mapy 101-124, ziarno 11 | 11 z 24 (46%) |
| Bez baz, mapy 101-124, ziarno 11 | 11 z 24 (46%) |
| Stare mapy 2025, 42, 7, 11, ziarna 1-3, z bazami i bez | 18 z 24 (75%) |

- Dla porównania jedna armia po tej samej stronie tych samych map 101-124, z bazami: 14 z 24. Różnica mieści się w przypadku.
- Stare cztery mapy sprzyjają zachodniej stronie (wnioski wyżej), więc liczy się wynik z map 101-124. Równowagi nie trzeba było stroić.

| Mapa | Zachód | Bazy | Wygrał | Czas (min) | Jednostki na końcu |
| --- | --- | --- | --- | ---: | ---: |
| 101 | pl+nato | tak | ru | 21 | 18:42 |
| 102 | nato+pl | tak | nato+pl | 20 | 36:18 |
| 103 | pl+nato | tak | pl+nato | 18 | 27:14 |
| 104 | nato+pl | tak | nato+pl | 21 | 29:22 |
| 105 | pl+nato | tak | ru | 20 | 24:40 |
| 106 | nato+pl | tak | nato+pl | 18 | 27:23 |
| 107 | pl+nato | tak | ru | 18 | 23:26 |
| 108 | nato+pl | tak | ru | 19 | 15:37 |
| 109 | pl+nato | tak | pl+nato | 19 | 26:27 |
| 110 | nato+pl | tak | ru | 22 | 21:46 |
| 111 | pl+nato | tak | pl+nato | 24 | 25:47 |
| 112 | nato+pl | tak | nato+pl | 20 | 35:23 |
| 113 | pl+nato | tak | ru | 24 | 36:24 |
| 114 | nato+pl | tak | ru | 21 | 29:32 |
| 115 | pl+nato | tak | pl+nato | 19 | 21:41 |
| 116 | nato+pl | tak | nato+pl | 20 | 22:24 |
| 117 | pl+nato | tak | ru | 24 | 31:28 |
| 118 | nato+pl | tak | ru | 27 | 46:22 |
| 119 | pl+nato | tak | pl+nato | 22 | 35:32 |
| 120 | nato+pl | tak | ru | 25 | 34:25 |
| 121 | pl+nato | tak | pl+nato | 20 | 34:21 |
| 122 | nato+pl | tak | ru | 20 | 20:39 |
| 123 | pl+nato | tak | ru | 18 | 18:32 |
| 124 | nato+pl | tak | ru | 17 | 23:31 |
| 101 | pl+nato | nie | pl+nato | 19 | 29:29 |
| 102 | nato+pl | nie | ru | 20 | 20:26 |
| 103 | pl+nato | nie | pl+nato | 18 | 31:18 |
| 104 | nato+pl | nie | nato+pl | 24 | 30:20 |
| 105 | pl+nato | nie | ru | 21 | 19:33 |
| 106 | nato+pl | nie | nato+pl | 17 | 23:23 |
| 107 | pl+nato | nie | ru | 20 | 20:29 |
| 108 | nato+pl | nie | ru | 20 | 24:21 |
| 109 | pl+nato | nie | ru | 23 | 28:24 |
| 110 | nato+pl | nie | nato+pl | 20 | 23:31 |
| 111 | pl+nato | nie | pl+nato | 24 | 20:37 |
| 112 | nato+pl | nie | ru | 21 | 27:23 |
| 113 | pl+nato | nie | pl+nato | 21 | 21:24 |
| 114 | nato+pl | nie | ru | 20 | 22:36 |
| 115 | pl+nato | nie | ru | 22 | 30:29 |
| 116 | nato+pl | nie | ru | 22 | 17:31 |
| 117 | pl+nato | nie | pl+nato | 22 | 37:15 |
| 118 | nato+pl | nie | nato+pl | 25 | 35:23 |
| 119 | pl+nato | nie | ru | 23 | 21:25 |
| 120 | nato+pl | nie | ru | 24 | 21:32 |
| 121 | pl+nato | nie | pl+nato | 19 | 33:13 |
| 122 | nato+pl | nie | nato+pl | 19 | 26:23 |
| 123 | pl+nato | nie | ru | 16 | 22:25 |
| 124 | nato+pl | nie | ru | 17 | 26:31 |
