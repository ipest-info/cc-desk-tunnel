; The cctun the client carries (resources\cctun) goes on the current user's PATH when the client is installed, and off
; it when the client is removed; an update keeps it there. apps/cli/install/desktop-path.ps1 edits the PATH.

!macro cctunPath Switch
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\resources\cctun\desktop-path.ps1" -Directory "$INSTDIR\resources\cctun" ${Switch}'
  Pop $0
!macroend

!macro customInstall
  !insertmacro cctunPath ""
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    !insertmacro cctunPath "-Remove"
  ${endIf}
!macroend
