<#
.SYNOPSIS
  Сборка бинарного файла расширения 1С (.cfe) из XML-выгрузки server-1c-bsl/
  Запустите на машине, где установлена платформа 1С:Предприятие 8.3.
.EXAMPLE
  .\build-cfe.ps1 -PlatformExe "C:\Program Files\1cv8\8.3.24.1467\bin\1cv8.exe" -InfobasePath "C:\1C\TestBase"
#>
param(
    [Parameter(Mandatory=$true)][string]$PlatformExe,
    [Parameter(Mandatory=$true)][string]$InfobasePath,
    [string]$User = "",
    [string]$Password = "",
    [string]$OutCfe = "$PSScriptRoot\Mobile1CPlatform.cfe"
)

$auth = if ($User) { "/N `"$User`" /P `"$Password`"" } else { "" }

Write-Host "1/2 Загрузка XML расширения в базу..."
& $PlatformExe DESIGNER /F $InfobasePath $auth /LoadConfigFromFiles $PSScriptRoot -Extension "МП_Mobile1CPlatform" /UpdateDBCfg -Extension "МП_Mobile1CPlatform"

Write-Host "2/2 Выгрузка бинарного расширения в $OutCfe ..."
& $PlatformExe DESIGNER /F $InfobasePath $auth /DumpCfg $OutCfe -Extension "МП_Mobile1CPlatform"

Write-Host "Готово: $OutCfe"
