param(
  [string]$FunctionName = "triage-api",
  [string]$Region = "us-east-2"
)

# Actualiza SOLO el codigo de una Lambda existente (creada por deploy-infra.ps1).
# Requisitos: AWS CLI v2 autenticada y Node.js 22.12+ (npm) en el PATH. Ver README "Despliegue".
# Archivo solo ASCII a proposito: Windows PowerShell 5.1 lee UTF-8 sin BOM como ANSI.

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot 'common.ps1')

Write-Output "=== Empaquetado y despliegue Lambda ==="
Write-Output "Funcion: $FunctionName"
Write-Output "Region: $Region"

Assert-AwsIdentity -Region $Region | Out-Null

$root = Split-Path -Parent $PSScriptRoot
$zipPath = New-LambdaPackage -RootDir $root

# Verificar si la funcion existe (un fallo distinto de "no existe" detiene el script)
$check = Invoke-Aws -Arguments @('lambda', 'get-function', '--function-name', $FunctionName, '--region', $Region, '--query', 'Configuration.FunctionName', '--output', 'text') -AllowFailure
if ($check.ExitCode -ne 0 -and $check.Error -notmatch 'ResourceNotFoundException') {
  throw "No se pudo consultar la funcion '$FunctionName':`n$($check.Error)"
}
$exists = ($check.ExitCode -eq 0 -and $check.Output)

if ($exists) {
  Write-Output "Actualizando Lambda existente..."
  Invoke-Aws -Arguments @('lambda', 'update-function-code', '--function-name', $FunctionName, '--zip-file', "fileb://$zipPath", '--region', $Region, '--no-cli-pager') | Out-Null
  Invoke-Aws -Arguments @('lambda', 'wait', 'function-updated', '--function-name', $FunctionName, '--region', $Region) | Out-Null
  Write-Output "OK: Lambda '$FunctionName' actualizada en $Region."

  $functionArn = (Invoke-Aws -Arguments @('lambda', 'get-function', '--function-name', $FunctionName, '--region', $Region, '--query', 'Configuration.FunctionArn', '--output', 'text')).Output
  Write-Output "ARN: $functionArn"
} else {
  Write-Output "Lambda '$FunctionName' no existe."
  Write-Output "Usa scripts/deploy-infra.ps1 para crear toda la infraestructura incluyendo la Lambda."
  Write-Output "El paquete esta listo en: $zipPath"
}

Write-Output ""
Write-Output "=== Para desplegar toda la infraestructura: ==="
Write-Output ".\scripts\deploy-infra.ps1 -Region $Region"
Write-Output ""
Write-Output "=== Para limpiar: ==="
Write-Output ".\scripts\cleanup-infra.ps1 -Region $Region"
