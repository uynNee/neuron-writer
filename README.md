# Neuron Writer

An offline writing studio for Windows. Write notes and dialogue, link related notes, and keep your work in local Markdown files.

## Download for Windows

Get the latest version from [Releases](https://github.com/uynNee/neuron-writer/releases/latest). Choose one of the two files:

| File | Use it when |
|---|---|
| `Neuron-Writer-Setup-<version>-windows-x64.exe` | You want Neuron Writer installed like other apps, with Start Menu and Desktop shortcuts and an entry in **Settings → Apps → Installed apps**. |
| `Neuron-Writer-<version>-windows-x64.zip` | You want a portable copy. Extract the full archive, then open `Neuron Writer.exe` in the extracted folder. |

### Installing

1. Open the Setup file and read the license. Tick the box to accept it.
2. Keep the suggested folder (`%LOCALAPPDATA%\Programs\Neuron Writer`, no administrator rights needed), type another path, or click **Browse…**.
3. Choose the shortcuts you want, then click **Install**.

The installer is signed with the author's own certificate, not one from a public certificate authority, so Windows SmartScreen may show "Windows protected your PC". Click **More info**, check that the file came from this repository's Releases page, then click **Run anyway**.

### Updating

Open **Settings → About & updates → Check for updates**. Neuron Writer only connects to the internet when you click this button. If a new version is available, **Update now** downloads the installer, checks it, and reinstalls into the same folder. Your notes and settings stay as they are.

### Uninstalling

Use **Settings → Apps → Installed apps → Neuron Writer → Uninstall**. This removes the program files and shortcuts. Tick **Also delete app settings** to remove the app's settings as well. Your notes folder is never deleted.

## License

Neuron Writer is free to download and use, but it is **not open source**. Copyright © 2026 uynNee. All rights reserved.

- You may install and use it free of charge, for personal or work purposes.
- Everything you write with it belongs to you.
- You may not modify, reverse engineer, repackage, rebrand, sell or redistribute it.

Read the full terms in [LICENSE](LICENSE) (English and Vietnamese). Third-party components such as Electron and Chromium keep their own licenses, included with every build.

## Building (maintainers)

On Windows with Node.js, run these commands from the repository root in PowerShell.

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run build:exe
```

The build writes three things to `release/`: the unpacked app in `Neuron Writer/`, the Setup `.exe` and the portable `.zip`.
