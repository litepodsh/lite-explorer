; Read the unexpanded registry value outside NSIS so a long PATH is never truncated.
!macro LiteExplorerPath action
  ${If} $MultiUser.InstallMode == "AllUsers"
    StrCpy $R8 "HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Control\Session Manager\Environment"
  ${Else}
    StrCpy $R8 "HKEY_CURRENT_USER\Environment"
  ${EndIf}
  System::Call 'kernel32::SetEnvironmentVariableW(w "LiteExplorerBin", w "$INSTDIR\bin") i.r0'
  nsExec::ExecToLog `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$$ErrorActionPreference='Stop'; \
    $$k=Get-Item -LiteralPath 'Registry::$R8'; \
    $$p=$$k.GetValue('Path','','DoNotExpandEnvironmentNames'); \
    $$b=$$env:LiteExplorerBin; \
    if (!$$b -or $$b.Contains(';')) {exit 1}; \
    $$v=$$p.Split(';'); \
    if ('${action}' -eq 'add') {if ($$v -contains $$b) {exit 2}; $$n=if ($$p) {$$p+';'+$$b} else {$$b}} else {$$n=($$v.Where({$$_ -ne $$b}) -join ';')}; \
    if ($$n.Length -ge 32767) {exit 1}; \
    $$t=if ($$k.GetValueNames() -contains 'Path') {$$k.GetValueKind('Path')} else {'ExpandString'}; \
    [Microsoft.Win32.Registry]::SetValue('$R8','Path',$$n,$$t)"`
  Pop $R9
  ${If} $R9 == 0
    SendMessage 0xffff 0x001A 0 "STR:Environment" /TIMEOUT=5000
  ${ElseIf} $R9 != 2
    DetailPrint "Could not update PATH. Use the executable path from CLI & MCP."
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro LiteExplorerPath add
  ${If} $R9 == 0
    WriteRegStr SHCTX "${UNINSTKEY}" "LiteExplorerBin" "$INSTDIR\bin"
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ReadRegStr $R7 SHCTX "${UNINSTKEY}" "LiteExplorerBin"
  ${If} $R7 == "$INSTDIR\bin"
    !insertmacro LiteExplorerPath remove
  ${EndIf}
!macroend
