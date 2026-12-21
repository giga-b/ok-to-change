@echo off
rem Always run Forge through this file. Forge calls whoami.exe and icacls.exe. If Git's own whoami.exe is found first,
rem Forge fails its safety check and deletes the saved sign-in.
set "PATH=%SystemRoot%\System32;%PATH%"
cd /d "%~dp0.."
call "%APPDATA%\npm\forge.cmd" %*