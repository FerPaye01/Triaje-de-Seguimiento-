# Funciones compartidas por deploy-infra.ps1, deploy-lambda.ps1 y cleanup-infra.ps1.
# Se cargan con: . (Join-Path $PSScriptRoot 'common.ps1')
#
# Funciona en Windows PowerShell 5.1 y en PowerShell 7+. No contiene rutas de ningun equipo:
# la AWS CLI v2 y npm deben estar en el PATH.

function Assert-Command {
  param([Parameter(Mandatory)][string]$Name, [Parameter(Mandatory)][string]$Hint)
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "No se encontro '$Name' en el PATH. $Hint"
  }
}

function Assert-AwsCli {
  Assert-Command -Name 'aws' -Hint 'Instala la AWS CLI v2 (https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) y abre una terminal nueva.'
}

# Ejecuta la AWS CLI y comprueba el codigo de salida. $ErrorActionPreference = 'Stop' NO detiene
# los comandos nativos, y en Windows PowerShell 5.1 redirigir su stderr puede convertirse en una
# excepcion: por eso se ejecuta con 'Continue', se separan stdout y stderr y se decide por
# $LASTEXITCODE.
#   -AllowFailure: no lanza; el llamador revisa ExitCode (p. ej. "el recurso no existe").
# Devuelve @{ ExitCode; Output (stdout); Error (stderr) }.
function Invoke-Aws {
  param(
    [Parameter(Mandatory)][string[]]$Arguments,
    [switch]$AllowFailure
  )
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    # 2>&1: las lineas de stderr llegan como ErrorRecord; se separan por tipo y se usa solo su
    # texto (en Windows PowerShell 5.1 el registro formateado incluye decoracion de PowerShell).
    $all = @(& aws @Arguments 2>&1)
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previous
  }
  $stdoutLines = @($all | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] } | ForEach-Object { "$_" })
  $stderrLines = @($all | Where-Object { $_ -is [System.Management.Automation.ErrorRecord] } | ForEach-Object { $_.Exception.Message })
  $text = $stdoutLines -join "`n"
  $stderr = $stderrLines -join "`n"
  if ($code -ne 0 -and -not $AllowFailure) {
    throw "Fallo: aws $($Arguments -join ' ') (codigo $code)`n$($stderr.Trim())"
  }
  return [pscustomobject]@{ ExitCode = $code; Output = $text.Trim(); Error = $stderr.Trim() }
}

function Assert-AwsIdentity {
  param([Parameter(Mandatory)][string]$Region)
  Assert-AwsCli
  $id = Invoke-Aws -Arguments @('sts', 'get-caller-identity', '--region', $Region, '--query', 'Account', '--output', 'text') -AllowFailure
  if ($id.ExitCode -ne 0 -or -not $id.Output) {
    throw "La AWS CLI no esta autenticada o configurada (aws configure / AWS_PROFILE).`n$($id.Error)"
  }
  return $id.Output
}

# Crea un zip cuyas entradas usan '/' como separador. Compress-Archive de Windows PowerShell 5.1
# escribe '\' (comprobado), y en Lambda (Linux) 'src\handler.js' no es 'src/handler.js'.
function New-ZipFromDirectory {
  param([Parameter(Mandatory)][string]$SourceDir, [Parameter(Mandatory)][string]$ZipPath)
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $source = (Resolve-Path -LiteralPath $SourceDir).ProviderPath.TrimEnd('\', '/')
  if (Test-Path -LiteralPath $ZipPath) { Remove-Item -LiteralPath $ZipPath -Force }
  $zip = [System.IO.Compression.ZipFile]::Open($ZipPath, [System.IO.Compression.ZipArchiveMode]::Create)
  try {
    Get-ChildItem -LiteralPath $source -Recurse -File -Force | ForEach-Object {
      $relative = $_.FullName.Substring($source.Length + 1).Replace('\', '/')
      [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
        $zip, $_.FullName, $relative, [System.IO.Compression.CompressionLevel]::Optimal)
    }
  } finally {
    $zip.Dispose()
  }
}

# Empaqueta la Lambda de forma reproducible: src/ + package.json + package-lock.json y
# `npm ci --omit=dev` (versiones exactas del lockfile; falla en lugar de caer a `npm install`).
# Devuelve la ruta del zip. Todo ocurre en <repo>/dist (ignorado por git).
function New-LambdaPackage {
  param([Parameter(Mandatory)][string]$RootDir)
  $npm = if ($env:OS -eq 'Windows_NT') { 'npm.cmd' } else { 'npm' }
  Assert-Command -Name $npm -Hint 'Instala Node.js 22.12 o superior (incluye npm).'
  $lock = Join-Path $RootDir 'package-lock.json'
  if (-not (Test-Path -LiteralPath $lock)) { throw "Falta ${lock}: sin lockfile el paquete no es reproducible." }

  $distDir = Join-Path $RootDir 'dist'
  $stageDir = Join-Path $distDir 'package'
  $zipPath = Join-Path $distDir 'lambda.zip'
  if (Test-Path -LiteralPath $stageDir) { Remove-Item -LiteralPath $stageDir -Recurse -Force }
  if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }
  New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

  Copy-Item -LiteralPath (Join-Path $RootDir 'src') -Destination (Join-Path $stageDir 'src') -Recurse
  Copy-Item -LiteralPath (Join-Path $RootDir 'package.json') -Destination $stageDir
  Copy-Item -LiteralPath $lock -Destination $stageDir

  Write-Host 'Instalando dependencias de produccion (npm ci --omit=dev)...'
  Push-Location $stageDir
  $previous = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    & $npm ci --omit=dev --ignore-scripts --no-audit --no-fund 2>&1 | Out-Host
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previous
    Pop-Location
  }
  if ($code -ne 0) { throw "npm ci fallo (codigo $code). Revisa que package-lock.json este al dia con package.json." }

  New-ZipFromDirectory -SourceDir $stageDir -ZipPath $zipPath
  $size = [math]::Round((Get-Item -LiteralPath $zipPath).Length / 1MB, 2)
  Write-Host "Paquete Lambda creado: $zipPath ($size MB)"
  return $zipPath
}
