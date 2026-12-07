# Współczesne jednostki — plan (do wdrożenia)

Gra przechodzi z 1985 roku na czasy współczesne. Trzy frakcje: **NATO** (US Army), **Polska**,
**Rosja**. Bitwa zawsze: zachód (strona 0) przeciw Rosji (strona 1). W menu gracz wybiera frakcję;
gdy gra Rosją, wybiera też frakcję zachodnią przeciwnika (AI). Koalicja NATO + Polska — później.

Stan obecny: `src/rts/config.ts` ma jeszcze jednostki z 1985 roku. `public/models/rts/models.json`
ma już modele przypisane do nowych kluczy (kolumna „model”).

## Jednostki

### NATO

| klucz | jednostka | rola | model |
|---|---|---|---|
| `m1a2` | M1A2 SEPv3 Abrams (Trophy) | czołg | mbt_west |
| `m2a4` | M2A4 Bradley | BWP | ifv_west |
| `stryker` | Stryker Dragoon (30 mm) | kołowy transporter | — |
| `usInf` | drużyna piechoty (Javelin) | piechota | — |
| `fmtv` | ciężarówka FMTV | transport | cargo_truck |
| `hemtt` | HEMTT z amunicją | zaopatrzenie | cargo_truck |
| `m1129` | moździerz Stryker M1129 120 mm | moździerz | — |
| `mshorad` | M-SHORAD (Stinger + 30 mm) | OPL | — |
| `stinger` | zespół Stinger | OPL (naramienna) | — |
| `m3a3` | M3A3 Bradley CFV | rozpoznanie | ifv_west |
| `ah64` | AH-64E Apache | śmigłowiec | heli_warden |
| — | M109A7 Paladin | artyleria spoza mapy | — |
| — | F-35A | nalot | jet_west (obecnie F-16) |
| — | RQ-7 Shadow / Switchblade 600 | dron rozpoznawczy / amunicja krążąca | — |

### Polska

| klucz | jednostka | rola | model |
|---|---|---|---|
| `k2` | K2GF | czołg | — (z bliska model czołgu z Tanks) |
| `leo2pl` | Leopard 2PL | czołg | — (z bliska model czołgu z Tanks) |
| `borsuk` | Borsuk (ZSSW-30, Spike-LR) | BWP | — |
| `rosomak` | KTO Rosomak (ZSSW-30) | kołowy transporter | — |
| `plInf` | drużyna (Spike-LR / Carl-Gustaf) | piechota | — |
| `jelcz` | Jelcz 442 | transport | — |
| `jelczS` | Jelcz z amunicją | zaopatrzenie | — |
| `rak` | M120K Rak | moździerz | — |
| `poprad` | Poprad (Piorun) | OPL | — |
| `piorun` | zespół Piorun | OPL (naramienna) | — |
| `rosomakR` | Rosomak rozpoznawczy | rozpoznanie | — |
| `ah64` | AH-64E Apache | śmigłowiec | heli_warden |
| — | Krab 155 mm | artyleria spoza mapy | — |
| — | F-16C | nalot | jet_west (F-16) |
| — | FlyEye / Warmate | dron rozpoznawczy / amunicja krążąca | — |

### Rosja

| klucz | jednostka | rola | model |
|---|---|---|---|
| `t90m` | T-90M Proryv | czołg | mbt_east |
| `t72b3m` | T-72B3M | czołg | mbt_east |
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
| `mi28` | Mi-28NM | śmigłowiec | heli_bulat |
| — | 2S19 Msta-S | artyleria spoza mapy | — |
| — | Su-34 / Su-25SM3 | nalot | jet_east (Su-25) |
| — | Orłan-10 / Lancet | dron rozpoznawczy / amunicja krążąca | — |

Usuwane jednostki z 1985 roku: `m1`, `t72`, `bradley`, `bmp2`, `m35`, `ural`, `m35s`, `urals`,
`m106`, `sani`, `vulcan`, `shilka`, `cobra`, `hind`, `sovInf` (`usInf` zostaje, ale współczesna).

Brakujące modele (do uzupełnienia z własnych plików CC0): K2, Leopard 2PL, Borsuk, Rosomak,
Stryker, BTR-82A, Jelcz, KamAZ, moździerze (M1129, Rak, Chosta), OPL (M-SHORAD, Poprad,
Pancyr, Tor), BRM-3K, F-35, Su-34, drony.

## Nowe mechaniki

- **Frakcje** — typ `Faction = 'nato' | 'pl' | 'ru'`; sklep, siły startowe, artyleria, naloty,
  drony i zakupy AI zależą od frakcji; frakcja zachodnia zapisywana w grze (nowa wersja zapisu).
- **Rozpoznanie** — klasa `recon`: duży zasięg wykrywania, mała wykrywalność na postoju, słabe
  uzbrojenie; AI wysyła je przed swoimi zgrupowaniami.
- **OPL** — pojazdy z rakietami i zespoły z wyrzutniami naramiennymi strzelają do śmigłowców,
  dronów i samolotów z nalotów; zespoły jeżdżą jak piechota (ciężarówki, BWP).
- **Drony** (panel „Wsparcie”, klawisze I / L):
  - dron rozpoznawczy — leci we wskazany punkt, krąży ok. 90 s i odsłania jednostki w promieniu
    ok. 700 m; można go zestrzelić;
  - amunicja krążąca — leci na wskazany pojazd (albo punkt) i trafia z góry; OPL może ją
    przechwycić.
- **Systemy aktywnej ochrony** (Trophy na M1A2, Afganit na T-90M) — kilka ładunków, duża szansa
  na zatrzymanie nadlatującego ppk lub granatu; zaopatrzenie uzupełnia ładunki.
- **Javelin i Spike-LR** — atak z góry (słabszy pancerz stropu), „odpal i zapomnij” — strzelec nie
  musi utrzymywać celu w polu widzenia po odpaleniu.
- **Szyk** — klasa `recon` w kolejności rzędów razem z BWP; zespoły OPL z tyłu z piechotą.
