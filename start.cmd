@echo off
cd /d "%~dp0"
echo Starting Prism Table...
echo Open http://localhost:3000 in your browser.
echo Keep this window open while playing. Press Ctrl+C to stop.
node server.js
pause
