# Installieren unter Windows

Vengeance wird ohne gekauftes Zertifikat ausgeliefert. Windows zeigt deshalb beim
ersten Start eine SmartScreen-Warnung ("Unbekannter Herausgeber") und manche
Virenscanner schlagen bei neuen Electron-Builds zunaechst faelschlich an.
Das ist erwartbar und kein Zeichen fuer Schadsoftware - der Quellcode liegt offen.

## Was du herunterlaedst

| Datei | Zweck |
| --- | --- |
| `vengeance-<version>-win-x64.exe` | Installer, **diese Datei brauchst du** |
| `latest.yml` | Metadaten fuer den Auto-Updater, **nicht manuell oeffnen** |
| `*.blockmap` | Differenz-Updates, **nicht manuell oeffnen** |

## SmartScreen umgehen (nur beim Installer)

1. Im Dialog auf **Weitere Informationen** klicken.
2. Dann auf **Trotzdem ausfuehren**.
3. Der Installer bietet ein eigenes Zielverzeichnis an - Standard ist
   `%LOCALAPPDATA%\Programs\Vengeance`.

## Integritaet selbst pruefen

Jeder Release enthaelt den SHA-256-Hash des Installers in den Release-Notes.
Pruefen mit PowerShell:

```powershell
Get-FileHash .\vengeance-1.0.2-win-x64.exe -Algorithm SHA256
```

Stimmt der Hash, ist die Datei unterwegs nicht veraendert worden.

## Wenn der Virenscanner anspringt

Unsignierte NSIS-Installer mit Electron-Payload landen regelmaessig in
Heuristik-Treffern. Melde den Fehlalarm bei Microsoft ein:
https://www.microsoft.com/en-us/wdsi/filesubmission

Das kostet nichts und verbessert die Erkennung fuer alle Nutzer.
