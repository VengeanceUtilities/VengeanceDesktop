# Code-Signing ohne Budget

Stand heute: `vengeance-1.0.2-win-x64.exe` ist **NotSigned** (`Get-AuthenticodeSignature`),
und `package.json` steht auf `"license": "UNLICENSED"`, es gibt keine LICENSE-Datei.
Damit ist der kostenlose Weg über SignPath aktuell **nicht** moeglich - nicht wegen Geld,
sondern wegen der Lizenz.

## Was SignPath Open Source bietet

SignPath.io signiert Open-Source-Projekte kostenlos mit einem echten Zertifikat
(SmartScreen-fähig, je nach Reputation). Voraussetzungen:

1. Oeffentliches Repository.
2. Eine anerkannte Open-Source-Lizenz (OSI): MIT, Apache-2.0, GPL-3.0, AGPL-3.0, ...
3. Nachvollziehbarer Build (bei uns: `npm ci && npm run dist`).
4. Bewerbung ueber das Formular auf signpath.io, danach Review durch Menschen.

## Schritt 1: Lizenz waehlen (du entscheidest)

| Lizenz | Bedeutung fuer dich |
| --- | --- |
| **GPL-3.0** | Wie dein Android-Projekt. Forks muessen offen bleiben. Markenname bleibt bei dir. |
| **MIT** | Jeder darf forken, auch kommerziell und rebrandet. Maximal offen, minimal Schutz. |

Empfehlung: GPL-3.0, weil dein Player-Projekt bereits so lizenziert ist und es verhindert,
dass jemand deine Arbeit schliesst und als eigenes Produkt verkauft.

## Schritt 2: Bewerben

1. https://signpath.io/ -> "Open Source" / "Free for open source projects".
2. Formular: Projekt-URL, Lizenz, Maintainer-Nachweis (GitHub-Profil), Build-Kommando.
3. Review abwarten (Tage bis wenige Wochen).

Das kann ich nicht fuer dich tun: Account anlegen, Bedingungen akzeptieren und die
Bewerbung absenden sind Vorgaenge mit deiner Identitaet.

## Schritt 3: Signieren (nach Freigabe)

Zwei Wege, beide ohne CI moeglich:

**A) Manuell (einfachster Start)**
1. `npm run dist` baut `dist\vengeance-<version>-win-x64.exe`.
2. Datei im SignPath-Portal hochladen, Signatur anfordern, signierte Datei herunterladen.
3. Signierte Datei zurueck nach `dist\` legen (gleicher Dateiname).
4. `node scripts/patch-latest-yml.js` -> korrigiert sha512 + size in `latest.yml`.
5. `node scripts/verify-asar.js` ist beim Build schon gelaufen; danach
   `.\scripts\publish-release.ps1` veroeffentlichen.

**B) GitHub Actions (spaeter)**
SignPath stellt eine Action bereit, die das Artefakt aus dem Workflow hochlaedt und
signiert zurueckgibt. Dafuer braucht es ein SignPath-Projekt, eine Artifact-Configuration
und Secrets im Repo. Kann ich vorbereiten, sobald der Account freigeschaltet ist.

## Wichtig: Reihenfolge nach dem Signieren

Signieren veraendert die Datei -> die `sha512` in `latest.yml` passt nicht mehr ->
`electron-updater` verweigert den Download. Deshalb immer:

```
build -> signieren -> node scripts/patch-latest-yml.js -> publish-release.ps1
```

`publish-release.ps1` prueft die sha512 vor dem Upload und bricht bei Abweichung ab,
also kann dieser Fehler nicht unbemerkt live gehen.

Die `.blockmap` passt nach dem Signieren nicht mehr; Updates laden dann vollstaendig
statt differenziell (funktioniert, ist nur groesser).

## Bis dahin: kostenlose Vertrauensarbeit

- SHA-256 in den Release-Notes (macht `publish-release.ps1` automatisch ins Log).
- Fehlalarme bei Microsoft melden: https://www.microsoft.com/en-us/wdsi/filesubmission
- `docs/install-windows.md` verlinken, damit die SmartScreen-Warnung nicht wie ein Bug wirkt.
- Spaeter: winget-Manifest (kostenlos, Review durch Microsoft).
