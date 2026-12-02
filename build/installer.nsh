!macro customInstall
  WriteRegStr HKCU "Software\Classes\AurumURL" "" "Aurum URL"
  WriteRegStr HKCU "Software\Classes\AurumURL" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\AurumURL\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\AurumURL\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\Classes\AurumHTML" "" "Aurum HTML-Dokument"
  WriteRegStr HKCU "Software\Classes\AurumHTML\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\AurumHTML\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aurum" "" "Aurum"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aurum\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aurum\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aurum\Capabilities" "ApplicationName" "Aurum"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aurum\Capabilities" "ApplicationDescription" "Der Browser ohne Ballast"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aurum\Capabilities" "ApplicationIcon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aurum\Capabilities\URLAssociations" "http" "AurumURL"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aurum\Capabilities\URLAssociations" "https" "AurumURL"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aurum\Capabilities\FileAssociations" ".htm" "AurumHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aurum\Capabilities\FileAssociations" ".html" "AurumHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aurum\Capabilities\FileAssociations" ".pdf" "AurumHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aurum\Capabilities\FileAssociations" ".svg" "AurumHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Aurum\Capabilities\StartMenu" "StartMenuInternet" "Aurum"
  WriteRegStr HKCU "Software\RegisteredApplications" "Aurum" "Software\Clients\StartMenuInternet\Aurum\Capabilities"
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\RegisteredApplications" "Aurum"
  DeleteRegKey HKCU "Software\Clients\StartMenuInternet\Aurum"
  DeleteRegKey HKCU "Software\Classes\AurumURL"
  DeleteRegKey HKCU "Software\Classes\AurumHTML"
!macroend
