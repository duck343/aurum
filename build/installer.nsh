!macro customInstall
  WriteRegStr HKCU "Software\Classes\BoltURL" "" "Aurum URL"
  WriteRegStr HKCU "Software\Classes\BoltURL" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\BoltURL\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\BoltURL\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\Classes\BoltHTML" "" "Aurum HTML-Dokument"
  WriteRegStr HKCU "Software\Classes\BoltHTML\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\BoltHTML\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bolt" "" "Aurum"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bolt\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bolt\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bolt\Capabilities" "ApplicationName" "Aurum"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bolt\Capabilities" "ApplicationDescription" "Browser mit dem Schutz von Brave"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bolt\Capabilities" "ApplicationIcon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bolt\Capabilities\URLAssociations" "http" "BoltURL"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bolt\Capabilities\URLAssociations" "https" "BoltURL"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bolt\Capabilities\FileAssociations" ".htm" "BoltHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bolt\Capabilities\FileAssociations" ".html" "BoltHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bolt\Capabilities\FileAssociations" ".pdf" "BoltHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bolt\Capabilities\FileAssociations" ".svg" "BoltHTML"
  WriteRegStr HKCU "Software\Clients\StartMenuInternet\Bolt\Capabilities\StartMenu" "StartMenuInternet" "Bolt"
  WriteRegStr HKCU "Software\RegisteredApplications" "Bolt" "Software\Clients\StartMenuInternet\Bolt\Capabilities"
!macroend

!macro customUnInstall
  DeleteRegValue HKCU "Software\RegisteredApplications" "Bolt"
  DeleteRegKey HKCU "Software\Clients\StartMenuInternet\Bolt"
  DeleteRegKey HKCU "Software\Classes\BoltURL"
  DeleteRegKey HKCU "Software\Classes\BoltHTML"
!macroend
