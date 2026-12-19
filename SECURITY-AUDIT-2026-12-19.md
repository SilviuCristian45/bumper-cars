# Audit de securitate — Mașinuțe de Bâlci

**Scorul proiectului în producție: 70/100.** Evaluare din 19 decembrie 2026 pentru versiunea `2c6498b`, publicată pe VPS-ul Oracle.

Jocul are controale solide pentru camere, comenzi multiplayer și izolarea procesului. Cele mai importante deficiențe sunt la întreținerea gazdei comune. VPS-ul rulează Ubuntu 20.04 fără mentenanță de securitate extinsă, iar versiunea instalată de Node.js este în urma unei actualizări de securitate. Aceste două puncte au prioritate față de măsurile de hardening din browser.

## Domeniu și dovezi

- Am revizuit codul pentru matchmaking, WebSocket, sincronizarea jocului și clasamentul, împreună cu lockfile-ul npm și scripturile de publicare. Documentul din noiembrie oferă istoricul remedierilor. [Auditul anterior](SECURITY-AUDIT.md)
- Pe VPS am inspectat în citire versiunea activă, adresele pe care ascultă serviciile, regulile IPv4 și IPv6 ale gazdei, configurația efectivă SSH și systemd, starea Ubuntu Pro, pachetele disponibile și timerul de backup. Am verificat prin HTTPS headerele paginii 3D și răspunsul 404 al rutei interne de sănătate.
- Deploy-ul versiunii auditate a trecut toate cele 263 de teste, verificarea TypeScript și build-ul. Verificarea internă a serviciului și verificarea publică a clasamentului au trecut după restart. Pagina 3D a servit bundle-ul versiunii auditate. La redactarea auditului am rulat din nou suita de securitate a serverului și au trecut toate cele 33 de teste.
- Verificarea a acoperit aplicația și configurația gazdei accesibilă prin SSH. Regulile VCN, Security Lists și Network Security Groups din consola Oracle Cloud, eventualele copii externe și restaurarea din backup rămân neconfirmate. Auditul folosește verificări în citire și teste locale. Nu s-au rulat teste de sarcină pe producție.

## Calculul scorului

Scorul folosește 20 de controale a câte 5 puncte, cu accent pe integritatea jocului, rețea și mentenanța gazdei. Un control primește **5** când îndeplinește obiectivul indicat și are dovezi din cod, teste sau configurația activă, **2,5** când acoperirea este parțială sau o parte importantă rămâne neconfirmată și **0** când lipsește protecția cerută de criteriu. Este o grilă internă la data auditului. CVSS evaluează severitatea unei vulnerabilități individuale, iar scorul systemd se referă la izolarea unui serviciu. [Ghidul CVSS](https://www.first.org/cvss/v4.0/user-guide.html)

| Domeniu | Control | Puncte | Dovezi și limite |
|---|---|---:|---|
| Aplicație | Acces la camere și roluri | 5 | Camerele sunt private, accesul se face cu cod, iar comenzile de gazdă sunt autorizate pe server. Spectatorii au locuri separate și pot comanda o mașină după ce devin jucători. [Server](server/src/app.ts) · [Cameră](server/src/MasinuteRoom.ts) |
| Aplicație | Validarea mesajelor | 5 | Inputul este validat și asociat sesiunii care l-a trimis. Serverul limitează frecvența mesajelor și mărimea cozii de input. [Cameră](server/src/MasinuteRoom.ts) · [Configurație](server/src/config.ts) |
| Aplicație | Autoritatea simulării | 5 | Serverul calculează fizica și rezultatele meciului, apoi sincronizează starea. [Cameră](server/src/MasinuteRoom.ts) · [Sincronizare](server/src/mirror.ts) |
| Aplicație | Integritatea clasamentului | 2,5 | Clasamentul cere participare activă și are cote per adresă. Poreclele nu sunt rezervate unui cont, iar cota în memorie se resetează la restart. [Cameră](server/src/MasinuteRoom.ts) · [Clasament](server/src/leaderboard.ts) |
| Aplicație | Confidențialitatea stării de joc | 2,5 | Efectul Fantomă este ascuns vizual celorlalți jucători, dar coordonatele și efectul rămân în starea comună transmisă clienților. Riscul privește corectitudinea meciului online. [Schema](server/src/schema.ts) · [Sincronizare](server/src/mirror.ts) |
| Rețea | HTTPS și separarea backendului | 5 | HTTPS și HSTS sunt active. Backendul jocului ascultă pe `127.0.0.1:2568`, iar ruta de sănătate răspunde cu 404 din exterior. [Caddyfile](deploy/Caddyfile) |
| Rețea | Protecția matchmaking și WebSocket | 5 | Verificare de origine în browser, limite pe adresă pentru cereri și WebSocket, limite pentru camere și pentru coduri greșite. [Guard](server/src/guard.ts) · [Teste](server/test/security.test.ts) · [Ghid OWASP](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html) |
| Rețea | Filtrare la intrare și administrare SSH | 2,5 | Firewall-ul IPv4 al gazdei permite conexiuni TCP noi pe 22, 80 și 443. SSH prin parolă este dezactivat, dar politica permite autentificarea root prin cheie. VPS-ul nu avea adresă IPv6 globală la verificare, iar lanțul IPv6 inspectat avea politica `ACCEPT`. Regulile Oracle Cloud rămân neconfirmate. |
| Rețea | Protecții în browser | 2,5 | HSTS, `nosniff`, interdicția de încadrare și `Permissions-Policy` sunt active. CSP rulează în modul de raportare, astfel încât încălcările sunt raportate fără blocare. [Caddyfile](deploy/Caddyfile) · [MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy-Report-Only) |
| Gazdă | Izolarea procesului jocului | 5 | Utilizator dedicat, `NoNewPrivileges`, `ProtectSystem=strict`, fără capabilități, acces IP limitat la loopback și plafon de memorie de 250 MiB. `systemd-analyze security` a afișat `1.5 OK`. [Unitatea systemd](deploy/masinute.service) |
| Gazdă | Suport de securitate al sistemului de operare | 0 | Ubuntu 20.04.6 a ieșit din suportul standard în mai 2025. Gazda nu este înscrisă în Ubuntu Pro pentru ESM. [Canonical](https://ubuntu.com/20-04) |
| Gazdă | Actualizările proxy-ului și runtime-ului | 2,5 | Caddy 2.11.9 coincide cu versiunea candidată din depozitul configurat. Node.js 22.23.5 este instalat, iar 22.24.0, o versiune de securitate, este disponibil. [Node.js](https://nodejs.org/en/blog/release/v22.24.0) |
| Gazdă | Separarea față de alte servicii | 2,5 | Jocul are proces, utilizator și director de date proprii. Hostul, proxy-ul public și resursele sunt comune, iar celelalte aplicații nu au intrat în audit. |
| Dependențe și release | Lockfile al dependențelor | 5 | Versiunile rezolvate și hashurile de integritate sunt păstrate în lockfile-ul npm. [Lockfile](package-lock.json) |
| Dependențe și release | Alerte în arborele dependențelor | 2,5 | `npm audit --omit=dev` a raportat cinci intrări moderate, iar auditul complet șapte. Ambele indică același advisory în `semver@7.5.4`, propagat prin `@pm2/io` și Colyseus, cu zero alerte ridicate sau critice. Apelurile inspectate folosesc intervale fixe, iar impactul prin joc rămâne neconfirmat. [Advisory și versiuni remediate](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) |
| Dependențe și release | Verificări înainte de publicare | 5 | Scriptul oprește publicarea dacă eșuează testele, verificarea TypeScript sau build-ul. Toate au trecut la publicarea versiunii auditate. [Scriptul de deploy](deploy/push.ps1) |
| Dependențe și release | Trasabilitatea build-ului | 2,5 | Fișierul `VERSION` leagă release-ul de commit, iar comutarea este atomică. Nu a fost confirmată o atestare independentă a artefactului produs local. [Scriptul de deploy](deploy/push.ps1) · [Procedura de release](deploy/remote-update.sh) |
| Operare | Backup zilnic și verificarea integrității | 5 | Timerul a rulat cu succes în ziua auditului, cu șapte copii locale vizibile. Scriptul verifică integritatea SQLite la fiecare backup. [Scriptul de backup](deploy/masinute-backup.sh) |
| Operare | Recuperarea după pierderea datelor | 2,5 | Există proceduri de rollback și de restaurare. Execuția unei restaurări și existența unei copii în afara VPS-ului rămân neconfirmate. [Proceduri](deploy/README.md) |
| Operare | Vizibilitate și alerte | 2,5 | Există jurnal systemd și verificări automate la deploy. Acoperirea alertelor pentru disponibilitate, backup și abuz nu a fost verificată. |

| Subtotal | Puncte |
|---|---:|
| Aplicație | 20 / 25 |
| Rețea | 15 / 20 |
| Gazdă | 10 / 20 |
| Dependențe și release | 15 / 20 |
| Operare | 10 / 15 |
| **Total** | **70 / 100** |

## Remedieri prioritare

| Prioritate | Lucrare | Criteriu de verificare |
|---|---|---|
| Ridicată | Activează ESM pentru Ubuntu 20.04 sau migrează la o versiune Ubuntu LTS cu suport standard. | Gazda primește actualizările de securitate prin canalul pentru care are suport, iar serviciile comune trec verificările după întreținere. |
| Ridicată | Actualizează Node.js la cel puțin 22.24.0, într-o fereastră de mentenanță pentru serviciile care îl folosesc. | Versiunea procesului repornit este actualizată, iar jocul, WebSocket și clasamentul trec verificările de funcționare. [Anunțul de securitate Node.js](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases) |
| Medie | Verifică regulile Oracle Cloud și accesul administrativ, inclusiv politica pentru IPv6 și root prin SSH. | Regulile VCN, Security Lists și NSG-urile active corespund porturilor intenționate. Accesul SSH al administratorului este verificat înainte de orice restrângere. |
| Medie | Actualizează dependența tranzitivă `semver` și validează compatibilitatea cu Colyseus. | Lockfile-ul rezolvă o versiune remediată, advisory-ul dispare din auditul de producție, iar testele și build-ul trec. [Advisory](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) |
| Medie | Verifică CSP pentru 2D și 3D, apoi activează aplicarea politicii. | Meciurile online și offline, reconectarea, spectarea și audio trec verificările; răspunsurile publice conțin `Content-Security-Policy`. [Ghidul MDN](https://developer.mozilla.org/en-US/docs/Web/Security/Practical_implementation_guides/CSP) |
| Medie | Adaugă o copie a clasamentului în afara VPS-ului și testează restaurarea într-un mediu separat. | Se poate restaura o copie recentă, trece verificarea integrității și se poate citi clasamentul. |
| Medie | Controlează la server ce date despre Fantomă primesc ceilalți participanți, dacă invizibilitatea este o cerință de fair-play. | Testele 2D și 3D confirmă că starea transmisă adversarilor nu include poziția exactă cât timp efectul o ascunde. |

Scorul se poate recalcula după fiecare remediere folosind aceeași grilă și rezultate verificate în producție.
