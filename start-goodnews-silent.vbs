' GoodNews 静默后台启动器（端口 18600，生产库 data，零黑框弹出，重复运行自动幂等跳过）
Option Explicit

Dim fso, shell, rootDir, entryFile, port, isAlive
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

rootDir = fso.GetParentFolderName(WScript.ScriptFullName)
entryFile = fso.BuildPath(rootDir, "apps\server\dist\main.js")
port = "18600"

If Not fso.FileExists(entryFile) Then
  WScript.Quit 1
End If

isAlive = False
On Error Resume Next
Dim http
Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
http.setTimeouts 1000, 1000, 1500, 1500
http.Open "GET", "http://127.0.0.1:" & port & "/api/v1/health", False
http.Send
If Err.Number = 0 And http.Status = 200 Then
  isAlive = True
End If
Err.Clear
On Error GoTo 0

If isAlive Then
  WScript.Quit 0
End If

Dim procEnv
Set procEnv = shell.Environment("Process")
procEnv("NODE_ENV") = "production"
procEnv("PORT") = port
procEnv("DATA_DIR") = "data"
shell.CurrentDirectory = rootDir
shell.Run "node """ & entryFile & """", 0, False
