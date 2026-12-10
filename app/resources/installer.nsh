; Uninstall, never an update (${isUpdated}), removes the user Path entry and skill junctions agent setup made for
; this install, by the "made by Doan" rule in ARCHITECTURE §7 'Agent setup'.
!include "WinMessages.nsh"

!macro customUnInstall
  ${ifNot} ${isUpdated}
    ClearErrors
    ReadRegStr $R0 HKCU "Environment" "Path"
    StrLen $R1 $R0
    IntOp $R2 ${NSIS_MAX_STRLEN} - 2
    ${ifNot} ${Errors}
    ${andIf} $R1 < $R2
      StrCpy $R7 "$INSTDIR\resources\bin"
      StrCpy $R3 ""
      StrCpy $R4 ""
      StrCpy $R5 0
      StrCpy $R9 0
      doanPathNext:
        StrCpy $R6 $R0 1 $R5
        ${if} $R6 == ";"
        ${orIf} $R6 == ""
          StrCpy $R2 $R4
          doanPathTrim:
            StrCpy $R1 $R2 1 -1
            ${if} $R1 == "\"
              StrCpy $R2 $R2 -1
              Goto doanPathTrim
            ${endIf}
          ${if} $R2 == $R7
            StrCpy $R9 1
          ${else}
            StrCpy $R3 "$R3;$R4"
          ${endIf}
          StrCpy $R4 ""
          ${if} $R6 == ""
            Goto doanPathDone
          ${endIf}
        ${else}
          StrCpy $R4 "$R4$R6"
        ${endIf}
        IntOp $R5 $R5 + 1
        Goto doanPathNext
      doanPathDone:
      ${if} $R9 == 1
        StrCpy $R3 $R3 "" 1
        ${if} $R3 == ""
          DeleteRegValue HKCU "Environment" "Path"
        ${else}
          WriteRegExpandStr HKCU "Environment" "Path" $R3
        ${endIf}
        SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=5000
      ${endIf}
    ${endIf}

    System::Call 'Kernel32::SetEnvironmentVariable(t "DOAN_INSTALL_DIR", t "$INSTDIR") i'
    nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$d = [IO.Path]::GetFullPath($$env:DOAN_INSTALL_DIR).TrimEnd('\') + '\'; foreach ($$p in '.agents\skills\doan', '.claude\skills\doan', '.gemini\config\skills\doan') { try { $$i = Get-Item -LiteralPath (Join-Path $$env:USERPROFILE $$p) -Force -ErrorAction Stop; if ($$i.LinkType -eq 'Junction') { $$t = [IO.Path]::GetFullPath([string]@($$i.Target)[0]).TrimEnd('\') + '\'; if ($$t.StartsWith($$d, [StringComparison]::OrdinalIgnoreCase)) { $$i.Delete() } } } catch {} }"`
    Pop $R0
  ${endIf}
!macroend
