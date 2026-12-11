!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\Veltro\Write\Capabilities" "ApplicationName" "Veltro Write"
  WriteRegStr HKCU "Software\Veltro\Write\Capabilities" "ApplicationDescription" "Veltro Write — Kurumsal Kelime İşlemci"
  WriteRegStr HKCU "Software\Veltro\Write\Capabilities\FileAssociations" ".docx" "Veltro.Write.docx"
  WriteRegStr HKCU "Software\RegisteredApplications" "Veltro Write" "Software\Veltro\Write\Capabilities"

  WriteRegStr HKCU "Software\Classes\Veltro.Write.docx" "" "Veltro Write Belgesi"
  WriteRegStr HKCU "Software\Classes\Veltro.Write.docx" "FriendlyTypeName" "Veltro Write Belgesi"
  WriteRegStr HKCU "Software\Classes\Veltro.Write.docx\DefaultIcon" "" '"$INSTDIR\veltro-write.exe",0'
  WriteRegStr HKCU "Software\Classes\Veltro.Write.docx\shell\open\command" "" '"$INSTDIR\veltro-write.exe" "%1"'

  WriteRegStr HKCU "Software\Classes\.docx" "" "Veltro.Write.docx"
  WriteRegStr HKCU "Software\Classes\.docx\OpenWithProgids" "Veltro.Write.docx" ""

  CreateShortcut "$DESKTOP\Veltro Write.lnk" "$INSTDIR\veltro-write.exe" "" "$INSTDIR\veltro-write.exe" 0
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue HKCU "Software\RegisteredApplications" "Veltro Write"
  DeleteRegKey HKCU "Software\Veltro\Write"
  DeleteRegKey /ifempty HKCU "Software\Veltro"
  DeleteRegKey HKCU "Software\Classes\Veltro.Write.docx"
  DeleteRegValue HKCU "Software\Classes\.docx\OpenWithProgids" "Veltro.Write.docx"
  ReadRegStr $0 HKCU "Software\Classes\.docx" ""
  StrCmp $0 "Veltro.Write.docx" 0 +2
    DeleteRegValue HKCU "Software\Classes\.docx" ""

  Delete "$DESKTOP\Veltro Write.lnk"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
