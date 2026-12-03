@echo off
rem Reselage: Projekteringsverktyget utan internet (tillfalligt, december 2026).
rem Startar en egen databas och servern pa den har datorn och oppnar verktyget i webblasaren.
setlocal
cd /d "%~dp0"
set "BAS=%~dp0"
set "PGBIN=%BAS%pgsql\bin"
set "PGDATA=%BAS%data"
set "PGPORT=54329"

if not exist "%SystemRoot%\System32\vcruntime140.dll" (
  echo Installerar Microsoft Visual C++-komponenter som databasen behover ...
  "%BAS%vc_redist.x64.exe" /install /quiet /norestart
)

if not exist "%PGDATA%\PG_VERSION" (
  echo Forsta starten: skapar databasen ...
  "%PGBIN%\initdb.exe" -D "%PGDATA%" -U pv -A trust -E UTF8 --locale=C >"%BAS%initdb.log" 2>&1
  if errorlevel 1 ( echo Databasen kunde inte skapas. Se initdb.log. & pause & exit /b 1 )
)

"%PGBIN%\pg_ctl.exe" -D "%PGDATA%" status >nul 2>&1
if errorlevel 1 "%PGBIN%\pg_ctl.exe" -D "%PGDATA%" -o "-p %PGPORT%" -l "%BAS%postgres.log" -w start >nul
"%PGBIN%\psql.exe" -p %PGPORT% -U pv -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='projekteringsverktyg'" | findstr 1 >nul
if errorlevel 1 "%PGBIN%\createdb.exe" -p %PGPORT% -U pv projekteringsverktyg

set "ASPNETCORE_ENVIRONMENT=Development"
set "ASPNETCORE_URLS=http://localhost:5080"
set "ConnectionStrings__Projekt=Host=localhost;Port=%PGPORT%;Database=projekteringsverktyg;Username=pv"
set "Lagring__Mapp=%BAS%projektfiler"

echo.
echo Projekteringsverktyget (reselage) startar pa http://localhost:5080
echo Lat det har fonstret vara oppet medan du arbetar. Stang det for att avsluta.
echo.
start "" cmd /c "timeout /t 8 >nul & start http://localhost:5080"
cd /d "%BAS%app"
"%BAS%app\Projekteringsverktyg.Server.exe"
cd /d "%BAS%"
"%PGBIN%\pg_ctl.exe" -D "%PGDATA%" -m fast stop >nul 2>&1
endlocal
