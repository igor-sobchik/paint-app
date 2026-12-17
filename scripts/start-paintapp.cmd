@echo off
rem Starts PaintApp (the last build) as a normal program of its own.
start "" "%~dp0..\node_modules\electron\dist\electron.exe" "%~dp0.."
