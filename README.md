# Neuron Writer

An offline writing studio for Windows. Write notes and dialogue, link related notes, and keep your work in local Markdown files.

## Download for Windows

Get the Windows x64 ZIP from [Releases](https://github.com/uynNee/neuron-writer/releases/latest). Extract the full archive, then open `Neuron Writer.exe` in the extracted folder.

## Build from source

With Node.js and npm installed on Windows, run these commands from the repository root in PowerShell.

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run build:exe
```

The portable build is in `release/Neuron Writer/`. Keep `Neuron Writer.exe` with the rest of that folder when moving or sharing the build.
