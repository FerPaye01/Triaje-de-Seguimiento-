param(
  [string]$Region = "us-east-2",
  [string]$StackName = "triaje-api-stack"
)

# Elimina el stack (incluida la tabla DynamoDB y sus datos) y el bucket S3 del codigo Lambda.
# Requisitos: AWS CLI v2 autenticada en el PATH. Ver README "Limpiar recursos".
# Sigue adelante si un paso falla y al final informa los pasos fallidos (codigo de salida 1).
# Archivo solo ASCII a proposito: Windows PowerShell 5.1 lee UTF-8 sin BOM como ANSI.

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot 'common.ps1')

Write-Output "=== Limpieza de infraestructura Triaje API ==="
Write-Output "Region: $Region"
Write-Output "Stack: $StackName"

$accountId = Assert-AwsIdentity -Region $Region
$failures = @()

# Outputs del stack antes de eliminar (solo informativo)
$describe = Invoke-Aws -Arguments @('cloudformation', 'describe-stacks', '--stack-name', $StackName, '--region', $Region, '--query', 'Stacks[0].Outputs', '--output', 'json') -AllowFailure
$stackFound = $describe.ExitCode -eq 0
if (-not $stackFound) {
  if ($describe.Error -match 'does not exist') {
    Write-Output "Stack '$StackName' no encontrado."
  } else {
    $failures += "consultar el stack: $($describe.Error)"
  }
} elseif ($describe.Output -and $describe.Output -ne 'null') {
  $outputs = $describe.Output | ConvertFrom-Json
  Write-Output "Recursos identificados:"
  foreach ($output in $outputs) {
    Write-Output "- $($output.OutputKey): $($output.Value)"
  }
}

# Bucket S3 del codigo Lambda: vaciar y eliminar
$bucketName = "$accountId-lambda-code-$Region"
Write-Output "Verificando bucket S3: $bucketName"
$head = Invoke-Aws -Arguments @('s3api', 'head-bucket', '--bucket', $bucketName, '--region', $Region) -AllowFailure
if ($head.ExitCode -eq 0) {
  $rm = Invoke-Aws -Arguments @('s3', 'rm', "s3://$bucketName", '--recursive', '--region', $Region) -AllowFailure
  if ($rm.ExitCode -ne 0) { $failures += "vaciar el bucket: $($rm.Error)" }
  $del = Invoke-Aws -Arguments @('s3api', 'delete-bucket', '--bucket', $bucketName, '--region', $Region) -AllowFailure
  if ($del.ExitCode -eq 0) { Write-Output "OK: bucket S3 eliminado" } else { $failures += "eliminar el bucket: $($del.Error)" }
} elseif ($head.Error -match '404|Not Found') {
  Write-Output "El bucket S3 no existe."
} else {
  $failures += "comprobar el bucket: $($head.Error)"
}

# Eliminar stack de CloudFormation
if ($stackFound) {
  Write-Output "Eliminando stack de CloudFormation..."
  $delete = Invoke-Aws -Arguments @('cloudformation', 'delete-stack', '--stack-name', $StackName, '--region', $Region, '--no-cli-pager') -AllowFailure
  if ($delete.ExitCode -ne 0) {
    $failures += "eliminar el stack: $($delete.Error)"
  } else {
    Write-Output "Esperando eliminacion del stack..."
    $wait = Invoke-Aws -Arguments @('cloudformation', 'wait', 'stack-delete-complete', '--stack-name', $StackName, '--region', $Region) -AllowFailure
    if ($wait.ExitCode -eq 0) { Write-Output "OK: stack eliminado" } else { $failures += "esperar la eliminacion del stack (revisar eventos en CloudFormation): $($wait.Error)" }
  }
}

Write-Output ""
Write-Output "=== Verificacion manual recomendada ==="
Write-Output "1. AWS Console > CloudFormation: Verificar que el stack '$StackName' no existe"
Write-Output "2. AWS Console > Lambda: Verificar que la funcion 'triage-api' no existe"
Write-Output "3. AWS Console > DynamoDB: Verificar que la tabla 'triage_app' no existe"
Write-Output "4. AWS Console > API Gateway: Verificar que la API 'triaje-api' no existe"
Write-Output "5. AWS Console > IAM: Verificar que el rol 'triaje-api-stack-LambdaExecutionRole-*' no existe"
Write-Output "6. AWS Console > CloudWatch Logs: el grupo '/aws/lambda/triage-api' no lo borra el stack; eliminarlo si ya no se necesita"

if ($failures.Count -gt 0) {
  Write-Output ""
  Write-Output "=== Pasos que fallaron ==="
  $failures | ForEach-Object { Write-Output "- $_" }
  exit 1
}
