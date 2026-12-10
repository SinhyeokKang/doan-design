; Uninstall removes what agent setup made for this install, and only that. An update runs the uninstaller too
; (${isUpdated}) and keeps everything, as the new copy lands in the same folder.
; - The user Path entry: equal to $INSTDIR\resources\bin, with or without a trailing \, case ignored (StrCmp).
;   Doan writes Path as REG_EXPAND_SZ and so does this; a value NSIS cannot read whole is left as it is.
; - Skill junctions in the agent homes: a junction whose target is inside $INSTDIR. A folder, a symlink or a
;   junction elsewhere is left. RemoveDirectory on a junction deletes the link, never its target.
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
      StrCpy $R8 "$INSTDIR\resources\bin\"
      ; $R3 collects ";entry" for each kept entry, so empty entries survive; the first ; is dropped at the end.
      StrCpy $R3 ""
      StrCpy $R4 ""
      StrCpy $R5 0
      StrCpy $R9 0
      doanPathNext:
        StrCpy $R6 $R0 1 $R5
        ${if} $R6 == ";"
        ${orIf} $R6 == ""
          ${if} $R4 == $R7
          ${orIf} $R4 == $R8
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

    ; The folder reaches PowerShell through the environment, so no path is quoted into the command.
    System::Call 'Kernel32::SetEnvironmentVariable(t "DOAN_INSTALL_DIR", t "$INSTDIR") i'
    nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$d = [IO.Path]::GetFullPath($$env:DOAN_INSTALL_DIR).TrimEnd('\') + '\'; foreach ($$p in '.agents\skills\doan', '.claude\skills\doan', '.gemini\config\skills\doan') { try { $$i = Get-Item -LiteralPath (Join-Path $$env:USERPROFILE $$p) -Force -ErrorAction Stop; if ($$i.LinkType -eq 'Junction') { $$t = [IO.Path]::GetFullPath([string]@($$i.Target)[0]).TrimEnd('\') + '\'; if ($$t.StartsWith($$d, [StringComparison]::OrdinalIgnoreCase)) { $$i.Delete() } } } catch {} }"`
    Pop $R0
  ${endIf}
!macroend
