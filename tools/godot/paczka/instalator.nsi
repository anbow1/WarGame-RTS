; The Windows installer: for the current user, no administrator needed. Saved games are kept when it is removed.
;   makensis -DVERSION=0.7.0 -DFROM=godot/build/windows -DICON=ikona.ico -DOUT=instalator.exe instalator.nsi
Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\ZelaznaKurtynaPC"
Name "Żelazna Kurtyna PC"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\ZelaznaKurtynaPC"
InstallDirRegKey HKCU "${KEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor zlib
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\ZelaznaKurtyna.exe"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Polish"

Section
  SetOutPath "$INSTDIR"
  File "${FROM}/ZelaznaKurtyna.exe"
  File "${FROM}/zasady.exe"
  File "/oname=ikona.ico" "${ICON}"
  WriteUninstaller "$INSTDIR\odinstaluj.exe"
  CreateShortcut "$SMPROGRAMS\Żelazna Kurtyna PC.lnk" "$INSTDIR\ZelaznaKurtyna.exe" "" "$INSTDIR\ikona.ico"
  CreateShortcut "$DESKTOP\Żelazna Kurtyna PC.lnk" "$INSTDIR\ZelaznaKurtyna.exe" "" "$INSTDIR\ikona.ico"
  WriteRegStr HKCU "${KEY}" "DisplayName" "Żelazna Kurtyna PC"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\ikona.ico"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\odinstaluj.exe"'
  WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"$INSTDIR\odinstaluj.exe" /S'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${KEY}" "EstimatedSize" "$0"
SectionEnd

; only what was put there: the folder may have been chosen by the player and hold other things
Section "Uninstall"
  Delete "$INSTDIR\ZelaznaKurtyna.exe"
  Delete "$INSTDIR\zasady.exe"
  Delete "$INSTDIR\ikona.ico"
  Delete "$INSTDIR\odinstaluj.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\Żelazna Kurtyna PC.lnk"
  Delete "$DESKTOP\Żelazna Kurtyna PC.lnk"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
