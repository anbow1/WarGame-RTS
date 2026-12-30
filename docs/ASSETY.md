# Assety do pobrania (pakiety B i C)

Zasada: tylko modele pobrane, licencja CC BY 4.0 albo CC0. Bez "NC", bez modeli wyciągniętych z innych gier.

## Pobiera Claude (ze zbiorów otwartych)

Modele ze zbioru Objaverse (Sketchfab, CC BY). Liczba w nawiasie to trójkąty przed uproszczeniem.

| Do czego | Model |
| --- | --- |
| Czołg T-72 (w grze) | [T-72](https://sketchfab.com/3d-models/t-72-fe83405ad7c441ff851b2760b3370b1c) (1,36 mln) |
| Zakłócarka polska i rosyjska (w grze) | [MT-LB](https://sketchfab.com/3d-models/369d8a7eb1ed4daeaa52843ba7563beb) (89 tys.) |
| Zakłócarka NATO (w grze) | [Humvee](https://sketchfab.com/3d-models/a6936c219966427c8f444d39ce87410e) (7,5 tys.) |
| Wóz dowodzenia i łączności | [GAZ Tigr](https://sketchfab.com/3d-models/b5820299afc6429385d1662137db4f43) (8,2 tys.) |
| Miny przeciwpancerne (w grze) | [mina](https://sketchfab.com/3d-models/b087652da1b6446c856494df7804503c) (6,3 tys.) |
| Worki z piaskiem (w grze) | [worek](https://sketchfab.com/3d-models/7d52600a15c747749d845d9f906045cf) (0,7 tys.) |
| Maszt zakłócarek (w grze) | [antena](https://sketchfab.com/3d-models/59d8e7e0dc7d40f381c90c5873ab9638) (3 tys.) |
| Zapory przeciwczołgowe (niewykorzystane) | [Tank Trap](https://sketchfab.com/3d-models/483a5b9634b541c18180936ef434a522) |

W zbiorze są też: maszt kratowy ("Old antenna", semarumov), worki z piaskiem (Evanz), drut kolczasty, ciężarówka z dźwigiem
(PeterChen456), Ural-4320 (davidbroutian), Gaz-66 (Ashkelon), drzewa ("Realistic Tree" Vol. 1 i 2, aliyeredon),
słupy energetyczne (bumstrum, kuuttisiitonen).

Dźwięki ze zbioru FSD50K (tylko pliki CC0 i CC BY): działa i haubice, moździerz, karabiny maszynowe, śmigłowiec,
silnik czołgu i diesla, odrzutowiec, ogień, deszcz, grzmoty, wiatr. Są już w grze (`public/sounds/`). Zapasowo: Freesound, Kenney, OpenGameArt
(te strony są zablokowane w środowisku, trzeba je dopuścić).

## Może pobrać użytkownik (nieobowiązkowe)

Potrzebne konto Sketchfab. Format GLB, licencja CC BY albo CC0. Sprawdź licencję na stronie modelu przed pobraniem.
Pliki wrzuć do `tools/import/` w repozytorium albo do rozmowy.

| Do czego | Czego szukać | Bez tego |
| --- | --- | --- |
| Wóz zabezpieczenia technicznego (naprawy w polu) | "armored recovery vehicle", "BREM-1", "Bergepanzer" | ciężarówka z dźwigiem |
| Gotowa zagłuszarka | "Krasukha", "Borisoglebsk", "electronic warfare vehicle" | podwozie MT-LB / Humvee z masztem |
| Głosy przez radio po polsku | 15 do 20 krótkich nagrań, MP3 lub WAV | napisy, szum radia i ewentualnie głos z urządzenia; miejsce na nagrania to `RADIO_CLIPS` w `render/radioSound.ts` |

Sprawdzone i odrzucone: [M88 Hercules](https://sketchfab.com/3d-models/m88-hercules-24ceafedccc04cc59316fae27d423604) i
[Type-80 ARV](https://sketchfab.com/3d-models/odtype-80-armor-recovery-vehicle-5db035cdd33b4eb58582fa44b2eb966b)
(licencja "Free Standard", M88 ma też zakaz użycia przez AI).

### Teksty do nagrania

"Kontakt, czołgi na dwunastej." "Jesteśmy pod ostrzałem." "Cel zniszczony." "Wycofujemy się." "Brak amunicji."
"Brak paliwa." "Punkt zajęty." "Straciliśmy wóz." "Artyleria, ognia." "Dron nad nami." "Przyjąłem." "Ruszamy."
"Jestem na pozycji." "Potrzebuję wsparcia." "Śmigłowce wroga."
