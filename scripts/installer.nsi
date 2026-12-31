Unicode true
!include "MUI2.nsh"
Name "Forma"
!ifndef VERSION
!define VERSION "0.1.0-alpha.3"
!endif
!ifndef SOURCE_DIR
!define SOURCE_DIR "..\dist"
!endif
!ifndef OUTPUT_FILE
!define OUTPUT_FILE "..\dist\Forma-Setup-x64.exe"
!endif
OutFile "${OUTPUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\Forma"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"
!insertmacro MUI_LANGUAGE "English"
Section "Forma"
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  File "${SOURCE_DIR}\Forma.exe"
  File /nonfatal "${SOURCE_DIR}\*.dll"
  File "${SOURCE_DIR}\LICENSE"
  File "${SOURCE_DIR}\THIRD_PARTY_NOTICES.txt"
  File "${SOURCE_DIR}\LUCIDE-LICENSE"
  File "${SOURCE_DIR}\INTER-LICENSE"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateDirectory "$SMPROGRAMS\Forma"
  CreateShortcut "$SMPROGRAMS\Forma\Forma.lnk" "$INSTDIR\Forma.exe"
  CreateShortcut "$DESKTOP\Forma.lnk" "$INSTDIR\Forma.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Forma" "DisplayName" "Forma"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Forma" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Forma" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Forma" "DisplayIcon" "$INSTDIR\Forma.exe"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Forma" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Forma" "NoRepair" 1
SectionEnd
Section "Uninstall"
  SetShellVarContext current
  Delete "$DESKTOP\Forma.lnk"
  Delete "$SMPROGRAMS\Forma\Forma.lnk"
  RMDir "$SMPROGRAMS\Forma"
  Delete "$INSTDIR\Forma.exe"
  Delete "$INSTDIR\WebView2Loader.dll"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\THIRD_PARTY_NOTICES.txt"
  Delete "$INSTDIR\LUCIDE-LICENSE"
  Delete "$INSTDIR\INTER-LICENSE"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Forma"
SectionEnd
