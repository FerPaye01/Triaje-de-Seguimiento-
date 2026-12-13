param(
  [string]$FunctionName = "triage-api",
  [string]$Region = "us-east-2"
)

$ErrorActionPreference = "Stop"
$env:Path += ";C:\Users\Jagt\AppData\Local\Programs\Amazon\AWSCLIV2"

Write-Output "=== Empaquetado y despliegue Lambda ==="
Write-Output "Función: $FunctionName"
Write-Output "Region: $Region"

$root = Split-Path -Parent $PSScriptRoot
$distDir = Join-Path $root "dist"
$stageDir = Join-Path $distDir "package"
$zipPath = Join-Path $distDir "lambda.zip"

# Limpiar directorios anteriores
if (Test-Path $stageDir) { Remove-Item -LiteralPath $stageDir -Recurse -Force }
if (Test-Path $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

Write-Output "Copiando archivos..."

# Copiar código fuente
Copy-Item -Path (Join-Path $root "src") -Destination (Join-Path $stageDir "src") -Recurse -Force

# Copiar package.json y node_modules
Copy-Item -Path (Join-Path $root "package.json") -Destination (Join-Path $stageDir "package.json") -Force

# Instalar dependencias directamente en stage dir para evitar copiar node_modules completo
Write-Output "Instalando dependencias..."
$null = npm ci --only=production --prefix $stageDir 2>$null
if ($LASTEXITCODE -ne 0) {
  Write-Output "npm ci falló, intentando npm install..."
  $null = npm install --only=production --prefix $stageDir 2>$null
}

# Crear zip
Write-Output "Creando paquete..."
Compress-Archive -Path (Join-Path $stageDir "*") -DestinationPath $zipPath -CompressionLevel Optimal
$zipSize = [math]::Round((Get-Item $zipPath).Length / 1MB, 2)
Write-Output "✓ Paquete creado: $zipPath ($zipSize MB)"

# Verificar si la función existe
$exists = $true
try {
  $functionInfo = aws lambda get-function --function-name $FunctionName --region $Region --query "Configuration.FunctionName" --output text 2>$null
  if (-not $functionInfo) {
    $exists = $false
  }
} catch {
  $exists = $false
}

if ($exists) {
  Write-Output "Actualizando Lambda existente..."
  aws lambda update-function-code --function-name $FunctionName --zip-file "fileb://$zipPath" --region $Region --no-cli-pager
  aws lambda wait function-updated --function-name $FunctionName --region $Region --no-cli-pager
  Write-Output "✓ Lambda '$FunctionName' actualizada en $Region."
  
  # Obtener ARN de la función actualizada
  $functionArn = aws lambda get-function --function-name $FunctionName --region $Region --query "Configuration.FunctionArn" --output text
  Write-Output "ARN: $functionArn"
} else {
  Write-Output "Lambda '$FunctionName' no existe."
  Write-Output "Usa scripts/deploy-infra.ps1 para crear toda la infraestructura incluyendo la Lambda."
  Write-Output "El paquete está listo en: $zipPath"
}

Write-Output ""
Write-Output "=== Para desplegar toda la infraestructura: ==="
Write-Output ".\scripts\deploy-infra.ps1 -Region $Region"
Write-Output ""
Write-Output "=== Para limpiar: ==="
Write-Output ".\scripts\cleanup-infra.ps1 -Region $Region"