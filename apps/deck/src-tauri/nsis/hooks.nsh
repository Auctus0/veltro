!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\Veltro\Deck\Capabilities" "ApplicationName" "Veltro Deck"
  WriteRegStr HKCU "Software\Veltro\Deck\Capabilities" "ApplicationDescription" "Veltro Deck — Kurumsal Sunum Düzenleyici"
  WriteRegStr HKCU "Software\Veltro\Deck\Capabilities\FileAssociations" ".pptx" "Veltro.Deck.pptx"
  WriteRegStr HKCU "Software\RegisteredApplications" "Veltro Deck" "Software\Veltro\Deck\Capabilities"

  WriteRegStr HKCU "Software\Classes\Veltro.Deck.pptx" "" "Veltro Deck Sunumu"
  WriteRegStr HKCU "Software\Classes\Veltro.Deck.pptx" "FriendlyTypeName" "Veltro Deck Sunumu"
  WriteRegStr HKCU "Software\Classes\Veltro.Deck.pptx\DefaultIcon" "" '"$INSTDIR\veltro-deck.exe",0'
  WriteRegStr HKCU "Software\Classes\Veltro.Deck.pptx\shell\open\command" "" '"$INSTDIR\veltro-deck.exe" "%1"'

  WriteRegStr HKCU "Software\Classes\.pptx" "" "Veltro.Deck.pptx"
  WriteRegStr HKCU "Software\Classes\.pptx\OpenWithProgids" "Veltro.Deck.pptx" ""

  CreateShortcut "$DESKTOP\Veltro Deck.lnk" "$INSTDIR\veltro-deck.exe" "" "$INSTDIR\veltro-deck.exe" 0
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue HKCU "Software\RegisteredApplications" "Veltro Deck"
  DeleteRegKey HKCU "Software\Veltro\Deck"
  DeleteRegKey /ifempty HKCU "Software\Veltro"
  DeleteRegKey HKCU "Software\Classes\Veltro.Deck.pptx"
  DeleteRegValue HKCU "Software\Classes\.pptx\OpenWithProgids" "Veltro.Deck.pptx"
  ReadRegStr $0 HKCU "Software\Classes\.pptx" ""
  StrCmp $0 "Veltro.Deck.pptx" 0 +2
    DeleteRegValue HKCU "Software\Classes\.pptx" ""

  Delete "$DESKTOP\Veltro Deck.lnk"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
