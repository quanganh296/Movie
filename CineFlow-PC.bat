@echo off
setlocal
set "APP_DIR=%~dp0"
set "CINEFLOW_DATA_DIR=%APP_DIR%CineFlow-Data"
set "TEMP=%CINEFLOW_DATA_DIR%\temp"
set "TMP=%CINEFLOW_DATA_DIR%\temp"
if not exist "%TEMP%" mkdir "%TEMP%"
start "" "%APP_DIR%release\win-unpacked\CineFlow.exe"
