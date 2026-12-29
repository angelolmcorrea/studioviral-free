' Launcher do worker do StudioViral SEM console: o wscript nao cria janela de terminal
' (nem a do Windows Terminal, que o powershell -WindowStyle Hidden abria minimizada).
' A tarefa \StudioViral\Worker chama: wscript.exe //B <este arquivo>. Fica esperando o node (como o -Wait antigo).
Option Explicit
Dim sh, fso, q, scripts, worker, node, log, cmd
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
q = Chr(34)
scripts = fso.GetParentFolderName(WScript.ScriptFullName)
worker = fso.GetParentFolderName(scripts)
node = sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe"
If Not fso.FileExists(node) Then node = "node"
log = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\.studioviral\worker.log"
sh.CurrentDirectory = worker
' A aspa dupla em volta de todo o comando e exigida pelo cmd /c.
cmd = "cmd.exe /c " & q & q & node & q & " dist\main.js >> " & q & log & q & " 2>&1" & q
WScript.Quit sh.Run(cmd, 0, True)
