# Ski plan

Web aplikacija za ekipu: gde skijati danas i sutra, stanje staza po skijalištu i po delovima skijališta, prognoza, transfer od smeštaja i mapa sa reljefom i ski stazama. Uz to plan ekipe po danu sa poređenjem prema predlogu i obaveštenja na telefon preko ntfy. Radi na telefonu, tabletu i računaru, a na telefonu može da se doda na početni ekran.

**Link:** https://misacrni.github.io/Ski/

## Kako se puni

Podatke za aktivno putovanje osvežava Claude (zakazani zadatak) četiri puta dnevno, oko 6, 9, 12 i 19h. Upisuje JSON fajlove u `trips/<putovanje>/data/` i pravi commit u ovaj repo, a GitHub Pages zatim objavi novu verziju.

| Fajl | Šta sadrži | Izvor |
|---|---|---|
| `areas.json` | skijališta: otvorene staze i žičare, sneg, prva žičara i transfer od smeštaja, koordinate | skiresort.com, sno.co.uk, plan putovanja |
| `forecast.json` | dnevna prognoza po skijalištu (srednja visina) | snow-forecast.com |
| `sectors.json` | delovi skijališta i njihov status | valgardena.it, fassa.com, opis |
| `history.json` | dnevni snimak stanja u podne | Claude |
| `plan.json` | plan ekipe po danu; menja ga samo organizator iz aplikacije (GitHub token na njegovom uređaju) | organizator |
| `notify.json` | poslednja poruka za ekipu; GitHub Action `ntfy.yml` je šalje na ntfy temu iz `trip.json` | Claude |
| `brief.json` | rezime dana, Sellaronda, lavine, trend snega | PeakVisor, valgardena.it |
| `geo.json` | približna linija Sellaronde i tačke za mapu | Claude |

Mapa: © OpenStreetMap saradnici, OpenTopoMap (CC-BY-SA), OpenSnowMap (CC-BY-SA).

## Putovanja

Svako putovanje je folder u `trips/` sa `trip.json` (destinacija, smeštaj, datumi, ekipa, plan, težine ocene) i `data/`. Spisak je u `trips/index.json`; aktivno putovanje se otvara podrazumevano, a ostala preko `?trip=<id>`.

## Ocena dana

Ocena 0–100 za svako skijalište i dan: koliko je terena otvoreno (procenat i kilometri), vidljivost po prognozi, bonus za skijalište koje je novo za ekipu, minus za jak vetar i vožnju kolima. Težine su u `trip.json` (`scoring`).

## Obaveštenja (ntfy)

Kad osvežavanje upiše novu poruku u `trips/<putovanje>/data/notify.json`, GitHub Action `.github/workflows/ntfy.yml` je pošalje na ntfy.sh, na temu iz polja `ntfy` u `trip.json`. Ekipa instalira besplatnu aplikaciju ntfy i pretplati se na tu temu (uputstvo je u aplikaciji, deo Obaveštenja). Ručno pokretanje akcije (Actions → ntfy obaveštenje → Run workflow) ponovo šalje poslednju poruku.

## Plan ekipe

Plan po danu je u `trips/<putovanje>/data/plan.json` i vide ga svi. Menja ga samo organizator: u aplikaciji (deo Plan dana na dnu) jednom upiše svoj fine-grained GitHub token sa dozvolom Contents: Read and write samo za ovaj repo. Token ostaje samo na njegovom uređaju, a aplikacija pri objavi menja samo izabrani dan.

## Zaključavanje i lični podaci

Organizator u aplikaciji postavlja lozinku i deli je sa ekipom. Lozinka otključava ključ podataka (`lock.json`), a njime su šifrovani (AES-GCM) lični fajlovi:

| Fajl | Sadržaj |
|---|---|
| `me/istorija.enc.json` | istorija skijanja (sezone, skijališta, vožene staze), bez GPS-a |
| `trips/<putovanje>/data/dnevnik.enc.json` | dnevnik: staze po danu i nove staze |
| `trips/<putovanje>/data/private.enc.json` | smeštaj |

Podaci o stazama, snegu i prognozi ostaju nešifrovani jer ih zakazano osvežavanje upisuje bez lozinke, a i inače su javni. Starije verzije fajlova u istoriji ovog repoa i dalje sadrže ono što je ranije bilo javno.

Dnevnik: organizator izveze dan iz Slopesa kao GPX i doda ga u aplikaciji. Aplikacija u pregledaču prepozna vožene staze iz OpenStreetMap-a, izbroji prolaze i označi nove. Staze za skijališta iz istorije su u `osm/` (GitHub Action ih pravi iz Geofabrik izvoda, spisak u `osm/request.json`), a za ostala mesta aplikacija pita Overpass. GPX i GPS tačke se ne objavljuju.
