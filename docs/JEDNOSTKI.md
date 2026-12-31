# Współczesne jednostki — plan (do wdrożenia)

Gra przechodzi z 1985 roku na czasy współczesne. Trzy frakcje: **NATO** (US Army), **Polska**,
**Rosja**. Bitwa zawsze: zachód (strona 0) przeciw Rosji (strona 1). W menu gracz wybiera frakcję;
gdy gra Rosją, wybiera też frakcję zachodnią przeciwnika (AI). Koalicja NATO + Polska — później.

Stan obecny: NATO, Polska i Rosja oraz wybór frakcji w menu / zapisach są już wdrożone w `src/rts/config.ts`
(klucze NATO, Polska, Rosja; `public/models/rts/models.json` z tymczasowymi przypisaniami modeli
dla nowych polskich jednostek). Artyleria dalekiego zasięgu i drony są już wdrożone; pozostałe
elementy (rozpoznanie, zespoły OPL, APS) czekają na wdrożenie.

## Jednostki

### NATO

| klucz | jednostka | rola | model |
|---|---|---|---|
| `m1a2` | M1A2 SEPv3 Abrams (Trophy) | czołg | mbt_west |
| `m2a4` | M2A4 Bradley | BWP | ifv_west |
| `stryker` | Stryker Dragoon (30 mm) | kołowy transporter | — |
| `usInf` | drużyna piechoty (Javelin) | piechota | — |
| `fmtv` | ciężarówka FMTV | transport | truck_fmtv |
| `hemtt` | HEMTT z amunicją | zaopatrzenie | truck_hemtt |
| `m1129` | moździerz Stryker M1129 120 mm | moździerz | — |
| `mshorad` | M-SHORAD (Stinger + 30 mm) | OPL | — |
| `stinger` | zespół Stinger | OPL (naramienna) | — |
| `m3a3` | M3A3 Bradley CFV | rozpoznanie | ifv_west |
| `ah64` | AH-64E Apache | śmigłowiec | heli_warden |
| `paladin` | M109A7 Paladin *(wdrożony)* | haubica samobieżna 155 mm (na mapie, daleki zasięg) | mbt_west (tymczasowo) |
| `himars` | M142 HIMARS *(wdrożony)* | wyrzutnia rakietowa (na mapie, daleki zasięg) | cargo_truck (tymczasowo) |
| — | F-35A | nalot | jet_f35 |
| — | dron rozpoznawczy (Raven) / uderzeniowy FPV / RQ-7 Shadow *(wdrożone)* | drony drużyny piechoty + misje rozpoznawcze | wbudowane |

### Polska *(wdrożona)*

| klucz | jednostka | rola | model |
|---|---|---|---|
| `k2` | K2GF *(wdrożony)* | czołg | mbt_west (tymczasowo) |
| `m1a2pl` | M1A2 SEPv3 (Polska używa głównie Abramsów i K2) *(wdrożony)* | czołg | mbt_west (tymczasowo) |
| `borsuk` | Borsuk (ZSSW-30, Spike-LR) *(wdrożony)* | BWP | ifv_west (tymczasowo) |
| `rosomak` | KTO Rosomak (ZSSW-30, Spike-LR) *(wdrożony)* | KTO / BWP kołowy | ifv_west (tymczasowo) |
| `plInf` | drużyna (Spike-LR / Carl-Gustaf) *(wdrożona)* | piechota | — |
| `jelcz` | Jelcz 442 *(wdrożony)* | transport | cargo_truck (tymczasowo) |
| `jelczS` | Jelcz z amunicją *(wdrożony)* | zaopatrzenie | cargo_truck (tymczasowo) |
| `rak` | M120K Rak *(wdrożony)* | moździerz | — |
| `poprad` | Poprad (Piorun) *(wdrożony)* | OPL | — |
| `piorun` | zespół Piorun | OPL (naramienna) | — |
| `rosomakR` | Rosomak rozpoznawczy | rozpoznanie | — |
| `ah64` | AH-64E Apache *(wdrożony)* | śmigłowiec | heli_warden |
| `krab` | AHS Krab 155 mm *(wdrożony)* | haubica samobieżna 155 mm (na mapie, daleki zasięg) | mbt_west (tymczasowo) |
| `homar` | Homar-K *(wdrożony)* | wyrzutnia rakietowa (na mapie, daleki zasięg) | cargo_truck (tymczasowo) |
| — | F-16C *(wdrożony)* | nalot | jet_west (F-16) |
| — | dron rozpoznawczy / FPV / Dron FlyEye *(wdrożone)* | drony drużyny piechoty + misje rozpoznawcze | wbudowane |

### Rosja

| klucz | jednostka | rola | model |
|---|---|---|---|
| `t90m` | T-90M Proryv | czołg | mbt_east |
| `t72b3m` | T-72B3M | czołg | mbt_t72 |
| `bmp2m` | BMP-2M Berezhok | BWP | ifv_east |
| `btr82a` | BTR-82A | kołowy transporter | — |
| `ruInf` | drużyna zmotoryzowana (RPG-7V2, PKM) | piechota | — |
| `kamaz` | KamAZ-5350 | transport | cargo_truck |
| `kamazS` | KamAZ z amunicją | zaopatrzenie | cargo_truck |
| `chosta` | 2S34 Chosta | moździerz | — |
| `pancyr` | Pancyr-S1 | OPL | — |
| `tor` | Tor-M2 | OPL | — |
| `verba` | zespół Wierba | OPL (naramienna) | — |
| `brm3k` | BRM-3K Ryś | rozpoznanie | — |
| `ka52` | Ka-52 | śmigłowiec | heli_ka52 |
| `mi28` | Mi-28NM *(w rezerwie)* | śmigłowiec | heli_bulat |
| `msta` | 2S19 Msta-S *(wdrożony)* | haubica samobieżna 152 mm (na mapie, daleki zasięg) | mbt_east (tymczasowo) |
| `tornado` | 9K515 Tornado-S *(wdrożony)* | wyrzutnia rakietowa (na mapie, daleki zasięg) | cargo_truck (tymczasowo) |
| — | Su-34 / Su-25SM3 | nalot | jet_east (Su-25) |
| — | dron rozpoznawczy / FPV / Orłan-10 *(wdrożone)* | drony drużyny piechoty + misje rozpoznawcze | wbudowane |

Usuwane jednostki z 1985 roku: `m1`, `t72`, `bradley`, `bmp2`, `m35`, `ural`, `m35s`, `urals`,
`m106`, `sani`, `vulcan`, `shilka`, `cobra`, `hind`, `sovInf` (`usInf` zostaje, ale współczesna).

Brakujące modele (do uzupełnienia z własnych plików CC0): K2, Borsuk, Rosomak,
Stryker, BTR-82A, Jelcz, KamAZ, moździerze (M1129, Rak, Chosta), OPL (M-SHORAD, Poprad,
Pancyr, Tor), BRM-3K, F-35, Su-34, drony.

## Nowe mechaniki

- **Frakcje** *(wdrożone)* — typ `Faction = 'nato' | 'pl' | 'ru'`; sklep, siły startowe, naloty,
  artyleria i zakupy AI zależą od frakcji; wybór frakcji w menu (oraz przeciwnika przy grze Rosją);
  obie frakcje zapisywane w grze (nowa wersja zapisu).
- **Polska** *(wdrożona)* — pełna lista startowa i sklep: `k2`, `m1a2pl`, `borsuk`, `narew` (CAMM), `rosomak`,
  `plInf`, `jelcz`, `jelczS`, `rak`, `poprad`, `ah64` oraz nalot F-16C.
- **Artyleria dalekiego zasięgu (na mapie)** *(wdrożona)* — **nie ma już artylerii spoza mapy**;
  ciężka artyleria lufowa (`paladin` M109A7 155 mm dla NATO, `krab` 155 mm dla Polski, `msta` 2S19 Msta-S
  152 mm dla Rosji) oraz wyrzutnie rakietowe (`himars` M142 dla NATO, `homar` Homar-K dla Polski,
  `tornado` 9K515 Tornado-S dla Rosji) są jednostkami na mapie o dalekim zasięgu; odpalenie ujawnia strzelca na 20 s.
- **Rozpoznanie** — klasa `recon`: duży zasięg wykrywania, mała wykrywalność na postoju, słabe
  uzbrojenie; AI wysyła je przed swoimi zgrupowaniami.
- **OPL** — pojazdy z rakietami i zespoły z wyrzutniami naramiennymi strzelają do śmigłowców,
  dronów i samolotów z nalotów; zespoły jeżdżą jak piechota (ciężarówki, BWP).
- **Drony** *(wdrożone)* — każda drużyna piechoty (`usInf`, `plInf`, `ruInf`) przenosi 1 dron
  rozpoznawczy (klawisz **I**, zasięg 3 km, pułap 60 m, 90 s krążenia, promień rozpoznania 700 m,
  powrót i odzyskanie ładunku) oraz 1 dron uderzeniowy FPV (klawisz **L**, zasięg 5 km, pułap 30 m,
  atak z góry głowicą kumulacyjną ~150 mm w strop pojazdu; cel musi być wykryty przy starcie);
  ciężarówki zaopatrzenia uzupełniają zużyte drony. Dodatkowo w panelu „Wsparcie” są 4 misje
  rozpoznania dronem na bitwę (klawisz **K**, „Rozpoznanie dronem (4)”: RQ-7 Shadow / Dron FlyEye /
  Orłan-10, pułap 300 m, 90 s krążenia, promień rozpoznania 900 m). Wszystkie drony są celami
  powietrznymi i mogą zostać zestrzelone przez OPL (małe drony drużyny także przez broń strzelecką
  i km-y do 300 m).
- **Systemy aktywnej ochrony** (Trophy na M1A2, Afganit na T-90M) — kilka ładunków, duża szansa
  na zatrzymanie nadlatującego ppk lub granatu; zaopatrzenie uzupełnia ładunki.
- **Javelin i Spike-LR** — atak z góry (słabszy pancerz stropu), „odpal i zapomnij” — strzelec nie
  musi utrzymywać celu w polu widzenia po odpaleniu.
- **Szyk** — klasa `recon` w kolejności rzędów razem z BWP; zespoły OPL z tyłu z piechotą.
