# Installing on Windows

Vengeance is shipped without a purchased code signing certificate. Windows therefore shows a
SmartScreen warning ("Unknown publisher") on first run, and some antivirus engines flag new
Electron builds for a while. This is expected and not a sign of malware - the source is public.

## What you are downloading

| File | Purpose |
| --- | --- |
| `vengeance-<version>-win-x64.exe` | The installer, **this is the one you want** |
| `latest.yml` | Auto-updater metadata, **do not open manually** |
| `*.blockmap` | Differential update data, **do not open manually** |

## Getting past SmartScreen

1. In the dialog click **More info**.
2. Then click **Run anyway**.
3. The installer lets you pick a target directory - the default is
   `%LOCALAPPDATA%\Programs\Vengeance`.

## Verify the download yourself

Every release lists the SHA-256 of its installer in the release notes. Check it with PowerShell:

```powershell
Get-FileHash .\vengeance-1.0.2-win-x64.exe -Algorithm SHA256
```

If the hash matches, the file was not modified in transit.

## If your antivirus complains

Unsigned NSIS installers with an Electron payload regularly trip heuristics. Report the false
positive to Microsoft:
https://www.microsoft.com/en-us/wdsi/filesubmission

It is free and improves detection for everyone.
