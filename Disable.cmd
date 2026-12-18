@echo off
cd /d "%~dp0"
node setup.mjs --disable
if errorlevel 1 pause
