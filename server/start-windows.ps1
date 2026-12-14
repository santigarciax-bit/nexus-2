# Run the N.E.X.U.S. Twilio server on Windows startup via Task Scheduler.
# Open Task Scheduler → Create Basic Task → Trigger: At log on → Action: Start a program
#   Program: powershell.exe
#   Arguments: -WindowStyle Hidden -File "C:\path\to\nexus-project\server\start-windows.ps1"
#
# Or run manually: .\server\start-windows.ps1

$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
node --experimental-strip-types server/nexus-server.ts
