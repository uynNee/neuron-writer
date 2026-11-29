@echo off
cd /d "%~dp0"
if exist "release\Neuron Writer\Neuron Writer.exe" (
  start "" "release\Neuron Writer\Neuron Writer.exe"
) else (
  start "" "node_modules\electron\dist\electron.exe" "."
)
