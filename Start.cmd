@echo off
cd /d "%~dp0"
node setup.mjs --launch
if errorlevel 1 pause
