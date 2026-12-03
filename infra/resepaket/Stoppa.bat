@echo off
rem Stoppar databasen om servern stangdes utan att databasen stoppades.
cd /d "%~dp0"
taskkill /im Projekteringsverktyg.Server.exe /f >nul 2>&1
"%~dp0pgsql\bin\pg_ctl.exe" -D "%~dp0data" -m fast stop
pause
