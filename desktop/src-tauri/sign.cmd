@echo off
rem Authenticode signing hook for Tauri (bundle.windows.signCommand).
rem No-op unless NEPSE_SIGN_PFX points at a .pfx certificate (set by the
rem signed GitHub Actions job from WINDOWS_CERTIFICATE_* secrets), so
rem normal unsigned builds are unaffected.
if "%NEPSE_SIGN_PFX%"=="" exit /b 0
if not exist "%NEPSE_SIGN_PFX%" exit /b 0
set "SRC=%~1"
if "%SRC%"=="" exit /b 0
osslsigncode sign -pkcs12 "%NEPSE_SIGN_PFX%" -pass "%NEPSE_SIGN_PASSWORD%" -n "NEPSE Sathi" -i "https://github.com/santoshphuyala/Nepse-sathi-ai" -t http://timestamp.digicert.com -fd sha256 -in "%SRC%" -out "%SRC%.signed"
if errorlevel 1 exit /b %errorlevel%
move /Y "%SRC%.signed" "%SRC%" >nul
exit /b 0
