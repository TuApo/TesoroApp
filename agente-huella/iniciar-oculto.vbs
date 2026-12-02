' Arranca el VIGILANTE del agente de huella de TuApo sin ninguna ventana.
' Lo usan la tarea programada "\TuApo\Agente de huella" y la carpeta Inicio
' comun. Busca vigilante-huella.ps1 en su misma carpeta.
Set fso = CreateObject("Scripting.FileSystemObject")
carpeta = fso.GetParentFolderName(WScript.ScriptFullName)
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = carpeta
sh.Run "powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & carpeta & "\vigilante-huella.ps1""", 0, False
