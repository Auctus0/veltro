!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\Veltro\Grid\Capabilities" "ApplicationName" "Veltro Grid"
  WriteRegStr HKCU "Software\Veltro\Grid\Capabilities" "ApplicationDescription" "Veltro Grid — Kurumsal Elektronik Tablo"
  WriteRegStr HKCU "Software\Veltro\Grid\Capabilities\FileAssociations" ".xlsx" "Veltro.Grid.xlsx"
  WriteRegStr HKCU "Software\Veltro\Grid\Capabilities\FileAssociations" ".csv" "Veltro.Grid.csv"
  WriteRegStr HKCU "Software\RegisteredApplications" "Veltro Grid" "Software\Veltro\Grid\Capabilities"

  WriteRegStr HKCU "Software\Classes\Veltro.Grid.xlsx" "" "Veltro Grid Çalışma Kitabı"
  WriteRegStr HKCU "Software\Classes\Veltro.Grid.xlsx" "FriendlyTypeName" "Veltro Grid Çalışma Kitabı"
  WriteRegStr HKCU "Software\Classes\Veltro.Grid.xlsx\DefaultIcon" "" '"$INSTDIR\veltro-grid.exe",0'
  WriteRegStr HKCU "Software\Classes\Veltro.Grid.xlsx\shell\open\command" "" '"$INSTDIR\veltro-grid.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\.xlsx" "" "Veltro.Grid.xlsx"
  WriteRegStr HKCU "Software\Classes\.xlsx\OpenWithProgids" "Veltro.Grid.xlsx" ""

  WriteRegStr HKCU "Software\Classes\Veltro.Grid.csv" "" "Veltro Grid CSV Dosyası"
  WriteRegStr HKCU "Software\Classes\Veltro.Grid.csv" "FriendlyTypeName" "Veltro Grid CSV Dosyası"
  WriteRegStr HKCU "Software\Classes\Veltro.Grid.csv\DefaultIcon" "" '"$INSTDIR\veltro-grid.exe",0'
  WriteRegStr HKCU "Software\Classes\Veltro.Grid.csv\shell\open\command" "" '"$INSTDIR\veltro-grid.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\.csv" "" "Veltro.Grid.csv"
  WriteRegStr HKCU "Software\Classes\.csv\OpenWithProgids" "Veltro.Grid.csv" ""

  CreateShortcut "$DESKTOP\Veltro Grid.lnk" "$INSTDIR\veltro-grid.exe" "" "$INSTDIR\veltro-grid.exe" 0
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue HKCU "Software\RegisteredApplications" "Veltro Grid"
  DeleteRegKey HKCU "Software\Veltro\Grid"
  DeleteRegKey /ifempty HKCU "Software\Veltro"

  DeleteRegKey HKCU "Software\Classes\Veltro.Grid.xlsx"
  DeleteRegValue HKCU "Software\Classes\.xlsx\OpenWithProgids" "Veltro.Grid.xlsx"
  ReadRegStr $0 HKCU "Software\Classes\.xlsx" ""
  StrCmp $0 "Veltro.Grid.xlsx" 0 +2
    DeleteRegValue HKCU "Software\Classes\.xlsx" ""

  DeleteRegKey HKCU "Software\Classes\Veltro.Grid.csv"
  DeleteRegValue HKCU "Software\Classes\.csv\OpenWithProgids" "Veltro.Grid.csv"
  ReadRegStr $0 HKCU "Software\Classes\.csv" ""
  StrCmp $0 "Veltro.Grid.csv" 0 +2
    DeleteRegValue HKCU "Software\Classes\.csv" ""

  Delete "$DESKTOP\Veltro Grid.lnk"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
